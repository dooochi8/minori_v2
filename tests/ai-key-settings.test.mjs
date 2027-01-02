import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { FEATURE_AI_KEY_PROVIDERS } = await import("../packages/contracts/dist/index.js");
const { AI_APPS } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
const { aiKeyFailureField, aiKeyFailureKeepsEnteredKey, aiKeyFailureNeedsReload, deleteAiKey, fetchAiKeySettings, recheckAiKey, registerAiKey } = await import("../apps/client/dist/types/app/ai-keys/model.js");
const { INITIAL_AI_KEY_CARD, reduceAiKeyCard } = await import("../apps/client/dist/types/app/ai-keys/card-state.js");
const { AI_KEY_FAILURE_MESSAGES, AI_KEY_PLACE_COPY, aiKeyFailureNote, aiKeyUnknownStatusNote } = await import("../apps/client/dist/types/app/ai-keys/copy.js");

const ORGANIZATION = "garden-1";
const KEYS_PATH = `/api/v1/organizations/${ORGANIZATION}/ai-keys`;
const PASSWORD = "synthetic-password-1";
const ENTERED_KEY = "sk-synthetic-entered-key-0001";
const unregistered = (provider) => ({ provider, status: "unregistered" });
const registered = (provider, overrides = {}) => ({
  provider, status: "usable", credential_id: `credential-${provider}`, registered_at: "2026-12-27T15:30:00.000Z", registered_by_name: "山田みのり",
  confirmed_at: "2026-12-27T15:30:00.000Z", paid_key_confirmed_at: provider === "google" ? "2026-12-27T15:30:00.000Z" : null, last_failure: null, ...overrides,
});
const settingsWith = (overrides = {}) => ({
  organization_id: ORGANIZATION, view: "manager", can_change: true, registration_open: true,
  providers: [unregistered("anthropic"), unregistered("google")], ...overrides,
});
const errorResponse = (code, status, message = "") => Response.json({ code, message }, { status });
const FAILED = (reason) => ({ kind: "failed", reason });

function recorder(respond) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init });
    return respond(path, init);
  };
  return { request, calls };
}

test("キーの状態の取得は園IDと形を検査し、ずれた応答を使わない", async () => {
  const { signal } = new AbortController();
  const load = (respond) => fetchAiKeySettings(ORGANIZATION, signal, recorder(respond).request);
  assert.deepEqual(await load(() => Response.json(settingsWith())), { kind: "ready", settings: settingsWith() });
  assert.deepEqual(await load(() => Response.json(settingsWith({ organization_id: "garden-2" }))), { kind: "unavailable" });
  assert.deepEqual(await load(() => Response.json({ organization_id: ORGANIZATION, view: "member", providers: [{ provider: "anthropic", usable: true }, { provider: "google", usable: true }] })), { kind: "unavailable" });
  assert.deepEqual(await load(() => new Response("<html>")), { kind: "unavailable" });
  assert.deepEqual(await load(() => errorResponse("VERIFIED_SESSION_REQUIRED", 401)), { kind: "session_changed" });
  assert.deepEqual(await load(() => errorResponse("CONSENT_REQUIRED", 403)), { kind: "session_changed" });
  assert.deepEqual(await load(() => errorResponse("AI_KEY_UNAVAILABLE", 503)), { kind: "unavailable" });
});

test("登録・確かめ直し・削除は決めた入口へ決めた本文だけを送る", async () => {
  const key = registered("google");
  const { request, calls } = recorder(() => Response.json(key));
  const registration = { password: PASSWORD, api_key: ENTERED_KEY, expected_credential_id: null, paid_key_confirmed: true };
  assert.deepEqual(await registerAiKey(ORGANIZATION, "google", registration, request), { kind: "changed", key });
  await recheckAiKey(ORGANIZATION, "google", { expected_credential_id: "credential-google" }, request);
  await deleteAiKey(ORGANIZATION, "google", { password: PASSWORD, expected_credential_id: "credential-google" }, request);
  assert.deepEqual(calls.map(({ path, init }) => [init.method, path, JSON.parse(init.body)]), [
    ["PUT", `${KEYS_PATH}/google`, registration],
    ["POST", `${KEYS_PATH}/google/recheck`, { expected_credential_id: "credential-google" }],
    ["POST", `${KEYS_PATH}/google/deletion`, { password: PASSWORD, expected_credential_id: "credential-google" }],
  ]);
  assert.ok(calls.every(({ init }) => init.credentials === "same-origin" && init.cache === "no-store"));
});

