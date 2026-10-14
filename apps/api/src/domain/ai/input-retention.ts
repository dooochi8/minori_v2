/**
 * Explicit, bounded maintenance for private AI request bodies.
 *
 * This module is intentionally not mounted by the HTTP transport. Its factory
 * is for a trusted internal caller that already owns the tenant scope. The
 * service never reads or reports `input_json`; it only deletes a row after a
 * retention and ownership compare-and-delete succeeds.
 */

export const MAX_AI_INPUT_RETENTION_BATCH = 100;

const UTC_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

type UnknownRecord = Readonly<Record<string, unknown>>;

export type AiInputRetentionErrorCode = "invalid_input" | "storage_unavailable";
export type AiInputRetentionErrorOutcome = "known" | "unknown";

export interface AiInputRetentionCursor {
  readonly retentionExpiresAt: string;
  readonly runId: string;
  readonly inclusive?: true;
}

export interface AiInputRetentionRunRequest {
  /** Required tenant scope. A sweep never runs without an organization. */
  readonly organizationId: string;
  /** Optional narrower owner scope for a trusted internal caller. */
  readonly userId?: string;
  /** Canonical UTC clock value; defaults to the service clock. */
  readonly now?: string;
  /** Maximum candidates returned from D1. The hard upper bound is 100. */
  readonly limit?: number;
  /** Keyset cursor returned by a preceding completed page. */
  readonly cursor?: AiInputRetentionCursor | null;
}

export interface AiInputRetentionRunResult {
  /** Number of rows returned by the bounded D1 candidate query. */
  readonly scanned: number;
  /** Number of rows whose body was deleted by a successful CAS. */
  readonly purged: number;
  /** Malformed rows, scope conflicts, expiry races, or already deleted rows. */
  readonly skipped: number;
  /** The next keyset position, or null when the page reached its end. */
  readonly nextCursor: AiInputRetentionCursor | null;
}

export interface AiInputRetentionProgress {
  /** Counts known before the failed candidate mutation was resolved. */
  readonly scanned: number;
  readonly purged: number;
  readonly skipped: number;
  /** Retry from this cursor; replay is safe because DELETE is CAS guarded. */
  readonly resumeCursor: AiInputRetentionCursor | null;
}

export class AiInputRetentionError extends Error {
  constructor(
    readonly code: AiInputRetentionErrorCode,
    readonly outcome: AiInputRetentionErrorOutcome = "known",
    readonly progress?: AiInputRetentionProgress,
  ) {
    super(code);
    this.name = "AiInputRetentionError";
  }
}

export interface AiInputRetentionService {
  run(request: AiInputRetentionRunRequest): Promise<AiInputRetentionRunResult>;
}

export interface AiInputRetentionDependencies {
  readonly database: D1Database;
}

export interface AiInputRetentionOptions {
  /** Test-only clock seam; production defaults to a canonical UTC clock. */
  readonly now?: () => string;
}

interface CandidateRow {
  readonly run_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly retention_expires_at: string;
  readonly created_at: string;
}

/**
 * A dispatch that can still be claimed, or a Run that has not reached a
 * terminal status with settlement, is not a deletion candidate. The same
 * predicate is repeated on the DELETE so a claim that lands after the read
 * cannot commit a body removal on its own.
 */
const ACTIVE_EXECUTION_EXCLUSION = `
  AND NOT EXISTS (
    SELECT 1
      FROM ai_dispatch_outbox AS active_dispatch
     WHERE active_dispatch.run_id = input.run_id
       AND active_dispatch.status IN ('pending', 'leased')
  )
  AND NOT EXISTS (
    SELECT 1
      FROM ai_runs AS active_run
     WHERE active_run.id = input.run_id
       AND active_run.status IN ('queued', 'running', 'streaming')
       AND active_run.settlement_status = 'not_started'
  )`;

const TOMBSTONE_LEDGER = "deletion_tombstones";

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 256 &&
    value.trim() === value
  );
}

