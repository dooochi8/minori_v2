import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE } from "../packages/contracts/dist/index.js";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { useState } = await import("../apps/client/node_modules/react/index.js");
const { useTextGeneration } = await import("../apps/client/dist/types/app/text-generation/hooks.js");
const { useImageGeneration } = await import("../apps/client/dist/types/app/image-generation/hooks.js");

const SCOPE = { organizationId: "garden-1", userId: "user-1" };
const ORGANIZATIONS = { userId: SCOPE.userId, organizations: [{ id: SCOPE.organizationId, name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] } }] };
const KEY_REFUSED = () => Response.json({ code: ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE }, { status: 403 });
const OTHER_REFUSED = () => Response.json({ code: "ORGANIZATION_FORBIDDEN", message: "この園を利用できません。" }, { status: 403 });

const GENERATIONS = {
  mail: { useGeneration: useTextGeneration, refusal: (state) => state.submission?.cause ?? null },
  nurie: { useGeneration: useImageGeneration, refusal: (state) => state.kind === "failed" ? "ai_key_unavailable" : null },
};

async function openGeneration(featureId, answerRun) {
  const { useGeneration } = GENERATIONS[featureId];
  const seen = { rechecks: 0 };
  const observe = (next) => Object.assign(seen, next);
  function Screen() {
    const [gardenStop, setGardenStop] = useState(null);
    const generation = useGeneration({ ...SCOPE, featureId, gardenStop, onAiKeyUnavailable: () => { observe({ rechecks: seen.rechecks + 1 }); } });
    observe({ generation, setGardenStop });
    return null;
  }
  const respond = async (url, init) => {
    if (url.includes("/api/v1/features")) return Response.json([{ id: featureId, name: featureId, available: true, ui_type: "form" }]);
    return url.includes("/ai-runs") && init?.method === "POST" ? answerRun() : undefined;
  };
  const view = await renderSignedInRoute(Screen, `/ai/${featureId}`, ORGANIZATIONS, () => seen.generation?.availability === "available", { respond });
  assert.ok(view.ready, featureId);
  return { ...view, seen, stop: (value) => act(async () => { seen.setGardenStop(value); }) };
}

for (const [featureId, { refusal }] of Object.entries(GENERATIONS)) {
  test(`${featureId}: 園のキーが使えないと断られたら園の状態を取り直し、使えるに戻ったら断りの表示を消す`, async () => {
    const { seen, stop, unmount } = await openGeneration(featureId, KEY_REFUSED);
    try {
      await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
      assert.ok(await waitUntil(() => refusal(seen.generation.state) === "ai_key_unavailable"), JSON.stringify(seen.generation.state));
      assert.equal(seen.rechecks, 1);
      await stop("ai_key_unavailable");
      assert.equal(seen.generation.availability, "ai_key_unavailable");
      assert.equal(refusal(seen.generation.state), "ai_key_unavailable");
      await stop(null);
      assert.equal(refusal(seen.generation.state), null);
      assert.equal(seen.generation.state.kind, "idle");
      assert.equal(seen.generation.availability, "available", "機能一覧を取り直さなくても、生成できる");
    } finally {
      unmount();
    }
  });

  test(`${featureId}: ほかの理由の拒否では、園の状態を取り直さない`, async () => {
    const { seen, unmount } = await openGeneration(featureId, OTHER_REFUSED);
    try {
      await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
      assert.ok(await waitUntil(() => ["error", "failed"].includes(seen.generation.state.kind)), JSON.stringify(seen.generation.state));
      assert.equal(seen.rechecks, 0);
    } finally {
      unmount();
    }
  });
}
