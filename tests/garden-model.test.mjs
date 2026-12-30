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
  shellGardenNotice,
  toGardenState,
  gardenFeatureStop,
  gardenGenerationStop,
  selectedGenerationBlock,
  selectedGarden,
  selectedManagedGarden,
} from "../apps/client/dist/types/app/garden-model.js";

const gardens = [
  { id: "garden-a", name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
  { id: "garden-b", name: "こもれび園", slug: "komorebi", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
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
  for (const suspendedFeatureIds of [undefined, null, "mail", ["mail", "mail"], ["chat", "chat"], ["mail", 1], [null], [["mail"]]]) {
    assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], suspendedFeatureIds }] }), null, JSON.stringify(suspendedFeatureIds));
  }
  for (const aiKeys of [
    undefined, null, [], {}, { blockedFeatureIds: [] }, { failingProviders: [] },
    { blockedFeatureIds: "mail", failingProviders: [] }, { blockedFeatureIds: ["mail", "mail"], failingProviders: [] }, { blockedFeatureIds: ["mail", 1], failingProviders: [] },
    { blockedFeatureIds: [], failingProviders: [], total: 1 }, { blockedFeatureIds: [], failingProviders: ["openai"] }, { blockedFeatureIds: [], failingProviders: ["google", "google"] },
  ]) {
    assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], aiKeys }] }), null, JSON.stringify(aiKeys));
  }
  for (const aiCost of [
    undefined, null, [], {}, { reached: null, stoppedFeatureIds: [] }, { reached: null, stopLineBelowOneImage: false }, { stoppedFeatureIds: [], stopLineBelowOneImage: false },
    { reached: "over", stoppedFeatureIds: [], stopLineBelowOneImage: false }, { reached: null, stoppedFeatureIds: "nurie", stopLineBelowOneImage: false }, { reached: null, stoppedFeatureIds: ["nurie", null], stopLineBelowOneImage: false },
    { reached: "stop", stoppedFeatureIds: ["nurie", "nurie"], stopLineBelowOneImage: false }, { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: null },
    { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false, total: 1 },
  ]) {
    assert.equal(parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], aiCost }] }), null, JSON.stringify(aiCost));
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

const UNKNOWN_FEATURE_ID = "app-from-a-newer-release";

function featureIdListPaths(value, path = []) {
  return Object.entries(value).flatMap(([key, entry]) => {
    if (Array.isArray(entry)) return key.endsWith("FeatureIds") ? [[...path, key]] : [];
    return typeof entry === "object" && entry !== null ? featureIdListPaths(entry, [...path, key]) : [];
  });
}

function withListAt(garden, [key, ...rest], list) {
  return { ...garden, [key]: rest.length === 0 ? list : withListAt(garden[key], rest, list) };
}

test("園の一覧のどの App の id の並びに知らない id が混ざっても、園を残して知らない id だけを読み飛ばす", () => {
  const paths = featureIdListPaths(gardens[0]);
  assert.deepEqual(paths.map((path) => path.join(".")), ["suspendedFeatureIds", "aiKeys.blockedFeatureIds", "aiCost.stoppedFeatureIds"]);
  for (const path of paths) {
    const read = (list) => parseGardenResponse({ userId: "user-a", organizations: [withListAt(gardens[0], path, list), gardens[1]] });
    const label = path.join(".");
    assert.deepEqual(read([UNKNOWN_FEATURE_ID, "nurie"]), { userId: "user-a", organizations: [withListAt(gardens[0], path, ["nurie"]), gardens[1]] }, label);
    assert.deepEqual(read([UNKNOWN_FEATURE_ID]), { userId: "user-a", organizations: gardens }, label);
    assert.equal(read([UNKNOWN_FEATURE_ID, 1]), null, label);
    assert.equal(read([UNKNOWN_FEATURE_ID, UNKNOWN_FEATURE_ID]), null, label);
  }
});

test("額で止める App の並びに、この画面が額で止めない App が入っていても、園の一覧を残す", () => {
  const parsed = parseGardenResponse({ userId: "user-a", organizations: [{ ...gardens[0], aiCost: { reached: "stop", stoppedFeatureIds: ["mail", "nurie"], stopLineBelowOneImage: false } }] });
  assert.deepEqual(parsed?.organizations[0].aiCost, { reached: "stop", stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false });
});

test("知らない App と一緒に止めた App は、更新前の画面でも一時停止中になる", async () => {
  const organizations = [{ ...gardens[0], suspendedFeatureIds: [UNKNOWN_FEATURE_ID, "mail"] }, gardens[1]];
  const result = await fetchGardens(async () => Response.json({ userId: "user-a", organizations }), undefined, "user-a");
  const state = toGardenState(result);
  assert.equal(state.kind, "ready");
  assert.deepEqual(state.gardens.map((garden) => garden.id), ["garden-a", "garden-b"]);
  assert.deepEqual(["mail", "nurie"].map((featureId) => gardenFeatureStop(selectedGarden(state), featureId)), ["suspended", null]);
});

