import { AI_FEATURE_SUSPENDED_CODE, AI_FEATURE_SUSPENDED_MESSAGE, EXTERNAL_AI_CONSENT_REQUIRED_CODE, isOneOf, isPublicApiError, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, decodeTextShare, ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_COST_STOPPED_CODE, ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, QUOTA_EXCEEDED_CODE, TEXT_HTTP_MAX_BYTES, type FORM_RUN_REPLAY, type FormRunRefusalCode, type TextShare } from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "./api-mutation.js";
import { restoreSession, type SessionState } from "./app-shell-model.js";
import { readBoundedJson } from "./bounded-json.js";
import { fetchGardens, gardenAccess, type GardenSummary } from "./garden-model.js";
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
const ACCEPTANCE_REJECTIONS = {
  [QUOTA_EXCEEDED_CODE]: { status: 429, message: "利用枠を超えています。", reason: "quota_exceeded" },
  [AI_FEATURE_SUSPENDED_CODE]: { status: 403, message: AI_FEATURE_SUSPENDED_MESSAGE, reason: "feature_suspended" },
  [EXTERNAL_AI_CONSENT_REQUIRED_CODE]: { status: 403, message: EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, reason: "external_ai_consent_required" },
  [ORGANIZATION_AI_KEY_UNAVAILABLE_CODE]: { status: 403, message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, reason: "ai_key_unavailable" },
  [ORGANIZATION_COST_STOPPED_CODE]: { status: 429, message: ORGANIZATION_SEARCH_COST_STOPPED_MESSAGE, reason: "search_cost_stopped" },
} as const satisfies Readonly<Record<FormRunRefusalCode, Readonly<{ status: 403 | 429; message: string; reason: string }>>>;
export type TextAcceptanceRejection = (typeof ACCEPTANCE_REJECTIONS)[FormRunRefusalCode]["reason"];
export type ReplayRefusal = {
  [Code in FormRunRefusalCode]: (typeof FORM_RUN_REPLAY)[Code] extends "refused" ? (typeof ACCEPTANCE_REJECTIONS)[Code]["reason"] : never;
}[FormRunRefusalCode];
export const TEXT_ACCEPTANCE_REJECTIONS: readonly TextAcceptanceRejection[] = Object.values(ACCEPTANCE_REJECTIONS).map(({ reason }) => reason);
export const isTextAcceptanceRejection = (reason: string): reason is TextAcceptanceRejection => isOneOf(TEXT_ACCEPTANCE_REJECTIONS, reason);
export class TextAcceptanceRejectedError extends Error {
  constructor(readonly reason: TextAcceptanceRejection) { super(reason); }
}

export const isOrganizationIdentifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value);
export const pathSegment = (value: string) => { if (!isOrganizationIdentifier(value)) throw new TextClientError("invalid"); return encodeURIComponent(value); };
const limits = { maxBytes: TEXT_HTTP_MAX_BYTES, tooLargeError: "TEXT_RESPONSE_TOO_LARGE", missingBodyError: "TEXT_RESPONSE_MISSING" };

function isAcceptanceRefusalCode(code: string): code is FormRunRefusalCode {
  return Object.hasOwn(ACCEPTANCE_REJECTIONS, code);
}

function matchedAcceptanceRejection(status: number, rejection: unknown): TextAcceptanceRejection | null {
  if (!isPublicApiError(rejection) || Object.keys(rejection).sort().join(",") !== "code,message" || !isAcceptanceRefusalCode(rejection.code)) return null;
  const expected = ACCEPTANCE_REJECTIONS[rejection.code];
  return expected.status === status && expected.message === rejection.message ? expected.reason : null;
}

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
    const access = gardenAccess(await fetchGardens(request, signal, scope.userId), scope.organizationId);
    if (access.kind === "rejected") throw new TextClientError(access.reason);
    if (signal?.aborted) throw new TextClientError("unauthorized");
    return access.garden;
  }
  async function exchange(path: string, { method, body, idempotencyKey: key, signal, maxBytes = TEXT_HTTP_MAX_BYTES, expectedStatus }: OrganizationHttpOptions): Promise<Readonly<{ body: unknown; garden: GardenSummary }>> {
    await authorize(signal);
    let response: Response;
    try {
      response = await request(`/api/v1${path}`, { method, credentials: "same-origin", ...(signal ? { signal } : {}),
        headers: { ...organizationHeaders(body), ...(key ? { "Idempotency-Key": key } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new TextClientError(method === "GET" ? "unavailable" : "unknown"); }
    if (expectedStatus === 202 && Object.values(ACCEPTANCE_REJECTIONS).some(({ status }) => status === response.status)) {
      let rejection: unknown;
      try { rejection = await readBoundedJson(response, { ...limits, maxBytes }); }
      catch { throw new TextClientError(response.status === 403 ? "forbidden" : "unknown"); }
      const reason = matchedAcceptanceRejection(response.status, rejection);
      if (reason === null) throw new TextClientError(unmatchedAcceptanceRejection(response.status, rejection));
      try { await authorize(signal); }
      catch (error) { throw new TextClientError(error instanceof TextClientError ? error.code : "unavailable", true); }
      throw new TextAcceptanceRejectedError(reason);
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
