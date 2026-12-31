import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { register } from "node:module";
import test from "node:test";

import {
  isOpsSupportGrantList, isOpsSupportResource, isSupportGrantList, SUPPORT_GRANT_MAX_MS, SUPPORT_VIEW_CONSENT_VERSION, SUPPORT_VIEW_EXPLANATION,
  validateSupportGrantInput,
} from "../packages/contracts/dist/index.js";
import { MinEvent, buttonsNamed, enterValue, findAll, installMinDom, textsByRole } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderRoute, renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { SupportAccessPanel, SupportAccessSettingsCard } = await import("../apps/client/dist/types/app/support-access/panel.js");
const { OpsSupportAccessSection } = await import("../apps/client/dist/types/app/ops/support-access.js");
const { default: Ops } = await import("../apps/client/dist/types/app/routes/ops.js");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
const { default: SharedArtifact } = await import("../apps/client/dist/types/app/routes/shared-artifact.js");
const { RunDetailView } = await import("../apps/client/dist/types/app/ai-results/components.js");

const GARDEN = "garden-a";
const NOW = Date.parse("2026-12-31T03:00:00.000Z");
const DAY_MS = 86_400_000;
const at = (offset) => new Date(NOW + offset).toISOString();
const RUN_TARGET = { resourceType: "ai_run", resourceId: "run-1" };

function grant(id, overrides = {}) {
  return {
    id, organization_id: GARDEN, resource_type: "ai_run", resource_ids: ["run-1"], reason: `${id}の相談`,
    granted_at: at(-DAY_MS), expires_at: at(DAY_MS), granted_by_viewer: true, in_effect: true, ...overrides,
  };
}

function refusal(status, code, message = "x") {
  return Response.json({ code, message }, { status });
}