test("変更の失敗は契約のコードだけで分け、読めない応答と通信断は結果不明にする", async () => {
  const answer = (respond) => recheckAiKey(ORGANIZATION, "anthropic", { expected_credential_id: "credential-anthropic" }, recorder(respond).request);
  for (const code of Object.keys(AI_KEY_FAILURE_MESSAGES).filter((reason) => reason !== "OUTCOME_UNKNOWN")) {
    assert.deepEqual(await answer(() => errorResponse(code, 409)), FAILED(code));
  }
  assert.deepEqual(await answer(() => errorResponse("VERIFIED_SESSION_REQUIRED", 401)), { kind: "session_changed" });
  assert.deepEqual(await answer(() => errorResponse("CONSENT_REQUIRED", 403)), { kind: "session_changed" });
  for (const respond of [
    () => { throw new TypeError("offline"); },
    () => new Response("bad gateway", { status: 502 }),
    () => errorResponse("toString", 409),
    () => errorResponse("SOMETHING_NEW", 409),
    () => Response.json(registered("google")),
    () => Response.json({ provider: "anthropic", status: "usable" }),
  ]) assert.deepEqual(await answer(respond), FAILED("OUTCOME_UNKNOWN"));
});

test("登録が変わった可能性のある失敗では取り直し、同じキーで続けられる失敗でだけ入力を残す", () => {
  const reasons = Object.keys(AI_KEY_FAILURE_MESSAGES);
  assert.deepEqual(reasons.filter(aiKeyFailureNeedsReload).sort(), [
    "AI_KEY_CHANGED", "AI_KEY_OWNER_REQUIRED", "AI_KEY_REGISTRATION_CLOSED", "ORGANIZATION_NOT_FOUND", "OUTCOME_UNKNOWN",
  ]);
  assert.deepEqual(reasons.filter((reason) => aiKeyFailureNeedsReload(reason) && aiKeyFailureKeepsEnteredKey(reason)), []);
  assert.deepEqual(reasons.filter(aiKeyFailureKeepsEnteredKey).sort(), [
    "AI_KEY_CONFIRMATION_LIMITED", "AI_KEY_PAID_CONFIRMATION_REQUIRED", "AI_KEY_UNAVAILABLE", "AI_KEY_UNCONFIRMED", "INVALID_REQUEST",
    "REAUTHENTICATION_FAILED", "REAUTHENTICATION_LIMITED", "REAUTHENTICATION_UNAVAILABLE",
  ]);
  assert.equal(aiKeyFailureField("AI_KEY_PAID_CONFIRMATION_REQUIRED"), "paid");
  assert.ok(reasons.filter((reason) => reason !== "AI_KEY_PAID_CONFIRMATION_REQUIRED")
    .every((reason) => aiKeyFailureField(reason) === (aiKeyFailureKeepsEnteredKey(reason) ? "password" : "key")), "消した欄か、いつも消すパスワードの欄を指す");
});

test("前の取得が返る前に登録が変わったら、その取得を捨てて取り直し、画面の内容は新しい登録にする", () => {
  const loaded = reduceAiKeyCard(INITIAL_AI_KEY_CARD, { type: "loaded", settings: settingsWith() });
  const changed = reduceAiKeyCard(loaded, { type: "key_changed", key: registered("anthropic") });
  assert.equal(changed.attempt, loaded.attempt, "取得していなければ、取り直さない");
  const racing = reduceAiKeyCard(reduceAiKeyCard(loaded, { type: "reload" }), { type: "key_changed", key: registered("anthropic") });
  assert.equal(racing.attempt, loaded.attempt + 2);
  assert.equal(racing.load, "loading");
  assert.deepEqual(racing.settings.providers, [registered("anthropic"), unregistered("google")]);
  const failed = reduceAiKeyCard(racing, { type: "load_failed" });
  assert.deepEqual([failed.load, failed.settings], ["failed", racing.settings], "取り直せなくても、見えていた登録を消さない");
  const retried = reduceAiKeyCard(failed, { type: "key_changed", key: unregistered("anthropic") });
  assert.deepEqual([retried.attempt, retried.load], [failed.attempt + 1, "loading"], "取り直せていなければ、変更の後に取り直す");
  assert.equal(reduceAiKeyCard(INITIAL_AI_KEY_CARD, { type: "key_changed", key: registered("anthropic") }), INITIAL_AI_KEY_CARD);
});

function organizations(role) {
  return {
    userId: "user-1",
    organizations: [{ id: ORGANIZATION, name: "ひまわり園", slug: "himawari", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }],
  };
}

function button(container, label) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0];
}

function rowOf(container, name) {
  return findAll(container, (node) => node.tagName === "LI" && node.getAttribute("class") === "ai-key-row")
    .find((row) => findAll(row, (node) => node.tagName === "H3")[0].textContent === name);
}

async function openCard({ role = "owner", settings = settingsWith(), change = () => errorResponse("AI_KEY_UNAVAILABLE", 503), observe = () => {} } = {}) {
  let current = settings;
  const changes = [];
  const respond = async (url, init) => {
    observe(url);
    if (!url.includes(KEYS_PATH)) return undefined;
    if ((init?.method ?? "GET") === "GET") return typeof current === "function" ? current() : current === null ? errorResponse("AI_KEY_UNAVAILABLE", 503) : Response.json(current);
    const body = JSON.parse(init.body);
    changes.push({ method: init.method, path: url, body });
    return change(url, body);
  };
  const view = await renderSignedInRoute(Settings, "/settings", organizations(role), (container) => container.textContent.includes("AIのAPIキー") &&
    !container.textContent.includes("キーの状態を確認しています"), { respond });
  const { container } = view;
  const row = (name) => rowOf(container, name);
  const click = async (name, label, { movesFocus = true } = {}) => {
    const target = button(name === null ? container : row(name), label);
    assert.ok(target, `${label} のボタンがない: ${container.textContent.slice(0, 2000)}`);
    if (movesFocus) target.focus();
    await act(async () => { target.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true })); });
    for (const input of findAll(container, (node) => node.tagName === "INPUT")) input.value ??= "";
  };
  const field = (name, suffix) => findAll(row(name), (node) => node.tagName === "INPUT" && node.getAttribute("id")?.endsWith(suffix))[0];
  const submit = async (name) => act(async () => {
    findAll(row(name), (node) => node.tagName === "FORM")[0].dispatchEvent(new MinEvent("submit", { bubbles: true, cancelable: true }));
  });
  return { ...view, changes, row, click, field, submit, serve: (next) => { current = next; } };
}