function isCanonicalUtcTimestamp(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !UTC_TIMESTAMP_PATTERN.test(value) ||
    !Number.isFinite(Date.parse(value))
  ) {
    return false;
  }
  return new Date(Date.parse(value)).toISOString() === value;
}

function isSafeLimit(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= MAX_AI_INPUT_RETENTION_BATCH;
}

function parseCursor(value: unknown): AiInputRetentionCursor | null {
  if (value === undefined || value === null) return null;
  if (
    !isRecord(value) ||
    !isCanonicalUtcTimestamp(value.retentionExpiresAt) ||
    !isIdentifier(value.runId) ||
    (value.inclusive !== undefined && value.inclusive !== true)
  ) {
    throw new AiInputRetentionError("invalid_input");
  }
  return Object.freeze({
    retentionExpiresAt: value.retentionExpiresAt,
    runId: value.runId,
    ...(value.inclusive === true ? { inclusive: true as const } : {}),
  });
}

function assertRunRequest(
  request: AiInputRetentionRunRequest,
  clock: () => string,
): {
  readonly organizationId: string;
  readonly userId: string | null;
  readonly now: string;
  readonly limit: number;
  readonly cursor: AiInputRetentionCursor | null;
} {
  if (!isRecord(request)) throw new AiInputRetentionError("invalid_input");
  if (!isIdentifier(request.organizationId)) {
    throw new AiInputRetentionError("invalid_input");
  }
  if (request.userId !== undefined && !isIdentifier(request.userId)) {
    throw new AiInputRetentionError("invalid_input");
  }
  const now = request.now === undefined ? clock() : request.now;
  const limit = request.limit === undefined ? MAX_AI_INPUT_RETENTION_BATCH : request.limit;
  if (!isCanonicalUtcTimestamp(now) || !isSafeLimit(limit)) {
    throw new AiInputRetentionError("invalid_input");
  }
  return {
    organizationId: request.organizationId,
    userId: request.userId ?? null,
    now,
    limit,
    cursor: parseCursor(request.cursor),
  };
}