function fakeApi({ grants = [], list, create, revoke } = {}) {
  assert.ok(isSupportGrantList({ organization_id: GARDEN, grants }), "試験の一覧は契約を満たすこと");
  const calls = [];
  const request = async (input, init) => {
    const path = String(input);
    calls.push({ path, method: init.method, headers: init.headers, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    if (init.method === "GET") return list?.() ?? Response.json({ organization_id: GARDEN, grants });
    if (init.method === "DELETE") return revoke?.() ?? Response.json({ revoked: true });
    return create?.(calls.at(-1).body) ??
      Response.json({ grant_id: "granted", consent_id: "consent", expires_at: calls.at(-1).body.expires_at }, { status: 201 });
  };
  return { request, sent: (method) => calls.filter((call) => call.method === method) };
}

const settle = () => act(async () => { await new Promise((resolve) => setImmediate(resolve)); });

async function show(Component, props, readyWhen = (container) => !/確認しています|読み込んでいます/u.test(container.textContent)) {
  const view = await renderRoute(() => createElement(Component, props), "/", readyWhen);
  assert.ok(view.ready, view.container.textContent.slice(0, 400));
  const { container } = view;
  const field = (label) => {
    const [found] = findAll(container, (node) => node.tagName === "LABEL" && node.textContent === label);
    assert.ok(found, `${label} の欄がない: ${container.textContent}`);
    const id = found.getAttribute("for");
    return findAll(container, (node) => node.getAttribute("id") === id)[0];
  };
  return {
    ...view,
    text: () => container.textContent,
    field,
    enter: (label, value) => act(async () => { enterValue(field(label), value); }),
    async click(name) {
      const [button] = buttonsNamed(container, name);
      assert.ok(button, `${name} のボタンがない: ${container.textContent}`);
      await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
      await settle();
    },
    async submit() {
      const [form] = findAll(container, (node) => node.tagName === "FORM");
      await act(async () => { form.dispatchEvent(new MinEvent("submit", { bubbles: true })); });
      await settle();
    },
    alerts: () => textsByRole(container, "alert"),
    statuses: () => textsByRole(container, "status").filter((text) => text !== ""),
  };
}

function showPanel(api, now = () => NOW) {
  return show(SupportAccessPanel, { organizationId: GARDEN, target: RUN_TARGET, request: api.request, now });
}

const focusedNotice = () => document.activeElement?.getAttribute("data-kind") === "done" ? document.activeElement.textContent : "";

async function fillGrant(view, period = "day") {
  await view.click("サポートに見せる");
  await view.enter("担当者コード", " operator-1 ");
  await view.enter("相談の内容", "結果の文が途中で切れています");
  await view.enter("見られる期間", period);
}

test("許可の欄は、この対象に効いている許可だけを出し、ほかの対象と期限切れの許可は出さない", async () => {
  const view = await showPanel(fakeApi({ grants: [
    grant("this-run"), grant("other-run", { resource_ids: ["run-2"] }), grant("shared", { resource_type: "shared_artifact" }),
    grant("expired", { expires_at: at(-1) }),
  ] }));
  try {
    assert.match(view.text(), /2027\/1\/1 12:00まで見せています/u);
    assert.match(view.text(), /this-runの相談/u);
    assert.doesNotMatch(view.text(), /other-run|shared|expired/u);
  } finally {
    view.unmount();
  }
});

for (const [period, expectedMs] of [["day", DAY_MS], ["three-days", 3 * DAY_MS], ["week", SUPPORT_GRANT_MAX_MS - 5 * 60_000]]) {
  test(`見られる期間 ${period} を選ぶと、契約を満たす入力をその期限で送る`, async () => {
    const api = fakeApi();
    const view = await showPanel(api);
    try {
      await fillGrant(view, period);
      await view.submit();
      const [{ path, body, headers }] = api.sent("POST");
      assert.equal(path, "/api/v1/support-access-grants");
      assert.match(headers["idempotency-key"], /^[0-9a-f-]{36}$/u);
      assert.deepEqual(body, {
        organization_id: GARDEN, resource_type: "ai_run", resource_ids: ["run-1"], operator_id: "operator-1",
        reason: "結果の文が途中で切れています", expires_at: at(expectedMs), consent_version: SUPPORT_VIEW_CONSENT_VERSION,
      });
      assert.ok(validateSupportGrantInput(body, NOW).ok);
      assert.match(view.statuses().join(), /まで、担当者が見られるようにしました。/u);
      assert.match(view.text(), /結果の文が途中で切れています/u, "出した許可がすぐ一覧に出る");
      assert.equal(buttonsNamed(view.container, "この内容で許可する").length, 0, "入力欄を閉じる");
      assert.match(focusedNotice(), /担当者が見られるようにしました/u, "消えた入力欄の代わりに知らせへ移る");
    } finally {
      view.unmount();
    }
  });
}

test("端末の時計が4分進んでいても、7日の許可はサーバーの上限を超えない", async () => {
  const api = fakeApi();
  const view = await showPanel(api, () => NOW + 4 * 60_000);
  try {
    await fillGrant(view, "week");
    await view.submit();
    assert.ok(validateSupportGrantInput(api.sent("POST")[0].body, NOW).ok);
  } finally {
    view.unmount();
  }
});

test("担当者コードか相談の内容が空なら、送らずに直す所を伝える", async () => {
  const api = fakeApi();
  const view = await showPanel(api);
  try {
    await view.click("サポートに見せる");
    await view.submit();
    assert.match(view.alerts().join(), /担当者コードを確認してください/u);
    assert.equal(view.field("担当者コード").getAttribute("aria-invalid"), "true");
    assert.match(view.field("担当者コード").getAttribute("aria-describedby"), /-operator-note .*-failure$/u);
    await view.enter("担当者コード", "operator-1");
    assert.deepEqual(view.alerts(), []);
    await view.submit();
    assert.match(view.alerts().join(), /相談の内容は1〜500文字/u);
    assert.equal(document.activeElement, view.field("相談の内容"), "直す欄へ移る");
    assert.equal(view.field("担当者コード").getAttribute("aria-invalid"), null);
    assert.deepEqual(api.sent("POST"), []);
    await view.click("やめる");
    assert.equal(document.activeElement, buttonsNamed(view.container, "サポートに見せる")[0], "やめたあとは元のボタンへ戻る");
    assert.equal(api.sent("GET").length, 1, "送っていなければ一覧を取り直さない");
  } finally {
    view.unmount();
  }
});

test("許可できたか分からないときの再送は同じ操作キーと期限で送り、入力を変えたら新しい操作にする", async () => {
  let clock = NOW;
  const api = fakeApi({ create: () => refusal(503, "SUPPORT_GRANT_UNAVAILABLE") });
  const view = await showPanel(api, () => clock);
  try {
    await fillGrant(view);
    await view.submit();
    assert.match(view.alerts().join(), /許可できたか確認できませんでした/u);
    clock += 60_000;
    await view.submit();
    await view.enter("相談の内容", "書き直した相談");
    await view.submit();
    const [first, retried, changed] = api.sent("POST");
    assert.deepEqual([retried.headers["idempotency-key"], retried.body], [first.headers["idempotency-key"], first.body]);
    assert.notEqual(changed.headers["idempotency-key"], first.headers["idempotency-key"]);
    assert.equal(changed.body.reason, "書き直した相談");
  } finally {
    view.unmount();
  }
});

for (const [name, response, expected] of [
  ["担当者コードが違う", () => refusal(404, "SUPPORT_OPERATOR_NOT_FOUND", "担当者コードが見つかりません。"), /担当者コードが見つかりません。/u],
  ["ログインが切れた", () => refusal(401, "VERIFIED_SESSION_REQUIRED"), /もう一度ログイン/u],
  ["規約の再同意が要る", () => refusal(403, "CONSENT_REQUIRED"), /同意が必要です/u],
  ["知らない拒否", () => refusal(400, "SOMETHING_NEW", "内部の文"), /許可できたか確認できませんでした/u],
  ["形の違う成功", () => Response.json({ grant_id: "x" }, { status: 201 }), /許可できたか確認できませんでした/u],
]) {
  test(`許可の失敗を伝える：${name}`, async () => {
    const view = await showPanel(fakeApi({ create: response }));
    try {
      await fillGrant(view);
      await view.submit();
      assert.match(view.alerts().join(), expected);
      assert.doesNotMatch(view.text(), /内部の文|見られるようにしました/u);
    } finally {
      view.unmount();
    }
  });
}

for (const [name, leave] of [
  ["やめる", (view) => view.click("やめる")],
  ["入力を変える", (view) => view.enter("相談の内容", "書き直した相談")],
  ["送り直して断られる", (view) => view.submit()],
]) {
  test(`許可できたか分からないまま${name}と一覧を取り直し、実際に出ていた許可を見せる`, async () => {
    const grants = [];
    const api = fakeApi({ grants, create: (body) => {
      if (grants.length > 0) return refusal(409, "SUPPORT_GRANT_ENDED", "すでに取り消されています。");
      grants.push(grant("saved", { reason: body.reason, expires_at: body.expires_at }));
      throw new TypeError("応答が届かない");
    } });
    const view = await showPanel(api);
    try {
      await fillGrant(view);
      await view.submit();
      assert.doesNotMatch(view.text(), /まで見せています/u);
      await leave(view);
      await settle();
      assert.match(view.text(), /まで見せています/u);
      assert.match(view.statuses().join(), /許可が出ている可能性がある/u);
    } finally {
      view.unmount();
    }
  });
}

test("取消と許可は同時に送れず、終わったあとの一覧が実際の許可と合う", async () => {
  let finishRevoke;
  let finishCreate;
  const pending = (start) => new Promise(start);
  const api = fakeApi({
    grants: [grant("first"), grant("second")],
    revoke: () => pending((resolve) => { finishRevoke = () => resolve(Response.json({ revoked: true })); }),
    create: (body) => pending((resolve) => { finishCreate = () => resolve(Response.json({ grant_id: "granted", consent_id: "consent", expires_at: body.expires_at }, { status: 201 })); }),
  });
  const view = await showPanel(api);
  const disabled = (name) => buttonsNamed(view.container, name).map((button) => button.getAttribute("disabled") !== null);
  try {
    await fillGrant(view);
    await view.click("許可を取り消す");
    assert.deepEqual([disabled("この内容で許可する"), disabled("やめる"), disabled("許可を取り消す")], [[true], [true], [true, true]]);
    await act(async () => { finishRevoke(); });
    await settle();
    await view.submit();
    assert.deepEqual(disabled("許可を取り消す"), [true]);
    await act(async () => { finishCreate(); });
    await settle();
    assert.doesNotMatch(view.text(), /firstの相談/u);
    assert.match(view.text(), /secondの相談/u);
    assert.match(view.text(), /結果の文が途中で切れています/u);
  } finally {
    view.unmount();
  }
});

test("効いていない許可は「見せています」と言わず、期限が来た許可は開いたままでも一覧から消える", async () => {
  let clock = NOW;
  const view = await showPanel(fakeApi({ grants: [
    grant("stopped", { in_effect: false }), grant("ending", { expires_at: at(60) }),
  ] }), () => clock);
  try {
    assert.match(view.text(), /いまは担当者に見えません/u);
    assert.match(view.text(), /endingの相談/u);
    clock = NOW + 60;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });
    assert.doesNotMatch(view.text(), /endingの相談/u);
    assert.match(view.text(), /stoppedの相談/u);
  } finally {
    view.unmount();
  }
});

