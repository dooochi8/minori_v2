import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom, findAll, MinEvent } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act } = await import("../apps/client/node_modules/react/index.js");
const { MAINTENANCE_CODE, MAINTENANCE_HEADER, MAINTENANCE_HEADER_CLOSED, MAINTENANCE_MESSAGE } = await import("../packages/contracts/dist/index.js");
const { default: Home } = await import("../apps/client/dist/types/app/routes/home.js");
const { default: Login } = await import("../apps/client/dist/types/app/routes/login.js");
const { default: Register } = await import("../apps/client/dist/types/app/routes/register.js");
const { resetSharedOfflineDraftLifecycle } = await import("../apps/client/dist/types/app/offline-lifecycle.js");
const { sharedSessionMemory } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { renderRoute, waitUntil } = await import("./helpers/garden-route.mjs");

const MAINTENANCE_TITLE_ID = "maintenance-title";

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
}

function maintenanceResponse() {
  return json({ code: MAINTENANCE_CODE, message: MAINTENANCE_MESSAGE }, 503, { [MAINTENANCE_HEADER]: MAINTENANCE_HEADER_CLOSED, "retry-after": "300" });
}

function pathOf(input) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return new URL(url, "http://localhost").pathname;
}

function server({ signedIn }) {
  const state = { closed: true, calls: [] };
  const fetchImpl = async (input) => {
    const path = pathOf(input);
    state.calls.push(path);
    if (state.closed) return maintenanceResponse();
    if (path === "/api/auth/get-session") return signedIn ? json({ status: "authenticated", user: { id: "user-1", name: "みのり先生", email: "minori@example.com" } }) : json({}, 401);
    return json({}, 404);
  };
  return { state, fetchImpl };
}

function showsMaintenance(container) {
  return findAll(container, (node) => node.tagName === "H1" && node.getAttribute("id") === MAINTENANCE_TITLE_ID).length === 1;
}

function button(container, label) {
  const [found] = findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label);
  assert.ok(found, `「${label}」のボタンがない: ${container.textContent.slice(0, 200)}`);
  return found;
}

async function withFetch(fetchImpl, run) {
  const original = globalThis.fetch;
  globalThis.fetch = fetchImpl;
  try {
    await run();
  } finally {
    globalThis.fetch = original;
  }
}

async function click(node) {
  await act(async () => { node.dispatchEvent(new MinEvent("click", { bubbles: true })); });
}

