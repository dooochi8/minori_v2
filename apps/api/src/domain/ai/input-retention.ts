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
  /** The candidate ordering key from the previous bounded page. */
  readonly retentionExpiresAt: string;
  readonly runId: string;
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
    !isIdentifier(value.runId)
  ) {
    throw new AiInputRetentionError("invalid_input");
  }
  return Object.freeze({
    retentionExpiresAt: value.retentionExpiresAt,
    runId: value.runId,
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

function parseCandidate(value: unknown): CandidateRow | null {
  if (
    !isRecord(value) ||
    !isIdentifier(value.run_id) ||
    !isIdentifier(value.organization_id) ||
    !isIdentifier(value.user_id) ||
    !isCanonicalUtcTimestamp(value.retention_expires_at) ||
    !isCanonicalUtcTimestamp(value.created_at) ||
    Date.parse(value.retention_expires_at) <= Date.parse(value.created_at)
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
    where.push(
      "(input.retention_expires_at > ? OR (input.retention_expires_at = ? AND input.run_id > ?))",
    );
    values.push(cursor.retentionExpiresAt, cursor.retentionExpiresAt, cursor.runId);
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
          "FROM ai_run_inputs AS input WHERE " +
          where.join(" AND ") +
          " ORDER BY input.retention_expires_at ASC, input.run_id ASC LIMIT ?",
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

async function deleteCandidate(
  database: D1Database,
  row: CandidateRow,
  now: string,
): Promise<0 | 1> {
  let statement: D1PreparedStatement;
  try {
    statement = database.prepare(
      "DELETE FROM ai_run_inputs " +
        "WHERE run_id = ? " +
        "AND organization_id = ? " +
        "AND user_id = ? " +
        "AND retention_expires_at = ? " +
        "AND created_at = ? " +
        "AND retention_expires_at <= ? " +
        "AND EXISTS (" +
        "SELECT 1 FROM ai_runs AS run " +
        "WHERE run.id = ai_run_inputs.run_id " +
        "AND run.organization_id = ai_run_inputs.organization_id " +
        "AND run.user_id = ai_run_inputs.user_id " +
        "AND run.organization_id = ? " +
        "AND run.user_id = ?" +
        ")",
    );
  } catch {
    throw new AiInputRetentionError("storage_unavailable");
  }

  let result: unknown;
  try {
    result = await statement
      .bind(
        row.run_id,
        row.organization_id,
        row.user_id,
        row.retention_expires_at,
        row.created_at,
        now,
        row.organization_id,
        row.user_id,
      )
      .run();
  } catch {
    // D1 may have applied the DELETE before the response was lost. Retrying
    // the same page is safe because this statement is compare-and-delete.
    throw new AiInputRetentionError("storage_unavailable", "unknown");
  }
  return readChanges(result);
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
          } else {
            // Another actor changed ownership/expiry or already deleted it.
            skipped += 1;
          }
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
      if (rawRows.length === limit) {
        try {
          // Only the ordering key is needed to resume. Other malformed
          // metadata remains skipped without making the safe cursor unusable.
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