test("iPhoneのアプリの中では、送れない操作を出さずブラウザで行うことを伝える", async () => {
  window.Capacitor = { isNativePlatform: () => true };
  const api = fakeApi();
  try {
    const view = await showPanel(api);
    assert.match(view.text(), /ブラウザで開いたminoriでできます/u);
    assert.equal(findAll(view.container, (node) => node.tagName === "BUTTON").length, 0);
    assert.deepEqual(api.sent("GET"), []);
    view.unmount();
  } finally {
    delete window.Capacitor;
  }
});

test("許可の説明の文を変えたら、同意の版も上げる", () => {
  const digest = createHash("sha256").update(JSON.stringify(SUPPORT_VIEW_EXPLANATION)).digest("hex").slice(0, 16);
  assert.deepEqual({ version: SUPPORT_VIEW_CONSENT_VERSION, digest }, { version: "2026-12-31", digest: "b5a1dbcb1025d38c" });
});

test("取り消すと一覧から消え、これから開けなくなったことを伝える", async () => {
  const api = fakeApi({ grants: [grant("mine")] });
  const view = await showPanel(api);
  try {
    await view.click("許可を取り消す");
    assert.equal(api.sent("DELETE")[0].path, "/api/v1/support-access-grants/mine");
    assert.match(view.statuses().join(), /担当者は、これから新しく開くことはできません/u);
    assert.doesNotMatch(view.text(), /mineの相談/u);
    assert.match(focusedNotice(), /許可を取り消しました/u, "消えたボタンの代わりに知らせへ移る");
  } finally {
    view.unmount();
  }
});

