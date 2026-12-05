import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();

const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { registerPanelFor } = await import("../apps/client/dist/types/app/register-panel.js");
const { default: Register } = await import("../apps/client/dist/types/app/routes/register.js");

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const session = {
  status: "authenticated",
  user: { id: "user-1", name: "みのり先生", email: "minori@example.com" },
};

function elements(node, predicate, found = []) {
  if (node.nodeType === 1 && predicate(node)) found.push(node);
  for (const child of node.childNodes) elements(child, predicate, found);
  return found;
}

function byText(container, tag, text) {
  return elements(container, (node) => node.tagName === tag.toUpperCase() && node.textContent === text);
}

function regionName(container) {
  const [section] = elements(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-labelledby") === "panel-title");
  assert.ok(section, "登録画面の右パネルがない");
  const [heading] = elements(section, (node) => node.getAttribute("id") === "panel-title");
  return heading?.textContent ?? null;
}

function respond(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function renderWith(fetchImpl) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(Register));
  });
  return {
    container,
    unmount() {
      act(() => root.unmount());
      container.remove();
      globalThis.fetch = originalFetch;
    },
  };
}

test("ログイン状態の確認中は、登録フォームを出さずに確認中を示す", () => {
  assert.deepEqual(registerPanelFor({ kind: "restoring" }), { kind: "checking" });
});

test("ログイン済みなら、お名前とメールアドレスを添えてログイン中の案内にする", () => {
  assert.deepEqual(registerPanelFor({ kind: "authenticated", session }), {
    kind: "signed_in",
    account: { name: "みのり先生", email: "minori@example.com" },
  });
});

test("同意待ちのSessionもログイン中として扱い、お名前は出さない", () => {
  assert.deepEqual(registerPanelFor({ kind: "consent_required" }), { kind: "signed_in", account: null });
});

test("未ログイン・確認の失敗では、これまでどおり登録フォームを出す", () => {
  for (const state of [
    { kind: "signed_out" },
    { kind: "error", message: "Sessionを確認できませんでした。" },
    { kind: "cleanup_failed", message: "端末の下書きを消せませんでした。" },
  ]) {
    assert.deepEqual(registerPanelFor(state), { kind: "form" });
  }
});

test("ログイン済みで開くと、登録フォームの代わりにホームへのリンクとログアウトの案内を出す", async () => {
  const view = await renderWith(async () => respond(200, session));
  try {
    assert.equal(regionName(view.container), "みのり先生さん");
    assert.equal(byText(view.container, "p", "ログイン中").length, 1);
    assert.equal(byText(view.container, "p", "minori@example.com").length, 1);
    assert.equal(byText(view.container, "a", "ホームへ進む")[0]?.getAttribute("href"), "/");
    assert.equal(byText(view.container, "a", "ログイン画面")[0]?.getAttribute("href"), "/login");
    assert.equal(byText(view.container, "button", "確認待ちアカウントを作成").length, 0);
    assert.doesNotMatch(view.container.textContent, /登録直後にログイン状態にはなりません/u);
  } finally {
    view.unmount();
  }
});

test("同意待ちのSessionでは、お名前を出さずに同意が残っていることを示す", async () => {
  const view = await renderWith(async () => respond(403, { code: "CONSENT_REQUIRED", message: "同意が必要です。" }));
  try {
    assert.equal(regionName(view.container), "ログインしています");
    assert.match(view.container.textContent, /同意が残っています/u);
    assert.doesNotMatch(view.container.textContent, /そのまま使えます/u);
    assert.equal(byText(view.container, "a", "ホームへ進む")[0]?.getAttribute("href"), "/");
    assert.equal(byText(view.container, "button", "確認待ちアカウントを作成").length, 0);
  } finally {
    view.unmount();
  }
});

for (const [label, fetchImpl] of [
  ["未ログイン（401）", async () => respond(401, { code: "UNAUTHENTICATED", message: "ログインしてください。" })],
  ["Sessionの確認に失敗（500）", async () => respond(500, { code: "INTERNAL", message: "失敗しました。" })],
  ["通信の失敗", async () => { throw new TypeError("network down"); }],
]) {
  test(`${label}のときは、これまでどおり登録フォームを出す`, async () => {
    const view = await renderWith(fetchImpl);
    try {
      assert.equal(regionName(view.container), "アカウントを作成");
      assert.equal(byText(view.container, "button", "確認待ちアカウントを作成").length, 1);
      assert.equal(byText(view.container, "a", "ホームへ進む").length, 0);
      assert.match(view.container.textContent, /登録直後にログイン状態にはなりません/u);
    } finally {
      view.unmount();
    }
  });
}

test("Sessionの応答より先に画面を閉じると、確認の通信を取り消す", async () => {
  let requestSignal;
  const view = await renderWith((_input, init) => {
    requestSignal = init.signal;
    return new Promise(() => {});
  });
  assert.equal(regionName(view.container), "ログイン状態を確認しています…");
  assert.equal(requestSignal?.aborted, false);
  view.unmount();
  assert.equal(requestSignal.aborted, true);
});
