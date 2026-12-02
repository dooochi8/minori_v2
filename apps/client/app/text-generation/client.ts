import { decodeTextDraft, isTextFeatureId, TEXT_HTTP_MAX_BYTES, type TextFeatureId, type TextDocument, type TextVersion, type TextShareVisibility } from "@minori/contracts";
import { restoreSession } from "../app-shell-model.js";
import { fetchGardens } from "../garden-model.js";
import { readBoundedJson } from "../bounded-json.js";
import { parseAiRunResponse, type AiRunRecord, type AiRunRequest } from "../ai-results/model.js";

export interface TextScope<F extends TextFeatureId = TextFeatureId> { readonly featureId: F; readonly organizationId: string; readonly userId: string }
export class TextClientError extends Error {
  constructor(readonly code: "unauthorized" | "forbidden" | "conflict" | "not_found" | "unknown" | "invalid" | "unavailable", readonly mutationMayHaveCommitted = false) { super(code); }
}
export class TextAcceptanceRejectedError extends Error {
  readonly reason = "quota_exceeded" as const;
}
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(value);
export const pathSegment = (value: string) => { if (!identifier(value)) throw new TextClientError("invalid"); return encodeURIComponent(value); };
const limits = { maxBytes: TEXT_HTTP_MAX_BYTES, tooLargeError: "TEXT_RESPONSE_TOO_LARGE", missingBodyError: "TEXT_RESPONSE_MISSING" };
export interface TextSnapshot {
  readonly id: string; readonly organization_id: string; readonly feature_id: TextFeatureId; readonly visibility: TextShareVisibility;
  readonly status: "active" | "revoked" | "deleted"; readonly content: string | null;
  readonly file_ids: readonly string[];
  readonly author_display: { readonly kind: "active" | "left" | "deleted"; readonly name: string | null };
  readonly viewer_is_author: boolean;
  readonly created_at: string; readonly retention_expires_at: string;
}

export function parseTextSnapshot(value: unknown, organizationId: string): TextSnapshot | null {
  if (typeof value !== "object" || value === null) return null;
  const s = value as Partial<TextSnapshot>;
  if (!identifier(s.id) || s.organization_id !== organizationId || !isTextFeatureId(s.feature_id) || !["organization", "administrators"].includes(String(s.visibility)) || !["active", "revoked", "deleted"].includes(String(s.status)) || (s.content !== null && (typeof s.content !== "string" || decodeTextDraft(s.feature_id, s.content) === null)) || !Array.isArray(s.file_ids) || s.file_ids.length !== 0 || typeof s.created_at !== "string" || typeof s.retention_expires_at !== "string" || typeof s.author_display !== "object" || s.author_display === null || !["active", "left", "deleted"].includes(String(s.author_display.kind)) || (s.author_display.name !== null && typeof s.author_display.name !== "string") || typeof s.viewer_is_author !== "boolean" || (s.viewer_is_author && (s.status !== "active" || s.author_display.kind !== "active")) || (s.status === "active" ? s.content === null : s.content !== null)) return null;
  return s as TextSnapshot;
}

export interface OrganizationScope { readonly organizationId: string; readonly userId: string }

