import { MAX_PNG_BYTES } from "@minori/contracts";

import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import {
  authorizeTenantAccess,
  type AuthorizationContext,
} from "../tenancy/policy.js";

export const USER_FILE_DELETION_GRACE_MS = 30 * 24 * 60 * 60 * 1_000;
export const FILE_PURGE_CLAIM_LEASE_MS = 5 * 60 * 1_000;
export const MAX_FILE_PURGE_BATCH = 100;

type FileStatus = "pending" | "ready" | "rejected" | "deleted";
type DeletionStatus =
  | "requested"
  | "purging"
  | "purge_failed"
  | "cancelled"
  | "purged";

export type FileLifecycleErrorCode =
  | "invalid_input"
  | "access_denied"
  | "file_not_found"
  | "file_not_ready"
  | "retention_expired"
  | "deletion_not_found"
  | "deletion_expired"
  | "operation_conflict"
  | "storage_unavailable";

export class FileLifecycleError extends Error {
  constructor(readonly code: FileLifecycleErrorCode) {
    super(code);
    this.name = "FileLifecycleError";
  }
}

export interface FileDeletionRequest {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly organizationId: string;
  readonly fileId: string;
  readonly nowEpochMs: number;
}

export interface FileDeletionCancelRequest extends FileDeletionRequest {
  /** Receipt identity returned by the matching deletion request. */
  readonly deletionId: string;
  /** File revision captured when that deletion generation entered deleted. */
  readonly deletionRevision: number;
}

export interface FileDeletionReceipt {
  readonly deletionId: string;
  readonly fileId: string;
  readonly organizationId: string;
  readonly ownerUserId: string;
  readonly fileRevision: number;
  readonly revision: number;
  readonly status: DeletionStatus;
  readonly requestedAtMs: number;
  readonly purgeAtMs: number;
  readonly cancelledAtMs: number | null;
  readonly purgedAtMs: number | null;
  readonly replayed: boolean;
}

export interface FilePurgeCursor {
  readonly purgeAtMs: number;
  readonly deletionId: string;
}

export interface FilePurgeRunRequest {
  readonly nowEpochMs?: number;
  readonly limit?: number;
  readonly cursor?: FilePurgeCursor | null;
}

export interface FilePurgeRunResult {
  readonly scanned: number;
  readonly claimed: number;
  readonly purged: number;
  /** Candidates left in a retryable state after R2 or D1 failure. */
  readonly failed: number;
  /** Candidates lost to a concurrent worker or invalid row. */
  readonly skipped: number;
  readonly nextCursor: FilePurgeCursor | null;
}

export interface FileLifecycleService {
  requestDeletion(request: FileDeletionRequest): Promise<FileDeletionReceipt>;
  cancelDeletion(request: FileDeletionCancelRequest): Promise<FileDeletionReceipt>;
  purge(request?: FilePurgeRunRequest): Promise<FilePurgeRunResult>;
}

interface FileLifecycleDependencies {
  readonly database: D1Database;
  readonly bucket: R2Bucket;
}

export interface FileLifecycleOptions {
  readonly now?: () => number;
}

interface AuthRow {
  readonly email_verified: number;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly user_status: string | null;
  readonly user_state_version: number | null;
  readonly organization_status: string | null;
  readonly organization_state_version: number | null;
  readonly membership_id: string | null;
  readonly membership_user_id: string | null;
  readonly membership_organization_id: string | null;
  readonly membership_role: string | null;
  readonly membership_status: string | null;
  readonly membership_state_version: number | null;
}

interface AuthorizationSnapshot {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly organizationId: string;
  readonly nowEpochMs: number;
  readonly sessionExpiresAt: number;
  readonly sessionCreatedAt: number;
  readonly sessionUpdatedAt: number;
  readonly userStateVersion: number;
  readonly organizationStateVersion: number;
  readonly memberId: string;
  readonly membershipStateVersion: number;
}

interface FileRow {
  readonly id: string;
  readonly object_key: string;
  readonly organization_id: string;
  readonly owner_user_id: string;
  readonly status: FileStatus;
  readonly extension: "png";
  readonly content_type: "image/png";
  readonly max_bytes: number;
  readonly upload_expires_at_ms: number;
  readonly retention_expires_at_ms: number;
  readonly object_version: string | null;
  readonly object_etag: string | null;
  readonly size_bytes: number | null;
  readonly sha256: string | null;
  readonly revision: number;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
  readonly deleted_at_ms: number | null;
}