test("取り消しの結果が分からなければ許可を消さず、見つからなければ一覧を取り直し、期限切れなら期限切れと伝える", async () => {
  const lost = await showPanel(fakeApi({ grants: [grant("mine")], revoke: () => { throw new TypeError("offline"); } }));
  try {
    await lost.click("許可を取り消す");
    assert.match(lost.alerts().join(), /取り消せたか確認できませんでした/u);
    assert.match(lost.text(), /mineの相談/u);
  } finally {
    lost.unmount();
  }
  const api = fakeApi({ grants: [grant("mine")], revoke: () => refusal(404, "SUPPORT_GRANT_NOT_FOUND", "閲覧の許可が見つかりません。") });
  const missing = await showPanel(api);
  try {
    await missing.click("許可を取り消す");
    assert.match(missing.alerts().join(), /閲覧の許可が見つかりません。/u);
    assert.equal(api.sent("GET").length, 2);
  } finally {
    missing.unmount();
  }
  const ended = await showPanel(fakeApi({ grants: [grant("mine")], revoke: () => Response.json({ revoked: false }) }));
  try {
    await ended.click("許可を取り消す");
    assert.match(ended.statuses().join(), /すでに期限が切れていました/u);
  } finally {
    ended.unmount();
  }
});

test("許可の一覧を取れないときは「ない」と言わず、取り直せる。取れなくても許可は出せる", async () => {
  let failing = true;
  const api = fakeApi({ grants: [grant("mine")], list: () => failing ? refusal(503, "SUPPORT_GRANT_UNAVAILABLE") : undefined });
  const view = await showPanel(api);
  try {
    assert.match(view.alerts().join(), /いま出している許可を確認できません/u);
    assert.doesNotMatch(view.text(), /許可はありません/u);
    failing = false;
    await fillGrant(view);
    await view.submit();
    assert.equal(api.sent("GET").length, 2, "許可したあとに一覧を取り直す");
    assert.match(view.text(), /mineの相談/u);
  } finally {
    view.unmount();
  }
});

test("別の園の一覧が返ったら使わない", async () => {
  const view = await showPanel(fakeApi({ list: () => Response.json({ organization_id: "garden-b", grants: [] }) }));
  try {
    assert.match(view.alerts().join(), /確認できません/u);
  } finally {
    view.unmount();
  }
});

