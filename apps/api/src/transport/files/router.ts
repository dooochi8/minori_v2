import { isRecord } from "@minori/contracts";
import { Hono } from "hono";

import {
  createFileStorageService,
  FileStorageError,
  issueBoundPresignedUpload,
  type FileStorageService,
  type PresignedUploadIssuer,
} from "../../domain/files/index.js";
import { readBoundedBody } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_UPLOAD_WINDOW_MS = 15 * 60 * 1_000;
const MAX_FILENAME_LENGTH = 256;
const MAX_FEATURE_ID_LENGTH = 128;
const MAX_PATH_ID_LENGTH = 128;
const IDEMPOTENCY_KEY_MIN_LENGTH = 16;
const IDEMPOTENCY_KEY_MAX_LENGTH = 128;

type AppEnvironment = { Bindings: CloudflareBindings };

export interface VerifiedFileSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface FileFeatureAuthorizationInput {
  readonly request: Request;
  readonly bindings: CloudflareBindings;
  readonly session: VerifiedFileSession;
  readonly organizationId: string;
  readonly featureId: string;
}

export interface FileUploadDependencies {
  readonly uploadOrigin: string;
  readonly presignedUploadIssuer: PresignedUploadIssuer;
  readonly authorizeFeature: (input: FileFeatureAuthorizationInput) => Promise<boolean>;
}

export interface FileInitializeIdempotencyInput {
  readonly organizationId: string;
  readonly userId: string;
  readonly nowEpochMs: number;
  readonly operation: "initialize";
  readonly key: string;
  readonly payloadFingerprint: string;
}

export interface FileInitializeResponse {
  readonly file_id: string;
  readonly upload_url: string;
  readonly expires_at: string;
}

export interface FileInitializeIdempotencyClaim {
  readonly kind: "new";
  /** Server-reserved file ID reused when a claim is recovered after a crash. */
  readonly fileId?: string;
  /** Opaque per-attempt token; the port scopes all state transitions to it. */
  readonly claimToken: string;
  /**
   * Atomically commits this claim. The port must reject a token from another
   * organization/user/key and must make commit idempotent for this token.
   */
  commit(response: FileInitializeResponse): Promise<void>;
  /**
   * Atomically aborts this claim and releases its key for retry. This is
   * mandatory: the port must back it with a scoped abort and a lease/expiry so
   * a worker crash cannot permanently reserve an idempotency key.
   */
  rollback(): Promise<void>;
  /**
   * Optional durable cleanup for a pending file. Implementations must delete
   * the pending row and release this claim in one token/revision-scoped
   * transaction. Legacy in-memory ports may omit this seam.
   */
  rollbackAndRemovePending?(): Promise<void>;
}

export interface FileInitializeIdempotencyReplay {
  readonly kind: "replay";
  readonly response: FileInitializeResponse;
}

export interface FileInitializeIdempotencyConflict {
  readonly kind: "conflict";
}

export type FileInitializeIdempotencyResult =
  | FileInitializeIdempotencyClaim
  | FileInitializeIdempotencyReplay
  | FileInitializeIdempotencyConflict;

/**
 * Initialization cannot safely use a process-local map. The parent app may
 * inject a durable implementation once the file idempotency schema is ready;
 * without it this route refuses to create a pending row.
 */
export interface FileInitializeIdempotencyPort {
  begin(
    input: FileInitializeIdempotencyInput,
  ): Promise<FileInitializeIdempotencyResult>;
}

export type FileUploadConnection =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "invalid" }
  | { readonly kind: "configured"; readonly dependencies: FileUploadDependencies };

export interface FilesRouterOptions {
  /** Resolve server-only signer configuration per request, never from its body. */
  readonly connectUploads?: (bindings: CloudflareBindings) => FileUploadConnection;
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<VerifiedFileSession | null>;
  readonly isTrustedOrigin: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
  /** HTTPS origin allowed for the injected signer result. */
  readonly uploadOrigin?: string;
  readonly presignedUploadIssuer?: PresignedUploadIssuer;
  /** Required for initialization; an absent authorizer is fail-closed. */
  readonly authorizeFeature?: (
    input: FileFeatureAuthorizationInput,
  ) => Promise<boolean>;
  readonly createStorageService?: (
    bindings: CloudflareBindings,
  ) => FileStorageService;
  /** Durable test/production port; absent means initialization is unavailable. */
  readonly initializeIdempotency?: FileInitializeIdempotencyPort;
  /** Request-binding factory for a durable D1 port owned by the parent app. */
  readonly createInitializeIdempotency?: (
    bindings: CloudflareBindings,
  ) => FileInitializeIdempotencyPort;
}

