import assert from "node:assert/strict";
import test from "node:test";

import {
  GARDENS_PATH,
  chooseGardenId,
  createGardenAttemptGuard,
  fetchGardens,
  parseGardenResponse,
  selectGarden,
  toGardenState,
} from "../apps/client/app/garden-model.ts";

const gardens = [
  { id: "garden-a", name: "ひかり園", slug: "hikari", role: "owner" },
  { id: "garden-b", name: "こもれび園", slug: "komorebi", role: "member" },
];

test("園APIの最小projectionを検証し、重複や不正値を拒否する", () => {
  assert.deepEqual(parseGardenResponse({ organizations: gardens }), gardens);
  assert.deepEqual(parseGardenResponse({ organizations: [] }), []);
  assert.equal(parseGardenResponse({ organizations: [{ ...gardens[0], id: "" }] }), null);
  assert.equal(parseGardenResponse({ organizations: [gardens[0], gardens[0]] }), null);
  assert.equal(parseGardenResponse({ organizations: [gardens[0], { ...gardens[1], slug: gardens[0].slug }] }), null);
  assert.equal(parseGardenResponse({ organizations: [{ ...gardens[0], role: "owner,admin" }] }), null);
  assert.equal(parseGardenResponse({ organizations: gardens, email: "leak@example.test" }), gardens);
});

test("園APIの応答状態を未接続・401・失敗・取得済みに分ける", async () => {
  const requests = [];
  const request = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ organizations: gardens }), { status: 200 });
  };
  assert.deepEqual(await fetchGardens(request), { kind: "ready", gardens });
  assert.equal(requests[0].input, GARDENS_PATH);
  assert.equal(requests[0].init.method, "GET");
  assert.equal(requests[0].init.credentials, "same-origin");

  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 404 })), { kind: "unconnected" });
  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 401 })), { kind: "unauthorized" });
  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 503 })), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
  assert.deepEqual(await fetchGardens(async () => new Response("{}", { status: 200 })), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
  assert.deepEqual(await fetchGardens(async () => { throw new Error("network"); }), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
});

test("選択中の園を再取得後も維持し、所属外IDを選択できない", () => {
  const ready = toGardenState({ kind: "ready", gardens }, "garden-b");
  assert.deepEqual(ready, { kind: "ready", gardens, selectedGardenId: "garden-b" });
  assert.deepEqual(selectGarden(ready, "garden-a"), { kind: "ready", gardens, selectedGardenId: "garden-a" });
  assert.deepEqual(selectGarden(ready, "other-garden"), ready);
  assert.equal(chooseGardenId([gardens[1]], "garden-a"), "garden-b");
  assert.equal(chooseGardenId([], "garden-a"), null);
  assert.deepEqual(toGardenState({ kind: "ready", gardens: [] }), { kind: "empty" });
});

test("古い園API応答を現在の試行へ適用しない", () => {
  const guard = createGardenAttemptGuard();
  const first = guard.begin();
  const second = guard.begin();
  assert.equal(guard.isCurrent(first), false);
  assert.equal(guard.isCurrent(second), true);
  guard.invalidate();
  assert.equal(guard.isCurrent(second), false);
});