test("設定の一覧は、出したすべての許可を対象への行き先つきで出し、園の設定を見せる入口は管理する人だけに出す", async () => {
  const grants = [
    grant("run", { resource_ids: ["run-1", "run-2"] }), grant("share", { resource_type: "shared_artifact", resource_ids: ["share-1"], granted_by_viewer: false }),
    grant("garden", { resource_type: "organization_settings", resource_ids: [GARDEN] }),
  ];
  const props = { organizationId: GARDEN, gardenName: "ひかり園", now: () => NOW };
  const managed = await show(SupportAccessSettingsCard, { ...props, managed: true, request: fakeApi({ grants }).request });
  try {
    const links = findAll(managed.container, (node) => node.tagName === "A").map((node) => node.getAttribute("href"));
    assert.deepEqual(links, ["/runs/run-1", "/runs/run-2", "/shared/share-1"].map((path) => `${path}?organizationId=${GARDEN}`));
    assert.match(managed.text(), /ほかの管理者が出した許可です。/u);
    await managed.click("園の設定をサポートに見せる");
    assert.match(managed.text(), /キーそのものは見せません/u);
  } finally {
    managed.unmount();
  }
  const staff = await show(SupportAccessSettingsCard, { ...props, managed: false, request: fakeApi().request });
  try {
    assert.match(staff.text(), /いま出している許可はありません。/u);
    assert.equal(findAll(staff.container, (node) => node.tagName === "BUTTON").length, 0);
  } finally {
    staff.unmount();
  }
});

function organizations(role) {
  return { userId: "user-a", organizations: [{
    id: GARDEN, name: "ひかり園", slug: "hikari", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] },
    aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false },
  }] };
}

const SHARE = {
  id: "share-1", organization_id: GARDEN, feature_id: "mail", visibility: "organization", status: "active",
  content: JSON.stringify({ subject: "園庭開放のお知らせ", body: "本文" }), file_ids: [], author_display: { kind: "active", name: "山田" },
  viewer_is_author: true, created_at: "2026-12-01T03:00:00.000Z", retention_expires_at: "2027-12-01T03:00:00.000Z",
};

async function openRoute(Screen, { url, path }, role, readyText) {
  const respond = async (requested) => {
    if (requested.includes("/support-access-grants")) return Response.json({ organization_id: GARDEN, grants: [] });
    return requested.includes("/shared-artifacts/") ? Response.json(SHARE) : undefined;
  };
  const view = await renderSignedInRoute(Screen, url, organizations(role), (container) => container.textContent.includes(readyText), { respond, path });
  assert.ok(view.ready, view.container.textContent.slice(0, 600));
  return view;
}

for (const [role, offered] of [["owner", true], ["admin", true], ["member", false]]) {
  test(`園の共有をサポートに見せる欄は、管理する人だけに出す：${role}`, async () => {
    const view = await openRoute(SharedArtifact, { url: `/shared/share-1?organizationId=${GARDEN}`, path: "/shared/:shareId" }, role, "園庭開放のお知らせ");
    assert.equal(view.container.textContent.includes("サポートの閲覧許可"), offered);
    view.unmount();
  });

  test(`設定の「サポートに見せている内容」は全員に出し、園の設定を見せる入口は管理する人だけに出す：${role}`, async () => {
    const view = await openRoute(Settings, { url: "/settings", path: "/settings" }, role, "いま出している許可はありません。");
    assert.ok(view.container.textContent.includes("サポートに見せている内容"));
    assert.equal(buttonsNamed(view.container, "園の設定をサポートに見せる").length, offered ? 1 : 0);
    view.unmount();
  });
}