export function createOrganizationHttp(scope: OrganizationScope, request: AiRunRequest = fetch) {
  async function authorize(signal?: AbortSignal) {
    if (!identifier(scope.userId) || !identifier(scope.organizationId)) throw new TextClientError("unauthorized");
    const session = await restoreSession(request, signal);
    if (session.kind === "error" || session.kind === "consent_required") throw new TextClientError("unavailable");
    if (session.kind !== "authenticated" || session.session.user.id !== scope.userId) throw new TextClientError("unauthorized");
    const gardens = await fetchGardens(request, signal, scope.userId);
    if (gardens.kind === "failed" || gardens.kind === "unconnected" || gardens.kind === "identity_unavailable") throw new TextClientError("unavailable");
    if (gardens.kind !== "ready" || !gardens.gardens.some((garden) => garden.id === scope.organizationId)) throw new TextClientError(gardens.kind === "unauthorized" || gardens.kind === "identity_mismatch" ? "unauthorized" : "forbidden");
    if (signal?.aborted) throw new TextClientError("unauthorized");
  }
  async function http(path: string, method: string, body?: unknown, key?: string, signal?: AbortSignal, maxBytes = TEXT_HTTP_MAX_BYTES, expectedStatus?: number): Promise<unknown> {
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

export function createTextClient<F extends TextFeatureId>(scope: TextScope<F>, request: AiRunRequest = fetch) {
  const { authorize, http } = createOrganizationHttp(scope, request);
  function document(value: unknown, expectedArtifact?: string): TextDocument {
    if (typeof value !== "object" || value === null) throw new TextClientError("invalid");
    const d = value as Partial<TextDocument>;
    if (!identifier(d.id) || d.organization_id !== scope.organizationId || d.user_id !== scope.userId || d.feature_id !== scope.featureId || typeof d.artifact_id !== "string" || (expectedArtifact !== undefined && d.artifact_id !== expectedArtifact) || typeof d.revision !== "number" || !Number.isSafeInteger(d.revision) || d.revision < 1 || typeof d.text !== "string" || decodeTextDraft(scope.featureId, d.text) === null) throw new TextClientError("invalid");
    return d as TextDocument;
  }
  return {
    scope, authorize,
    async available(signal?: AbortSignal): Promise<boolean> {
      const body = await http("/features", "GET", undefined, undefined, signal);
      if (!Array.isArray(body)) throw new TextClientError("invalid");
      return body.some((item: unknown) => typeof item === "object" && item !== null && "id" in item && item.id === scope.featureId && "available" in item && item.available === true);
    },
    async submit(input: Readonly<Record<string, unknown>>, key: string, parentRunId?: string, signal?: AbortSignal): Promise<string> {
      const path = parentRunId ? `/ai-runs/${pathSegment(parentRunId)}/regenerations` : `/organizations/${pathSegment(scope.organizationId)}/ai-runs`;
      const body = parentRunId ? { input_override: input } : { feature_id: scope.featureId, input, file_ids: [] };
      const value = await http(path, "POST", body, key, signal, TEXT_HTTP_MAX_BYTES, 202);
      if (typeof value !== "object" || value === null || !("run_id" in value) || !identifier(value.run_id) || !("parent_run_id" in value) || value.parent_run_id !== (parentRunId ?? null)) throw new TextClientError("unknown");
      return value.run_id;
    },
    async run(runId: string, signal?: AbortSignal): Promise<AiRunRecord> {
      const value = await http(`/ai-runs/${pathSegment(runId)}`, "GET", undefined, undefined, signal);
      const run = parseAiRunResponse(value, runId, scope.organizationId, scope.userId);
      if (run === null || "kind" in run || run.featureId !== scope.featureId || run.result?.kind === "image" || (run.result !== null && decodeTextDraft(scope.featureId, run.result.content) === null)) throw new TextClientError("invalid");
      return run;
    },
    async createDraft(artifactId: string, key: string, signal?: AbortSignal, initialText?: string) {
      if (initialText !== undefined && decodeTextDraft(scope.featureId, initialText) === null) throw new TextClientError("invalid");
      return document(await http(`/artifacts/${pathSegment(artifactId)}/drafts`, "POST", initialText === undefined ? undefined : { initial_text: initialText }, key, signal), artifactId);
    },
    async draft(draftId: string, signal?: AbortSignal) { return document(await http(`/drafts/${pathSegment(draftId)}`, "GET", undefined, undefined, signal)); },
    async save(draft: TextDocument, text: string, createVersion: boolean, key: string, signal?: AbortSignal) {
      if (decodeTextDraft(scope.featureId, text) === null) throw new TextClientError("invalid");
      return document(await http(`/drafts/${pathSegment(draft.id)}`, "PUT", { expected_revision: draft.revision, text, create_version: createVersion }, key, signal), draft.artifact_id);
    },
    async versions(draftId: string, signal?: AbortSignal): Promise<readonly TextVersion[]> {
      const value = await http(`/drafts/${pathSegment(draftId)}/versions`, "GET", undefined, undefined, signal, TEXT_HTTP_MAX_BYTES * 20);
      if (typeof value !== "object" || value === null || !("items" in value) || !Array.isArray(value.items) || value.items.length > 20 || !value.items.every((item: unknown) => typeof item === "object" && item !== null && "version" in item && Number.isSafeInteger(item.version) && "text" in item && typeof item.text === "string" && decodeTextDraft(scope.featureId, item.text) !== null && "saved_at" in item && typeof item.saved_at === "string")) throw new TextClientError("invalid");
      return value.items as TextVersion[];
    },
    async restore(draft: TextDocument, version: number, key: string, signal?: AbortSignal) { return document(await http(`/drafts/${pathSegment(draft.id)}/versions/${version}/restore`, "POST", { expected_revision: draft.revision }, key, signal), draft.artifact_id); },
    async share(draft: TextDocument, visibility: TextShareVisibility, key: string, signal?: AbortSignal): Promise<TextSnapshot> {
      const value = await http(`/artifacts/${pathSegment(draft.artifact_id)}/shares`, "POST", { draft_id: draft.id, draft_revision: draft.revision, visibility }, key, signal);
      return snapshot(value);
    },
    async snapshot(shareId: string, signal?: AbortSignal) { return snapshot(await http(`/shared-artifacts/${pathSegment(shareId)}`, "GET", undefined, undefined, signal)); },
    async revoke(shareId: string, key: string, reason?: string, signal?: AbortSignal) { return snapshot(await http(`/shared-artifacts/${pathSegment(shareId)}`, "DELETE", reason ? { reason } : {}, key, signal)); },
  };
  function snapshot(value: unknown): TextSnapshot {
    const parsed = parseTextSnapshot(value, scope.organizationId);
    if (parsed === null || parsed.feature_id !== scope.featureId) throw new TextClientError("invalid");
    return parsed;
  }
}
export type TextClient<F extends TextFeatureId = TextFeatureId> = ReturnType<typeof createTextClient<F>>;