function isStoredCreatedAt(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function parseCandidate(value: unknown): CandidateRow | null {
  if (
    !isRecord(value) ||
    !isIdentifier(value.run_id) ||
    !isIdentifier(value.organization_id) ||
    !isIdentifier(value.user_id) ||
    !isCanonicalUtcTimestamp(value.retention_expires_at) ||
    !isStoredCreatedAt(value.created_at)
  ) {
    return null;
  }
  return {
    run_id: value.run_id,
    organization_id: value.organization_id,
    user_id: value.user_id,
    retention_expires_at: value.retention_expires_at,
    created_at: value.created_at,
  };
}

function cursorFromRawRow(value: unknown): AiInputRetentionCursor {
  if (
    !isRecord(value) ||
    !isCanonicalUtcTimestamp(value.retention_expires_at) ||
    !isIdentifier(value.run_id)
  ) {
    throw new AiInputRetentionError("storage_unavailable");
  }
  return Object.freeze({
    retentionExpiresAt: value.retention_expires_at,
    runId: value.run_id,
  });
}

function readChanges(value: unknown): 0 | 1 {
  if (!isRecord(value) || value.success !== true || !isRecord(value.meta)) {
    throw new AiInputRetentionError("storage_unavailable", "unknown");
  }
  const changes = value.meta.changes;
  if (changes === 0 || changes === 1) return changes;
  throw new AiInputRetentionError("storage_unavailable", "unknown");
}

async function findCandidates(
  database: D1Database,
  organizationId: string,
  userId: string | null,
  now: string,
  limit: number,
  cursor: AiInputRetentionCursor | null,
): Promise<unknown[]> {
  const where: string[] = [
    "input.organization_id = ?",
    "input.retention_expires_at <= ?",
  ];
  const values: unknown[] = [organizationId, now];
  if (userId !== null) {
    where.push("input.user_id = ?");
    values.push(userId);
  }
  if (cursor !== null) {
    where.push(cursor.inclusive === true ? "input.run_id >= ?" : "input.run_id > ?");
    values.push(cursor.runId);
  }
  values.push(limit);

  let result: D1Result<unknown>;
  try {
    // Deliberately project metadata only. The private body is never a
    // candidate-query, report, or log field.
    result = await database
      .prepare(
        "SELECT input.run_id, input.organization_id, input.user_id, " +
          "input.retention_expires_at, input.created_at " +
          "FROM ai_run_inputs AS input INDEXED BY ai_run_inputs_organization_run_idx WHERE " +
          where.join(" AND ") +
          ACTIVE_EXECUTION_EXCLUSION +
          " ORDER BY input.run_id ASC LIMIT ?",
      )
      .bind(...values)
      .all();
  } catch {
    throw new AiInputRetentionError("storage_unavailable");
  }
  if (
    !isRecord(result) ||
    result.success !== true ||
    !Array.isArray(result.results) ||
    result.results.length > limit
  ) {
    throw new AiInputRetentionError("storage_unavailable");
  }
  return result.results;
}

function tombstoneId(runId: string): string {
  return `ai-run-input:${runId}:retention_expired`;
}

const INPUT_MATCH = `
  input.run_id = ?
  AND input.organization_id = ?
  AND input.user_id = ?
  AND input.retention_expires_at = ?
  AND input.created_at = ?
  AND input.retention_expires_at <= ?
  AND EXISTS (
    SELECT 1 FROM ai_runs AS run
     WHERE run.id = input.run_id
       AND run.organization_id = input.organization_id
       AND run.user_id = input.user_id
       AND run.organization_id = ?
       AND run.user_id = ?
  )${ACTIVE_EXECUTION_EXCLUSION}`;

async function assertTombstoneLedger(database: D1Database): Promise<void> {
  let row: unknown;
  try {
    row = await database
      .prepare(
        "SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .bind(TOMBSTONE_LEDGER)
      .first();
  } catch {
    throw new AiInputRetentionError("storage_unavailable");
  }
  if (!isRecord(row) || row.present !== 1) {
    throw new AiInputRetentionError("storage_unavailable");
  }
}

async function deleteCandidate(
  database: D1Database,
  row: CandidateRow,
  now: string,
): Promise<0 | 1> {
  const id = tombstoneId(row.run_id);
  const match = [
    row.run_id,
    row.organization_id,
    row.user_id,
    row.retention_expires_at,
    row.created_at,
    now,
    row.organization_id,
    row.user_id,
  ];
  let insert: D1PreparedStatement;
  let removal: D1PreparedStatement;
  try {
    insert = database.prepare(
      "INSERT INTO deletion_tombstones (" +
        "id, organization_id, user_id, resource_type, resource_id, cause, " +
        "requested_at, cancellation_deadline, purge_due_at, d1_completed_at, backup_expires_at" +
        ") SELECT ?, input.organization_id, input.user_id, 'ai_run_input', input.run_id, " +
        "'retention_expired', ?, NULL, input.retention_expires_at, ?, NULL " +
        "FROM ai_run_inputs AS input WHERE " +
        INPUT_MATCH +
        " AND NOT EXISTS (SELECT 1 FROM deletion_tombstones WHERE id = ?)",
    );
    removal = database.prepare(
      "DELETE FROM ai_run_inputs AS input WHERE " +
        INPUT_MATCH +
        " AND EXISTS (SELECT 1 FROM deletion_tombstones WHERE id = ?)",
    );
  } catch {
    throw new AiInputRetentionError("storage_unavailable");
  }

  let results: readonly unknown[];
  try {
    results = await database.batch([
      insert.bind(id, now, now, ...match, id),
      removal.bind(...match, id),
    ]);
  } catch {
    // The tombstone insert and the DELETE commit together. A lost response
    // may already have removed the body, so the caller must not treat it as
    // a clean zero and must retry from the same cursor.
    throw new AiInputRetentionError("storage_unavailable", "unknown");
  }
  return readChanges(results[1]);
}

async function readInputMetadata(
  database: D1Database,
  runId: string,
): Promise<CandidateRow | null> {
  let row: unknown;
  try {
    row = await database
      .prepare(
        "SELECT run_id, organization_id, user_id, retention_expires_at, created_at " +
          "FROM ai_run_inputs WHERE run_id = ?",
      )
      .bind(runId)
      .first();
  } catch {
    throw new AiInputRetentionError("storage_unavailable");
  }
  if (row === null || row === undefined) return null;
  return parseCandidate(row);
}

function isStillDueRetentionMove(
  snapshot: CandidateRow,
  fresh: CandidateRow | null,
  now: string,
): fresh is CandidateRow {
  return (
    fresh !== null &&
    fresh.organization_id === snapshot.organization_id &&
    fresh.user_id === snapshot.user_id &&
    fresh.created_at === snapshot.created_at &&
    fresh.retention_expires_at !== snapshot.retention_expires_at &&
    Date.parse(fresh.retention_expires_at) <= Date.parse(now)
  );
}

function progress(
  rawRows: readonly unknown[],
  purged: number,
  skipped: number,
  cursor: AiInputRetentionCursor | null,
): AiInputRetentionProgress {
  return Object.freeze({
    scanned: rawRows.length,
    purged,
    skipped,
    resumeCursor: cursor,
  });
}

export function createAiInputRetentionService(
  dependencies: AiInputRetentionDependencies,
  options: AiInputRetentionOptions = {},
): AiInputRetentionService {
  const clock = options.now ?? (() => new Date().toISOString());
  return Object.freeze({
    async run(request: AiInputRetentionRunRequest): Promise<AiInputRetentionRunResult> {
      const { organizationId, userId, now, limit, cursor } = assertRunRequest(request, clock);
      await assertTombstoneLedger(dependencies.database);
      const rawRows = await findCandidates(
        dependencies.database,
        organizationId,
        userId,
        now,
        limit,
        cursor,
      );
      let purged = 0;
      let skipped = 0;
      let unresolved: AiInputRetentionCursor | null = null;
      for (const rawRow of rawRows) {
        const row = parseCandidate(rawRow);
        if (
          row === null ||
          row.organization_id !== organizationId ||
          (userId !== null && row.user_id !== userId) ||
          Date.parse(row.retention_expires_at) > Date.parse(now)
        ) {
          skipped += 1;
          continue;
        }
        try {
          if ((await deleteCandidate(dependencies.database, row, now)) === 1) {
            purged += 1;
            continue;
          }
          const fresh = await readInputMetadata(dependencies.database, row.run_id);
          if (isStillDueRetentionMove(row, fresh, now)) {
            unresolved = Object.freeze({
              retentionExpiresAt: fresh.retention_expires_at,
              runId: fresh.run_id,
              inclusive: true,
            });
            break;
          }
          skipped += 1;
        } catch (error) {
          if (error instanceof AiInputRetentionError) {
            throw new AiInputRetentionError(
              error.code,
              error.outcome,
              progress(rawRows, purged, skipped, cursor),
            );
          }
          throw new AiInputRetentionError(
            "storage_unavailable",
            "unknown",
            progress(rawRows, purged, skipped, cursor),
          );
        }
      }
      let nextCursor: AiInputRetentionCursor | null = null;
      if (unresolved !== null) {
        nextCursor = unresolved;
      } else if (rawRows.length === limit) {
        try {
          nextCursor = cursorFromRawRow(rawRows[rawRows.length - 1]);
        } catch (error) {
          if (error instanceof AiInputRetentionError) {
            throw new AiInputRetentionError(
              error.code,
              error.outcome,
              progress(rawRows, purged, skipped, cursor),
            );
          }
          throw new AiInputRetentionError(
            "storage_unavailable",
            "unknown",
            progress(rawRows, purged, skipped, cursor),
          );
        }
      }
      return Object.freeze({
        scanned: rawRows.length,
        purged,
        skipped,
        nextCursor,
      });
    },
  });
}