function focusedId() {
  return document.activeElement.getAttribute("id");
}

function everyAttribute(container) {
  return findAll(container, () => true).flatMap((node) => [...node.attributes.values()]);
}

test("園長は、キーとパスワードを入れて登録でき、キーは画面のどこにも残らない", async () => {
  const added = registered("anthropic");
  const card = await openCard({ change: () => Response.json(added) });
  try {
    assert.ok(card.ready);
    assert.match(card.row("Claude").textContent, /未登録/u);
    await card.click("Claude", "Claudeのキーを登録する");
    assert.equal(focusedId(), card.field("Claude", "-value").getAttribute("id"));
    card.field("Claude", "-value").value = `  ${ENTERED_KEY}\n`;
    card.field("Claude", "-password").value = PASSWORD;
    const keyField = card.field("Claude", "-value");
    assert.equal(keyField.getAttribute("name"), null, "名前がなければ、画面の動作が止まって送信されてもURLに出ない");
    assert.equal(keyField.getAttribute("autoComplete"), "off");
    await card.submit("Claude");
    assert.deepEqual(card.changes, [{ method: "PUT", path: `${KEYS_PATH}/anthropic`, body: { password: PASSWORD, api_key: ENTERED_KEY, expected_credential_id: null } }]);
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("使えます")));
    assert.match(card.row("Claude").textContent, /山田みのり/u);
    assert.match(card.row("Claude").textContent, /支払いの状態と生成の権限は、生成したときに分かります。/u);
    assert.equal(keyField.value, "");
    assert.equal(card.field("Claude", "-value"), undefined);
    const kept = [card.container.textContent, ...everyAttribute(card.container), card.router.state.location.search, card.router.state.location.hash];
    const { sessionStorage } = window;
    for (let index = 0; index < sessionStorage.length; index += 1) kept.push(sessionStorage.getItem(sessionStorage.key(index)));
    assert.deepEqual(kept.filter((value) => value.includes(ENTERED_KEY) || value.includes(PASSWORD)), []);
    assert.equal(document.activeElement.textContent, "Claude");
  } finally {
    card.unmount();
  }
});

test("この画面が知らない事業者が増えても、ClaudeとGeminiの状態を出し、登録もできる", async () => {
  const card = await openCard({
    settings: settingsWith({ providers: [unregistered("anthropic"), unregistered("provider-from-a-newer-release"), registered("google")] }),
    change: () => Response.json(registered("anthropic")),
  });
  try {
    assert.doesNotMatch(card.container.textContent, /キーの状態を表示できません。/u);
    assert.equal(findAll(card.container, (node) => node.tagName === "LI" && node.getAttribute("class") === "ai-key-row").length, 2);
    assert.match(card.row("Claude").textContent, /未登録/u);
    assert.match(card.row("Gemini").textContent, /使えます/u);
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.field("Claude", "-password").value = PASSWORD;
    await card.submit("Claude");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("使えます")));
  } finally {
    card.unmount();
  }
});

test("Geminiは有料のキーだと確かめるまで送らず、足りない入力はどれかを伝える", async () => {
  const card = await openCard({ change: () => Response.json(registered("google")) });
  try {
    await card.click("Gemini", "Geminiのキーを登録する");
    await card.submit("Gemini");
    assert.match(card.row("Gemini").textContent, /APIキーを貼り付けてください。/u);
    assert.equal(focusedId(), card.field("Gemini", "-value").getAttribute("id"));
    card.field("Gemini", "-value").value = ENTERED_KEY;
    await card.submit("Gemini");
    assert.match(card.row("Gemini").textContent, /minoriのパスワードを入力してください。/u);
    assert.equal(focusedId(), card.field("Gemini", "-password").getAttribute("id"));
    card.field("Gemini", "-password").value = PASSWORD;
    await card.submit("Gemini");
    assert.match(card.row("Gemini").textContent, /チェックを入れてください。/u);
    assert.deepEqual(card.changes, []);
    assert.equal(card.field("Gemini", "-value").value, ENTERED_KEY);
    const paid = findAll(card.row("Gemini"), (node) => node.tagName === "INPUT" && node.type === "checkbox")[0];
    assert.ok(document.activeElement === paid);
    await act(async () => {
      paid.checked = true;
      paid.dispatchEvent(new MinEvent("click", { bubbles: true, cancelable: true }));
    });
    await card.submit("Gemini");
    assert.equal(card.changes[0].body.paid_key_confirmed, true);
  } finally {
    card.unmount();
  }
});