interface InitializeInput {
  readonly featureId: string;
  readonly filename: string;
  readonly mimeType: "image/png";
  readonly sizeBytes: number;
}

interface ErrorResponse {
  readonly code: string;
  readonly message: string;
}

function isIdentifier(value: unknown, maximumLength = MAX_PATH_ID_LENGTH): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function hasControlCharacter(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

function isSafeText(value: unknown, maximumLength: number): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maximumLength &&
    value.trim() === value &&
    !hasControlCharacter(value)
  );
}

function parseInitializeInput(value: unknown): InitializeInput | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value).sort();
  if (
    keys.length !== 4 ||
    keys.join("\u0000") !== "feature_id\u0000filename\u0000mime_type\u0000size_bytes"
  ) {
    return null;
  }
  const featureId = value.feature_id;
  const filename = value.filename;
  const mimeType = value.mime_type;
  const sizeBytes = value.size_bytes;
  if (
    !isIdentifier(featureId, MAX_FEATURE_ID_LENGTH) ||
    !isSafeText(filename, MAX_FILENAME_LENGTH) ||
    filename.includes("/") ||
    filename.includes("\\") ||
    !filename.endsWith(".png") ||
    mimeType !== "image/png" ||
    !Number.isSafeInteger(sizeBytes) ||
    (sizeBytes as number) <= 0 ||
    (sizeBytes as number) > MAX_FILE_BYTES
  ) {
    return null;
  }
  return {
    featureId,
    filename,
    mimeType,
    sizeBytes: sizeBytes as number,
  };
}

function parseIdempotencyKey(request: Request): string | null {
  const value = request.headers.get("Idempotency-Key");
  if (
    value === null ||
    value.length < IDEMPOTENCY_KEY_MIN_LENGTH ||
    value.length > IDEMPOTENCY_KEY_MAX_LENGTH ||
    value.trim() !== value ||
    value.includes(",") ||
    hasControlCharacter(value)
  ) {
    return null;
  }
  return value;
}

function nowEpochMs(options: FilesRouterOptions): number | null {
  let value: number;
  try {
    value = options.now?.() ?? systemClock.epochMs();
  } catch {
    return null;
  }
  return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function trustedOrigin(
  options: FilesRouterOptions,
  request: Request,
  bindings: CloudflareBindings,
): boolean {
  try {
    return options.isTrustedOrigin(request, bindings) === true;
  } catch {
    return false;
  }
}

function jsonResponse(value: unknown, status: number): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      "cache-control": "no-store",
      pragma: "no-cache",
      "content-type": "application/json; charset=UTF-8",
    },
  });
}

function errorResponse(code: string, message: string, status: number): Response {
  return jsonResponse({ code, message } satisfies ErrorResponse, status);
}

function invalidRequest(): Response {
  return errorResponse("INVALID_REQUEST", "入力内容を確認してください。", 400);
}

function unavailable(code = "FILE_STORAGE_UNAVAILABLE"): Response {
  return errorResponse(
    code,
    "ファイル機能を現在利用できません。",
    503,
  );
}

function mapStorageError(error: unknown): Response {
  if (!(error instanceof FileStorageError)) return unavailable();
  switch (error.code) {
    case "invalid_input":
      return invalidRequest();
    case "access_denied":
      return errorResponse("FILE_ACCESS_DENIED", "このファイルにはアクセスできません。", 403);
    case "file_not_found":
      return errorResponse("FILE_NOT_FOUND", "ファイルが見つかりません。", 404);
    case "upload_expired":
      return errorResponse("UPLOAD_EXPIRED", "アップロード期限が切れています。", 409);
    case "retention_expired":
      return errorResponse("FILE_RETENTION_EXPIRED", "ファイルの保持期限が切れています。", 409);
    case "upload_incomplete":
      return errorResponse("UPLOAD_INCOMPLETE", "アップロードが完了していません。", 409);
    case "file_rejected":
      return errorResponse("FILE_REJECTED", "ファイルを検証できませんでした。", 409);
    case "file_not_ready":
      return errorResponse("FILE_NOT_READY", "ファイルはまだ利用できません。", 409);
    case "object_changed":
      return errorResponse("FILE_OBJECT_CHANGED", "ファイルの内容が変わりました。", 409);
    case "operation_conflict":
      return errorResponse("FILE_OPERATION_CONFLICT", "ファイル操作が競合しました。", 409);
    case "storage_unavailable":
    case "presigned_upload_unavailable":
      return unavailable();
    default:
      return unavailable();
  }
}

