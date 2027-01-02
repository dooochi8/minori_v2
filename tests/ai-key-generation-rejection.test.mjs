import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE, ORGANIZATION_COST_STOPPED_CODE, ORGANIZATION_COST_STOPPED_MESSAGE, organizationCostStoppedMessage } from "../packages/contracts/dist/index.js";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { createElement, useState } = await import("../apps/client/node_modules/react/index.js");
const { useTextGeneration } = await import("../apps/client/dist/types/app/text-generation/hooks.js");
const { useImageGeneration } = await import("../apps/client/dist/types/app/image-generation/hooks.js");
const { ExternalAiConsentStandingContext } = await import("../apps/client/dist/types/app/consent/external-ai-standing.js");
const { imageRefusalMessage } = await import("../apps/client/dist/types/app/image-generation/copy.js");

const SCOPE = { organizationId: "garden-1", userId: "user-1" };
const ORGANIZATIONS = { userId: SCOPE.userId, organizations: [{ id: SCOPE.organizationId, name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
const KEY_REFUSED = () => Response.json({ code: ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE }, { status: 403 });
const OTHER_REFUSED = () => Response.json({ code: "ORGANIZATION_FORBIDDEN", message: "この園を利用できません。" }, { status: 403 });

const COST_REFUSED = () => Response.json({ code: ORGANIZATION_COST_STOPPED_CODE, message: ORGANIZATION_COST_STOPPED_MESSAGE }, { status: 429 });
const SEARCH_COST_REFUSED = () => Response.json({ code: ORGANIZATION_COST_STOPPED_CODE, message: organizationCostStoppedMessage("ehon") }, { status: 429 });
const QUOTA_REFUSED = () => Response.json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, { status: 429 });
const published = (featureId) => Response.json([{ id: featureId, name: featureId, available: true, ui_type: "form" }]);

const textRefusal = (state) => state.submission?.cause ?? null;
const GENERATIONS = {
  mail: { useGeneration: useTextGeneration, refusal: textRefusal },
  nurie: { useGeneration: useImageGeneration, refusal: (state) => state.kind === "failed" && state.refusal.kind === "garden_stopped" ? state.refusal.stop : null },
};

async function openGeneration(featureId, answerRun, { initialStop = null, listed = published } = {}) {
  const { useGeneration } = GENERATIONS[featureId] ?? { useGeneration: useTextGeneration };
  const seen = { rechecks: 0 };
  const observe = (next) => Object.assign(seen, next);
  const Screen = () => createElement(ExternalAiConsentStandingContext, { value: "granted" }, createElement(Generation));
  function Generation() {
    const [gardenStop, setGardenStop] = useState(initialStop);
    const generation = useGeneration({ ...SCOPE, featureId, gardenStop, onGardenStopped: () => { observe({ rechecks: seen.rechecks + 1 }); } });
    observe({ generation, setGardenStop });
    return null;
  }
  const respond = async (url, init) => {
    if (url.includes("/api/v1/features")) return listed(featureId);
    return url.includes("/ai-runs") && init?.method === "POST" ? answerRun() : undefined;
  };
  const view = await renderSignedInRoute(Screen, `/ai/${featureId}`, ORGANIZATIONS, () => seen.generation?.availability === (initialStop ?? "available") || listed !== published, { respond });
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

  test(`${featureId}: 断られた後に運営が一時停止しても、キーの断りの表示は使えるに戻るまで残す`, async () => {
    const { seen, stop, unmount } = await openGeneration(featureId, KEY_REFUSED);
    try {
      await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
      await stop("ai_key_unavailable");
      await stop("suspended");
      assert.equal(refusal(seen.generation.state), "ai_key_unavailable");
      await stop(null);
      assert.equal(refusal(seen.generation.state), null);
    } finally {
      unmount();
    }
  });

  for (const [reason, refused] of [["権限", OTHER_REFUSED], ["利用上限", QUOTA_REFUSED]]) {
    test(`${featureId}: ${reason}の拒否では、園の状態を取り直さず、園の状態が変わっても断りを消さない`, async () => {
      const { seen, stop, unmount } = await openGeneration(featureId, refused);
      try {
        await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
        const { state } = seen.generation;
        assert.ok(["error", "failed"].includes(state.kind) || state.submission?.kind === "quota_rejected", JSON.stringify(state));
        assert.equal(seen.rechecks, 0);
        await stop("ai_key_unavailable");
        await stop(null);
        assert.deepEqual(seen.generation.state, state);
      } finally {
        unmount();
      }
    });
  }
}

test("nurie: 409 で断られた表示は、園の停止が付いて解けても消さない", async () => {
  const { seen, stop, unmount } = await openGeneration("nurie", () => new Response("{}", { status: 409 }));
  const conflict = { kind: "failed", refusal: { kind: "conflict" } };
  try {
    await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
    assert.ok(await waitUntil(() => seen.generation.state.kind === "failed"), JSON.stringify(seen.generation.state));
    for (const next of ["ai_key_unavailable", null]) {
      await stop(next);
      assert.equal(seen.generation.availability, next ?? "available");
      assert.deepEqual(seen.generation.state, conflict);
    }
  } finally {
    unmount();
  }
});

test("nurie: 止める額に達したと断られたら園の状態を取り直し、理由を出し、止める額が上がったら断りの表示を消す", async () => {
  const { seen, stop, unmount } = await openGeneration("nurie", COST_REFUSED);
  try {
    await act(async () => { await seen.generation.submit({ theme: "ライオン" }); });
    assert.ok(await waitUntil(() => seen.generation.state.kind === "failed"), JSON.stringify(seen.generation.state));
    assert.deepEqual(seen.generation.state, { kind: "failed", refusal: { kind: "garden_stopped", stop: "cost_stopped" } });
    assert.equal(seen.rechecks, 1);
    await stop("cost_stopped");
    assert.equal(seen.generation.availability, "cost_stopped");
    assert.equal(imageRefusalMessage(seen.generation.state.refusal), ORGANIZATION_COST_STOPPED_MESSAGE);
    await stop(null);
    assert.equal(seen.generation.state.kind, "idle");
    assert.equal(seen.generation.availability, "available");
  } finally {
    unmount();
  }
});

test("ehon: 止める額で断られたら園の状態を取り直し、理由を出し、止める額が上がったら断りの表示を消す", async () => {
  const { seen, stop, unmount } = await openGeneration("ehon", SEARCH_COST_REFUSED);
  try {
    await act(async () => { await seen.generation.submit({ looking_for: "雨の日の絵本" }); });
    assert.ok(await waitUntil(() => textRefusal(seen.generation.state) === "search_cost_stopped"), JSON.stringify(seen.generation.state));
    assert.equal(seen.rechecks, 1);
    await stop("search_cost_stopped");
    assert.equal(seen.generation.availability, "search_cost_stopped");
    await stop(null);
    assert.equal(textRefusal(seen.generation.state), null);
    assert.equal(seen.generation.availability, "available");
  } finally {
    unmount();
  }
});

test("mail: 開いたときに機能一覧を取れなくても、園のキーが使えるようになったら取り直す", async () => {
  const asked = [];
  let answer = () => new Response("", { status: 503 });
  const listed = (featureId) => {
    asked.push(featureId);
    return answer(featureId);
  };
  const { seen, stop, unmount } = await openGeneration("mail", KEY_REFUSED, { initialStop: "ai_key_unavailable", listed });
  try {
    assert.ok(await waitUntil(() => asked.length === 1));
    assert.equal(seen.generation.availability, "unpublished");
    answer = published;
    await stop(null);
    assert.ok(await waitUntil(() => seen.generation.availability === "available"));
    assert.equal(asked.length, 2);
    await stop("ai_key_unavailable");
    await stop(null);
    assert.equal(seen.generation.availability, "available");
    assert.equal(asked.length, 2, "公開と分かった後は、取り直さない");
  } finally {
    unmount();
  }
});