test("拒否されたキーは欄から消し、確かめられないときとパスワード違いではキーを残してパスワードだけ消す", async () => {
  for (const [code, status, kept] of [["AI_KEY_REJECTED", 422, ""], ["AI_KEY_UNCONFIRMED", 503, ENTERED_KEY], ["REAUTHENTICATION_FAILED", 403, ENTERED_KEY], ["REAUTHENTICATION_LIMITED", 429, ENTERED_KEY]]) {
    const card = await openCard({ change: () => errorResponse(code, status) });
    try {
      await card.click("Claude", "Claudeのキーを登録する");
      card.field("Claude", "-value").value = ENTERED_KEY;
      card.field("Claude", "-password").value = PASSWORD;
      await card.submit("Claude");
      assert.ok(await waitUntil(() => card.row("Claude").textContent.includes(AI_KEY_FAILURE_MESSAGES[code])), code);
      assert.equal(card.field("Claude", "-value").value, kept, code);
      assert.equal(card.field("Claude", "-password").value, "", code);
      assert.equal(focusedId(), card.field("Claude", kept === "" ? "-value" : "-password").getAttribute("id"), `${code}: 入れ直す欄へ移る`);
    } finally {
      card.unmount();
    }
  }
});

test("差し替えは、いま見えている登録を指して送り、ほかの人が先に変えていれば取り直して見せる", async () => {
  const replaced = registered("anthropic", { credential_id: "credential-other", registered_by_name: "鈴木はな" });
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), unregistered("google")] }), change: () => errorResponse("AI_KEY_CHANGED", 409) });
  try {
    await card.click("Claude", "差し替える");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.field("Claude", "-password").value = PASSWORD;
    card.serve(settingsWith({ providers: [replaced, unregistered("google")] }));
    await card.submit("Claude");
    assert.equal(card.changes[0].body.expected_credential_id, "credential-anthropic");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("鈴木はな")));
    assert.match(card.row("Claude").textContent, /このキーの登録か状態が、画面を開いた後に変わっていました。/u);
    assert.equal(card.field("Claude", "-value"), undefined);
  } finally {
    card.unmount();
  }
});

test("事業者ごとの説明には、入力画面を開ける App だけを挙げ、準備中の App は挙げない", async () => {
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), registered("google")] }) });
  try {
    assert.match(card.row("Claude").textContent, /メール返信、.*で使います。/u);
    assert.match(card.row("Gemini").textContent, /ぬりえ、イラストで使います。/u);
    for (const [label, provider] of [["Claude", "anthropic"], ["Gemini", "google"]]) {
      const text = card.row(label).textContent;
      for (const { id, name, href } of AI_APPS) assert.equal(text.includes(name), href !== null && FEATURE_AI_KEY_PROVIDERS[id] === provider, `${label} の ${name}`);
    }
  } finally {
    card.unmount();
  }
});

test("削除はパスワードを確かめてから行い、事業者側でも無効にするよう伝える", async () => {
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), registered("google")] }), change: () => Response.json(unregistered("google")) });
  try {
    await card.click("Gemini", "削除する");
    assert.match(card.row("Gemini").textContent, /元に戻せません。.*ぬりえ、イラストを生成できません。/u);
    await card.submit("Gemini");
    assert.deepEqual(card.changes, []);
    card.field("Gemini", "-password").value = PASSWORD;
    await card.submit("Gemini");
    assert.deepEqual(card.changes, [{ method: "POST", path: `${KEYS_PATH}/google/deletion`, body: { password: PASSWORD, expected_credential_id: "credential-google" } }]);
    assert.ok(await waitUntil(() => card.row("Gemini").textContent.includes("未登録")));
    assert.match(card.row("Gemini").textContent, /AI事業者の画面でも、このキーを無効にしてください。/u);
    assert.match(card.row("Claude").textContent, /使えます/u);
  } finally {
    card.unmount();
  }
});

test("要確認のキーは理由を見せ、確かめ直して使えるに戻っても最後の失敗を消さない", async () => {
  const failure = { kind: "billing_blocked", at: "2026-12-28T01:00:00.000Z" };
  const card = await openCard({
    settings: settingsWith({ providers: [registered("anthropic", { status: "needs_check", last_failure: { ...failure, kind: "key_rejected" } }), unregistered("google")] }),
    change: () => Response.json(registered("anthropic", { last_failure: failure })),
  });
  try {
    assert.match(card.row("Claude").textContent, /要確認.*このキーを受け付けませんでした/u);
    await card.click("Claude", "確かめ直す");
    assert.deepEqual(card.changes, [{ method: "POST", path: `${KEYS_PATH}/anthropic/recheck`, body: { expected_credential_id: "credential-anthropic" } }]);
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("Claudeのキーを確かめました。確かめたのは、キーでモデルの一覧を取れることだけです。")));
    assert.match(card.row("Claude").textContent, /2026\/12\/28 10:00の失敗支払いか利用額の上限の理由.*次に生成できるまで残ります。/u);
  } finally {
    card.unmount();
  }
});

