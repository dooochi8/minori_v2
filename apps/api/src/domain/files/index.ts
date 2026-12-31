import { MAX_PNG_BYTES, MAX_PNG_DECODED_BYTES, crc32 } from "@minori/contracts";

import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import {
  authorizeTenantAccess,
  type AuthorizationContext,
} from "../tenancy/policy.js";

export {
  createFileLifecycleService,
  FileLifecycleError,
  FILE_PURGE_CLAIM_LEASE_MS,
  MAX_FILE_PURGE_BATCH,
  USER_FILE_DELETION_GRACE_MS,
} from "./lifecycle.js";
export type {
  FileDeletionCancelRequest,
  FileDeletionReceipt,
  FileDeletionRequest,
  FileLifecycleErrorCode,
  FileLifecycleOptions,
  FileLifecycleService,
  FilePurgeCursor,
  FilePurgeRunRequest,
  FilePurgeRunResult,
} from "./lifecycle.js";

export {
  createD1FileInitializeIdempotency,
  FileInitializeIdempotencyError,
} from "./idempotency.js";
export type {
  D1FileInitializeIdempotencyOptions,
  D1FileInitializeIdempotencyPort,
  FileInitializeIdempotencyReconcileInput,
  FileInitializeIdempotencyReconciliation,
} from "./idempotency.js";

const MAX_UPLOAD_WINDOW_MS = 15 * 60 * 1_000;
export const USER_UPLOAD_RETENTION_MS = 30 * 24 * 60 * 60 * 1_000;
const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
const textDecoder = new TextDecoder("ascii", { fatal: true });

export type FileStorageErrorCode =
  | "invalid_input"
  | "access_denied"
  | "file_not_found"
  | "upload_expired"
  | "retention_expired"
  | "upload_incomplete"
  | "file_rejected"
  | "file_not_ready"
  | "object_changed"
  | "operation_conflict"
  | "storage_unavailable"
  | "presigned_upload_unavailable";

export type FileStorageErrorOutcome = "known" | "unknown";

export class FileStorageError extends Error {
  constructor(
    readonly code: FileStorageErrorCode,
    readonly outcome: FileStorageErrorOutcome = "known",
  ) {
    super(code);
    this.name = "FileStorageError";
  }
}

export interface PresignedUploadRequest {
  readonly objectKey: string;
  readonly contentType: "image/png";
  readonly maxBytes: number;
  readonly expiresAtMs: number;
}

export interface PresignedUploadGrant extends PresignedUploadRequest {
  readonly method: "PUT";
  readonly url: string;
}

export interface PresignedUploadIssuer {
  issue(request: PresignedUploadRequest): Promise<PresignedUploadGrant>;
}

export async function issueBoundPresignedUpload(
  issuer: PresignedUploadIssuer,
  request: PresignedUploadRequest,
  allowedOrigin: string,
): Promise<PresignedUploadGrant> {
  let expectedOrigin: URL;
  let grant: PresignedUploadGrant;
  try {
    if (
      !validIdentifier(request.objectKey) ||
      !request.objectKey.startsWith("private/") ||
      !request.objectKey.endsWith(".png") ||
      request.contentType !== "image/png" ||
      !Number.isSafeInteger(request.maxBytes) ||
      request.maxBytes <= 0 ||
      request.maxBytes > MAX_PNG_BYTES ||
      !validEpoch(request.expiresAtMs)
    ) {
      throw new FileStorageError("presigned_upload_unavailable");
    }
    expectedOrigin = new URL(allowedOrigin);
    grant = await issuer.issue(Object.freeze({ ...request }));
    const issuedUrl = new URL(grant.url);
    if (
      expectedOrigin.protocol !== "https:" ||
      expectedOrigin.pathname !== "/" ||
      expectedOrigin.search !== "" ||
      expectedOrigin.hash !== "" ||
      expectedOrigin.username !== "" ||
      expectedOrigin.password !== "" ||
      issuedUrl.protocol !== "https:" ||
      issuedUrl.origin !== expectedOrigin.origin ||
      issuedUrl.username !== "" ||
      issuedUrl.password !== "" ||
      issuedUrl.hash !== "" ||
      grant.method !== "PUT" ||
      grant.objectKey !== request.objectKey ||
      grant.contentType !== request.contentType ||
      grant.maxBytes !== request.maxBytes ||
      grant.expiresAtMs !== request.expiresAtMs
    ) {
      throw new FileStorageError("presigned_upload_unavailable");
    }
  } catch (error) {
    if (error instanceof FileStorageError) throw error;
    throw new FileStorageError("presigned_upload_unavailable");
  }
  return Object.freeze({ ...grant });
}

