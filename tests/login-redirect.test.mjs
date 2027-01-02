import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
exposeInputEventSupportToReact();
globalThis.indexedDB = new IDBFactory();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { createMemoryRouter, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { default: Login } = await import("../apps/client/dist/types/app/routes/login.js");
const { resetSharedOfflineDraftLifecycle } = await import("../apps/client/dist/types/app/offline-lifecycle.js");

function exposeInputEventSupportToReact() {
  document.oninput = null;
}

const HOME_MARK = "ホームの画面";
const SETTLE_ATTEMPTS = 200;
const session = {
  status: "authenticated",
  user: { id: "user-1", name: "みのり先生", email: "minori@example.com" },
};

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function pathOf(input) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return new URL(url, "http://localhost").pathname;
}

function consentRecord(input) {
  const { resource_scope: scope, consent_version: version } = JSON.parse(input.body);
  return json(201, {
    id: `consent-${scope}`,
    purpose: "terms_privacy",
    actor_user_id: session.user.id,
    resource_scope: scope,
    consent_version: version,
    recorded_at: "2026-12-15T00:00:00.000Z",
    withdrawn_at: null,
  });
}

function serverWith({ signIn = () => json(500, {}), sessions }) {
  const queue = [...sessions];
  return async (input, init) => {
    const path = pathOf(input);
    if (path === "/api/auth/get-session") return queue.length > 1 ? queue.shift() : queue[0];
    if (path === "/api/auth/sign-in/email") return signIn();
    if (path === "/api/auth/two-factor/verify-totp") return json(200, session);
    if (path === "/api/v1/consents" && init?.method === "POST") return consentRecord(init);
    return new Response("missing", { status: 404 });
  };
}

function byTag(container, tag) {
  return findAll(container, (node) => node.tagName === tag.toUpperCase());
}

function text(container, tag, value) {
  return byTag(container, tag).filter((node) => node.textContent === value);
}

async function settle(condition) {
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS; attempt += 1) {
    if (condition()) return true;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
  return condition();
}

async function renderLogin(fetchImpl) {
  resetSharedOfflineDraftLifecycle();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([
    { path: "/login", Component: Login },
    { path: "/", Component: () => createElement("p", null, HOME_MARK) },
    { path: "/start", Component: () => createElement("p", null, "前の画面") },
  ], { initialEntries: ["/start", "/login"], initialIndex: 1 });
  await act(async () => { root.render(createElement(RouterProvider, { router })); });
  return {
    container,
    router,
    unmount() {
      act(() => { root.unmount(); });
      container.remove();
      router.dispose();
      globalThis.fetch = originalFetch;
    },
  };
}

function input(container, id) {
  const [found] = findAll(container, (node) => node.tagName === "INPUT" && node.getAttribute("id") === id);
  assert.ok(found, `#${id} の入力欄がない`);
  return found;
}

async function type(element, value) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new MinEvent("input", { bubbles: true }));
  });
}

async function submitForm(container) {
  const [form] = byTag(container, "form");
  await act(async () => { form.dispatchEvent(new MinEvent("submit", { bubbles: true })); });
}

async function agreeToConsent(view) {
  assert.ok(await settle(() => byTag(view.container, "h1").some((node) => node.getAttribute("id") === "consent-title")), `同意の画面が出ない: ${view.container.textContent.slice(0, 200)}`);
  const [checkbox] = findAll(view.container, (node) => node.tagName === "INPUT" && (node.getAttribute("type") ?? node.type) === "checkbox");
  assert.ok(checkbox, "同意のチェックがない");
  await act(async () => {
    checkbox.checked = true;
    checkbox.dispatchEvent(new MinEvent("click", { bubbles: true }));
  });
  await submitForm(view.container);
}

function stayedOnSession(view) {
  return view.router.state.location.pathname === "/login" && text(view.container, "p", "ログイン中").length === 1;
}

async function submitSignIn(view) {
  assert.ok(await settle(() => text(view.container, "h2", "ログイン").length === 1), "ログインフォームが出ない");
  await type(input(view.container, "email"), "minori@example.com");
  await type(input(view.container, "password"), "correct horse battery");
  await submitForm(view.container);
}