for (const [name, run, offered] of [
  ["結果がある", {}, true],
  ["表示期限を過ぎた", { result: null }, false],
  ["実行中", { status: "running", settlementStatus: "not_started", result: null, outcome: null }, false],
]) {
  test(`AI結果の詳細は、見せられる結果があるときだけサポートに見せる欄を出す：${name}`, async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => Response.json({ organization_id: GARDEN, grants: [] });
    const props = {
      run: {
        runId: "run-1", organizationId: GARDEN, userId: "user-a", featureId: "mail", status: "succeeded", settlementStatus: "settled",
        result: { reference: "result-1", content: SHARE.content }, outcome: { kind: "completed", code: null }, artifactIds: [], ...run,
      },
      detail: { updatedAt: at(0), input: null }, observing: false, refresh: { onRefresh() {}, refreshing: false }, context: null,
    };
    try {
      const view = await show(RunDetailView, props, (container) => container.textContent.includes("入力内容"));
      await settle();
      assert.equal(view.text().includes("サポートの閲覧許可"), offered);
      view.unmount();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

const OPERATOR = "operator-1";
const OPS_BASE = {
  organization_id: GARDEN, organization_name: "ひかり園", grantor_email: "owner@example.test", reason: "結果が途中で切れる",
  granted_at: at(-DAY_MS), expires_at: at(DAY_MS),
};
const OPS_GRANTS = [
  { ...OPS_BASE, id: "text", resource_type: "ai_run", resource_ids: ["run-1"] },
  { ...OPS_BASE, id: "image", resource_type: "ai_run", resource_ids: ["run-2"] },
  { ...OPS_BASE, id: "share", resource_type: "shared_artifact", resource_ids: ["share-1"] },
  { ...OPS_BASE, id: "garden", resource_type: "organization_settings", resource_ids: [GARDEN] },
];
const RUN_FIELDS = { resource_type: "ai_run", created_at: at(-DAY_MS) };
const RESOURCES = {
  "text/resources/run-1": {
    ...RUN_FIELDS, grant_id: "text", resource_id: "run-1", feature_id: "mail",
    input: { original_email: "持ち物を教えてください", reply_points: "水筒を伝える" }, result: { kind: "text", content: SHARE.content },
  },
  "image/resources/run-2": { ...RUN_FIELDS, grant_id: "image", resource_id: "run-2", feature_id: "nurie", input: null, result: { kind: "image" } },
  "share/resources/share-1": {
    grant_id: "share", resource_id: "share-1", resource_type: "shared_artifact", feature_id: "mail", created_at: at(-DAY_MS), content: SHARE.content,
  },
  [`garden/resources/${GARDEN}`]: {
    grant_id: "garden", resource_id: GARDEN, resource_type: "organization_settings", organization_name: "ひかり園", retention_days: 90,
    pending_retention: { days: 365, effective_at: at(3 * DAY_MS) }, warning_jpy: 3000, stop_jpy: 5000,
    ai_keys: { anthropic: "usable", google: "unregistered" }, active_members: { owner: 1, admin: 2, member: 14 },
  },
};

async function showOps({ grants = OPS_GRANTS, truncated = false, skipped = 0, operatorId = OPERATOR, open = (path) => Response.json(RESOURCES[path]), now = () => NOW } = {}) {
  const listing = { operator_id: operatorId, grants, truncated, skipped_rows: skipped };
  assert.ok(isOpsSupportGrantList(listing), "試験の一覧は契約を満たすこと");
  const paths = [];
  const request = async (input) => {
    const path = String(input).replace("/api/v1/ops/support-access-grants", "").slice(1);
    paths.push(path);
    return path === "" ? Response.json(listing) : open(path);
  };
  const view = await show(OpsSupportAccessSection, { operatorUserId: OPERATOR, request, now });
  const openGrant = async (label) => {
    const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.getAttribute("aria-label") === label);
    await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
    await settle();
  };
  return { ...view, paths, openGrant };
}

test("運営画面のサポート閲覧は、一覧だけでは本文を取らず、開いたものだけを種類に合わせて見せる", async () => {
  for (const resource of Object.values(RESOURCES)) assert.ok(isOpsSupportResource(resource), JSON.stringify(resource));
  const view = await showOps();
  try {
    assert.deepEqual(view.paths, [""]);
    assert.match(view.text(), /あなたの担当者コード：operator-1/u);
    assert.doesNotMatch(view.text(), /園庭開放/u);

    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.text(), /持ち物を教えてください.*園庭開放のお知らせ/su);
    await view.openGrant("ひかり園：AI結果 run-2 を開く");
    assert.doesNotMatch(view.text(), /園庭開放/u, "前に開いた内容は残さない");
    const [image] = findAll(view.container, (node) => node.tagName === "IMG");
    assert.equal(image.getAttribute("src"), "/api/v1/ops/support-access-grants/image/resources/run-2/image");
    await act(async () => { image.dispatchEvent(new MinEvent("error")); });
    assert.match(view.alerts().join(), /画像を表示できません/u);
    await view.openGrant("ひかり園：園の共有 share-1 を開く");
    assert.match(view.text(), /園庭開放のお知らせ/u);
    await view.openGrant(`ひかり園：園の設定 ${GARDEN} を開く`);
    assert.match(view.text(), /90日（2027\/1\/3 12:00に365日へ変わる予約あり）/u);
    assert.match(view.text(), /3,000円.*5,000円.*使えます.*未登録.*14人/su);
    await view.click("閉じる");
    assert.doesNotMatch(view.text(), /5,000円/u);
    assert.equal(document.activeElement?.textContent, "サポート閲覧", "閉じたあとは区域の見出しへ戻る");
    await view.click("許可の一覧を取り直す");
    assert.equal(view.paths.filter((path) => path === "").length, 2);
  } finally {
    view.unmount();
  }
});

test("開けなくなった許可は内容を出さず、一覧を取り直す。障害のときは取り直さない", async () => {
  let response = () => new Response("", { status: 404 });
  const view = await showOps({ open: () => response() });
  try {
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.alerts().join(), /期限が切れたか、取り消されたか/u);
    assert.deepEqual(view.paths, ["", "text/resources/run-1", ""]);
    response = () => new Response("", { status: 503 });
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.alerts().join(), /時間をおいて/u);
    response = () => Response.json(RESOURCES["share/resources/share-1"]);
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.doesNotMatch(view.text(), /園庭開放/u, "頼んだものと違う内容は出さない");
    assert.equal(view.paths.filter((path) => path === "").length, 2);
  } finally {
    view.unmount();
  }
});