test("副管理者には状態だけを見せ、職員には設定欄を出さない", async () => {
  const manager = await openCard({ role: "admin", settings: settingsWith({ can_change: false, providers: [registered("anthropic", { registered_by_name: null }), unregistered("google")] }) });
  try {
    assert.match(manager.container.textContent, /キーを登録・変更できるのは園長（管理者）だけです。/u);
    assert.match(manager.row("Claude").textContent, /使えます.*退会済み/u);
    assert.deepEqual(findAll(manager.row("Claude"), (node) => node.tagName === "BUTTON"), []);
    assert.deepEqual(findAll(manager.row("Gemini"), (node) => node.tagName === "BUTTON"), []);
  } finally {
    manager.unmount();
  }
  const asked = [];
  const member = await renderSignedInRoute(Settings, "/settings", organizations("member"), (container) => container.textContent.includes("アカウントの削除"),
    { respond: async (url) => { if (url.includes("/ai-keys")) asked.push(url); return undefined; } });
  try {
    assert.ok(member.ready);
    assert.doesNotMatch(member.container.textContent, /AIのAPIキー/u);
    assert.deepEqual(asked, []);
  } finally {
    member.unmount();
  }
});

test("登録の受付を閉じている間は、削除だけができる", async () => {
  const card = await openCard({ settings: settingsWith({ registration_open: false, providers: [registered("anthropic"), unregistered("google")] }) });
  try {
    assert.match(card.container.textContent, /いまはキーの登録を受け付けていません。/u);
    assert.deepEqual(buttonLabels(card.row("Claude")), ["削除する"]);
    assert.deepEqual(buttonLabels(card.row("Gemini")), []);
    assert.match(card.container.textContent, /登録済みのキーの削除だけができます。/u);
  } finally {
    card.unmount();
  }
  const empty = await openCard({ settings: settingsWith({ registration_open: false }) });
  try {
    assert.match(empty.container.textContent, /いまはキーの登録を受け付けていません。/u);
    assert.doesNotMatch(empty.container.textContent, /登録済みのキーの削除だけができます。/u);
  } finally {
    empty.unmount();
  }
});

function openCardInApp(t, options) {
  t.after(() => { delete window.Capacitor; });
  window.Capacitor = { isNativePlatform: () => true };
  return openCard(options);
}

function buttonLabels(container) {
  return findAll(container, (node) => node.tagName === "BUTTON").map((node) => node.textContent);
}

test("iPhoneのアプリでは、登録と差し替えの操作も事業者へのリンクも出さず、ブラウザで行うと案内する", async (t) => {
  const card = await openCardInApp(t, { settings: settingsWith({ providers: [registered("anthropic"), unregistered("google")] }) });
  try {
    assert.ok(card.ready);
    assert.ok(card.container.textContent.includes(AI_KEY_PLACE_COPY.app.registrationNote));
    assert.ok(card.container.textContent.includes(AI_KEY_PLACE_COPY.app.personalContract));
    assert.match(card.container.textContent, /ひまわり園が契約したClaudeとGeminiのキーの状態です。/u);
    assert.match(card.row("Claude").textContent, /使えます.*山田みのり/u);
    assert.deepEqual(buttonLabels(card.row("Claude")), ["確かめ直す", "削除する"]);
    assert.deepEqual(buttonLabels(card.row("Gemini")), []);
    assert.equal(findAll(card.row("Gemini"), (node) => node.getAttribute?.("class") === "ai-key-actions").length, 0);
    const keyCard = findAll(card.container, (node) => node.getAttribute?.("id") === "ai-keys")[0];
    assert.deepEqual(findAll(keyCard, (node) => node.tagName === "A" || node.tagName === "INPUT").map((node) => node.tagName), []);
  } finally {
    card.unmount();
  }
});

test("iPhoneのアプリでも、確かめ直しと削除はでき、削除した後も登録の操作は出ない", async (t) => {
  const card = await openCardInApp(t, {
    settings: settingsWith({ providers: [registered("anthropic"), registered("google")] }),
    change: (url) => Response.json(url.endsWith("/deletion") ? unregistered("anthropic") : registered("google", { status: "needs_check", last_failure: { kind: "key_rejected", at: "2026-12-28T01:00:00.000Z" } })),
  });
  try {
    await card.click("Gemini", "確かめ直す");
    assert.ok(await waitUntil(() => card.row("Gemini").textContent.includes("要確認")));
    assert.match(card.row("Gemini").textContent, /確かめ直すか、ブラウザで新しいキーに差し替えてください。/u);
    assert.deepEqual(buttonLabels(card.row("Gemini")), ["確かめ直す", "削除する"]);
    await card.click("Claude", "削除する");
    assert.ok(card.row("Claude").textContent.includes(AI_KEY_PLACE_COPY.app.registerAgain));
    card.field("Claude", "-password").value = PASSWORD;
    await card.submit("Claude");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("未登録")));
    assert.deepEqual(buttonLabels(card.row("Claude")), []);
    assert.deepEqual(card.changes.map(({ method, path }) => [method, path]), [["POST", `${KEYS_PATH}/google/recheck`], ["POST", `${KEYS_PATH}/anthropic/deletion`]]);
  } finally {
    card.unmount();
  }
});