test("ログインフォームから認証済みになると、/login を履歴から置き換えてホームへ移る", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(200, session),
    sessions: [json(401, {}), json(200, session)],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => view.router.state.location.pathname === "/"), `ホームへ移らない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.historyAction, "REPLACE");
    assert.equal(text(view.container, "p", HOME_MARK).length, 1);
    await act(async () => { await view.router.navigate(-1); });
    assert.equal(view.router.state.location.pathname, "/start", "戻る操作でログインフォームへ戻ってはいけない");
    assert.equal(text(view.container, "p", "前の画面").length, 1);
  } finally {
    view.unmount();
  }
});

test("ログイン済みで /login を直接開くと、移らずにログイン中の表示とログアウトの操作を出す", async () => {
  const view = await renderLogin(serverWith({ signIn: () => json(500, {}), sessions: [json(200, session)] }));
  try {
    assert.ok(await settle(() => stayedOnSession(view)), "ログイン中の表示が出ない");
    assert.equal(text(view.container, "a", "ホームへ進む").length, 1);
    assert.equal(text(view.container, "button", "この端末からログアウト").length, 1);
    assert.equal(text(view.container, "button", "すべての端末からログアウト").length, 1);
  } finally {
    view.unmount();
  }
});

test("2段階認証が要るときは、移らずにコードの入力へ進む", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(200, { status: "two_factor_required" }),
    sessions: [json(401, {})],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => text(view.container, "h2", "2段階認証").length === 1), `2段階認証の画面が出ない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.location.pathname, "/login");
  } finally {
    view.unmount();
  }
});

test("ログインに失敗したときは、移らずにフォームとエラーを出す", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(401, { code: "INVALID_CREDENTIALS", message: "メールアドレスかパスワードが違います。" }),
    sessions: [json(401, {})],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => findAll(view.container, (node) => node.getAttribute("role") === "alert" && node.textContent === "メールアドレスかパスワードが違います。").length === 1), `サーバーのエラーが出ない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.location.pathname, "/login");
    assert.equal(text(view.container, "h2", "ログイン").length, 1);
  } finally {
    view.unmount();
  }
});

test("同意が要るときは、移らずに同意の画面を出す", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(200, session),
    sessions: [json(401, {}), json(403, { code: "CONSENT_REQUIRED", message: "同意が必要です。" })],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => byTag(view.container, "h1").some((node) => node.getAttribute("id") === "consent-title")), `同意の画面へ進まない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.location.pathname, "/login");
    assert.equal(text(view.container, "p", "ログイン中").length, 0);
  } finally {
    view.unmount();
  }
});

