import { AI_FEATURE_SUSPENDED_CODE, AI_FEATURE_SUSPENDED_MESSAGE, EXTERNAL_AI_CONSENT_REQUIRED_CODE, isPublicApiError, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, decodeTextShare, ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_COST_STOPPED_CODE, ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, TEXT_HTTP_MAX_BYTES, type TextShare } from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "./api-mutation.js";
import { restoreSession, type SessionState } from "./app-shell-model.js";
import { readBoundedJson } from "./bounded-json.js";
import { fetchGardens, type GardenSummary } from "./garden-model.js";
import { apiFetch } from "./platform/api-fetch.js";

export type OrganizationRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
export interface OrganizationScope { readonly organizationId: string; readonly userId: string }
export interface OrganizationHttpOptions {
  readonly method: "GET" | "POST" | "PUT" | "DELETE";
  readonly body?: unknown;
  readonly idempotencyKey?: string;
  readonly signal?: AbortSignal | undefined;
  readonly maxBytes?: number;
  readonly expectedStatus?: number;
}

export const TEXT_CLIENT_ERROR_CODES = ["unauthorized", "consent_required", "forbidden", "conflict", "not_found", "unknown", "invalid", "unavailable"] as const;
export class TextClientError extends Error {
  constructor(readonly code: (typeof TEXT_CLIENT_ERROR_CODES)[number], readonly mutationMayHaveCommitted = false) { super(code); }
}
export type TextAcceptanceRejection = "quota_exceeded" | "feature_suspended" | "external_ai_consent_required" | "ai_key_unavailable" | "search_cost_stopped";
export class TextAcceptanceRejectedError extends Error {
  constructor(readonly reason: TextAcceptanceRejection) { super(reason); }
}
const ACCEPTANCE_REJECTIONS: readonly Readonly<{ status: number; code: string; message: string; reason: TextAcceptanceRejection }>[] = [
  { status: 429, code: "QUOTA_EXCEEDED", message: "利用枠を超えています。", reason: "quota_exceeded" },
  { status: 403, code: AI_FEATURE_SUSPENDED_CODE, message: AI_FEATURE_SUSPENDED_MESSAGE, reason: "feature_suspended" },
  { status: 403, code: EXTERNAL_AI_CONSENT_REQUIRED_CODE, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, reason: "external_ai_consent_required" },
  { status: 403, code: ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, reason: "ai_key_unavailable" },
  { status: 429, code: ORGANIZATION_COST_STOPPED_CODE, message: ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, reason: "search_cost_stopped" },
];

export const isOrganizationIdentifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value);
export const pathSegment = (value: string) => { if (!isOrganizationIdentifier(value)) throw new TextClientError("invalid"); return encodeURIComponent(value); };
const limits = { maxBytes: TEXT_HTTP_MAX_BYTES, tooLargeError: "TEXT_RESPONSE_TOO_LARGE", missingBodyError: "TEXT_RESPONSE_MISSING" };

function unmatchedAcceptanceRejection(status: number, rejection: unknown): TextClientError["code"] {
  if (status !== 403) return "unknown";
  return isPublicApiError(rejection) && isConsentRequiredCode(rejection.code) ? "consent_required" : "forbidden";
}

export function parseOrganizationShare(value: unknown, organizationId: string): TextShare | null {
  const share = decodeTextShare(value);
  return share?.organization_id === organizationId ? share : null;
}

export function sessionRejection(session: SessionState, userId: string): "unavailable" | "unauthorized" | "consent_required" | null {
  switch (session.kind) {
    case "authenticated":
      return session.session.user.id === userId ? null : "unauthorized";
    case "consent_required":
      return "consent_required";
    case "error":
    case "maintenance":
    case "update_required":
      return "unavailable";
    case "restoring":
    case "signed_out":
    case "cleanup_failed":
    case "deletion_pending":
      return "unauthorized";
  }
}