test("アプリで登録する場所の案内は、登録を変えられる園長に、受付が開いているときだけ出す", async (t) => {
  for (const options of [{ settings: settingsWith({ registration_open: false }) }, { role: "admin", settings: settingsWith({ can_change: false }) }]) {
    const card = await openCardInApp(t, options);
    try {
      assert.ok(card.ready);
      assert.doesNotMatch(card.container.textContent, /このアプリでは/u);
      assert.deepEqual(buttonLabels(card.row("Claude")), []);
    } finally {
      card.unmount();
    }
  }
  const closed = await openCardInApp(t, { settings: settingsWith({ registration_open: false, providers: [registered("anthropic"), unregistered("google")] }) });
  try {
    await closed.click("Claude", "削除する");
    assert.match(closed.row("Claude").textContent, /すぐに消え、元に戻せません。/u);
    assert.doesNotMatch(closed.row("Claude").textContent, /登録し直すには/u);
  } finally {
    closed.unmount();
  }
  delete window.Capacitor;
  const web = await openCard();
  try {
    assert.doesNotMatch(web.container.textContent, /このアプリでは/u);
    assert.match(web.container.textContent, /ひまわり園が契約したClaudeとGeminiのキーを登録します。/u);
    assert.deepEqual(buttonLabels(web.row("Claude")), ["Claudeのキーを登録する"]);
  } finally {
    web.unmount();
  }
});

test("状態を取れなければ取り直せ、取れたら一覧を出す", async () => {
  const card = await openCard({ settings: null });
  try {
    assert.match(card.container.textContent, /キーの状態を表示できません。/u);
    card.serve(settingsWith());
    await card.click(null, "もう一度取得する");
    assert.ok(await waitUntil(() => rowOf(card.container, "Claude") !== undefined));
  } finally {
    card.unmount();
  }
});

test("通信が途切れて取り直しにも失敗したら、知らせともう片方の入力を残し、取り直せるようにする", async () => {
  const card = await openCard({ settings: settingsWith({ providers: [unregistered("anthropic"), registered("google")] }), change: () => { throw new TypeError("offline"); } });
  try {
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.serve(null);
    await card.click("Gemini", "確かめ直す");
    assert.ok(await waitUntil(() => card.container.textContent.includes("最新の状態を取得できません。下の表示は、前に取得した内容です。")));
    assert.match(card.row("Gemini").textContent, /通信が途切れ、変更できたか分かりません。/u);
    assert.equal(card.field("Claude", "-value").value, ENTERED_KEY);
    const answer = Promise.withResolvers();
    card.serve(() => answer.promise);
    await card.click(null, "もう一度取得する");
    assert.equal(document.activeElement.textContent, "AIのAPIキー");
    assert.match(card.container.textContent, /最新の状態を取得しています…/u);
    await act(async () => { answer.resolve(Response.json(settingsWith())); });
    assert.doesNotMatch(card.container.textContent, /最新の状態を取得しています…/u);
    assert.ok(await waitUntil(() => card.row("Gemini").textContent.includes("未登録")));
    assert.doesNotMatch(card.container.textContent, /最新の状態を取得できません。/u);
    assert.equal(card.field("Claude", "-value").value, ENTERED_KEY);
  } finally {
    card.unmount();
  }
});

test("古い取得の応答は、その後に登録したキーの表示を戻さない", async () => {
  const held = [];
  const card = await openCard({
    settings: settingsWith({ providers: [unregistered("anthropic"), registered("google")] }),
    change: (url) => url.endsWith("/recheck") ? errorResponse("AI_KEY_CHANGED", 409) : Response.json(registered("anthropic")),
  });
  try {
    const before = settingsWith({ providers: [unregistered("anthropic"), registered("google")] });
    card.serve(() => new Promise((resolve) => { held.push(() => resolve(Response.json(before))); }));
    await card.click("Gemini", "確かめ直す");
    assert.ok(await waitUntil(() => held.length === 1));
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.field("Claude", "-password").value = PASSWORD;
    card.serve(settingsWith({ providers: [registered("anthropic"), registered("google")] }));
    await card.submit("Claude");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("使えます")));
    await act(async () => { held[0](); });
    assert.match(card.row("Claude").textContent, /使えます/u);
    assert.doesNotMatch(card.row("Claude").textContent, /未登録/u);
  } finally {
    card.unmount();
  }
});