interface DeletionRow {
  readonly id: string;
  readonly file_id: string;
  readonly organization_id: string;
  readonly owner_user_id: string;
  readonly object_key: string;
  readonly retention_expires_at_ms: number;
  readonly file_revision: number;
  readonly status: DeletionStatus;
  readonly requested_at_ms: number;
  readonly purge_at_ms: number;
  readonly cancelled_at_ms: number | null;
  readonly purged_at_ms: number | null;
  readonly revision: number;
  readonly updated_at_ms: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isSafeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

function isEpoch(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function isFileStatus(value: unknown): value is FileStatus {
  return value === "pending" || value === "ready" || value === "rejected" || value === "deleted";
}

function isDeletionStatus(value: unknown): value is DeletionStatus {
  return value === "requested" || value === "purging" || value === "purge_failed" || value === "cancelled" || value === "purged";
}

function objectKeyFor(organizationId: string, ownerUserId: string, fileId: string): string {
  return `private/${encodeURIComponent(organizationId)}/${encodeURIComponent(ownerUserId)}/${fileId}.png`;
}

function assertDeletionRequest(request: FileDeletionRequest): void {
  if (
    !isRecord(request) ||
    !isIdentifier(request.sessionId) ||
    !isIdentifier(request.actorUserId) ||
    !isIdentifier(request.organizationId) ||
    !isIdentifier(request.fileId) ||
    !isEpoch(request.nowEpochMs)
  ) {
    throw new FileLifecycleError("invalid_input");
  }
}

function assertCancellationRequest(request: FileDeletionCancelRequest): void {
  assertDeletionRequest(request);
  if (
    !isIdentifier(request.deletionId) ||
    !Number.isSafeInteger(request.deletionRevision) ||
    request.deletionRevision < 1
  ) {
    throw new FileLifecycleError("invalid_input");
  }
}

function assertPurgeRequest(
  request: FilePurgeRunRequest,
  clock: () => number,
): { readonly nowEpochMs: number; readonly limit: number; readonly cursor: FilePurgeCursor | null } {
  if (typeof request !== "object" || request === null) {
    throw new FileLifecycleError("invalid_input");
  }
  const nowEpochMs = request.nowEpochMs === undefined ? clock() : request.nowEpochMs;
  const limit = request.limit === undefined ? MAX_FILE_PURGE_BATCH : request.limit;
  if (
    !isEpoch(nowEpochMs) ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_FILE_PURGE_BATCH
  ) {
    throw new FileLifecycleError("invalid_input");
  }
  let cursor: FilePurgeCursor | null = null;
  if (request.cursor !== undefined && request.cursor !== null) {
    if (
      !isRecord(request.cursor) ||
      !isEpoch(request.cursor.purgeAtMs) ||
      !isIdentifier(request.cursor.deletionId)
    ) {
      throw new FileLifecycleError("invalid_input");
    }
    cursor = Object.freeze({
      purgeAtMs: request.cursor.purgeAtMs,
      deletionId: request.cursor.deletionId,
    });
  }
  return { nowEpochMs, limit, cursor };
}

function fileRowFromUnknown(value: unknown): FileRow | null {
  if (!isRecord(value) || !isFileStatus(value.status)) return null;
  const verified =
    value.status === "ready" || value.status === "deleted"
      ? isIdentifier(value.object_version) &&
        isIdentifier(value.object_etag) &&
        Number.isSafeInteger(value.size_bytes) &&
        (value.size_bytes as number) > 0 &&
        (value.size_bytes as number) <= (value.max_bytes as number) &&
        typeof value.sha256 === "string" &&
        /^[0-9a-f]{64}$/u.test(value.sha256)
      : value.object_version === null &&
        value.object_etag === null &&
        value.size_bytes === null &&
        value.sha256 === null;
  if (
    !isIdentifier(value.id) ||
    !isIdentifier(value.object_key) ||
    !isIdentifier(value.organization_id) ||
    !isIdentifier(value.owner_user_id) ||
    value.extension !== "png" ||
    value.content_type !== "image/png" ||
    !isSafeInteger(value.max_bytes) ||
    (value.max_bytes as number) <= 0 ||
    (value.max_bytes as number) > MAX_PNG_BYTES ||
    !isEpoch(value.upload_expires_at_ms) ||
    !isEpoch(value.retention_expires_at_ms) ||
    !isEpoch(value.revision) ||
    (value.revision as number) < 1 ||
    !isEpoch(value.created_at_ms) ||
    !isEpoch(value.updated_at_ms) ||
    (value.updated_at_ms as number) < (value.created_at_ms as number) ||
    (value.retention_expires_at_ms as number) <= (value.created_at_ms as number) ||
    (value.status === "deleted"
      ? !isEpoch(value.deleted_at_ms) || (value.deleted_at_ms as number) < (value.created_at_ms as number)
      : value.deleted_at_ms !== null) ||
    !verified
  ) {
    return null;
  }
  return {
    id: value.id,
    object_key: value.object_key,
    organization_id: value.organization_id,
    owner_user_id: value.owner_user_id,
    status: value.status,
    extension: value.extension,
    content_type: value.content_type,
    max_bytes: value.max_bytes,
    upload_expires_at_ms: value.upload_expires_at_ms,
    retention_expires_at_ms: value.retention_expires_at_ms,
    object_version: isIdentifier(value.object_version) ? value.object_version : null,
    object_etag: isIdentifier(value.object_etag) ? value.object_etag : null,
    size_bytes: isSafeInteger(value.size_bytes) ? value.size_bytes : null,
    sha256: typeof value.sha256 === "string" ? value.sha256 : null,
    revision: value.revision,
    created_at_ms: value.created_at_ms,
    updated_at_ms: value.updated_at_ms,
    deleted_at_ms: isEpoch(value.deleted_at_ms) ? value.deleted_at_ms : null,
  };
}

function deletionRowFromUnknown(value: unknown): DeletionRow | null {
  if (!isRecord(value) || !isDeletionStatus(value.status)) return null;
  const active = value.status === "requested" || value.status === "purging" || value.status === "purge_failed";
  if (
    !isIdentifier(value.id) ||
    !isIdentifier(value.file_id) ||
    !isIdentifier(value.organization_id) ||
    !isIdentifier(value.owner_user_id) ||
    !isIdentifier(value.object_key) ||
    !isEpoch(value.retention_expires_at_ms) ||
    !isEpoch(value.file_revision) ||
    (value.file_revision as number) < 1 ||
    !isEpoch(value.requested_at_ms) ||
    !isEpoch(value.purge_at_ms) ||
    (value.purge_at_ms as number) <= (value.requested_at_ms as number) ||
    (value.purge_at_ms as number) > (value.retention_expires_at_ms as number) ||
    !isEpoch(value.revision) ||
    (value.revision as number) < 1 ||
    !isEpoch(value.updated_at_ms) ||
    (value.updated_at_ms as number) < (value.requested_at_ms as number) ||
    (active && (value.cancelled_at_ms !== null || value.purged_at_ms !== null)) ||
    (value.status === "cancelled" &&
      (!isEpoch(value.cancelled_at_ms) ||
        (value.cancelled_at_ms as number) < (value.requested_at_ms as number) ||
        value.purged_at_ms !== null)) ||
    (value.status === "purged" &&
      (value.cancelled_at_ms !== null ||
        !isEpoch(value.purged_at_ms) ||
        (value.purged_at_ms as number) < (value.requested_at_ms as number)))
  ) {
    return null;
  }
  return {
    id: value.id,
    file_id: value.file_id,
    organization_id: value.organization_id,
    owner_user_id: value.owner_user_id,
    object_key: value.object_key,
    retention_expires_at_ms: value.retention_expires_at_ms,
    file_revision: value.file_revision,
    status: value.status,
    requested_at_ms: value.requested_at_ms,
    purge_at_ms: value.purge_at_ms,
    cancelled_at_ms: isEpoch(value.cancelled_at_ms) ? value.cancelled_at_ms : null,
    purged_at_ms: isEpoch(value.purged_at_ms) ? value.purged_at_ms : null,
    revision: value.revision,
    updated_at_ms: value.updated_at_ms,
  };
}

async function loadFile(database: D1Database, fileId: string): Promise<FileRow> {
  if (!isIdentifier(fileId)) throw new FileLifecycleError("invalid_input");
  try {
    const row = await database
      .prepare(
        `SELECT id, object_key, organization_id, owner_user_id, status, extension,
                content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms,
                object_version, object_etag, size_bytes, sha256, revision,
                created_at_ms, updated_at_ms, deleted_at_ms
         FROM private_files WHERE id = ?`,
      )
      .bind(fileId)
      .first();
    if (row === null) throw new FileLifecycleError("file_not_found");
    const parsed = fileRowFromUnknown(row);
    if (
      parsed === null ||
      parsed.object_key !== objectKeyFor(parsed.organization_id, parsed.owner_user_id, parsed.id)
    ) {
      throw new FileLifecycleError("storage_unavailable");
    }
    return parsed;
  } catch (error) {
    if (error instanceof FileLifecycleError) throw error;
    throw new FileLifecycleError("storage_unavailable");
  }
}

async function loadDeletion(database: D1Database, fileId: string): Promise<DeletionRow | null> {
  try {
    const row = await database
      .prepare(
        `SELECT id, file_id, organization_id, owner_user_id, object_key,
                retention_expires_at_ms, file_revision, status, requested_at_ms, purge_at_ms,
                cancelled_at_ms, purged_at_ms, revision, updated_at_ms
         FROM private_file_deletion_receipts WHERE file_id = ?`,
      )
      .bind(fileId)
      .first();
    if (row === null) return null;
    const parsed = deletionRowFromUnknown(row);
    if (
      parsed === null ||
      parsed.object_key !== objectKeyFor(parsed.organization_id, parsed.owner_user_id, parsed.file_id)
    ) {
      throw new FileLifecycleError("storage_unavailable");
    }
    return parsed;
  } catch (error) {
    if (error instanceof FileLifecycleError) throw error;
    throw new FileLifecycleError("storage_unavailable");
  }
}

async function authorizeActor(
  database: D1Database,
  request: FileDeletionRequest,
): Promise<AuthorizationSnapshot> {
  let row: AuthRow | null;
  try {
    row = await database
      .prepare(
        `SELECT user.email_verified,
                session.expires_at AS session_expires_at,
                session.created_at AS session_created_at,
                session.updated_at AS session_updated_at,
                user_state.status AS user_status,
                user_state.version AS user_state_version,
                organization_state.status AS organization_status,
                organization_state.version AS organization_state_version,
                member.id AS membership_id,
                member.user_id AS membership_user_id,
                member.organization_id AS membership_organization_id,
                member.role AS membership_role,
                membership_state.status AS membership_status,
                membership_state.version AS membership_state_version
         FROM session
         JOIN user ON user.id = session.user_id
         LEFT JOIN user_account_states AS user_state ON user_state.user_id = user.id
         JOIN organization ON organization.id = ?
         LEFT JOIN organization_states AS organization_state
           ON organization_state.organization_id = organization.id
         LEFT JOIN member
           ON member.organization_id = organization.id AND member.user_id = user.id
         LEFT JOIN membership_states AS membership_state
           ON membership_state.member_id = member.id
          AND membership_state.organization_id = member.organization_id
          AND membership_state.user_id = member.user_id
         WHERE session.id = ? AND session.user_id = ?`,
      )
      .bind(request.organizationId, request.sessionId, request.actorUserId)
      .first<AuthRow>();
  } catch {
    throw new FileLifecycleError("storage_unavailable");
  }
  if (row === null) throw new FileLifecycleError("access_denied");
  if (
    row.email_verified !== 1 ||
    row.user_status !== "active" ||
    row.organization_status !== "active" ||
    !isEpoch(row.user_state_version) ||
    row.user_state_version < 1 ||
    !isEpoch(row.organization_state_version) ||
    row.organization_state_version < 1 ||
    !isIdentifier(row.membership_id) ||
    row.membership_user_id !== request.actorUserId ||
    row.membership_organization_id !== request.organizationId ||
    row.membership_status !== "active" ||
    !isEpoch(row.membership_state_version) ||
    row.membership_state_version < 1 ||
    (row.membership_role !== "owner" && row.membership_role !== "admin" && row.membership_role !== "member") ||
    !isEpoch(row.session_expires_at) ||
    !isEpoch(row.session_created_at) ||
    !isEpoch(row.session_updated_at) ||
    row.session_expires_at <= request.nowEpochMs ||
    row.session_created_at <= request.nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= request.nowEpochMs - SESSION_IDLE_MS
  ) {
    throw new FileLifecycleError("access_denied");
  }
  const context: AuthorizationContext = {
    nowEpochMs: request.nowEpochMs,
    identity: {
      userId: request.actorUserId,
      emailVerified: true,
      status: "active",
    },
    session: {
      userId: request.actorUserId,
      status: "active",
      expiresAtEpochMs: row.session_expires_at,
    },
    organization: {
      organizationId: request.organizationId,
      status: "active",
    },
    membership: {
      userId: request.actorUserId,
      organizationId: request.organizationId,
      role: row.membership_role as "owner" | "admin" | "member",
      status: "active",
    },
  };
  const decision = authorizeTenantAccess(context, {
    action: "read_private_content",
    target: {
      organizationId: request.organizationId,
      ownerUserId: request.actorUserId,
      state: "active",
      kind: "private_content",
    },
  });
  if (!decision.allowed) throw new FileLifecycleError("access_denied");
  return Object.freeze({
    sessionId: request.sessionId,
    actorUserId: request.actorUserId,
    organizationId: request.organizationId,
    nowEpochMs: request.nowEpochMs,
    sessionExpiresAt: row.session_expires_at,
    sessionCreatedAt: row.session_created_at,
    sessionUpdatedAt: row.session_updated_at,
    userStateVersion: row.user_state_version,
    organizationStateVersion: row.organization_state_version,
    memberId: row.membership_id,
    membershipStateVersion: row.membership_state_version,
  });
}

function guardAssertion(database: D1Database, guardId: string): D1PreparedStatement {
  return database
    .prepare(
      `UPDATE private_file_lifecycle_guards
       SET assertion = CASE WHEN assertion = 1 AND changes() = 1 THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .bind(guardId);
}

function authorizationGuardAssertion(
  database: D1Database,
  guardId: string,
  snapshot: AuthorizationSnapshot,
): D1PreparedStatement {
  return database
    .prepare(
      `UPDATE private_file_lifecycle_guards
       SET assertion = CASE WHEN assertion = 1 AND changes() = 1 AND EXISTS (
         SELECT 1
         FROM session
         JOIN user ON user.id = session.user_id
         JOIN user_account_states AS user_state ON user_state.user_id = user.id
         JOIN organization_states AS organization_state
           ON organization_state.organization_id = ?10
         JOIN member ON member.id = ?12
         JOIN membership_states AS membership_state
           ON membership_state.member_id = member.id
         WHERE session.id = ?1
           AND session.user_id = ?2
           AND session.expires_at = ?3
           AND session.created_at = ?4
           AND session.updated_at = ?5
           AND session.expires_at > ?6
           AND session.created_at > ?7
           AND session.updated_at > ?8
           AND user.email_verified = 1
           AND user_state.status = 'active'
           AND typeof(user_state.version) = 'integer'
           AND user_state.version = ?9
           AND organization_state.status = 'active'
           AND typeof(organization_state.version) = 'integer'
           AND organization_state.version = ?11
           AND member.organization_id = ?10
           AND member.user_id = ?2
           AND member.role IN ('owner', 'admin', 'member')
           AND membership_state.organization_id = member.organization_id
           AND membership_state.user_id = member.user_id
           AND membership_state.status = 'active'
           AND typeof(membership_state.version) = 'integer'
           AND membership_state.version = ?13
           AND (SELECT COUNT(*)
                  FROM member AS duplicate_member
                 WHERE duplicate_member.organization_id = ?10
                   AND duplicate_member.user_id = ?2) = 1
           AND (SELECT COUNT(*)
                  FROM membership_states AS duplicate_state
                 WHERE duplicate_state.member_id = member.id) = 1
       ) THEN 1 ELSE 0 END
       WHERE id = ?14`,
    )
    .bind(
      snapshot.sessionId,
      snapshot.actorUserId,
      snapshot.sessionExpiresAt,
      snapshot.sessionCreatedAt,
      snapshot.sessionUpdatedAt,
      snapshot.nowEpochMs,
      snapshot.nowEpochMs - SESSION_ABSOLUTE_MS,
      snapshot.nowEpochMs - SESSION_IDLE_MS,
      snapshot.userStateVersion,
      snapshot.organizationId,
      snapshot.organizationStateVersion,
      snapshot.memberId,
      snapshot.membershipStateVersion,
      guardId,
    );
}

function lifecycleReceipt(row: DeletionRow, replayed: boolean): FileDeletionReceipt {
  return Object.freeze({
    deletionId: row.id,
    fileId: row.file_id,
    organizationId: row.organization_id,
    ownerUserId: row.owner_user_id,
    fileRevision: row.file_revision,
    revision: row.revision,
    status: row.status,
    requestedAtMs: row.requested_at_ms,
    purgeAtMs: row.purge_at_ms,
    cancelledAtMs: row.cancelled_at_ms,
    purgedAtMs: row.purged_at_ms,
    replayed,
  });
}

function purgeCursorFromRow(value: unknown): FilePurgeCursor {
  if (
    !isRecord(value) ||
    !isEpoch(value.purge_at_ms) ||
    !isIdentifier(value.id)
  ) {
    throw new FileLifecycleError("storage_unavailable");
  }
  return Object.freeze({
    purgeAtMs: value.purge_at_ms as number,
    deletionId: value.id as string,
  });
}

async function findPurgeCandidates(
  database: D1Database,
  nowEpochMs: number,
  limit: number,
  cursor: FilePurgeCursor | null,
): Promise<unknown[]> {
  const staleBefore = Math.max(0, nowEpochMs - FILE_PURGE_CLAIM_LEASE_MS);
  const cursorPredicate = cursor === null
    ? ""
    : " AND (purge_at_ms > ? OR (purge_at_ms = ? AND id > ?))";
  const values: unknown[] = [nowEpochMs, staleBefore];
  if (cursor !== null) values.push(cursor.purgeAtMs, cursor.purgeAtMs, cursor.deletionId);
  values.push(limit);
  let result: D1Result<unknown>;
  try {
    result = await database
      .prepare(
        `SELECT id, file_id, organization_id, owner_user_id, object_key,
                retention_expires_at_ms, file_revision, status, requested_at_ms, purge_at_ms,
                cancelled_at_ms, purged_at_ms, revision, updated_at_ms
         FROM private_file_deletion_receipts
         WHERE ((status IN ('requested', 'purge_failed') AND purge_at_ms <= ?)
             OR (status = 'purging' AND updated_at_ms <= ?))${cursorPredicate}
         ORDER BY purge_at_ms ASC, id ASC
         LIMIT ?`,
      )
      .bind(...values)
      .all();
  } catch {
    throw new FileLifecycleError("storage_unavailable");
  }
  if (!Array.isArray(result.results)) throw new FileLifecycleError("storage_unavailable");
  return result.results;
}

async function claimPurge(
  database: D1Database,
  row: DeletionRow,
  nowEpochMs: number,
): Promise<boolean> {
  const staleBefore = Math.max(0, nowEpochMs - FILE_PURGE_CLAIM_LEASE_MS);
  try {
    const result = await database
      .prepare(
        `UPDATE private_file_deletion_receipts
         SET status = 'purging', revision = revision + 1, updated_at_ms = ?
         WHERE id = ? AND revision = ?
           AND ((status IN ('requested', 'purge_failed') AND purge_at_ms <= ?)
             OR (status = 'purging' AND updated_at_ms <= ?))`,
      )
      .bind(nowEpochMs, row.id, row.revision, nowEpochMs, staleBefore)
      .run();
    return result.meta?.changes === 1;
  } catch {
    throw new FileLifecycleError("storage_unavailable");
  }
}

async function markPurgeFailed(
  database: D1Database,
  row: DeletionRow,
  claimRevision: number,
  nowEpochMs: number,
): Promise<void> {
  try {
    await database
      .prepare(
        `UPDATE private_file_deletion_receipts
         SET status = 'purge_failed', revision = revision + 1, updated_at_ms = ?
         WHERE id = ? AND status = 'purging' AND revision = ?`,
      )
      .bind(nowEpochMs, row.id, claimRevision)
      .run();
  } catch {
    // Leave the row in purging. The stale-claim lease makes a later sweep
    // retry it without claiming that R2 and D1 were atomic.
  }
}

async function finalizePurge(
  database: D1Database,
  row: DeletionRow,
  claimRevision: number,
  nowEpochMs: number,
): Promise<boolean> {
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      database
        .prepare(
          `INSERT INTO private_file_lifecycle_guards
             (id, file_id, deletion_receipt_id, operation, assertion)
           VALUES (?, ?, ?, 'purge', 1)`,
        )
        .bind(guardId, row.file_id, row.id),
      database
        .prepare(
          `DELETE FROM private_files
           WHERE id = ? AND status = 'deleted' AND revision = ?`,
        )
        .bind(row.file_id, row.file_revision),
      database
        .prepare(
          `UPDATE private_file_lifecycle_guards
           SET assertion = CASE WHEN assertion = 1
             AND NOT EXISTS (SELECT 1 FROM private_files WHERE id = ?)
             THEN 1 ELSE 0 END
           WHERE id = ?`,
        )
        .bind(row.file_id, guardId),
      database
        .prepare(
          `UPDATE private_file_deletion_receipts
           SET status = 'purged', purged_at_ms = ?, revision = revision + 1,
               updated_at_ms = ?
           WHERE id = ? AND status = 'purging' AND revision = ?`,
        )
        .bind(nowEpochMs, nowEpochMs, row.id, claimRevision),
      guardAssertion(database, guardId),
      database.prepare("DELETE FROM private_file_lifecycle_guards WHERE id = ?").bind(guardId),
    ]);
    return true;
  } catch {
    const current = await loadDeletion(database, row.file_id);
    return current?.status === "purged";
  }
}

async function findExistingDeletion(
  database: D1Database,
  file: FileRow,
): Promise<DeletionRow | null> {
  const deletion = await loadDeletion(database, file.id);
  if (deletion === null) return null;
  if (
    deletion.organization_id !== file.organization_id ||
    deletion.owner_user_id !== file.owner_user_id ||
    deletion.object_key !== file.object_key ||
    deletion.retention_expires_at_ms !== file.retention_expires_at_ms
  ) {
    throw new FileLifecycleError("storage_unavailable");
  }
  return deletion;
}

export function createFileLifecycleService(
  dependencies: FileLifecycleDependencies,
  options: FileLifecycleOptions = {},
): FileLifecycleService {
  const clock = options.now ?? (() => Date.now());
  const { database, bucket } = dependencies;
  return Object.freeze({
    async requestDeletion(request: FileDeletionRequest): Promise<FileDeletionReceipt> {
      assertDeletionRequest(request);
      const authorization = await authorizeActor(database, request);
      const file = await loadFile(database, request.fileId);
      if (
        file.organization_id !== request.organizationId ||
        file.owner_user_id !== request.actorUserId
      ) {
        throw new FileLifecycleError("access_denied");
      }
      const existing = await findExistingDeletion(database, file);
      if (existing !== null) {
        if (existing.status === "purged") throw new FileLifecycleError("operation_conflict");
        if (existing.status === "requested" || existing.status === "purging" || existing.status === "purge_failed") {
          if (file.status !== "deleted") throw new FileLifecycleError("storage_unavailable");
          await authorizeActor(database, request);
          return lifecycleReceipt(existing, true);
        }
        if (existing.status !== "cancelled") throw new FileLifecycleError("storage_unavailable");
        if (file.status !== "ready") throw new FileLifecycleError("storage_unavailable");
      } else if (file.status !== "ready") {
        if (file.status === "deleted") throw new FileLifecycleError("storage_unavailable");
        throw new FileLifecycleError("file_not_ready");
      }
      if (request.nowEpochMs >= file.retention_expires_at_ms) {
        throw new FileLifecycleError("retention_expired");
      }
      const purgeAtMs = Math.min(
        request.nowEpochMs + USER_FILE_DELETION_GRACE_MS,
        file.retention_expires_at_ms,
      );
      if (!isEpoch(purgeAtMs) || purgeAtMs <= request.nowEpochMs) {
        throw new FileLifecycleError("retention_expired");
      }
      const deletionId = existing?.id ?? crypto.randomUUID();
      const guardId = crypto.randomUUID();
      try {
        const statements: D1PreparedStatement[] = [];
        if (existing === null) {
          statements.push(
            database
              .prepare(
                `INSERT INTO private_file_deletion_receipts
                 (id, file_id, organization_id, owner_user_id, object_key,
                  retention_expires_at_ms, file_revision, status, requested_at_ms, purge_at_ms,
                  cancelled_at_ms, purged_at_ms, revision, updated_at_ms)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, NULL, NULL, 1, ?)`,
              )
              .bind(
                deletionId,
                file.id,
                file.organization_id,
                file.owner_user_id,
                file.object_key,
                file.retention_expires_at_ms,
                file.revision + 1,
                request.nowEpochMs,
                purgeAtMs,
                request.nowEpochMs,
              ),
          );
        }
        statements.push(
          database
            .prepare(
              `INSERT INTO private_file_lifecycle_guards
                 (id, file_id, deletion_receipt_id, operation, assertion)
               VALUES (?, ?, ?, 'delete', 1)`,
            )
            .bind(guardId, file.id, deletionId),
        );
        if (existing !== null) {
          statements.push(
            database
              .prepare(
                `UPDATE private_file_deletion_receipts
                 SET status = 'requested', requested_at_ms = ?, purge_at_ms = ?,
                     file_revision = ?,
                     cancelled_at_ms = NULL, purged_at_ms = NULL,
                     revision = revision + 1, updated_at_ms = ?
                 WHERE id = ? AND file_id = ? AND status = 'cancelled'
                   AND revision = ?`,
              )
              .bind(
                request.nowEpochMs,
                purgeAtMs,
                file.revision + 1,
                request.nowEpochMs,
                deletionId,
                file.id,
                existing.revision,
              ),
          );
          statements.push(authorizationGuardAssertion(database, guardId, authorization));
        }
        statements.push(
          database
            .prepare(
              `UPDATE private_files
               SET status = 'deleted', deleted_at_ms = ?, revision = revision + 1,
                   updated_at_ms = ?
               WHERE id = ? AND organization_id = ? AND owner_user_id = ?
                 AND status = 'ready' AND revision = ?
                 AND retention_expires_at_ms > ?`,
            )
            .bind(
              request.nowEpochMs,
              request.nowEpochMs,
              file.id,
              file.organization_id,
              file.owner_user_id,
              file.revision,
              request.nowEpochMs,
            ),
        );
        statements.push(authorizationGuardAssertion(database, guardId, authorization));
        statements.push(
          database.prepare("DELETE FROM private_file_lifecycle_guards WHERE id = ?").bind(guardId),
        );
        await database.batch(statements);
      } catch {
        const afterFile = await loadFile(database, file.id).catch(() => null);
        const afterDeletion = await loadDeletion(database, file.id);
        if (
          afterFile?.status === "deleted" &&
          afterDeletion !== null &&
          (afterDeletion.status === "requested" || afterDeletion.status === "purging" || afterDeletion.status === "purge_failed")
        ) {
          await authorizeActor(database, request);
          return lifecycleReceipt(afterDeletion, true);
        }
        if (afterDeletion?.status === "purged") throw new FileLifecycleError("operation_conflict");
        throw new FileLifecycleError("operation_conflict");
      }
      const result = await loadDeletion(database, file.id);
      if (result === null || result.status !== "requested") {
        throw new FileLifecycleError("storage_unavailable");
      }
      await authorizeActor(database, request);
      return lifecycleReceipt(result, false);
    },

    async cancelDeletion(request: FileDeletionCancelRequest): Promise<FileDeletionReceipt> {
      assertCancellationRequest(request);
      const authorization = await authorizeActor(database, request);
      const file = await loadFile(database, request.fileId);
      if (
        file.organization_id !== request.organizationId ||
        file.owner_user_id !== request.actorUserId
      ) {
        throw new FileLifecycleError("access_denied");
      }
      const deletion = await findExistingDeletion(database, file);
      if (deletion === null) throw new FileLifecycleError("deletion_not_found");
      if (
        deletion.id !== request.deletionId ||
        deletion.file_revision !== request.deletionRevision
      ) {
        throw new FileLifecycleError("operation_conflict");
      }
      if (deletion.status === "cancelled" && file.status === "ready") {
        if (request.nowEpochMs >= file.retention_expires_at_ms) {
          throw new FileLifecycleError("retention_expired");
        }
        await authorizeActor(database, request);
        return lifecycleReceipt(deletion, true);
      }
      if (deletion.status !== "requested") throw new FileLifecycleError("operation_conflict");
      if (request.nowEpochMs >= deletion.purge_at_ms) {
        throw new FileLifecycleError("deletion_expired");
      }
      if (file.status !== "deleted") throw new FileLifecycleError("storage_unavailable");
      const guardId = crypto.randomUUID();
      try {
        await database.batch([
          database
            .prepare(
              `INSERT INTO private_file_lifecycle_guards
                 (id, file_id, deletion_receipt_id, operation, assertion)
               VALUES (?, ?, ?, 'cancel', 1)`,
            )
            .bind(guardId, file.id, deletion.id),
          database
            .prepare(
              `UPDATE private_files
               SET status = 'ready', deleted_at_ms = NULL, revision = revision + 1,
                   updated_at_ms = ?
               WHERE id = ? AND organization_id = ? AND owner_user_id = ?
                 AND status = 'deleted' AND revision = ? AND deleted_at_ms IS NOT NULL
                 AND retention_expires_at_ms = ? AND retention_expires_at_ms > ?`,
            )
            .bind(
              request.nowEpochMs,
              file.id,
              file.organization_id,
              file.owner_user_id,
              file.revision,
              file.retention_expires_at_ms,
              request.nowEpochMs,
            ),
          authorizationGuardAssertion(database, guardId, authorization),
          database
            .prepare(
              `UPDATE private_file_deletion_receipts
               SET status = 'cancelled', cancelled_at_ms = ?, revision = revision + 1,
                   updated_at_ms = ?
               WHERE id = ? AND file_id = ? AND status = 'requested'
                 AND revision = ? AND file_revision = ? AND purge_at_ms > ?
                 AND retention_expires_at_ms = ?`,
            )
            .bind(
              request.nowEpochMs,
              request.nowEpochMs,
              deletion.id,
              file.id,
              deletion.revision,
              deletion.file_revision,
              request.nowEpochMs,
              file.retention_expires_at_ms,
            ),
          authorizationGuardAssertion(database, guardId, authorization),
          database.prepare("DELETE FROM private_file_lifecycle_guards WHERE id = ?").bind(guardId),
        ]);
      } catch {
        const afterFile = await loadFile(database, file.id).catch(() => null);
        const afterDeletion = await loadDeletion(database, file.id);
        if (
          afterFile?.status === "ready" &&
          afterDeletion?.status === "cancelled" &&
          afterDeletion.id === request.deletionId &&
          afterDeletion.file_revision === request.deletionRevision &&
          afterFile.revision === request.deletionRevision + 1
        ) {
          await authorizeActor(database, request);
          return lifecycleReceipt(afterDeletion, true);
        }
        if (afterDeletion?.status === "purging" || afterDeletion?.status === "purged") {
          throw new FileLifecycleError("operation_conflict");
        }
        if (afterDeletion?.status === "requested" && request.nowEpochMs >= afterDeletion.purge_at_ms) {
          throw new FileLifecycleError("deletion_expired");
        }
        throw new FileLifecycleError("operation_conflict");
      }
      const result = await loadDeletion(database, file.id);
      if (result === null || result.status !== "cancelled") {
        throw new FileLifecycleError("storage_unavailable");
      }
      await authorizeActor(database, request);
      return lifecycleReceipt(result, false);
    },

    async purge(request: FilePurgeRunRequest = {}): Promise<FilePurgeRunResult> {
      const { nowEpochMs, limit, cursor } = assertPurgeRequest(request, clock);
      const rawRows = await findPurgeCandidates(database, nowEpochMs, limit, cursor);
      let claimed = 0;
      let purged = 0;
      let failed = 0;
      let skipped = 0;
      for (const rawRow of rawRows) {
        const row = deletionRowFromUnknown(rawRow);
        if (
          row === null ||
          row.object_key !== objectKeyFor(row.organization_id, row.owner_user_id, row.file_id) ||
          row.purge_at_ms > nowEpochMs
        ) {
          skipped += 1;
          continue;
        }
        let won: boolean;
        try {
          won = await claimPurge(database, row, nowEpochMs);
        } catch {
          throw new FileLifecycleError("storage_unavailable");
        }
        if (!won) {
          skipped += 1;
          continue;
        }
        claimed += 1;
        const claimRevision = row.revision + 1;
        try {
          await bucket.delete(row.object_key);
        } catch {
          await markPurgeFailed(database, row, claimRevision, nowEpochMs);
          failed += 1;
          continue;
        }
        if (await finalizePurge(database, row, claimRevision, nowEpochMs)) {
          purged += 1;
        } else {
          failed += 1;
        }
      }
      return Object.freeze({
        scanned: rawRows.length,
        claimed,
        purged,
        failed,
        skipped,
        nextCursor: rawRows.length === limit
          ? purgeCursorFromRow(rawRows[rawRows.length - 1])
          : null,
      });
    },
  });
}