export function createOrganizationHttp(scope: OrganizationScope, request: OrganizationRequest = apiFetch) {
  function organizationHeaders(body: unknown): Record<string, string> {
    return { "X-Minori-Organization-Id": scope.organizationId, ...(body === undefined ? {} : { "Content-Type": "application/json" }) };
  }
  async function notify(path: string, body: unknown): Promise<void> {
    if (!isOrganizationIdentifier(scope.organizationId)) return;
    try {
      await request(`/api/v1${path}`, { method: "POST", credentials: "same-origin", cache: "no-store", keepalive: true,
        headers: organizationHeaders(body), body: JSON.stringify(body) });
    } catch { return; }
  }
  async function authorize(signal?: AbortSignal): Promise<GardenSummary> {
    if (!isOrganizationIdentifier(scope.userId) || !isOrganizationIdentifier(scope.organizationId)) throw new TextClientError("unauthorized");
    const rejection = sessionRejection(await restoreSession(request, signal), scope.userId);
    if (rejection !== null) throw new TextClientError(rejection);
    const gardens = await fetchGardens(request, signal, scope.userId);
    if (gardens.kind === "failed" || gardens.kind === "unconnected" || gardens.kind === "identity_unavailable") throw new TextClientError("unavailable");
    const garden = gardens.kind === "ready" ? gardens.gardens.find((candidate) => candidate.id === scope.organizationId) : undefined;
    if (garden === undefined) throw new TextClientError(gardens.kind === "unauthorized" || gardens.kind === "identity_mismatch" ? "unauthorized" : "forbidden");
    if (signal?.aborted) throw new TextClientError("unauthorized");
    return garden;
  }
  async function exchange(path: string, { method, body, idempotencyKey: key, signal, maxBytes = TEXT_HTTP_MAX_BYTES, expectedStatus }: OrganizationHttpOptions): Promise<Readonly<{ body: unknown; garden: GardenSummary }>> {
    await authorize(signal);
    let response: Response;
    try {
      response = await request(`/api/v1${path}`, { method, credentials: "same-origin", ...(signal ? { signal } : {}),
        headers: { ...organizationHeaders(body), ...(key ? { "Idempotency-Key": key } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new TextClientError(method === "GET" ? "unavailable" : "unknown"); }
    if (expectedStatus === 202 && ACCEPTANCE_REJECTIONS.some((candidate) => candidate.status === response.status)) {
      let rejection: unknown;
      try { rejection = await readBoundedJson(response, { ...limits, maxBytes }); }
      catch { throw new TextClientError(response.status === 403 ? "forbidden" : "unknown"); }
      const expectedRejection = ACCEPTANCE_REJECTIONS.find((candidate) => candidate.status === response.status && typeof rejection === "object" && rejection !== null && !Array.isArray(rejection) && Object.keys(rejection).sort().join(",") === "code,message" && "code" in rejection && rejection.code === candidate.code && "message" in rejection && rejection.message === candidate.message);
      if (expectedRejection === undefined) throw new TextClientError(unmatchedAcceptanceRejection(response.status, rejection));
      try { await authorize(signal); }
      catch (reason) { throw new TextClientError(reason instanceof TextClientError ? reason.code : "unavailable", true); }
      throw new TextAcceptanceRejectedError(expectedRejection.reason);
    }
    if (response.status === 403) throw new TextClientError(isConsentRequiredCode(await readRejectionCode(response, limits)) ? "consent_required" : "forbidden");
    if (!response.ok) throw new TextClientError(response.status === 401 ? "unauthorized" : response.status === 404 || response.status === 410 ? "not_found" : response.status === 409 ? "conflict" : method === "GET" ? "unavailable" : response.status >= 500 ? "unknown" : "invalid");
    if (expectedStatus !== undefined && response.status !== expectedStatus) throw new TextClientError(method === "GET" ? "invalid" : "unknown");
    let result: unknown;
    try { result = await readBoundedJson(response, { ...limits, maxBytes }); }
    catch { throw new TextClientError(method === "GET" ? "invalid" : "unknown"); }
    let garden: GardenSummary;
    try { garden = await authorize(signal); }
    catch (reason) { throw new TextClientError(reason instanceof TextClientError ? reason.code : "unavailable", method !== "GET"); }
    return { body: result, garden };
  }
  async function http(path: string, options: OrganizationHttpOptions): Promise<unknown> {
    return (await exchange(path, options)).body;
  }
  return { authorize, exchange, http, notify };
}
