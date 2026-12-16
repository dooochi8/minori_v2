import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  GARDEN_IDENTIFIER_MAX_LENGTH,
  GARDEN_LIST_MAX_ITEMS,
  GARDEN_NAME_MAX_LENGTH,
  GARDEN_RESPONSE_MAX_BYTES,
  GARDENS_PATH,
  chooseGardenId,
  createGardenAttemptGuard,
  fetchGardens,
  parseGardenResponse,
  selectGarden,
  canManageAnyGarden,
  selectedOwnedGarden,
  shellGardenStatus,
  toGardenState,
  selectedGardenSuspensions,
} from "../apps/client/dist/types/app/garden-model.js";

const gardens = [
  { id: "garden-a", name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [] },
  { id: "garden-b", name: "こもれび園", slug: "komorebi", role: "member", suspendedFeatureIds: [] },
];

test("園APIの最小projectionを検証し、重複や不正値を拒否する", () => {
  assert.deepEqual(parseGardenResponse({ userId: "user-a", organizations: gardens }), {
    userId: "user-a",
    organizations: gardens,
  });
  assert.deepEqual(parseGardenResponse({ userId: "user-a", organizations: [] }), {
    userId: "user-a",
    organizations: [],
  });
  assert.equal(parseGardenResponse({ organizations: gardens }), null);
  assert.equal(parseGardenResponse({ userId: "x".repeat(GARDEN_IDENTIFIER_MAX_LENGTH + 1), organizations: gardens }), null);
  assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], id: "" }] }), null);
  assert.equal(parseGardenResponse({ userId: "user-a", organizations: [gardens[0], gardens[0]] }), null);
  assert.equal(parseGardenResponse({ userId: "user-a", organizations: [gardens[0], { ...gardens[1], slug: gardens[0].slug }] }), null);
  assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], role: "owner,admin" }] }), null);
  for (const suspendedFeatureIds of [undefined, null, ["chat"], ["mail", "mail"], "mail"]) {
    assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], suspendedFeatureIds }] }), null, JSON.stringify(suspendedFeatureIds));
  }
  assert.deepEqual(parseGardenResponse({ userId: "user-a", organizations: gardens, email: "leak@example.test" }), {
    userId: "user-a",
    organizations: gardens,
  });
  assert.equal(parseGardenResponse({
    userId: "user-a",
    organizations: [{ ...gardens[0], id: "x".repeat(GARDEN_IDENTIFIER_MAX_LENGTH + 1) }],
  }), null);
  assert.equal(parseGardenResponse({
    userId: "user-a",
    organizations: [{ ...gardens[0], name: "x".repeat(GARDEN_NAME_MAX_LENGTH + 1) }],
  }), null);
  assert.equal(parseGardenResponse({
    userId: "user-a",
    organizations: Array.from({ length: GARDEN_LIST_MAX_ITEMS + 1 }, (_, index) => ({
      id: `garden-${index}`,
      name: `園${index}`,
      slug: `garden-${index}`,
      role: "member",
    })),
  }), null);
});

test("選んだ園で止めている AI App だけを返し、園が決まっていなければ空にする", () => {
  const stopped = [{ ...gardens[0], suspendedFeatureIds: ["mail", "nurie"] }, gardens[1]];
  assert.deepEqual([...selectedGardenSuspensions({ kind: "ready", gardens: stopped, selectedGardenId: "garden-a" })], ["mail", "nurie"]);
  assert.deepEqual([...selectedGardenSuspensions({ kind: "ready", gardens: stopped, selectedGardenId: "garden-b" })], []);
  assert.deepEqual([...selectedGardenSuspensions({ kind: "loading" })], []);
});

