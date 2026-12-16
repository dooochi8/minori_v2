import { decodeTextDraft, isTextRunResult, TEXT_HTTP_MAX_BYTES, type TextFeatureId, type TextRunFeatureId, type TextDocument, type TextShare, type TextVersion, type TextShareVisibility } from "@minori/contracts";
import { parseAiRunResponse, type AiRunRecord, type AiRunRequest } from "../ai-results/model.js";
import { createOrganizationHttp, isOrganizationIdentifier as identifier, parseOrganizationShare, pathSegment, TextClientError } from "../organization-http.js";

export { TextAcceptanceRejectedError, TextClientError } from "../organization-http.js";
export type TextFeatureAvailability = "available" | "unpublished" | "suspended";
export interface TextScope<F extends TextRunFeatureId = TextRunFeatureId> { readonly featureId: F; readonly organizationId: string; readonly userId: string }

export function createTextRunClient<F extends TextRunFeatureId>(scope: TextScope<F>, request: AiRunRequest = fetch) {
  return textRunMethods(scope, createOrganizationHttp(scope, request));
}

function textRunMethods<F extends TextRunFeatureId>(scope: TextScope<F>, { authorize, exchange, http }: ReturnType<typeof createOrganizationHttp>) {
  return {
    scope, authorize,
    async available(signal?: AbortSignal): Promise<TextFeatureAvailability> {
      const { body, garden } = await exchange("/features", { method: "GET", signal });
      if (!Array.isArray(body)) throw new TextClientError("invalid");
      if (garden.suspendedFeatureIds.includes(scope.featureId)) return "suspended";
      return body.some((item: unknown) => typeof item === "object" && item !== null && "id" in item && item.id === scope.featureId && "available" in item && item.available === true) ? "available" : "unpublished";
    },
    async submit(input: Readonly<Record<string, unknown>>, key: string, parentRunId?: string, signal?: AbortSignal): Promise<string> {
      const path = parentRunId ? `/ai-runs/${pathSegment(parentRunId)}/regenerations` : `/organizations/${pathSegment(scope.organizationId)}/ai-runs`;
      const body = parentRunId ? { input_override: input } : { feature_id: scope.featureId, input, file_ids: [] };
      const value = await http(path, { method: "POST", body, idempotencyKey: key, signal, expectedStatus: 202 });
      if (typeof value !== "object" || value === null || !("run_id" in value) || !identifier(value.run_id) || !("parent_run_id" in value) || value.parent_run_id !== (parentRunId ?? null)) throw new TextClientError("unknown");
      return value.run_id;
    },
    async run(runId: string, signal?: AbortSignal): Promise<AiRunRecord> {
      const value = await http(`/ai-runs/${pathSegment(runId)}`, { method: "GET", signal });
      const run = parseAiRunResponse(value, runId, scope.organizationId, scope.userId);
      if (run === null || "kind" in run || run.featureId !== scope.featureId || run.result?.kind === "image" || (run.result !== null && !isTextRunResult(scope.featureId, run.result.content))) throw new TextClientError("invalid");
      return run;
    },
  };
}
export type TextRunClient<F extends TextRunFeatureId = TextRunFeatureId> = ReturnType<typeof textRunMethods<F>>;

export function createTextClient<F extends TextFeatureId>(scope: TextScope<F>, request: AiRunRequest = fetch) {
  const organization = createOrganizationHttp(scope, request);
  const { http } = organization;
  function document(value: unknown, expectedArtifact?: string): TextDocument {
    if (typeof value !== "object" || value === null) throw new TextClientError("invalid");
    const d = value as Partial<TextDocument>;
    if (!identifier(d.id) || d.organization_id !== scope.organizationId || d.user_id !== scope.userId || d.feature_id !== scope.featureId || typeof d.artifact_id !== "string" || (expectedArtifact !== undefined && d.artifact_id !== expectedArtifact) || typeof d.revision !== "number" || !Number.isSafeInteger(d.revision) || d.revision < 1 || typeof d.text !== "string" || decodeTextDraft(scope.featureId, d.text) === null) throw new TextClientError("invalid");
    return d as TextDocument;
  }
  return {
    ...textRunMethods(scope, organization),
    async createDraft(artifactId: string, key: string, signal?: AbortSignal, initialText?: string) {
      if (initialText !== undefined && decodeTextDraft(scope.featureId, initialText) === null) throw new TextClientError("invalid");
      return document(await http(`/artifacts/${pathSegment(artifactId)}/drafts`, { method: "POST", body: initialText === undefined ? undefined : { initial_text: initialText }, idempotencyKey: key, signal }), artifactId);
    },
    async draft(draftId: string, signal?: AbortSignal) { return document(await http(`/drafts/${pathSegment(draftId)}`, { method: "GET", signal })); },
    async save(draft: TextDocument, text: string, createVersion: boolean, key: string, signal?: AbortSignal) {
      if (decodeTextDraft(scope.featureId, text) === null) throw new TextClientError("invalid");
      return document(await http(`/drafts/${pathSegment(draft.id)}`, { method: "PUT", body: { expected_revision: draft.revision, text, create_version: createVersion }, idempotencyKey: key, signal }), draft.artifact_id);
    },
    async versions(draftId: string, signal?: AbortSignal): Promise<readonly TextVersion[]> {
      const value = await http(`/drafts/${pathSegment(draftId)}/versions`, { method: "GET", signal, maxBytes: TEXT_HTTP_MAX_BYTES * 20 });
      if (typeof value !== "object" || value === null || !("items" in value) || !Array.isArray(value.items) || value.items.length > 20 || !value.items.every((item: unknown) => typeof item === "object" && item !== null && "version" in item && Number.isSafeInteger(item.version) && "text" in item && typeof item.text === "string" && decodeTextDraft(scope.featureId, item.text) !== null && "saved_at" in item && typeof item.saved_at === "string")) throw new TextClientError("invalid");
      return value.items as TextVersion[];
    },
    async restore(draft: TextDocument, version: number, key: string, signal?: AbortSignal) { return document(await http(`/drafts/${pathSegment(draft.id)}/versions/${version}/restore`, { method: "POST", body: { expected_revision: draft.revision }, idempotencyKey: key, signal }), draft.artifact_id); },
    async share(draft: TextDocument, visibility: TextShareVisibility, key: string, signal?: AbortSignal): Promise<TextShare> {
      const value = await http(`/artifacts/${pathSegment(draft.artifact_id)}/shares`, { method: "POST", body: { draft_id: draft.id, draft_revision: draft.revision, visibility }, idempotencyKey: key, signal });
      return snapshot(value);
    },
    async snapshot(shareId: string, signal?: AbortSignal) { return snapshot(await http(`/shared-artifacts/${pathSegment(shareId)}`, { method: "GET", signal })); },
    async revoke(shareId: string, key: string, reason?: string, signal?: AbortSignal) { return snapshot(await http(`/shared-artifacts/${pathSegment(shareId)}`, { method: "DELETE", body: reason ? { reason } : {}, idempotencyKey: key, signal })); },
  };
  function snapshot(value: unknown): TextShare {
    const parsed = parseOrganizationShare(value, scope.organizationId);
    if (parsed === null || parsed.feature_id !== scope.featureId) throw new TextClientError("invalid");
    return parsed;
  }
}
export type TextClient<F extends TextFeatureId = TextFeatureId> = ReturnType<typeof createTextClient<F>>;
export type TextRunClientFor<F extends TextRunFeatureId> = F extends TextFeatureId ? TextClient<F> : TextRunClient<F>;