test("削除の欄を開いている間に登録が変わったら、欄を閉じて理由と次の操作を出す", async () => {
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), registered("google")] }), change: () => errorResponse("AI_KEY_CHANGED", 409) });
  try {
    for (const [providers, label] of [
      [[registered("anthropic", { credential_id: "credential-other" }), registered("google")], "差し替える"],
      [[unregistered("anthropic"), registered("google")], "Claudeのキーを登録する"],
    ]) {
      await card.click("Claude", "削除する");
      card.serve(settingsWith({ providers }));
      await card.click("Gemini", "確かめ直す");
      assert.ok(await waitUntil(() => button(card.row("Claude"), label) !== undefined), label);
      assert.equal(card.field("Claude", "-password"), undefined);
      assert.match(card.row("Claude").textContent, /このキーの登録か状態が、画面を開いた後に変わっていました。/u);
      assert.equal(document.activeElement.textContent, "Gemini", "操作していない行へフォーカスを移さない");
    }
  } finally {
    card.unmount();
  }
});

test("やめると入力を捨てて見出しへ戻り、開き直した欄は空にする", async () => {
  const card = await openCard();
  try {
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    await card.click("Claude", "やめる");
    assert.equal(card.field("Claude", "-value"), undefined);
    assert.equal(document.activeElement.textContent, "Claude");
    await card.click("Claude", "Claudeのキーを登録する");
    assert.equal(card.field("Claude", "-value").value, "");
    assert.deepEqual(card.changes, []);
  } finally {
    card.unmount();
  }
});

test("操作の途中でログインが切れたら、欄を閉じてログインの状態を確かめ直す", async () => {
  const asked = [];
  const card = await openCard({ change: () => errorResponse("VERIFIED_SESSION_REQUIRED", 401), observe: (url) => { if (url.includes("/api/auth/get-session")) asked.push(url); } });
  try {
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.field("Claude", "-password").value = PASSWORD;
    const before = asked.length;
    await card.submit("Claude");
    assert.ok(await waitUntil(() => asked.length > before));
    assert.ok(!everyAttribute(card.container).includes(ENTERED_KEY));
  } finally {
    card.unmount();
  }
});

test("登録の欄を開いた後に別の登録が見えたら、上書きする前に知らせ、入力を残して確かめ直してもらう", async () => {
  const other = registered("anthropic", { credential_id: "credential-other", registered_by_name: "鈴木はな" });
  const card = await openCard({
    settings: settingsWith({ providers: [unregistered("anthropic"), registered("google")] }),
    change: (url) => url.endsWith("/recheck") ? errorResponse("AI_KEY_CHANGED", 409) : Response.json(other),
  });
  const registrations = () => card.changes.filter(({ method }) => method === "PUT").map(({ body }) => body.expected_credential_id);
  try {
    await card.click("Claude", "Claudeのキーを登録する");
    card.field("Claude", "-value").value = ENTERED_KEY;
    card.field("Claude", "-password").value = PASSWORD;
    card.serve(settingsWith({ providers: [other, registered("google")] }));
    await card.click("Gemini", "確かめ直す");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("鈴木はな")));
    await card.submit("Claude");
    assert.deepEqual(registrations(), []);
    assert.match(card.row("Claude").textContent, /このキーの登録か状態が、画面を開いた後に変わっていました。/u);
    assert.deepEqual([card.field("Claude", "-value").value, card.field("Claude", "-password").value], [ENTERED_KEY, PASSWORD]);
    await card.submit("Claude");
    assert.deepEqual(registrations(), ["credential-other"]);
  } finally {
    card.unmount();
  }
});

test("片方の操作が終わっても、もう片方で入力している欄からフォーカスを奪わない", async () => {
  const answer = Promise.withResolvers();
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), unregistered("google")] }), change: () => answer.promise });
  try {
    await card.click("Claude", "確かめ直す");
    await card.click("Gemini", "Geminiのキーを登録する");
    assert.equal(focusedId(), card.field("Gemini", "-value").getAttribute("id"));
    await act(async () => { answer.resolve(Response.json(registered("anthropic"))); });
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("Claudeのキーを確かめました。")));
    assert.equal(focusedId(), card.field("Gemini", "-value").getAttribute("id"));
  } finally {
    card.unmount();
  }
});

test("削除の応答を待つ間に取り直した一覧から消えていても、自分の削除を「変わっていました」と伝えない", async () => {
  const answer = Promise.withResolvers();
  const card = await openCard({
    settings: settingsWith({ providers: [registered("anthropic"), registered("google")] }),
    change: (url) => url.endsWith("/recheck") ? errorResponse("AI_KEY_CHANGED", 409) : answer.promise,
  });
  try {
    await card.click("Claude", "削除する");
    card.field("Claude", "-password").value = PASSWORD;
    await card.submit("Claude");
    card.serve(settingsWith({ providers: [unregistered("anthropic"), registered("google")] }));
    await card.click("Gemini", "確かめ直す");
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("未登録")));
    assert.doesNotMatch(card.row("Claude").textContent, /変わっていました/u);
    assert.match(card.row("Claude").textContent, /削除しています…/u);
    await act(async () => { answer.resolve(Response.json(unregistered("anthropic"))); });
    assert.ok(await waitUntil(() => card.row("Claude").textContent.includes("Claudeのキーをminoriから消しました。")));
  } finally {
    card.unmount();
  }
});