test("園APIの応答状態を未接続・401・失敗・取得済みに分ける", async () => {
  const requests = [];
  const request = async (input, init) => {
    requests.push({ input, init });
    return new Response(JSON.stringify({ userId: "user-a", organizations: gardens }), { status: 200 });
  };
  assert.deepEqual(await fetchGardens(request, undefined, "user-a"), {
    kind: "ready",
    userId: "user-a",
    gardens,
  });
  assert.equal(requests[0].input, GARDENS_PATH);
  assert.equal(requests[0].init.method, "GET");
  assert.equal(requests[0].init.credentials, "same-origin");

  let calledWithoutIdentity = false;
  assert.deepEqual(await fetchGardens(async () => {
    calledWithoutIdentity = true;
    return new Response("", { status: 200 });
  }), { kind: "identity_unavailable" });
  assert.equal(calledWithoutIdentity, false);

  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 404 }), undefined, "user-a"), { kind: "unconnected" });
  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 401 }), undefined, "user-a"), { kind: "unauthorized" });
  assert.deepEqual(await fetchGardens(async () => new Response("", { status: 503 }), undefined, "user-a"), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
  assert.deepEqual(await fetchGardens(async () => new Response(JSON.stringify({ userId: "user-b", organizations: gardens }), { status: 200 }), undefined, "user-a"), { kind: "identity_mismatch" });
  assert.deepEqual(await fetchGardens(async () => new Response("{}", { status: 200 }), undefined, "user-a"), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
  assert.deepEqual(await fetchGardens(async () => new Response("x".repeat(GARDEN_RESPONSE_MAX_BYTES + 1), { status: 200 }), undefined, "user-a"), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
  assert.deepEqual(await fetchGardens(async () => { throw new Error("network"); }, undefined, "user-a"), { kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" });
});

test("選択中の園を再取得後も維持し、所属外IDを選択できない", () => {
  const ready = toGardenState({ kind: "ready", userId: "user-a", gardens }, "garden-b");
  assert.deepEqual(ready, { kind: "ready", gardens, selectedGardenId: "garden-b" });
  assert.deepEqual(selectGarden(ready, "garden-a"), { kind: "ready", gardens, selectedGardenId: "garden-a" });
  assert.deepEqual(selectGarden(ready, "other-garden"), ready);
  assert.equal(chooseGardenId([gardens[1]], "garden-a"), "garden-b");
  assert.equal(chooseGardenId([], "garden-a"), null);
  assert.deepEqual(toGardenState({ kind: "ready", userId: "user-a", gardens: [] }), { kind: "empty" });
  assert.deepEqual(toGardenState({ kind: "identity_mismatch" }), {
    kind: "failed",
    message: "園情報を取得できませんでした。時間をおいて再度お試しください。",
  });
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

test("シェルの園状態はloadingだけを未接続にし、他のkindは保つ", () => {
  assert.equal(shellGardenStatus({ kind: "loading" }), "unconnected");
  assert.equal(shellGardenStatus({ kind: "unconnected" }), "unconnected");
  assert.equal(shellGardenStatus({ kind: "empty" }), "empty");
  assert.equal(shellGardenStatus({ kind: "failed", message: "取得できません" }), "failed");
  assert.equal(shellGardenStatus({
    kind: "ready",
    gardens: [],
    selectedGardenId: "garden-a",
  }), "ready");
});

test("園状態の変換はgarden-modelに一つあり、画面は園状態をシェルへ渡す", async () => {
  const routes = [
    "home.tsx",
    "mail.tsx",
    "runs.tsx",
    "run.tsx",
    "members.tsx",
    "invitation.tsx",
    "image-prep.tsx",
    "usage.tsx",
    "settings.tsx",
  ];
  const sources = await Promise.all(routes.map((name) =>
    readFile(new URL(`../apps/client/app/routes/${name}`, import.meta.url), "utf8"),
  ));
  const model = await readFile(new URL("../apps/client/app/garden-model.ts", import.meta.url), "utf8");
  const shell = await readFile(new URL("../apps/client/app/app-shell.tsx", import.meta.url), "utf8");
  assert.match(model, /export function shellGardenStatus/u);
  assert.equal((model.match(/function shellGardenStatus/gu) ?? []).length, 1);
  assert.match(shell, /shellGardenStatus\(/u);
  for (const source of sources) {
    assert.match(source, /gardenState=\{/u);
    assert.doesNotMatch(source, /shellGardenStatus/u);
    assert.doesNotMatch(source, /kind === "loading" \? "unconnected"/u);
  }
});

function readyWith(...roles) {
  return {
    kind: "ready",
    gardens: roles.map((role, index) => ({ id: `garden-${index}`, name: `園${index}`, slug: `garden-${index}`, role, suspendedFeatureIds: [] })),
    selectedGardenId: "garden-0",
  };
}

test("園の管理権限は、所属する園のどれかで園長か副管理者のときだけ持つ", () => {
  assert.equal(canManageAnyGarden(readyWith("member")), false);
  assert.equal(canManageAnyGarden(readyWith("member", "member")), false);
  assert.equal(canManageAnyGarden(readyWith("owner")), true);
  assert.equal(canManageAnyGarden(readyWith("admin")), true);
  assert.equal(canManageAnyGarden(readyWith("member", "admin")), true);
  assert.equal(canManageAnyGarden({ kind: "loading" }), false);
  assert.equal(canManageAnyGarden({ kind: "empty" }), false);
});

test("保持期間を変えられる園は、選択中の園で園長のときだけ返す", () => {
  assert.equal(selectedOwnedGarden(readyWith("owner"))?.id, "garden-0");
  assert.equal(selectedOwnedGarden(readyWith("admin")), undefined);
  assert.equal(selectedOwnedGarden(readyWith("member")), undefined);
  assert.equal(selectedOwnedGarden(readyWith("member", "owner")), undefined);
  assert.equal(selectedOwnedGarden({ ...readyWith("member", "owner"), selectedGardenId: "garden-1" })?.id, "garden-1");
  assert.equal(selectedOwnedGarden({ kind: "loading" }), undefined);
});