function validSession(value: VerifiedFileSession | null): value is VerifiedFileSession {
  return (
    value !== null &&
    isIdentifier(value.sessionId) &&
    isIdentifier(value.userId)
  );
}

async function readVerifiedSession(
  options: FilesRouterOptions,
  request: Request,
  bindings: CloudflareBindings,
): Promise<{ readonly session: VerifiedFileSession } | { readonly response: Response }> {
  let value: VerifiedFileSession | null;
  try {
    value = await options.getVerifiedSession(request, bindings);
  } catch {
    return { response: unavailable("SESSION_UNAVAILABLE") };
  }
  if (value === null) {
    return {
      response: errorResponse(
        "VERIFIED_SESSION_REQUIRED",
        "メール確認済みのログインが必要です。",
        401,
      ),
    };
  }
  if (!validSession(value)) return { response: unavailable("SESSION_UNAVAILABLE") };
  return { session: value };
}

function serviceFor(
  options: FilesRouterOptions,
  bindings: CloudflareBindings,
): FileStorageService {
  if (options.createStorageService) return options.createStorageService(bindings);
  return createFileStorageService({ database: bindings.DB, bucket: bindings.FILES });
}

async function fingerprint(value: unknown): Promise<string> {
  const encoded = new TextEncoder().encode(JSON.stringify(value));
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function isUsableClaim(value: unknown): value is FileInitializeIdempotencyClaim {
  return (
    isRecord(value) &&
    value.kind === "new" &&
    (value.fileId === undefined || isIdentifier(value.fileId)) &&
    typeof value.claimToken === "string" &&
    value.claimToken.length > 0 &&
    value.claimToken.length <= 512 &&
    typeof value.commit === "function" &&
    typeof value.rollback === "function"
  );
}

function isInitializeResponseShape(
  value: unknown,
): value is FileInitializeResponse {
  return (
    isRecord(value) &&
    isIdentifier(value.file_id) &&
    typeof value.upload_url === "string" &&
    value.upload_url.length > 0 &&
    typeof value.expires_at === "string"
  );
}

function parseIdempotencyResult(
  value: unknown,
): FileInitializeIdempotencyResult | null {
  if (!isRecord(value)) return null;
  if (value.kind === "conflict") return { kind: "conflict" };
  if (value.kind === "new") return isUsableClaim(value) ? value : null;
  if (
    value.kind === "replay" &&
    isInitializeResponseShape(value.response)
  ) {
    return { kind: "replay", response: value.response };
  }
  return null;
}

async function emptyPostBody(request: Request): Promise<boolean> {
  try {
    return (await readBoundedBody(request, 0)).kind === "absent";
  } catch {
    return false;
  }
}

async function rollbackClaim(claim: FileInitializeIdempotencyClaim): Promise<boolean> {
  try {
    await claim.rollback();
    return true;
  } catch {
    // A broken port contract must remain fail-closed. The port owns lease
    // expiry/reconciliation if this abort itself cannot be acknowledged.
    return false;
  }
}

async function rollbackClaimAndRemovePending(
  claim: FileInitializeIdempotencyClaim,
  bindings: CloudflareBindings,
  initializedFileId: string,
  organizationId: string,
  userId: string,
): Promise<void> {
  if (typeof claim.rollbackAndRemovePending === "function") {
    try {
      await claim.rollbackAndRemovePending();
    } catch {
      // The durable batch has an unknown outcome. Do not issue a second
      // rollback or an unscoped DELETE; the claim/lease owns reconciliation.
    }
    return;
  }
  // Legacy in-memory ports have no cross-worker durable takeover. Keep their
  // existing behavior, but only delete after their rollback was acknowledged.
  if (await rollbackClaim(claim)) {
    await removePendingRow(bindings, initializedFileId, organizationId, userId);
  }
}

function preserveClaimAfterInitializeFailure(error: unknown): boolean {
  if (!(error instanceof FileStorageError)) return true;
  return (
    error.outcome === "unknown" ||
    error.code === "storage_unavailable" ||
    error.code === "upload_expired" ||
    error.code === "retention_expired"
  );
}

async function removePendingRow(
  bindings: CloudflareBindings,
  fileId: string,
  organizationId: string,
  userId: string,
): Promise<void> {
  try {
    await bindings.DB
      .prepare(
        `DELETE FROM private_files
         WHERE id = ? AND organization_id = ? AND owner_user_id = ? AND status = 'pending'`,
      )
      .bind(fileId, organizationId, userId)
      .run();
  } catch {
    // The pending row remains inaccessible; cleanup is a separate maintenance
    // concern and must never turn a failed signer into a success response.
  }
}

function isoDate(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    return null;
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString();
}

function trustedUploadOrigin(value: string): URL | null {
  try {
    const origin = new URL(value);
    if (
      origin.protocol !== "https:" ||
      origin.pathname !== "/" ||
      origin.search !== "" ||
      origin.hash !== "" ||
      origin.username !== "" ||
      origin.password !== ""
    ) {
      return null;
    }
    return origin;
  } catch {
    return null;
  }
}

function initializeResponse(
  value: unknown,
  uploadOrigin: string,
  uploadExpiresAtMs: number,
): value is FileInitializeResponse {
  if (!isInitializeResponseShape(value)) return false;
  try {
    const expectedOrigin = trustedUploadOrigin(uploadOrigin);
    const url = new URL(value.upload_url);
    const expectedExpiresAt = isoDate(uploadExpiresAtMs);
    return (
      expectedOrigin !== null &&
      expectedExpiresAt !== null &&
      url.protocol === "https:" &&
      url.origin === expectedOrigin.origin &&
      url.username === "" &&
      url.password === "" &&
      url.hash === "" &&
      value.expires_at === expectedExpiresAt
    );
  } catch {
    return false;
  }
}

function connectedUploads(options: FilesRouterOptions, bindings: CloudflareBindings): Partial<FileUploadDependencies> {
  const connection = options.connectUploads?.(bindings) ?? { kind: "unconfigured" };
  if (connection.kind === "invalid") console.warn(JSON.stringify({ event: "file_upload_config_invalid" }));
  return connection.kind === "configured" ? connection.dependencies : {};
}

export function createFilesRouter(options: FilesRouterOptions): Hono<AppEnvironment> {
  const router = new Hono<AppEnvironment>();

  router.post("/organizations/:organizationId/uploads", async (context) => {
    const request = context.req.raw;
    const bindings = context.env;
    const organizationId = context.req.param("organizationId");
    if (!isIdentifier(organizationId)) return invalidRequest();
    if (!trustedOrigin(options, request, bindings)) {
      return errorResponse("UNTRUSTED_ORIGIN", "この送信元からはアップロードできません。", 403);
    }
    const sessionResult = await readVerifiedSession(options, request, bindings);
    if ("response" in sessionResult) return sessionResult.response;
    let upload: Partial<FileUploadDependencies>;
    try {
      // Explicit dependency injection remains a server/test-only override.
      upload = options.presignedUploadIssuer !== undefined || options.uploadOrigin !== undefined || options.authorizeFeature !== undefined
        ? options
        : connectedUploads(options, bindings);
    } catch {
      return unavailable("FILE_UPLOAD_UNAVAILABLE");
    }
    if (upload.presignedUploadIssuer === undefined || upload.uploadOrigin === undefined) {
      return unavailable("FILE_UPLOAD_UNAVAILABLE");
    }
    if (upload.authorizeFeature === undefined) {
      return unavailable("FILE_INITIALIZE_UNAVAILABLE");
    }
    const { presignedUploadIssuer, uploadOrigin, authorizeFeature } = upload;
    let initializeIdempotency: FileInitializeIdempotencyPort | undefined;
    try {
      initializeIdempotency =
        options.initializeIdempotency ?? options.createInitializeIdempotency?.(bindings);
    } catch {
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }
    if (initializeIdempotency === undefined) {
      return unavailable("FILE_INITIALIZE_UNAVAILABLE");
    }

    let body: unknown;
    try {
      body = await options.readJson(request);
    } catch {
      return invalidRequest();
    }
    const input = parseInitializeInput(body);
    const idempotencyKey = parseIdempotencyKey(request);
    const now = nowEpochMs(options);
    if (input === null || idempotencyKey === null || now === null) return invalidRequest();

    let featureAllowed: boolean;
    try {
      featureAllowed = await authorizeFeature({
        request,
        bindings,
        session: sessionResult.session,
        organizationId,
        featureId: input.featureId,
      });
    } catch {
      return unavailable("FILE_FEATURE_UNAVAILABLE");
    }
    if (featureAllowed !== true) {
      return errorResponse("FILE_FEATURE_FORBIDDEN", "このFeatureではファイルを利用できません。", 403);
    }

    let rawClaim: unknown;
    try {
      rawClaim = await initializeIdempotency.begin({
        organizationId,
        userId: sessionResult.session.userId,
        nowEpochMs: now,
        operation: "initialize",
        key: idempotencyKey,
        payloadFingerprint: await fingerprint({
          feature_id: input.featureId,
          filename: input.filename,
          mime_type: input.mimeType,
          size_bytes: input.sizeBytes,
        }),
      });
    } catch {
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }
    let claim: FileInitializeIdempotencyResult | null;
    try {
      claim = parseIdempotencyResult(rawClaim);
    } catch {
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }
    if (claim === null) return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    if (claim.kind === "conflict") {
      return errorResponse("IDEMPOTENCY_CONFLICT", "同じキーを別の入力で再利用できません。", 409);
    }

    const service = (() => {
      try {
        return serviceFor(options, bindings);
      } catch {
        return null;
      }
    })();
    if (service === null) {
      if (claim.kind === "new") await rollbackClaim(claim);
      return unavailable();
    }
    const recheckBeforeGrant = async (fileId: string): Promise<Response | null> => {
      const currentNow = nowEpochMs(options);
      if (currentNow === null) return unavailable("CLOCK_UNAVAILABLE");
      try {
        await service.assertPending({
          sessionId: sessionResult.session.sessionId,
          actorUserId: sessionResult.session.userId,
          fileId, organizationId, nowEpochMs: currentNow,
        });
      } catch (error) {
        return mapStorageError(error);
      }
      try {
        if (await authorizeFeature({ request, bindings, session: sessionResult.session, organizationId, featureId: input.featureId }) !== true) {
          return errorResponse("FILE_FEATURE_FORBIDDEN", "このFeatureではファイルを利用できません。", 403);
        }
      } catch {
        return unavailable("FILE_FEATURE_UNAVAILABLE");
      }
      return null;
    };
    if (claim.kind === "replay") {
      let pending: Awaited<ReturnType<FileStorageService["assertPending"]>>;
      try {
        pending = await service.assertPending({
          sessionId: sessionResult.session.sessionId,
          actorUserId: sessionResult.session.userId,
          fileId: claim.response.file_id,
          organizationId,
          nowEpochMs: now,
        });
      } catch (error) {
        return mapStorageError(error);
      }
      if (
        !initializeResponse(
          claim.response,
          uploadOrigin,
          pending.uploadExpiresAtMs,
        )
      ) {
        return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
      }
      const denied = await recheckBeforeGrant(claim.response.file_id);
      if (denied !== null) return denied;
      return jsonResponse(claim.response, 201);
    }
    if (claim.kind !== "new") return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");

    const reservedFileId = claim.fileId;
    if (reservedFileId !== undefined && !isIdentifier(reservedFileId)) {
      await rollbackClaim(claim);
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }

    const uploadExpiresAtMs = now + MAX_UPLOAD_WINDOW_MS;
    if (!Number.isSafeInteger(uploadExpiresAtMs)) {
      await rollbackClaim(claim);
      return invalidRequest();
    }
    let initialized: Awaited<ReturnType<FileStorageService["initialize"]>>;
    try {
      initialized = await service.initialize({
        sessionId: sessionResult.session.sessionId,
        actorUserId: sessionResult.session.userId,
        organizationId,
        extension: "png",
        contentType: input.mimeType,
        maxBytes: input.sizeBytes,
        uploadExpiresAtMs,
        nowEpochMs: now,
        ...(reservedFileId === undefined ? {} : { fileId: reservedFileId }),
      });
    } catch (error) {
      if (!preserveClaimAfterInitializeFailure(error)) {
        await rollbackClaim(claim);
      }
      return mapStorageError(error);
    }

    let grant;
    try {
      grant = await issueBoundPresignedUpload(
        presignedUploadIssuer,
        initialized.upload,
        uploadOrigin,
      );
    } catch (error) {
      await rollbackClaimAndRemovePending(
        claim,
        bindings,
        initialized.fileId,
        organizationId,
        sessionResult.session.userId,
      );
      return mapStorageError(error);
    }
    let response: FileInitializeResponse;
    try {
      const expiresAt = isoDate(grant.expiresAtMs);
      if (expiresAt === null) {
        throw new FileStorageError("presigned_upload_unavailable");
      }
      response = {
        file_id: initialized.fileId,
        upload_url: grant.url,
        expires_at: expiresAt,
      };
    } catch (error) {
      await rollbackClaimAndRemovePending(
        claim,
        bindings,
        initialized.fileId,
        organizationId,
        sessionResult.session.userId,
      );
      if (error instanceof FileStorageError) return mapStorageError(error);
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }
    const deniedBeforeCommit = await recheckBeforeGrant(initialized.fileId);
    if (deniedBeforeCommit !== null) {
      await rollbackClaimAndRemovePending(claim, bindings, initialized.fileId, organizationId, sessionResult.session.userId);
      return deniedBeforeCommit;
    }
    try {
      await claim.commit(response);
    } catch {
      // Commit rejection is an unknown outcome: the durable port may have
      // applied the response before the error reached this worker. Keep both
      // pending metadata and the claim for replay/reconciliation; never
      // delete or rollback a possibly committed operation.
      return unavailable("FILE_IDEMPOTENCY_UNAVAILABLE");
    }
    // A committed receipt must survive a late failure; retry still rechecks
    // current authorization and never creates a second file under this key.
    const deniedAfterCommit = await recheckBeforeGrant(initialized.fileId);
    if (deniedAfterCommit !== null) return deniedAfterCommit;
    return jsonResponse(response, 201);
  });

  router.post("/files/:fileId/complete", async (context) => {
    const request = context.req.raw;
    const bindings = context.env;
    const fileId = context.req.param("fileId");
    if (!isIdentifier(fileId) || !(await emptyPostBody(request))) return invalidRequest();
    if (!trustedOrigin(options, request, bindings)) {
      return errorResponse("UNTRUSTED_ORIGIN", "この送信元からはファイルを確定できません。", 403);
    }
    const idempotencyKey = parseIdempotencyKey(request);
    const now = nowEpochMs(options);
    if (idempotencyKey === null || now === null) return invalidRequest();
    const sessionResult = await readVerifiedSession(options, request, bindings);
    if ("response" in sessionResult) return sessionResult.response;
    let service: FileStorageService;
    try {
      service = serviceFor(options, bindings);
    } catch {
      return unavailable();
    }
    try {
      await service.complete({
        sessionId: sessionResult.session.sessionId,
        actorUserId: sessionResult.session.userId,
        fileId,
        nowEpochMs: now,
      });
      return jsonResponse({ file_id: fileId, status: "ready" }, 200);
    } catch (error) {
      return mapStorageError(error);
    }
  });

  router.get("/files/:fileId/content", async (context) => {
    const request = context.req.raw;
    const bindings = context.env;
    const fileId = context.req.param("fileId");
    if (!isIdentifier(fileId)) return invalidRequest();
    const sessionResult = await readVerifiedSession(options, request, bindings);
    if ("response" in sessionResult) return sessionResult.response;
    let service: FileStorageService;
    try {
      service = serviceFor(options, bindings);
    } catch {
      return unavailable();
    }
    try {
      const now = nowEpochMs(options);
      if (now === null) return unavailable("CLOCK_UNAVAILABLE");
      const file = await service.get({
        sessionId: sessionResult.session.sessionId,
        actorUserId: sessionResult.session.userId,
        fileId,
        nowEpochMs: now,
      });
      const body = new ArrayBuffer(file.bytes.byteLength);
      new Uint8Array(body).set(file.bytes);
      return new Response(body, {
        status: 200,
        headers: {
          "cache-control": "no-store",
          pragma: "no-cache",
          "content-type": file.contentType,
          "content-length": String(file.bytes.byteLength),
          "x-content-type-options": "nosniff",
          ...(new URL(request.url).searchParams.get("download") === "1" ? { "content-disposition": `attachment; filename="${fileId}.png"` } : {}),
        },
      });
    } catch (error) {
      return mapStorageError(error);
    }
  });

  return router;
}

export default createFilesRouter;