export const unconnectedPresignedUploadIssuer: PresignedUploadIssuer = Object.freeze({
  async issue(): Promise<PresignedUploadGrant> {
    throw new FileStorageError("presigned_upload_unavailable");
  },
});

interface SessionActorRequest {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly nowEpochMs: number;
}

interface ActorRequest extends SessionActorRequest {
  readonly organizationId: string;
}

export interface InitializeFileRequest extends ActorRequest {
  /** Trusted server reservation used to recover a durable idempotency claim. */
  readonly fileId?: string;
  readonly extension: string;
  readonly contentType: string;
  readonly maxBytes: number;
  readonly uploadExpiresAtMs: number;
}

export interface FileOperationRequest extends SessionActorRequest {
  readonly fileId: string;
  /** Complete/get derive the organization from the persisted file metadata. */
  readonly organizationId?: string;
}

export interface InitializedFile {
  readonly fileId: string;
  readonly objectKey: string;
  readonly upload: PresignedUploadRequest;
}

export interface RetrievedFile {
  readonly fileId: string;
  readonly contentType: "image/png";
  readonly bytes: Uint8Array;
  readonly sha256: string;
}

export interface PendingFileAssertion {
  readonly fileId: string;
  readonly organizationId: string;
  readonly ownerUserId: string;
  readonly uploadExpiresAtMs: number;
  readonly retentionExpiresAtMs: number;
}

export interface FileStorageService {
  initialize(request: InitializeFileRequest): Promise<InitializedFile>;
  /** Recheck an initialization replay without reading R2 or changing state. */
  assertPending(request: FileOperationRequest): Promise<PendingFileAssertion>;
  complete(request: FileOperationRequest): Promise<{ readonly replayed: boolean }>;
  get(request: FileOperationRequest): Promise<RetrievedFile>;
}

interface AuthRow {
  readonly email_verified: number;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly user_status: string | null;
  readonly organization_status: string | null;
  readonly membership_user_id: string | null;
  readonly membership_organization_id: string | null;
  readonly membership_role: string | null;
  readonly membership_status: string | null;
}

