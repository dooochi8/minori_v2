import { SEARCHED_TEXT_FEATURE_IDS, encodeSearchedOutput } from "../../packages/contracts/dist/index.js";

export const USER = "user-1";
export const GARDEN = "garden-1";
const EXPIRES = "2027-03-29T00:00:00.000Z";
const CREATED = "2026-12-29T00:00:00.000Z";

export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

export function organizations(ids = [GARDEN]) {
  return { userId: USER, organizations: ids.map((id) => ({ id, name: `${id}園`, slug: id, role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } })) };
}

export const savedResult = (featureId, output) => SEARCHED_TEXT_FEATURE_IDS.includes(featureId) ? encodeSearchedOutput({ output, sources: [] }) : output;

export function textAppServer(featureId, generated, { available = true } = {}) {
  const requests = [];
  const drafts = new Map();
  const server = { requests, drafts, acceptRun: null, intercept: null, runs: 0, runOverrides: {} };
  const accept = (parentRunId) => {
    server.runs += 1;
    return json({ run_id: `run-${server.runs}`, parent_run_id: parentRunId, status: "queued" }, 202);
  };
  server.respond = async (url, init) => {
    const { pathname } = new URL(url, "http://screen.invalid");
    const method = init?.method ?? "GET";
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    const path = pathname.replace("/api/v1", "");
    if (method !== "GET") requests.push({ method, path, body, key: new Headers(init.headers).get("idempotency-key") });
    const intercepted = await server.intercept?.({ method, path, body });
    if (intercepted !== undefined) return intercepted;
    if (path === "/features") return json([{ id: featureId, available }]);
    const parent = path.match(/^\/ai-runs\/([^/]+)\/regenerations$/u)?.[1] ?? null;
    if (parent !== null || path === `/organizations/${GARDEN}/ai-runs`) return await server.acceptRun?.() ?? accept(parent);
    const runId = path.match(/^\/ai-runs\/([^/]+)$/u)?.[1];
    if (runId !== undefined) {
      return json({
        run_id: runId, parent_run_id: null, organization_id: GARDEN, user_id: USER, feature_id: featureId, status: "succeeded", settlement_status: "settled",
        outcome: { kind: "completed", code: null }, artifact_ids: [`artifact-${runId}`],
        result: { reference: `artifact-${runId}`, kind: "text", content: savedResult(featureId, JSON.stringify(generated)) },
        ...server.runOverrides,
      });
    }
    const artifactId = path.match(/^\/artifacts\/([^/]+)\/drafts$/u)?.[1];
    if (artifactId !== undefined) {
      const id = `draft-${artifactId}`;
      if (!drafts.has(id)) drafts.set(id, { id, artifact_id: artifactId, organization_id: GARDEN, user_id: USER, feature_id: featureId, revision: 1, text: body?.initial_text ?? JSON.stringify(generated), versions: [] });
      const { versions: _versions, ...document } = drafts.get(id);
      return json(document);
    }
    const draftPath = path.match(/^\/drafts\/([^/]+)(\/versions)?$/u);
    if (draftPath !== null) {
      const draft = drafts.get(draftPath[1]);
      if (draftPath[2] !== undefined) return json({ items: draft.versions });
      if (method === "PUT") {
        draft.revision += 1;
        draft.text = body.text;
        if (body.create_version) draft.versions.push({ version: draft.versions.length + 1, text: body.text, saved_at: CREATED });
      }
      const { versions: _versions, ...document } = draft;
      return json(document);
    }
    if (/^\/artifacts\/[^/]+\/shares$/u.test(path)) {
      const draft = drafts.get(body.draft_id);
      return json({ id: "share-1", organization_id: GARDEN, feature_id: featureId, visibility: body.visibility, status: "active", content: draft.text, file_ids: [], author_display: { kind: "active", name: "みのり先生" }, viewer_is_author: true, created_at: CREATED, retention_expires_at: EXPIRES });
    }
    return undefined;
  };
  return server;
}
