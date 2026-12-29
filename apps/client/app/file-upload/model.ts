import { MAX_PNG_BYTES } from "@minori/contracts";

import { isApiIdentifier } from "../api-identifier.js";
import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { fetchGardens } from "../garden-model.js";
import { apiFetch } from "../platform/api-fetch.js";
import { abortIfRequested } from "../platform/abort.js";

export type UploadPhase = "checking" | "initializing" | "uploading" | "verifying";
export type UploadFailure = "invalid" | "unauthorized" | "consent_required" | "forbidden" | "unavailable" | "expired" | "rejected" | "failed" | "aborted" | "busy";
export type UploadResult = { readonly kind: "ready"; readonly fileId: string } | { readonly kind: UploadFailure };
interface Grant { fileId: string; url: string; expiresAt: number }
export const UPLOAD_RESPONSE_MAX_BYTES = 8192;
const UPLOAD_RESPONSE_LIMITS = {
  maxBytes: UPLOAD_RESPONSE_MAX_BYTES,
  tooLargeError: "INVALID_RESPONSE",
  missingBodyError: "INVALID_RESPONSE",
};

function responseField(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined;
}


export function isValidUploadName(name: string): boolean {
  return name.length <= 256 && !/[/\\]/u.test(name) && name.trim() === name &&
    ![...name].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
}

export function isUploadablePngFile(file: File): boolean {
  return file.size >= 1 && file.size <= MAX_PNG_BYTES && file.type === "image/png" && file.name.endsWith(".png") && isValidUploadName(file.name);
}

function parseGrant(value: unknown, userId: string, organizationId: string, now: number): Grant | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (!isApiIdentifier(body.file_id) || typeof body.upload_url !== "string" || typeof body.expires_at !== "string") return null;
  const expiresAt = Date.parse(body.expires_at);
  if (!Number.isFinite(expiresAt) || expiresAt <= now || expiresAt - now > 900_000) return null;
  try {
    const url = new URL(body.upload_url);
    const scope = [organizationId, userId].map((id) => encodeURIComponent(encodeURIComponent(id)));
    const suffix = `/private/${scope[0]}/${scope[1]}/${encodeURIComponent(body.file_id)}.png`;
    if (url.protocol !== "https:" || url.port || url.username || url.password || url.hash ||
      !/^[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/u.test(url.hostname) ||
      !url.pathname.endsWith(suffix) || !/^\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(url.pathname.slice(0, -suffix.length)) ||
      !/^[a-f0-9]{64}$/u.test(url.searchParams.get("X-Amz-Signature") ?? "")) return null;
    return { fileId: body.file_id, url: url.href, expiresAt };
  } catch { return null; }
}

async function responseFailure(response: Response): Promise<UploadFailure | null> {
  if (response.status === 401) return "unauthorized";
  if (response.status === 403) {
    return isConsentRequiredCode(await readRejectionCode(response, UPLOAD_RESPONSE_LIMITS)) ? "consent_required" : "forbidden";
  }
  if (response.status === 503) return "unavailable";
  if (response.status === 409) {
    const code = responseField(await readBoundedJson(response, UPLOAD_RESPONSE_LIMITS), "code");
    if (code === "UPLOAD_EXPIRED" || code === "FILE_RETENTION_EXPIRED") return "expired";
    if (code === "FILE_REJECTED") return "rejected";
    return "failed";
  }
  return response.ok ? null : "failed";
}

/** One in-memory selection/operation. Retrying never silently creates a new file. */
export function createPngUpload(options: {
  readonly file: File;
  readonly userId: string;
  readonly organizationId: string;
  readonly request?: typeof fetch;
  readonly now?: () => number;
}) {
  const { file, userId, organizationId } = options;
  const request = options.request ?? apiFetch;
  const now = options.now ?? Date.now;
  const initializeKey = crypto.randomUUID();
  const completeKey = crypto.randomUUID();
  let grant: Grant | null = null;
  let putCompleted = false;
  let running = false;

  async function checkIdentity(signal: AbortSignal): Promise<UploadFailure | null> {
    abortIfRequested(signal);
    const result = await fetchGardens(request, signal, userId);
    abortIfRequested(signal);
    if (result.kind === "unauthorized" || result.kind === "identity_mismatch") return "unauthorized";
    if (result.kind !== "ready") return "unavailable";
    return result.gardens.some((garden) => garden.id === organizationId) ? null : "forbidden";
  }

  return {
    async run(signal: AbortSignal, onPhase?: (phase: UploadPhase) => void): Promise<UploadResult> {
      if (running) return { kind: "busy" };
      running = true;
      try {
        abortIfRequested(signal);
        if (!isApiIdentifier(userId) || !isApiIdentifier(organizationId) || !isUploadablePngFile(file)) return { kind: "invalid" };
        const header = new Uint8Array(await file.slice(0, 33).arrayBuffer());
        abortIfRequested(signal);
        if (!passesPngHeaderHintBeforeServerVerification(header)) return { kind: "rejected" };
        onPhase?.("checking");
        const identity = await checkIdentity(signal);
        if (identity) return { kind: identity };
        if (!grant) {
          onPhase?.("initializing");
          const response = await request(`/api/v1/organizations/${encodeURIComponent(organizationId)}/uploads`, {
            method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
            headers: { "content-type": "application/json", "Idempotency-Key": initializeKey },
            body: JSON.stringify({ feature_id: "unlimited", filename: file.name, mime_type: "image/png", size_bytes: file.size }),
          });
          abortIfRequested(signal);
          const failure = await responseFailure(response);
          abortIfRequested(signal);
          if (failure) return { kind: failure };
          grant = parseGrant(await readBoundedJson(response, UPLOAD_RESPONSE_LIMITS), userId, organizationId, now());
          abortIfRequested(signal);
          if (!grant) return { kind: "invalid" };
        }
        if (!putCompleted) {
          const identityBeforePut = await checkIdentity(signal);
          if (identityBeforePut) return { kind: identityBeforePut };
          if (grant.expiresAt - now() <= 1000) return { kind: "expired" };
          onPhase?.("uploading");
          const response = await request(grant.url, {
            method: "PUT", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
            cache: "no-store", signal, headers: { "content-type": "image/png" }, body: file,
          });
          abortIfRequested(signal);
          if (!response.ok) return { kind: grant.expiresAt <= now() ? "expired" : "failed" };
          putCompleted = true;
        }
        const identityBeforeComplete = await checkIdentity(signal);
        if (identityBeforeComplete) return { kind: identityBeforeComplete };
        onPhase?.("verifying");
        const response = await request(`/api/v1/files/${encodeURIComponent(grant.fileId)}/complete`, {
          method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
          headers: { "Idempotency-Key": completeKey },
        });
        abortIfRequested(signal);
        const failure = await responseFailure(response);
        abortIfRequested(signal);
        if (failure) return { kind: failure };
        const value = await readBoundedJson(response, UPLOAD_RESPONSE_LIMITS);
        abortIfRequested(signal);
        if (responseField(value, "file_id") !== grant.fileId || responseField(value, "status") !== "ready") return { kind: "invalid" };
        return { kind: "ready", fileId: grant.fileId };
      } catch {
        return { kind: signal.aborted ? "aborted" : "failed" };
      } finally { running = false; }
    },
  };
}

function passesPngHeaderHintBeforeServerVerification(header: Uint8Array): boolean {
  return header.length >= 33 && [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => header[i] === b) &&
    header[24] === 8 && header[25] === 6 && header[28] === 0;
}