interface FileRow {
  readonly id: string;
  readonly object_key: string;
  readonly organization_id: string;
  readonly owner_user_id: string;
  readonly status: "pending" | "ready" | "rejected" | "deleted";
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
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function objectKeyFor(organizationId: string, ownerUserId: string, fileId: string): string {
  return `private/${encodeURIComponent(organizationId)}/${encodeURIComponent(ownerUserId)}/${fileId}.png`;
}

function validEpoch(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function assertSessionActorRequest(request: SessionActorRequest): void {
  if (
    typeof request !== "object" ||
    request === null ||
    !validIdentifier(request.sessionId) ||
    !validIdentifier(request.actorUserId) ||
    !validEpoch(request.nowEpochMs)
  ) {
    throw new FileStorageError("invalid_input");
  }
}

function assertActorRequest(request: ActorRequest): void {
  assertSessionActorRequest(request);
  if (!validIdentifier(request.organizationId)) {
    throw new FileStorageError("invalid_input");
  }
}

async function authorize(
  database: D1Database,
  request: ActorRequest,
  target?: Pick<FileRow, "organization_id" | "owner_user_id" | "status">,
): Promise<void> {
  assertActorRequest(request);
  let rows: AuthRow[];
  try {
    const result = await database
      .prepare(
        `SELECT user.email_verified,
                session.expires_at AS session_expires_at,
                session.created_at AS session_created_at,
                session.updated_at AS session_updated_at,
                user_state.status AS user_status,
                organization_state.status AS organization_status,
                member.user_id AS membership_user_id,
                member.organization_id AS membership_organization_id,
                member.role AS membership_role,
                membership_state.status AS membership_status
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
      .all<AuthRow>();
    rows = result.results;
  } catch {
    throw new FileStorageError("storage_unavailable");
  }
  if (rows.length !== 1) throw new FileStorageError("access_denied");
  const row = rows[0];
  if (
    row === undefined ||
    (row.user_status !== "active" &&
      row.user_status !== "suspended" &&
      row.user_status !== "deleted") ||
    (row.organization_status !== "active" &&
      row.organization_status !== "suspended" &&
      row.organization_status !== "deleted") ||
    (row.membership_role !== "owner" &&
      row.membership_role !== "admin" &&
      row.membership_role !== "member") ||
    (row.membership_status !== "active" &&
      row.membership_status !== "left" &&
      row.membership_status !== "suspended") ||
    !validEpoch(row.session_expires_at) ||
    !validEpoch(row.session_created_at) ||
    !validEpoch(row.session_updated_at) ||
    row.session_created_at <= request.nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= request.nowEpochMs - SESSION_IDLE_MS
  ) {
    throw new FileStorageError("access_denied");
  }

  const context: AuthorizationContext = {
    nowEpochMs: request.nowEpochMs,
    identity: {
      userId: request.actorUserId,
      emailVerified: row.email_verified === 1,
      status: row.user_status,
    },
    session: {
      userId: request.actorUserId,
      status: "active",
      expiresAtEpochMs: row.session_expires_at,
    },
    organization: {
      organizationId: request.organizationId,
      status: row.organization_status,
    },
    membership: {
      userId: row.membership_user_id ?? "",
      organizationId: row.membership_organization_id ?? "",
      role: row.membership_role,
      status: row.membership_status,
    },
  };
  const decision = authorizeTenantAccess(context, {
    action: target === undefined ? "use_ai" : "read_private_content",
    target:
      target === undefined
        ? {
            organizationId: request.organizationId,
            state: "active",
            kind: "organization",
          }
        : {
            organizationId: target.organization_id,
            ownerUserId: target.owner_user_id,
            state: "active",
            kind: "private_content",
          },
  });
  if (!decision.allowed) throw new FileStorageError("access_denied");
}

async function loadFile(database: D1Database, fileId: string): Promise<FileRow> {
  if (!validIdentifier(fileId)) throw new FileStorageError("invalid_input");
  try {
    const row = await database
      .prepare(
        `SELECT id, object_key, organization_id, owner_user_id, status, extension,
                content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms, object_version,
                object_etag, size_bytes, sha256, revision, created_at_ms
         FROM private_files WHERE id = ?`,
      )
      .bind(fileId)
      .first<FileRow>();
    if (row === null) throw new FileStorageError("file_not_found");
    const validStatus =
      row.status === "pending" ||
      row.status === "ready" ||
      row.status === "rejected" ||
      row.status === "deleted";
    const canonicalKey = objectKeyFor(row.organization_id, row.owner_user_id, row.id);
    const verifiedFieldsValid =
      row.status === "ready" || row.status === "deleted"
        ? validIdentifier(row.object_version) &&
          validIdentifier(row.object_etag) &&
          Number.isSafeInteger(row.size_bytes) &&
          (row.size_bytes as number) > 0 &&
          (row.size_bytes as number) <= row.max_bytes &&
          typeof row.sha256 === "string" &&
          /^[0-9a-f]{64}$/u.test(row.sha256)
        : row.object_version === null &&
          row.object_etag === null &&
          row.size_bytes === null &&
          row.sha256 === null;
    if (
      !validIdentifier(row.id) ||
      !validIdentifier(row.organization_id) ||
      !validIdentifier(row.owner_user_id) ||
      row.object_key !== canonicalKey ||
      !validStatus ||
      row.extension !== "png" ||
      row.content_type !== "image/png" ||
      !Number.isSafeInteger(row.max_bytes) ||
      row.max_bytes <= 0 ||
      row.max_bytes > MAX_PNG_BYTES ||
      !validEpoch(row.upload_expires_at_ms) ||
      !validEpoch(row.retention_expires_at_ms) ||
      !validEpoch(row.created_at_ms) ||
      row.retention_expires_at_ms <= row.created_at_ms ||
      !Number.isSafeInteger(row.revision) ||
      row.revision < 1 ||
      !verifiedFieldsValid
    ) {
      throw new FileStorageError("storage_unavailable");
    }
    return row;
  } catch (error) {
    if (error instanceof FileStorageError) throw error;
    throw new FileStorageError("storage_unavailable");
  }
}

async function assertNoDeletionReceipt(database: D1Database, fileId: string): Promise<void> {
  try {
    const receipt = await database
      .prepare(
        "SELECT status FROM private_file_deletion_receipts WHERE file_id = ?",
      )
      .bind(fileId)
      .first<{ readonly status: string }>();
    if (receipt !== null) throw new FileStorageError("storage_unavailable");
  } catch (error) {
    if (error instanceof FileStorageError) throw error;
    throw new FileStorageError("storage_unavailable");
  }
}

async function loadAuthorizedFile(
  database: D1Database,
  request: FileOperationRequest,
): Promise<FileRow> {
  assertSessionActorRequest(request);
  if (
    request.organizationId !== undefined &&
    !validIdentifier(request.organizationId)
  ) {
    throw new FileStorageError("invalid_input");
  }
  let row: FileRow;
  try {
    row = await loadFile(database, request.fileId);
  } catch (error) {
    if (error instanceof FileStorageError && error.code === "file_not_found") {
      throw new FileStorageError("access_denied");
    }
    throw error;
  }
  if (
    request.organizationId !== undefined &&
    request.organizationId !== row.organization_id
  ) {
    throw new FileStorageError("access_denied");
  }
  const authorizedRequest: ActorRequest = {
    sessionId: request.sessionId,
    actorUserId: request.actorUserId,
    organizationId: row.organization_id,
    nowEpochMs: request.nowEpochMs,
  };
  await authorize(database, authorizedRequest);
  await authorize(database, authorizedRequest, row);
  return row;
}

function byteAt(bytes: Uint8Array, offset: number): number {
  return bytes[offset] ?? Number.NaN;
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    byteAt(bytes, offset) * 0x1000000 +
    byteAt(bytes, offset + 1) * 0x10000 +
    byteAt(bytes, offset + 2) * 0x100 +
    byteAt(bytes, offset + 3)
  );
}

async function readStreamBounded(
  stream: ReadableStream,
  maximumBytes: number,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      const chunk = result.value;
      if (!(chunk instanceof Uint8Array)) throw new FileStorageError("file_rejected");
      total += chunk.byteLength;
      if (!Number.isSafeInteger(total) || total > maximumBytes) {
        throw new FileStorageError("file_rejected");
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

export async function validatePng(bytes: Uint8Array): Promise<void> {
  if (bytes.byteLength < 57) throw new FileStorageError("file_rejected");
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) throw new FileStorageError("file_rejected");
  }
  let offset = PNG_SIGNATURE.length;
  let width = 0;
  let height = 0;
  let sawHeader = false;
  let sawEnd = false;
  const compressedParts: Uint8Array[] = [];
  let compressedSize = 0;
  while (offset < bytes.byteLength) {
    if (offset + 12 > bytes.byteLength) throw new FileStorageError("file_rejected");
    const length = readUint32(bytes, offset);
    if (!Number.isSafeInteger(length) || offset + 12 + length > bytes.byteLength) {
      throw new FileStorageError("file_rejected");
    }
    const typeBytes = bytes.subarray(offset + 4, offset + 8);
    let type: string;
    try {
      type = textDecoder.decode(typeBytes);
    } catch {
      throw new FileStorageError("file_rejected");
    }
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    const expectedCrc = readUint32(bytes, offset + 8 + length);
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== expectedCrc) {
      throw new FileStorageError("file_rejected");
    }
    if (!sawHeader) {
      if (type !== "IHDR" || length !== 13) throw new FileStorageError("file_rejected");
      width = readUint32(data, 0);
      height = readUint32(data, 4);
      if (
        width === 0 ||
        height === 0 ||
        data[8] !== 8 ||
        data[9] !== 6 ||
        data[10] !== 0 ||
        data[11] !== 0 ||
        data[12] !== 0
      ) {
        throw new FileStorageError("file_rejected");
      }
      sawHeader = true;
    } else if (type === "IDAT") {
      compressedSize += data.byteLength;
      if (compressedSize > bytes.byteLength) throw new FileStorageError("file_rejected");
      compressedParts.push(data);
    } else if (type === "IEND") {
      if (length !== 0 || compressedParts.length === 0) {
        throw new FileStorageError("file_rejected");
      }
      sawEnd = true;
      offset += 12;
      break;
    } else {
      throw new FileStorageError("file_rejected");
    }
    offset += 12 + length;
  }
  if (!sawEnd || offset !== bytes.byteLength) throw new FileStorageError("file_rejected");
  const rowBytes = width * 4 + 1;
  const decodedSize = rowBytes * height;
  if (!Number.isSafeInteger(decodedSize) || decodedSize <= 0 || decodedSize > MAX_PNG_DECODED_BYTES) {
    throw new FileStorageError("file_rejected");
  }
  const compressed = new Uint8Array(compressedSize);
  let compressedOffset = 0;
  for (const part of compressedParts) {
    compressed.set(part, compressedOffset);
    compressedOffset += part.byteLength;
  }
  let decoded: Uint8Array;
  try {
    const decompressed = new Blob([compressed])
      .stream()
      .pipeThrough(new DecompressionStream("deflate"));
    decoded = await readStreamBounded(decompressed, decodedSize);
  } catch (error) {
    if (error instanceof FileStorageError) throw error;
    throw new FileStorageError("file_rejected");
  }
  if (decoded.byteLength !== decodedSize) throw new FileStorageError("file_rejected");
  for (let row = 0; row < height; row += 1) {
    if (byteAt(decoded, row * rowBytes) > 4) throw new FileStorageError("file_rejected");
  }
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function hasBody(value: R2ObjectBody | R2Object): value is R2ObjectBody {
  return "body" in value;
}

async function getStableObject(
  bucket: R2Bucket,
  row: FileRow,
  expectedEtag?: string,
): Promise<{ object: R2ObjectBody; bytes: Uint8Array }> {
  let object: R2ObjectBody | R2Object | null;
  try {
    object = await bucket.get(row.object_key, {
      onlyIf: expectedEtag === undefined ? {} : { etagMatches: expectedEtag },
    });
  } catch {
    throw new FileStorageError("storage_unavailable");
  }
  if (object === null) throw new FileStorageError("upload_incomplete");
  if (!hasBody(object)) throw new FileStorageError("object_changed");
  if (
    !Number.isSafeInteger(object.size) ||
    object.size <= 0 ||
    object.size > row.max_bytes
  ) {
    throw new FileStorageError("file_rejected");
  }
  let bytes: Uint8Array;
  try {
    bytes = await readStreamBounded(object.body, row.max_bytes);
  } catch (error) {
    if (error instanceof FileStorageError) throw error;
    throw new FileStorageError("storage_unavailable");
  }
  if (bytes.byteLength !== object.size) throw new FileStorageError("object_changed");
  return { object, bytes };
}

async function rejectPending(
  database: D1Database,
  bucket: R2Bucket,
  row: FileRow,
  nowEpochMs: number,
  code: "upload_expired" | "file_rejected",
): Promise<never> {
  let changed: number;
  try {
    const result = await database
      .prepare(
        `UPDATE private_files
         SET status = 'rejected', revision = revision + 1, updated_at_ms = ?
         WHERE id = ? AND status = 'pending' AND revision = ?`,
      )
      .bind(nowEpochMs, row.id, row.revision)
      .run();
    changed = result.meta.changes;
  } catch {
    throw new FileStorageError("storage_unavailable");
  }
  if (changed !== 1) throw new FileStorageError("operation_conflict");
  try {
    await bucket.delete(row.object_key);
  } catch {
    // The rejected metadata remains fail-closed; orphan cleanup is a separate retryable gate.
  }
  throw new FileStorageError(code);
}

async function readVerifiedReadyObject(
  bucket: R2Bucket,
  row: FileRow,
): Promise<{ object: R2ObjectBody; bytes: Uint8Array }> {
  if (
    row.status !== "ready" ||
    row.object_version === null ||
    row.object_etag === null ||
    row.size_bytes === null ||
    row.sha256 === null
  ) {
    throw new FileStorageError("file_not_ready");
  }
  let stable: { object: R2ObjectBody; bytes: Uint8Array };
  try {
    stable = await getStableObject(bucket, row, row.object_etag);
  } catch (error) {
    if (
      error instanceof FileStorageError &&
      (error.code === "upload_incomplete" || error.code === "file_rejected")
    ) {
      throw new FileStorageError("object_changed");
    }
    throw error;
  }
  if (
    stable.object.version !== row.object_version ||
    stable.object.etag !== row.object_etag ||
    stable.object.size !== row.size_bytes ||
    stable.object.httpMetadata?.contentType !== row.content_type ||
    (await sha256(stable.bytes)) !== row.sha256
  ) {
    throw new FileStorageError("object_changed");
  }
  return stable;
}

export async function readFileAuthorizedElsewhere(
  storage: { readonly database: D1Database; readonly bucket: R2Bucket },
  fileId: string,
  nowEpochMs: number,
): Promise<RetrievedFile> {
  const row = await loadFile(storage.database, fileId);
  if (nowEpochMs >= row.retention_expires_at_ms) throw new FileStorageError("retention_expired");
  const { bytes } = await readVerifiedReadyObject(storage.bucket, row);
  if (row.sha256 === null) throw new FileStorageError("file_not_ready");
  return { fileId: row.id, contentType: "image/png", bytes, sha256: row.sha256 };
}

export function createFileStorageService(dependencies: {
  readonly database: D1Database;
  readonly bucket: R2Bucket;
}): FileStorageService {
  const { database, bucket } = dependencies;
  return Object.freeze({
    async initialize(request: InitializeFileRequest): Promise<InitializedFile> {
      assertActorRequest(request);
      if (
        (request.fileId !== undefined && !validIdentifier(request.fileId)) ||
        request.extension !== "png" ||
        request.contentType !== "image/png" ||
        !Number.isSafeInteger(request.maxBytes) ||
        request.maxBytes <= 0 ||
        request.maxBytes > MAX_PNG_BYTES ||
        !validEpoch(request.uploadExpiresAtMs) ||
        request.uploadExpiresAtMs <= request.nowEpochMs ||
        request.uploadExpiresAtMs > request.nowEpochMs + MAX_UPLOAD_WINDOW_MS
      ) {
        throw new FileStorageError("invalid_input");
      }
      await authorize(database, request);
      const requestedFileId = request.fileId;
      if (requestedFileId !== undefined) {
        let existing: FileRow | null = null;
        try {
          existing = await loadFile(database, requestedFileId);
        } catch (error) {
          if (
            !(error instanceof FileStorageError) ||
            error.code !== "file_not_found"
          ) {
            throw error;
          }
        }
        if (existing !== null) {
          if (
            existing.organization_id !== request.organizationId ||
            existing.owner_user_id !== request.actorUserId ||
            existing.status !== "pending" ||
            existing.max_bytes !== request.maxBytes
          ) {
            throw new FileStorageError("storage_unavailable");
          }
          if (request.nowEpochMs >= existing.retention_expires_at_ms) {
            throw new FileStorageError("retention_expired");
          }
          if (request.nowEpochMs >= existing.upload_expires_at_ms) {
            throw new FileStorageError("upload_expired");
          }
          return Object.freeze({
            fileId: existing.id,
            objectKey: existing.object_key,
            upload: Object.freeze({
              objectKey: existing.object_key,
              contentType: "image/png" as const,
              maxBytes: existing.max_bytes,
              expiresAtMs: existing.upload_expires_at_ms,
            }),
          });
        }
        await assertNoDeletionReceipt(database, requestedFileId);
      }
      const fileId = requestedFileId ?? crypto.randomUUID();
      const retentionExpiresAtMs = request.nowEpochMs + USER_UPLOAD_RETENTION_MS;
      if (!Number.isSafeInteger(retentionExpiresAtMs)) {
        throw new FileStorageError("invalid_input");
      }
      const objectKey = objectKeyFor(
        request.organizationId,
        request.actorUserId,
        fileId,
      );
      try {
        await database
          .prepare(
            `INSERT INTO private_files
             (id, object_key, organization_id, owner_user_id, status, extension,
              content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms, revision,
              created_at_ms, updated_at_ms)
             VALUES (?, ?, ?, ?, 'pending', 'png', 'image/png', ?, ?, ?, 1, ?, ?)`,
          )
          .bind(
            fileId,
            objectKey,
            request.organizationId,
            request.actorUserId,
            request.maxBytes,
            request.uploadExpiresAtMs,
            retentionExpiresAtMs,
            request.nowEpochMs,
            request.nowEpochMs,
          )
          .run();
      } catch {
        // D1 may have applied the INSERT before the worker observed an
        // exception. The caller must retain its durable claim and reconcile
        // the reserved file ID instead of rolling back to a new ID.
        throw new FileStorageError("storage_unavailable", "unknown");
      }
      return Object.freeze({
        fileId,
        objectKey,
        upload: Object.freeze({
          objectKey,
          contentType: "image/png" as const,
          maxBytes: request.maxBytes,
          expiresAtMs: request.uploadExpiresAtMs,
        }),
      });
    },

    async assertPending(request: FileOperationRequest): Promise<PendingFileAssertion> {
      const row = await loadAuthorizedFile(database, request);
      if (request.nowEpochMs >= row.retention_expires_at_ms) {
        throw new FileStorageError("retention_expired");
      }
      if (row.status !== "pending") {
        throw new FileStorageError("file_not_ready");
      }
      if (request.nowEpochMs >= row.upload_expires_at_ms) {
        throw new FileStorageError("upload_expired");
      }
      return {
        fileId: row.id,
        organizationId: row.organization_id,
        ownerUserId: row.owner_user_id,
        uploadExpiresAtMs: row.upload_expires_at_ms,
        retentionExpiresAtMs: row.retention_expires_at_ms,
      };
    },

    async complete(request: FileOperationRequest): Promise<{ readonly replayed: boolean }> {
      const row = await loadAuthorizedFile(database, request);
      if (row.status === "ready") {
        if (request.nowEpochMs >= row.retention_expires_at_ms) {
          throw new FileStorageError("retention_expired");
        }
        await readVerifiedReadyObject(bucket, row);
        return { replayed: true };
      }
      if (row.status !== "pending") throw new FileStorageError("file_not_ready");
      if (request.nowEpochMs >= row.upload_expires_at_ms) {
        return rejectPending(database, bucket, row, request.nowEpochMs, "upload_expired");
      }
      let head: R2Object | null;
      try {
        head = await bucket.head(row.object_key);
      } catch {
        throw new FileStorageError("storage_unavailable");
      }
      if (head === null) throw new FileStorageError("upload_incomplete");
      if (
        !Number.isSafeInteger(head.size) ||
        head.size <= 0 ||
        head.size > row.max_bytes ||
        head.httpMetadata?.contentType !== row.content_type
      ) {
        return rejectPending(database, bucket, row, request.nowEpochMs, "file_rejected");
      }
      let stable: { object: R2ObjectBody; bytes: Uint8Array };
      try {
        stable = await getStableObject(bucket, row, head.etag);
        if (
          stable.object.version !== head.version ||
          stable.object.etag !== head.etag ||
          stable.object.size !== head.size ||
          stable.object.httpMetadata?.contentType !== row.content_type
        ) {
          throw new FileStorageError("object_changed");
        }
        await validatePng(stable.bytes);
      } catch (error) {
        if (error instanceof FileStorageError && error.code === "file_rejected") {
          return rejectPending(database, bucket, row, request.nowEpochMs, "file_rejected");
        }
        throw error;
      }
      const hash = await sha256(stable.bytes);
      try {
        const result = await database
          .prepare(
            `UPDATE private_files
             SET status = 'ready', object_version = ?, object_etag = ?, size_bytes = ?,
                 sha256 = ?, revision = revision + 1, updated_at_ms = ?
             WHERE id = ? AND status = 'pending' AND revision = ?`,
          )
          .bind(
            stable.object.version,
            stable.object.etag,
            stable.object.size,
            hash,
            request.nowEpochMs,
            row.id,
            row.revision,
          )
          .run();
        if (result.meta.changes === 1) return { replayed: false };
      } catch {
        throw new FileStorageError("storage_unavailable");
      }
      const current = await loadFile(database, row.id);
      if (
        current.status === "ready" &&
        current.object_version === stable.object.version &&
        current.object_etag === stable.object.etag &&
        current.size_bytes === stable.object.size &&
        current.sha256 === hash
      ) {
        return { replayed: true };
      }
      throw new FileStorageError("operation_conflict");
    },

    async get(request: FileOperationRequest): Promise<RetrievedFile> {
      const row = await loadAuthorizedFile(database, request);
      if (request.nowEpochMs >= row.retention_expires_at_ms) {
        throw new FileStorageError("retention_expired");
      }
      const stable = await readVerifiedReadyObject(bucket, row);
      const current = await loadAuthorizedFile(database, request);
      if (request.nowEpochMs >= current.retention_expires_at_ms) {
        throw new FileStorageError("retention_expired");
      }
      if (
        current.status !== "ready" ||
        current.revision !== row.revision ||
        current.object_version !== row.object_version ||
        current.object_etag !== row.object_etag ||
        current.size_bytes !== row.size_bytes ||
        current.sha256 !== row.sha256
      ) {
        throw new FileStorageError("file_not_ready");
      }
      const hash = row.sha256;
      if (hash === null) throw new FileStorageError("file_not_ready");
      return {
        fileId: row.id,
        contentType: "image/png",
        bytes: stable.bytes,
        sha256: hash,
      };
    },

  });
}
