import { decodeTextShare, TEXT_HTTP_MAX_BYTES, type TextShare } from "@minori/contracts";

import { restoreSession } from "./app-shell-model.js";
import { readBoundedJson } from "./bounded-json.js";
import { fetchGardens, type GardenSummary } from "./garden-model.js";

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

export class TextClientError extends Error {
  constructor(readonly code: "unauthorized" | "forbidden" | "conflict" | "not_found" | "unknown" | "invalid" | "unavailable", readonly mutationMayHaveCommitted = false) { super(code); }
}
export class TextAcceptanceRejectedError extends Error {
  readonly reason = "quota_exceeded" as const;
}

export const isOrganizationIdentifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value);
export const pathSegment = (value: string) => { if (!isOrganizationIdentifier(value)) throw new TextClientError("invalid"); return encodeURIComponent(value); };
const limits = { maxBytes: TEXT_HTTP_MAX_BYTES, tooLargeError: "TEXT_RESPONSE_TOO_LARGE", missingBodyError: "TEXT_RESPONSE_MISSING" };

export function parseOrganizationShare(value: unknown, organizationId: string): TextShare | null {
  const share = decodeTextShare(value);
  return share?.organization_id === organizationId ? share : null;
}

export function createOrganizationHttp(scope: OrganizationScope, request: OrganizationRequest = fetch) {
  async function authorize(signal?: AbortSignal): Promise<GardenSummary> {
    if (!isOrganizationIdentifier(scope.userId) || !isOrganizationIdentifier(scope.organizationId)) throw new TextClientError("unauthorized");
    const session = await restoreSession(request, signal);
    if (session.kind === "error" || session.kind === "consent_required") throw new TextClientError("unavailable");
    if (session.kind !== "authenticated" || session.session.user.id !== scope.userId) throw new TextClientError("unauthorized");
    const gardens = await fetchGardens(request, signal, scope.userId);
    if (gardens.kind === "failed" || gardens.kind === "unconnected" || gardens.kind === "identity_unavailable") throw new TextClientError("unavailable");
    const garden = gardens.kind === "ready" ? gardens.gardens.find((candidate) => candidate.id === scope.organizationId) : undefined;
    if (garden === undefined) throw new TextClientError(gardens.kind === "unauthorized" || gardens.kind === "identity_mismatch" ? "unauthorized" : "forbidden");
    if (signal?.aborted) throw new TextClientError("unauthorized");
    return garden;
  }
  async function http(path: string, { method, body, idempotencyKey: key, signal, maxBytes = TEXT_HTTP_MAX_BYTES, expectedStatus }: OrganizationHttpOptions): Promise<unknown> {
    await authorize(signal);
    let response: Response;
    try {
      response = await request(`/api/v1${path}`, { method, credentials: "same-origin", ...(signal ? { signal } : {}),
        headers: { "X-Minori-Organization-Id": scope.organizationId, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(key ? { "Idempotency-Key": key } : {}) },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    } catch { throw new TextClientError(method === "GET" ? "unavailable" : "unknown"); }
    if (expectedStatus === 202 && response.status === 429) {
      let rejection: unknown;
      try { rejection = await readBoundedJson(response, { ...limits, maxBytes }); }
      catch { throw new TextClientError("unknown"); }
      if (typeof rejection !== "object" || rejection === null || Array.isArray(rejection) || Object.keys(rejection).sort().join(",") !== "code,message" || !("code" in rejection) || rejection.code !== "QUOTA_EXCEEDED" || !("message" in rejection) || rejection.message !== "利用枠を超えています。") throw new TextClientError("unknown");
      try { await authorize(signal); }
      catch (reason) { throw new TextClientError(reason instanceof TextClientError ? reason.code : "unavailable", true); }
      throw new TextAcceptanceRejectedError();
    }
    if (!response.ok) throw new TextClientError(response.status === 401 ? "unauthorized" : response.status === 403 ? "forbidden" : response.status === 404 || response.status === 410 ? "not_found" : response.status === 409 ? "conflict" : method === "GET" ? "unavailable" : response.status >= 500 ? "unknown" : "invalid");
    if (expectedStatus !== undefined && response.status !== expectedStatus) throw new TextClientError(method === "GET" ? "invalid" : "unknown");
    let result: unknown;
    try { result = await readBoundedJson(response, { ...limits, maxBytes }); }
    catch { throw new TextClientError(method === "GET" ? "invalid" : "unknown"); }
    try { await authorize(signal); }
    catch (reason) { throw new TextClientError(reason instanceof TextClientError ? reason.code : "unavailable", method !== "GET"); }
    return result;
  }
  return { authorize, http };
}