test("最後の失敗の説明は、要確認なら次にすること、使えるなら今の状態に合う文にする", () => {
  const stays = /この知らせは、次に生成できるまで残ります。$/u;
  for (const kind of ["key_rejected", "permission_denied", "model_unavailable", "billing_blocked"]) {
    assert.match(aiKeyFailureNote(kind, "needs_check", "web"), /ください。$/u, kind);
    assert.doesNotMatch(aiKeyFailureNote(kind, "needs_check", "web"), stays, kind);
    assert.match(aiKeyFailureNote(kind, "usable", "web"), stays, kind);
  }
  assert.match(aiKeyFailureNote("key_rejected", "usable", "web"), /その後、使える状態に戻っています。/u);
  assert.doesNotMatch(aiKeyFailureNote("key_rejected", "usable", "web"), /差し替えてください/u);
});

test("押したボタンへフォーカスが移らないブラウザでも、開いた欄へフォーカスを移す", async () => {
  const card = await openCard({ settings: settingsWith({ providers: [registered("anthropic"), unregistered("google")] }) });
  try {
    await card.click("Claude", "差し替える");
    assert.equal(focusedId(), card.field("Claude", "-value").getAttribute("id"));
    await card.click("Gemini", "Geminiのキーを登録する", { movesFocus: false });
    assert.equal(focusedId(), card.field("Gemini", "-value").getAttribute("id"));
  } finally {
    card.unmount();
  }
});

const FROM_A_NEWER_RELEASE = "value-from-a-newer-release";

test("知らない状態のキーは「表示できません」と出して操作を出さず、もう一方の事業者はそのまま使える", async () => {
  const unknown = { ...registered("anthropic", { status: FROM_A_NEWER_RELEASE }), added_later: true };
  for (const registrationOpen of [true, false]) {
    const card = await openCard({ settings: settingsWith({ registration_open: registrationOpen, providers: [unknown, registrationOpen ? registered("google") : unregistered("google")] }) });
    try {
      assert.match(card.row("Claude").textContent, /表示できません.*この画面では、キーの状態を表示できません。ページを読み込み直すと、表示できることがあります。/u);
      assert.deepEqual(findAll(card.row("Claude"), (node) => node.tagName === "BUTTON"), []);
      assert.ok(!card.container.textContent.includes(FROM_A_NEWER_RELEASE));
      if (registrationOpen) assert.ok(button(card.row("Gemini"), "確かめ直す"));
      else assert.ok(!card.container.textContent.includes("登録済みのキーの削除だけができます。"), "登録済みかどうかは分からない");
    } finally {
      card.unmount();
    }
  }
});

test("知らない失敗の理由は決めつけず、日時と操作を残す", async () => {
  const failing = registered("anthropic", { status: "needs_check", last_failure: { kind: FROM_A_NEWER_RELEASE, at: "2026-12-28T00:30:00.000Z" } });
  const card = await openCard({ settings: settingsWith({ providers: [failing, unregistered("google")] }) });
  try {
    assert.match(card.row("Claude").textContent, /要確認.*9:30の失敗この画面では、失敗の理由を表示できません。ページを読み込み直すと、表示できることがあります。/u);
    assert.ok(button(card.row("Claude"), "確かめ直す"));
    assert.ok(button(card.row("Claude"), "差し替える"));
  } finally {
    card.unmount();
  }
});

test("変更の返事が知らない状態なら、できたと言わず、変更できたか分からないと伝えて取り直す", async () => {
  const cases = [
    { start: unregistered("anthropic"), open: "Claudeのキーを登録する", enter: (card) => { card.field("Claude", "-value").value = ENTERED_KEY; }, answer: registered("anthropic", { status: FROM_A_NEWER_RELEASE }) },
    { start: registered("anthropic"), open: "削除する", enter: () => undefined, answer: { provider: "anthropic", status: FROM_A_NEWER_RELEASE } },
  ];
  for (const { start, open, enter, answer } of cases) {
    const reads = [];
    const card = await openCard({
      settings: settingsWith({ providers: [start, unregistered("google")] }), change: () => Response.json(answer),
      observe: (url) => { if (url.endsWith("/ai-keys")) reads.push(url); },
    });
    try {
      await card.click("Claude", open);
      enter(card);
      card.field("Claude", "-password").value = PASSWORD;
      const before = reads.length;
      await card.submit("Claude");
      assert.ok(await waitUntil(() => card.row("Claude").textContent.includes(AI_KEY_FAILURE_MESSAGES.OUTCOME_UNKNOWN)), open);
      assert.ok(await waitUntil(() => reads.length === before + 1), `${open}: いまの状態を取り直す`);
      assert.doesNotMatch(card.container.textContent, /登録しました|削除しました/u);
      assert.ok(!card.container.textContent.includes(FROM_A_NEWER_RELEASE));
    } finally {
      card.unmount();
    }
  }
});

test("古い画面への案内は、設定を開いた場所（アプリかブラウザ）に合わせる", () => {
  assert.match(aiKeyUnknownStatusNote("app"), /アプリを新しくすると/u);
  assert.match(aiKeyUnknownStatusNote("web"), /ページを読み込み直すと/u);
  assert.match(aiKeyFailureNote("unknown", "needs_check", "app"), /アプリを新しくすると/u);
});