test("選んだ園の AI App が使えない理由は、運営の一時停止をキーより先に返す", () => {
  const stopped = [{ ...gardens[0], suspendedFeatureIds: ["mail"], aiKeys: { blockedFeatureIds: ["mail", "nurie"], failingProviders: [] } }, gardens[1]];
  const stopOf = (selectedGardenId, featureId) => gardenFeatureStop(selectedGarden({ kind: "ready", gardens: stopped, selectedGardenId }), featureId);
  assert.equal(stopOf("garden-a", "mail"), "suspended");
  assert.equal(stopOf("garden-a", "nurie"), "ai_key_unavailable");
  assert.equal(stopOf("garden-a", "geki"), null);
  assert.equal(stopOf("garden-b", "mail"), null);
  assert.equal(gardenFeatureStop(selectedGarden({ kind: "loading" }), "mail"), null);
});

test("キーが無くて使えない案内は、園長には登録を、ほかの人には園長へ伝えることを勧める", () => {
  const blockFor = (role, overrides = {}) => selectedGenerationBlock({
    kind: "ready", selectedGardenId: "garden-a",
    gardens: [{ ...gardens[0], role, aiKeys: { blockedFeatureIds: ["mail"], failingProviders: [] }, ...overrides }],
  }, "mail");
  assert.deepEqual(["owner", "admin", "member"].map((role) => blockFor(role)), [{ stop: "ai_key_unavailable", reader: "owner" }, { stop: "ai_key_unavailable", reader: "staff" }, { stop: "ai_key_unavailable", reader: "staff" }]);
  assert.equal(blockFor("owner", { suspendedFeatureIds: ["mail"] }), null, "運営の一時停止中はキーを登録しても使えないので、登録を勧めない");
  assert.equal(blockFor("owner", { aiKeys: { blockedFeatureIds: ["nurie"], failingProviders: [] } }), null);
  assert.equal(selectedGenerationBlock({ kind: "loading" }, "mail"), null);
});

test("止める額に達した園で作れないのは画像だけで、一時停止とキーの不足を先に伝える", () => {
  const nurieStopped = { reached: "stop", stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false };
  const gardenWith = (overrides) => ({ ...gardens[0], aiCost: nurieStopped, ...overrides });
  assert.deepEqual(["nurie", "illust", "mail"].map((featureId) => gardenGenerationStop(gardenWith(), featureId)), ["cost_stopped", null, null]);
  assert.equal(gardenGenerationStop(gardenWith({ suspendedFeatureIds: ["nurie"] }), "nurie"), "suspended");
  assert.equal(gardenGenerationStop(gardenWith({ aiKeys: { blockedFeatureIds: ["nurie"], failingProviders: [] } }), "nurie"), "ai_key_unavailable");
  assert.deepEqual(["nurie", "illust"].map((featureId) => gardenGenerationStop(gardenWith({ aiCost: { ...nurieStopped, stopLineBelowOneImage: true } }), featureId)), ["stop_line_below_one_image", null]);
  assert.equal(gardenGenerationStop(undefined, "nurie"), null);
  const blockFor = (role) => selectedGenerationBlock({ kind: "ready", selectedGardenId: "garden-a", gardens: [gardenWith({ role })] }, "nurie");
  assert.deepEqual(["owner", "admin", "member"].map((role) => blockFor(role).reader), ["owner", "staff", "staff"]);
  assert.equal(blockFor("member").stop, "cost_stopped");
});

test("キーの設定欄は、選んだ園の園長と副管理者にだけ出す", () => {
  const managed = (role) => selectedManagedGarden({ kind: "ready", gardens: [{ ...gardens[0], role }], selectedGardenId: "garden-a" })?.id;
  assert.deepEqual(["owner", "admin", "member"].map(managed), ["garden-a", "garden-a", undefined]);
  assert.equal(selectedManagedGarden({ kind: "empty" }), undefined);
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

test("シェルの園の案内は未接続・所属なし・失敗だけで、読み込み中と園を選べているときは出さない", () => {
  assert.equal(shellGardenNotice({ kind: "loading" }), null);
  assert.equal(shellGardenNotice({ kind: "unconnected" }), "unconnected");
  assert.equal(shellGardenNotice({ kind: "empty" }), "empty");
  assert.equal(shellGardenNotice({ kind: "failed", message: "取得できません" }), "failed");
  assert.equal(shellGardenNotice({
    kind: "ready",
    gardens: [],
    selectedGardenId: "garden-a",
  }), null);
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
  assert.match(model, /export function shellGardenNotice/u);
  assert.equal((model.match(/function shellGardenNotice/gu) ?? []).length, 1);
  assert.match(shell, /shellGardenNotice\(/u);
  for (const source of sources) {
    assert.match(source, /gardenState=\{/u);
    assert.doesNotMatch(source, /shellGardenNotice/u);
  }
});

function readyWith(...roles) {
  return {
    kind: "ready",
    gardens: roles.map((role, index) => ({ id: `garden-${index}`, name: `園${index}`, slug: `garden-${index}`, role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } })),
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
