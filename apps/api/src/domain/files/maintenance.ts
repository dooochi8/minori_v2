import { runGeneratedImageCleanup, type GeneratedImageCleanupRequest, type GeneratedImageCleanupResult } from "../ai/image-staging.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_FILE_MAINTENANCE_BATCH = 100;

type MaintenanceFileStatus = "pending" | "rejected";

interface MaintenanceFileRow {
  readonly id: string;
  readonly object_key: string;
  readonly organization_id: string;
  readonly owner_user_id: string;
  readonly status: MaintenanceFileStatus;
  readonly extension: "png";
  readonly content_type: "image/png";
  readonly max_bytes: number;
  readonly upload_expires_at_ms: number;
  readonly retention_expires_at_ms: number;
  readonly object_version: null;
  readonly object_etag: null;
  readonly size_bytes: null;
  readonly sha256: null;
  readonly revision: number;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
  readonly deleted_at_ms: null;
}

interface UnknownRecord {
  readonly [key: string]: unknown;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isSafeEpoch(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function canonicalObjectKey(
  organizationId: string,
  ownerUserId: string,
  fileId: string,
): string {
  return (
    "private/" +
    encodeURIComponent(organizationId) +
    "/" +
    encodeURIComponent(ownerUserId) +
    "/" +
    fileId +
    ".png"
  );
}

function parseRow(value: unknown): MaintenanceFileRow | null {
  if (!isRecord(value)) return null;
  const status = value.status;
  if (status !== "pending" && status !== "rejected") return null;
  if (
    !isIdentifier(value.id) ||
    !isIdentifier(value.object_key) ||
    !isIdentifier(value.organization_id) ||
    !isIdentifier(value.owner_user_id) ||
    value.extension !== "png" ||
    value.content_type !== "image/png" ||
    !Number.isSafeInteger(value.max_bytes) ||
    (value.max_bytes as number) <= 0 ||
    (value.max_bytes as number) > MAX_FILE_BYTES ||
    !isSafeEpoch(value.upload_expires_at_ms) ||
    !isSafeEpoch(value.retention_expires_at_ms) ||
    !isSafeEpoch(value.revision) ||
    (value.revision as number) < 1 ||
    !isSafeEpoch(value.created_at_ms) ||
    !isSafeEpoch(value.updated_at_ms) ||
    (value.updated_at_ms as number) < (value.created_at_ms as number) ||
    (value.retention_expires_at_ms as number) <= (value.created_at_ms as number) ||
    value.object_version !== null ||
    value.object_etag !== null ||
    value.size_bytes !== null ||
    value.sha256 !== null ||
    value.deleted_at_ms !== null
  ) {
    return null;
  }
  return {
    id: value.id as string,
    object_key: value.object_key as string,
    organization_id: value.organization_id as string,
    owner_user_id: value.owner_user_id as string,
    status,
    extension: "png",
    content_type: "image/png",
    max_bytes: value.max_bytes as number,
    upload_expires_at_ms: value.upload_expires_at_ms as number,
    retention_expires_at_ms: value.retention_expires_at_ms as number,
    object_version: null,
    object_etag: null,
    size_bytes: null,
    sha256: null,
    revision: value.revision as number,
    created_at_ms: value.created_at_ms as number,
    updated_at_ms: value.updated_at_ms as number,
    deleted_at_ms: null,
  };
}

export type FileMaintenanceErrorCode = "invalid_input" | "storage_unavailable";

export class FileMaintenanceError extends Error {
  constructor(readonly code: FileMaintenanceErrorCode) {
    super(code);
    this.name = "FileMaintenanceError";
  }
}

export interface FileMaintenanceCursor {
  readonly createdAtMs: number;
  readonly fileId: string;
}

export interface FileMaintenanceRunRequest {
  /** A testable, request-scoped clock. Defaults to the service clock. */
  readonly nowEpochMs?: number;
  /** Maximum rows touched by one invocation. The hard upper bound is 100. */
  readonly limit?: number;
  /**
   * Keyset position from a previous page. Pass the returned nextCursor until
   * it becomes null, then start a new sweep without a cursor.
   */
  readonly cursor?: FileMaintenanceCursor | null;
}

export interface FileMaintenanceRunResult {
  /** Number of rows returned by the bounded D1 candidate query. */
  readonly scanned: number;
  /** Number of rows whose current D1 state was confirmed as rejected. */
  readonly rejected: number;
  /** Number of R2 delete calls that completed successfully. */
  readonly cleaned: number;
  /** Invalid rows or CAS losses that were left untouched. */
  readonly skipped: number;
  /** R2 deletes that failed after D1 rejection was durably recorded. */
  readonly failed: number;
  /** The next keyset position, or null when this sweep reached its end. */
  readonly nextCursor: FileMaintenanceCursor | null;
}

export interface FileMaintenanceService {
  cleanupGeneratedImages(request?: GeneratedImageCleanupRequest): Promise<GeneratedImageCleanupResult>;
  run(request?: FileMaintenanceRunRequest): Promise<FileMaintenanceRunResult>;
}

interface FileMaintenanceDependencies {
  readonly database: D1Database;
  readonly bucket: R2Bucket;
}

export interface FileMaintenanceOptions {
  /** Test-only clock seam; production defaults to Date.now. */
  readonly now?: () => number;
}

const FILE_COLUMNS =
  "id, object_key, organization_id, owner_user_id, status, extension, content_type," +
  " max_bytes, upload_expires_at_ms, retention_expires_at_ms," +
  " object_version, object_etag, size_bytes, sha256, revision," +
  " created_at_ms, updated_at_ms, deleted_at_ms";

function readChanges(result: D1Result<unknown>): number {
  const changes = result.meta?.changes;
  if (!Number.isSafeInteger(changes) || (changes as number) < 0) {
    throw new FileMaintenanceError("storage_unavailable");
  }
  return changes as number;
}

function assertRunRequest(
  request: FileMaintenanceRunRequest,
  clock: () => number,
): {
  readonly nowEpochMs: number;
  readonly limit: number;
  readonly cursor: FileMaintenanceCursor | null;
} {
  if (typeof request !== "object" || request === null) {
    throw new FileMaintenanceError("invalid_input");
  }
  const nowEpochMs = request.nowEpochMs === undefined ? clock() : request.nowEpochMs;
  const limit = request.limit === undefined ? MAX_FILE_MAINTENANCE_BATCH : request.limit;
  if (
    !isSafeEpoch(nowEpochMs) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_FILE_MAINTENANCE_BATCH
  ) {
    throw new FileMaintenanceError("invalid_input");
  }
  let cursor: FileMaintenanceCursor | null = null;
  if (request.cursor !== undefined && request.cursor !== null) {
    if (
      !isRecord(request.cursor) ||
      !isSafeEpoch(request.cursor.createdAtMs) ||
      !isIdentifier(request.cursor.fileId)
    ) {
      throw new FileMaintenanceError("invalid_input");
    }
    cursor = Object.freeze({
      createdAtMs: request.cursor.createdAtMs,
      fileId: request.cursor.fileId,
    });
  }
  return { nowEpochMs, limit, cursor };
}

function cursorFromRow(value: unknown): FileMaintenanceCursor {
  if (
    !isRecord(value) ||
    !isSafeEpoch(value.created_at_ms) ||
    !isIdentifier(value.id)
  ) {
    throw new FileMaintenanceError("storage_unavailable");
  }
  return Object.freeze({
    createdAtMs: value.created_at_ms as number,
    fileId: value.id as string,
  });
}

async function findCandidates(
  database: D1Database,
  nowEpochMs: number,
  limit: number,
  cursor: FileMaintenanceCursor | null,
): Promise<unknown[]> {
  let result: D1Result<unknown>;
  const cursorPredicate = cursor === null
    ? ""
    : " AND (private_files.created_at_ms > ?" +
      " OR (private_files.created_at_ms = ? AND private_files.id > ?))";
  const bindValues: unknown[] = [nowEpochMs, nowEpochMs];
  if (cursor !== null) {
    bindValues.push(cursor.createdAtMs, cursor.createdAtMs, cursor.fileId);
  }
  bindValues.push(limit);
  try {
    result = await database
      .prepare(
        "SELECT " +
          FILE_COLUMNS +
          " FROM private_files" +
          " WHERE NOT EXISTS (" +
          " SELECT 1 FROM file_initialize_idempotency_records AS claims" +
          " WHERE claims.file_id = private_files.id" +
          " AND claims.status = 'claimed'" +
          " AND (claims.claim_expires_at_ms IS NULL OR claims.claim_expires_at_ms > ?)" +
          " )" +
          " AND (" +
          " (private_files.status = 'pending' AND private_files.upload_expires_at_ms <= ?)" +
          " OR private_files.status = 'rejected'" +
          " )" +
          cursorPredicate +
          " ORDER BY private_files.created_at_ms ASC, private_files.id ASC" +
          " LIMIT ?",
      )
      .bind(...bindValues)
      .all();
  } catch {
    throw new FileMaintenanceError("storage_unavailable");
  }
  if (!Array.isArray(result.results)) {
    throw new FileMaintenanceError("storage_unavailable");
  }
  return result.results;
}

async function rejectWithCas(
  database: D1Database,
  row: MaintenanceFileRow,
  nowEpochMs: number,
): Promise<boolean> {
  const pendingExpiry = row.status === "pending"
    ? " AND upload_expires_at_ms <= ?"
    : "";
  const values: unknown[] = [
    Math.max(nowEpochMs, row.updated_at_ms),
    row.id,
    row.object_key,
    row.organization_id,
    row.owner_user_id,
    row.status,
    row.extension,
    row.content_type,
    row.max_bytes,
    row.upload_expires_at_ms,
    row.retention_expires_at_ms,
    row.revision,
    row.created_at_ms,
    row.id,
    nowEpochMs,
  ];
  if (row.status === "pending") values.push(nowEpochMs);
  let result: D1Result<unknown>;
  try {
    result = await database
      .prepare(
        "UPDATE private_files" +
          " SET status = 'rejected', revision = revision + 1, updated_at_ms = ?" +
          " WHERE id = ?" +
          " AND object_key = ?" +
          " AND organization_id = ?" +
          " AND owner_user_id = ?" +
          " AND status = ?" +
          " AND extension = ?" +
          " AND content_type = ?" +
          " AND max_bytes = ?" +
          " AND upload_expires_at_ms = ?" +
          " AND retention_expires_at_ms = ?" +
          " AND revision = ?" +
          " AND created_at_ms = ?" +
          " AND object_version IS NULL" +
          " AND object_etag IS NULL" +
          " AND size_bytes IS NULL" +
          " AND sha256 IS NULL" +
          " AND deleted_at_ms IS NULL" +
          " AND NOT EXISTS (" +
          " SELECT 1 FROM file_initialize_idempotency_records AS claims" +
          " WHERE claims.file_id = ?" +
          " AND claims.status = 'claimed'" +
          " AND (claims.claim_expires_at_ms IS NULL OR claims.claim_expires_at_ms > ?)" +
          " )" +
          pendingExpiry,
      )
      .bind(...values)
      .run();
  } catch {
    throw new FileMaintenanceError("storage_unavailable");
  }
  return readChanges(result) === 1;
}

export function createFileMaintenanceService(
  dependencies: FileMaintenanceDependencies,
  options: FileMaintenanceOptions = {},
): FileMaintenanceService {
  const clock = options.now ?? (() => Date.now());
  return Object.freeze({
    cleanupGeneratedImages: (request: GeneratedImageCleanupRequest = {}) => runGeneratedImageCleanup(dependencies, { now: new Date(clock()).toISOString(), ...request }),
    async run(request: FileMaintenanceRunRequest = {}): Promise<FileMaintenanceRunResult> {
      const { nowEpochMs, limit, cursor } = assertRunRequest(request, clock);
      const rawRows = await findCandidates(
        dependencies.database,
        nowEpochMs,
        limit,
        cursor,
      );
      let rejected = 0;
      let cleaned = 0;
      let skipped = 0;
      let failed = 0;
      for (const rawRow of rawRows) {
        const row = parseRow(rawRow);
        if (
          row === null ||
          row.object_key !== canonicalObjectKey(
            row.organization_id,
            row.owner_user_id,
            row.id,
          ) ||
          row.created_at_ms > nowEpochMs ||
          (row.status === "pending" && row.upload_expires_at_ms > nowEpochMs)
        ) {
          skipped += 1;
          continue;
        }
        if (!(await rejectWithCas(dependencies.database, row, nowEpochMs))) {
          // A competing initializer/completer/maintenance worker won the CAS.
          // The object is deliberately left alone because its current owner is
          // no longer known to this invocation.
          skipped += 1;
          continue;
        }
        rejected += 1;
        try {
          await dependencies.bucket.delete(row.object_key);
          cleaned += 1;
        } catch {
          // D1 is already fail-closed. Keep the rejected row and retry R2 on a
          // later bounded invocation; no rollback is possible across D1/R2.
          failed += 1;
        }
      }
      return Object.freeze({
        scanned: rawRows.length,
        rejected,
        cleaned,
        skipped,
        failed,
        nextCursor: rawRows.length === limit
          ? cursorFromRow(rawRows[rawRows.length - 1])
          : null,
      });
    },
  });
}