test("開いている間に期限が来たら、30秒ごとの確認で内容を閉じて一覧を取り直す", async (t) => {
  let clock = NOW;
  const view = await showOps({ now: () => clock });
  const checkAfter = async (elapsed) => {
    clock = NOW + elapsed;
    await act(async () => { t.mock.timers.tick(30_000); });
    await settle();
  };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    await checkAfter(30_000);
    assert.match(view.text(), /園庭開放/u);
    await checkAfter(DAY_MS - 1);
    assert.match(view.text(), /園庭開放/u, "期限の前は閉じない");
    await checkAfter(DAY_MS);
    assert.match(view.alerts().join(), /期限が切れたため、内容を閉じました/u);
    assert.doesNotMatch(view.text(), /園庭開放/u);
    assert.equal(view.paths.filter((path) => path === "").length, 2);
  } finally {
    t.mock.timers.reset();
    view.unmount();
  }
});

test("許可の一覧を取り直すと、消えたボタンの代わりに区域の見出しへ移る", async () => {
  const view = await showOps();
  try {
    await view.click("許可の一覧を取り直す");
    assert.equal(document.activeElement?.textContent, "サポート閲覧");
    assert.equal(view.paths.length, 2);
  } finally {
    view.unmount();
  }
});

test("別の運営者の一覧が返ったら使わず、許可がなければないと伝える", async () => {
  const other = await showOps({ operatorId: "operator-2" });
  assert.match(other.alerts().join(), /許可の一覧を取得できません/u);
  other.unmount();
  const empty = await showOps({ grants: [] });
  assert.match(empty.text(), /いま見られるものはありません。/u);
  empty.unmount();
  const partial = await showOps({ truncated: true, skipped: 2 });
  assert.match(partial.text(), /期限の近い順に4件だけ表示しています.*形式の違う許可が2件あり/su);
  partial.unmount();
  const unreadable = await showOps({ grants: [], skipped: 1 });
  assert.doesNotMatch(unreadable.text(), /いま見られるものはありません/u);
  unreadable.unmount();
});

test("開くのを待つ間は待っていることを伝え、開けなければその知らせへ移る", async () => {
  let finish;
  const view = await showOps({ open: () => new Promise((resolve) => { finish = () => resolve(new Response("", { status: 404 })); }) });
  try {
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.statuses().join(), /開いています…/u);
    await act(async () => { finish(); });
    await settle();
    assert.doesNotMatch(view.text(), /開いています…/u);
    assert.match(document.activeElement?.textContent ?? "", /開けませんでした/u);
  } finally {
    view.unmount();
  }
});

const without = (value, key) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