test("2段階認証のコードが通ると、/login を履歴から置き換えてホームへ移る", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(200, { status: "two_factor_required" }),
    sessions: [json(401, {}), json(200, session)],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => text(view.container, "h2", "2段階認証").length === 1), "2段階認証の画面が出ない");
    await type(input(view.container, "two-factor-sign-in-code"), "123456");
    await submitForm(view.container);
    assert.ok(await settle(() => view.router.state.location.pathname === "/"), `ホームへ移らない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.historyAction, "REPLACE");
  } finally {
    view.unmount();
  }
});

test("ログインフォームのあとに同意すると、ホームへ移る", async () => {
  const view = await renderLogin(serverWith({
    signIn: () => json(200, session),
    sessions: [json(401, {}), json(403, { code: "CONSENT_REQUIRED", message: "同意が必要です。" }), json(200, session)],
  }));
  try {
    await submitSignIn(view);
    await agreeToConsent(view);
    assert.ok(await settle(() => view.router.state.location.pathname === "/"), `ホームへ移らない: ${view.container.textContent.slice(0, 200)}`);
    assert.equal(view.router.state.historyAction, "REPLACE");
  } finally {
    view.unmount();
  }
});

test("ログイン済みで /login を開いて同意したときは、移らずにログイン中の表示に戻る", async () => {
  const view = await renderLogin(serverWith({
    sessions: [json(403, { code: "CONSENT_REQUIRED", message: "同意が必要です。" }), json(200, session)],
  }));
  try {
    await agreeToConsent(view);
    assert.ok(await settle(() => stayedOnSession(view)), `ログイン中の表示に戻らない: ${view.container.textContent.slice(0, 200)}`);
  } finally {
    view.unmount();
  }
});

test("ログイン状態を確かめられないときは、ログインフォームに理由を出す", async () => {
  const view = await renderLogin(serverWith({ sessions: [json(500, {})] }));
  try {
    const message = "ログイン状態を確認できませんでした。再度お試しください。";
    assert.ok(await settle(() => text(view.container, "p", message).length === 1), view.container.textContent.slice(0, 300));
    assert.equal(text(view.container, "p", message)[0].getAttribute("role"), "alert");
  } finally {
    view.unmount();
  }
});

function operations(container) {
  return [...byTag(container, "input"), ...byTag(container, "button")];
}

function assertLocked(container, locked) {
  const controls = operations(container);
  assert.ok(controls.length > 1);
  for (const control of controls) assert.equal(control.matches(":disabled"), locked, `${control.getAttribute("id") ?? control.textContent} の disabled`);
}

test("ログインの応答を待つ間は、入力とボタンを押せなくして送信中と伝え、失敗したら戻す", async () => {
  const pending = Promise.withResolvers();
  const view = await renderLogin(serverWith({ signIn: () => pending.promise, sessions: [json(401, {})] }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => text(view.container, "button", "ログインしています…").length === 1), "送信中の表示が出ない");
    assertLocked(view.container, true);
    await act(async () => { pending.resolve(json(500, {})); });
    assert.ok(await settle(() => text(view.container, "button", "ログイン").length === 1), "待ち終わってもボタンが戻らない");
    assertLocked(view.container, false);
  } finally {
    view.unmount();
  }
});

test("この端末からのログアウトの応答を待つ間は、二重に押せず、失敗したら戻す", async () => {
  const pending = Promise.withResolvers();
  const answer = serverWith({ sessions: [json(200, session)] });
  const view = await renderLogin(async (target, init) => pathOf(target) === "/api/auth/sign-out" ? pending.promise : answer(target, init));
  try {
    assert.ok(await settle(() => stayedOnSession(view)), "ログイン中の表示が出ない");
    await type(input(view.container, "reauth-password"), "correct horse battery");
    assertLocked(view.container, false);
    const [signOut] = text(view.container, "button", "この端末からログアウト");
    await act(async () => { signOut.dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assertLocked(view.container, true);
    await act(async () => { pending.resolve(json(500, {})); });
    assert.ok(await settle(() => byTag(view.container, "p").some((node) => node.getAttribute("role") === "alert")), "失敗の理由が出ない");
    assertLocked(view.container, false);
  } finally {
    view.unmount();
  }
});

function friendsMoodOf(view) {
  return findAll(view.container, (node) => node.getAttribute("class") === "login-friends")[0]?.getAttribute("data-mood");
}

async function moveFocus(element, type) {
  await act(async () => { element.dispatchEvent(new MinEvent(type, { bubbles: true })); });
}

test("キャラは入力欄の出入りと、送信・失敗・成功に合わせて表情を変える", async () => {
  const answers = [];
  const answered = () => new Promise((resolve) => { answers.push(resolve); });
  const restored = answered();
  const sessions = [json(401, {}), restored];
  const view = await renderLogin(serverWith({ signIn: answered, sessions }));
  try {
    assert.ok(await settle(() => text(view.container, "h2", "ログイン").length === 1), "ログインフォームが出ない");
    assert.equal(friendsMoodOf(view), "resting");
    for (const [id, mood] of [["email", "watching"], ["password", "hiding"]]) {
      await moveFocus(input(view.container, id), "focusin");
      assert.equal(friendsMoodOf(view), mood);
      await moveFocus(input(view.container, id), "focusout");
      assert.equal(friendsMoodOf(view), "resting");
    }

    await type(input(view.container, "email"), "minori@example.com");
    await type(input(view.container, "password"), "correct horse battery");
    await moveFocus(input(view.container, "password"), "focusin");
    await submitForm(view.container);
    assert.ok(await settle(() => answers.length === 2), "ログインの要求が出ない");
    assert.equal(friendsMoodOf(view), "sending", "送信で入力欄が無効になり focusout が来なくても、目を開ける");
    await moveFocus(input(view.container, "password"), "focusout");
    answers[1](json(401, { code: "INVALID_CREDENTIALS", message: "違います。" }));
    assert.ok(await settle(() => friendsMoodOf(view) === "puzzled"), "失敗の表情にならない");
    await moveFocus(input(view.container, "password"), "focusin");
    assert.equal(friendsMoodOf(view), "hiding");
    await moveFocus(input(view.container, "password"), "focusout");
    assert.equal(friendsMoodOf(view), "resting", "打ち直して送信ボタンへ移る間に、また断られた表情を出さない");

    await submitForm(view.container);
    assert.ok(await settle(() => answers.length === 3), "ログインの要求が出ない");
    answers[2](json(200, session));
    assert.ok(await settle(() => friendsMoodOf(view) === "delighted"), "成功の表情にならない");
    answers[0](json(200, session));
    assert.ok(await settle(() => view.router.state.location.pathname === "/"), "ホームへ移らない");
  } finally {
    view.unmount();
  }
});

test("2段階認証では、コードを待つ間は見守り、通ったら喜ぶ", async () => {
  let restore;
  const view = await renderLogin(serverWith({
    signIn: () => json(200, { status: "two_factor_required" }),
    sessions: [json(401, {}), new Promise((resolve) => { restore = resolve; })],
  }));
  try {
    await submitSignIn(view);
    assert.ok(await settle(() => text(view.container, "h2", "2段階認証").length === 1), "2段階認証の画面が出ない");
    assert.equal(friendsMoodOf(view), "watching");
    await type(input(view.container, "two-factor-sign-in-code"), "123456");
    await submitForm(view.container);
    assert.ok(await settle(() => friendsMoodOf(view) === "delighted"), "成功の表情にならない");
    restore(json(200, session));
    assert.ok(await settle(() => view.router.state.location.pathname === "/"), "ホームへ移らない");
  } finally {
    view.unmount();
  }
});

test("短いパスワードのまま Enter を押すと首をかしげ、打ち直すとまた目を閉じる", async () => {
  const view = await renderLogin(serverWith({ sessions: [json(401, {})] }));
  try {
    assert.ok(await settle(() => text(view.container, "h2", "ログイン").length === 1), "ログインフォームが出ない");
    const password = input(view.container, "password");
    await type(input(view.container, "email"), "minori@example.com");
    await moveFocus(password, "focusin");
    await type(password, "short");
    await submitForm(view.container);
    assert.equal(friendsMoodOf(view), "puzzled");
    await moveFocus(password, "keydown");
    assert.equal(friendsMoodOf(view), "hiding");
  } finally {
    view.unmount();
  }
});

test("ログイン済みの画面でも、現在のパスワードの欄では目を閉じ、ログアウトは処理中に待ち、失敗で首をかしげる", async () => {
  const view = await renderLogin(serverWith({ sessions: [json(200, session)] }));
  try {
    assert.ok(await settle(() => stayedOnSession(view)), "ログイン中の表示が出ない");
    assert.equal(friendsMoodOf(view), "resting");
    await moveFocus(input(view.container, "reauth-password"), "focusin");
    assert.equal(friendsMoodOf(view), "hiding");
    const [signOut] = text(view.container, "button", "この端末からログアウト");
    let answer;
    const respond = globalThis.fetch;
    globalThis.fetch = (target, init) => (pathOf(target) === "/api/auth/sign-out" ? new Promise((resolve) => { answer = resolve; }) : respond(target, init));
    await act(async () => { signOut.dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assert.ok(await settle(() => answer !== undefined), "ログアウトの要求が出ない");
    assert.equal(friendsMoodOf(view), "sending");
    answer(json(500, {}));
    assert.ok(await settle(() => friendsMoodOf(view) === "puzzled"), "失敗の表情にならない");
  } finally {
    view.unmount();
  }
});