test("止めているあいだにホームを開くとメンテナンスの画面を出し、戻ったあと「もう一度確認する」でログイン状態の確認へ進む", async () => {
  resetSharedOfflineDraftLifecycle();
  const { state, fetchImpl } = server({ signedIn: false });
  await withFetch(fetchImpl, async () => {
    const view = await renderRoute(Home, "/", showsMaintenance);
    try {
      assert.ok(view.ready, `メンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      assert.match(view.container.textContent, /復旧の作業のため、表示と保存を一時的に止めています。/u);
      const support = findAll(view.container, (node) => node.tagName === "A" && node.getAttribute("href") === "/support");
      assert.equal(support.length, 1);
      await click(button(view.container, "もう一度確認する"));
      assert.ok(await waitUntil(() => showsMaintenance(view.container)), "止めたままならメンテナンスの画面のまま");
      state.closed = false;
      await click(button(view.container, "もう一度確認する"));
      assert.ok(await waitUntil(() => !showsMaintenance(view.container) && /ログイン/u.test(view.container.textContent)), `戻ったあとに先へ進まない: ${view.container.textContent.slice(0, 200)}`);
    } finally {
      view.unmount();
    }
  });
});

test("ログインの画面は、開いたときも送ったときも止めているならメンテナンスの画面を出す", async () => {
  resetSharedOfflineDraftLifecycle();
  const { state, fetchImpl } = server({ signedIn: false });
  await withFetch(fetchImpl, async () => {
    const view = await renderRoute(Login, "/login", showsMaintenance, { path: "/login" });
    try {
      assert.ok(view.ready, `開いたときにメンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      state.closed = false;
      await click(button(view.container, "もう一度確認する"));
      const form = () => findAll(view.container, (node) => node.tagName === "FORM")[0];
      assert.ok(await waitUntil(() => form() !== undefined), "戻ったあとにログインフォームが出ない");
      for (const [id, value] of [["email", "minori@example.com"], ["password", "correct horse battery"]]) {
        const [field] = findAll(view.container, (node) => node.tagName === "INPUT" && node.getAttribute("id") === id);
        await act(async () => {
          field.value = value;
          field.dispatchEvent(new MinEvent("input", { bubbles: true }));
        });
      }
      state.closed = true;
      const submitted = state.calls.length;
      await act(async () => { form().dispatchEvent(new MinEvent("submit", { bubbles: true })); });
      assert.ok(await waitUntil(() => showsMaintenance(view.container)), `送ったときにメンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      assert.deepEqual(state.calls.slice(submitted), ["/api/auth/sign-in/email"]);
      assert.equal(view.router.state.location.pathname, "/login");
    } finally {
      view.unmount();
    }
  });
});

test("登録の画面も、止めているあいだはフォームの代わりにメンテナンスの画面を出し、戻ったあと「もう一度確認する」でフォームを出す", async () => {
  resetSharedOfflineDraftLifecycle();
  const { state, fetchImpl } = server({ signedIn: false });
  await withFetch(fetchImpl, async () => {
    const view = await renderRoute(Register, "/register", showsMaintenance, { path: "/register" });
    try {
      assert.ok(view.ready, `メンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      assert.equal(findAll(view.container, (node) => node.tagName === "FORM").length, 0);
      state.closed = false;
      await click(button(view.container, "もう一度確認する"));
      assert.ok(await waitUntil(() => findAll(view.container, (node) => node.tagName === "FORM").length === 1), `戻ったあとに登録フォームが出ない: ${view.container.textContent.slice(0, 200)}`);
      assert.equal(showsMaintenance(view.container), false);
    } finally {
      view.unmount();
    }
  });
});

test("ログインが通った直後の確認で止まっていたらメンテナンスの画面を出し、戻ったあと「もう一度確認する」でホームへ進む", async () => {
  resetSharedOfflineDraftLifecycle();
  const user = { id: "user-1", name: "みのり先生", email: "minori@example.com" };
  const state = { sessionClosed: false, signedIn: false };
  const fetchImpl = async (input) => {
    const path = pathOf(input);
    if (path === "/api/auth/sign-in/email") {
      state.signedIn = true;
      state.sessionClosed = true;
      return json({ status: "authenticated", user });
    }
    if (path === "/api/auth/get-session") {
      if (state.sessionClosed) return maintenanceResponse();
      return state.signedIn ? json({ status: "authenticated", user }) : json({}, 401);
    }
    return json({}, 404);
  };
  await withFetch(fetchImpl, async () => {
    const view = await renderRoute(Login, "/login", (container) => findAll(container, (node) => node.tagName === "FORM").length === 1, { path: "/login" });
    try {
      assert.ok(view.ready, "ログインフォームが出ない");
      for (const [id, value] of [["email", user.email], ["password", "correct horse battery"]]) {
        const [field] = findAll(view.container, (node) => node.tagName === "INPUT" && node.getAttribute("id") === id);
        await act(async () => {
          field.value = value;
          field.dispatchEvent(new MinEvent("input", { bubbles: true }));
        });
      }
      const [form] = findAll(view.container, (node) => node.tagName === "FORM");
      await act(async () => { form.dispatchEvent(new MinEvent("submit", { bubbles: true })); });
      assert.ok(await waitUntil(() => showsMaintenance(view.container)), `ログイン後の確認でメンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      state.sessionClosed = false;
      await click(button(view.container, "もう一度確認する"));
      assert.ok(await waitUntil(() => !showsMaintenance(view.container) && findAll(view.container, (node) => node.tagName === "INPUT" && node.getAttribute("id") === "password").length === 0), `戻ったあとに先へ進まない: ${view.container.textContent.slice(0, 200)}`);
    } finally {
      view.unmount();
    }
  });
});

test("ログイン画面がログイン状態の確認でメンテナンスを受けたら、前の画面で覚えたログイン済みを忘れる", async () => {
  resetSharedOfflineDraftLifecycle();
  const remembered = { kind: "authenticated", session: { status: "authenticated", user: { id: "user-1", name: "みのり先生", email: "minori@example.com" } } };
  await withFetch(async (input) => {
    if (pathOf(input) === "/api/auth/get-session") sharedSessionMemory.remember(remembered);
    return maintenanceResponse();
  }, async () => {
    const view = await renderRoute(Login, "/login", showsMaintenance, { path: "/login" });
    try {
      assert.ok(view.ready, `メンテナンスの画面が出ない: ${view.container.textContent.slice(0, 200)}`);
      assert.equal(sharedSessionMemory.recall(), null, "メンテナンスを受けた後も前のログイン済みを覚えていて、次の画面がログイン済みで描かれる");
    } finally {
      view.unmount();
    }
  });
});