test("運営が開く内容は決まった形だけ受け取り、欄の過不足・別の種類・範囲外の値を拒む", () => {
  const [run, image, share, settings] = Object.values(RESOURCES);
  for (const resource of [run, image, share, settings]) {
    for (const key of Object.keys(resource)) assert.equal(isOpsSupportResource(without(resource, key)), false, `${resource.resource_type} の ${key} が無い`);
    assert.equal(isOpsSupportResource({ ...resource, extra: 1 }), false);
  }
  for (const broken of [
    { ...run, resource_type: "conversation" }, { ...run, input: "本文" }, { ...run, result: { kind: "image", content: "x" } }, { ...run, result: { kind: "text" } },
    { ...run, result: null }, { ...share, content: null }, { ...share, created_at: "昨日" }, { ...settings, retention_days: 7 },
    { ...settings, pending_retention: { days: 365 } }, { ...settings, warning_jpy: 0 }, { ...settings, stop_jpy: 1.5 },
    { ...settings, ai_keys: { anthropic: "sk-live", google: "usable" } }, { ...settings, active_members: { owner: 1, admin: 0 } },
    { ...settings, active_members: { owner: 1, admin: 0, member: -1 } }, null,
  ]) assert.equal(isOpsSupportResource(broken), false, JSON.stringify(broken));
});

test("担当者コードをコピーでき、できなければ手で選ぶように伝える", async (t) => {
  const copied = [];
  let allowed = true;
  t.mock.getter(globalThis, "navigator", () => ({ clipboard: { async writeText(text) {
    if (!allowed) throw new Error("NotAllowedError");
    copied.push(text);
  } } }));
  const view = await showOps();
  const copyCode = async () => {
    const [button] = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent.includes("担当者コードをコピー"));
    await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
    await settle();
  };
  try {
    await copyCode();
    assert.deepEqual(copied, [OPERATOR]);
    assert.match(view.statuses().join(), /担当者コードをコピーしました。/u);
    allowed = false;
    await copyCode();
    assert.match(view.statuses().join(), /コピーできませんでした。コードを選択してコピーしてください。/u);
    assert.doesNotMatch(view.statuses().join(), /コピーしました/u);
  } finally {
    view.unmount();
  }
});

test("通信が切れて開けないときと、頼んだものと違う対象が返ったときは、内容を出さず障害として伝える", async () => {
  let open = () => Promise.reject(new TypeError("Failed to fetch"));
  const view = await showOps({ open: (path) => open(path) });
  try {
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.alerts().join(), /時間をおいて/u);
    open = () => Response.json({ ...RESOURCES["text/resources/run-1"], resource_id: "run-9" });
    await view.openGrant("ひかり園：AI結果 run-1 を開く");
    assert.match(view.alerts().join(), /時間をおいて/u);
    assert.doesNotMatch(view.text(), /園庭開放/u);
  } finally {
    view.unmount();
  }
});

test("運営者でないと答えが返ったら、許可の一覧を取得できないと伝える", async () => {
  const view = await show(OpsSupportAccessSection, { operatorUserId: OPERATOR, request: async () => new Response("", { status: 404 }), now: () => NOW });
  assert.match(view.alerts().join(), /許可の一覧を取得できません/u);
  assert.doesNotMatch(view.text(), /担当者コード：/u);
  view.unmount();
});

test("運営画面の情報を取れない間は、サポート閲覧の区域も出さない", async () => {
  const paths = [];
  const respond = async (path) => {
    if (!path.includes("/api/v1/ops/")) return undefined;
    paths.push(path);
    return new Response("", { status: 503 });
  };
  const view = await renderSignedInRoute(Ops, "/ops", { userId: OPERATOR, organizations: [] },
    (container) => container.textContent.includes("運営画面の情報を取得できません"), { respond });
  assert.ok(view.ready, view.container.textContent.slice(0, 400));
  assert.doesNotMatch(view.container.textContent, /あなたの担当者コード/u);
  assert.equal(paths.some((path) => path.includes("support-access-grants")), false);
  view.unmount();
});

test("許可の応答が読めない形なら、許可できたとも断られたとも言わない", async () => {
  for (const response of [new Response("<html>", { status: 500 }), Response.json({ message: "x" }, { status: 400 }), new Response("{", { status: 201 })]) {
    const view = await showPanel(fakeApi({ create: () => response }));
    try {
      await fillGrant(view);
      await view.submit();
      assert.match(view.alerts().join(), /確認できませんでした/u);
      assert.doesNotMatch(view.statuses().join(), /見られるようにしました/u);
    } finally {
      view.unmount();
    }
  }
});
