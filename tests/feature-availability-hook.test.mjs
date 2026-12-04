import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useFeatureAvailability } = await import("../apps/client/dist/types/app/feature-availability-hooks.js");

function deferredServer() {
  const pending = [];
  globalThis.fetch = (input, init) => new Promise((resolve, reject) => {
    pending.push({ url: String(input), resolve });
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  return { pending };
}

const realFetch = globalThis.fetch;
test.afterEach(() => { globalThis.fetch = realFetch; });

async function mount(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let latest = null;
  const report = (next) => { latest = next; };
  function Probe({ report: publish, ...next }) {
    publish(useFeatureAvailability(next));
    return null;
  }
  const render = async (next) => { await act(async () => { root.render(createElement(Probe, { report, ...next })); }); };
  await render(props);
  return { render, current: () => latest, unmount: () => act(async () => root.unmount()) };
}

const settle = async (entry, response) => { await act(async () => { entry.resolve(response); }); };

test("再試行中は失敗の表示を保ち、二重に取得せず、成功したら結果に替える", async () => {
  const server = deferredServer();
  const view = await mount({ enabled: true, identityKey: "user-a", onUnauthorized: () => {} });
  assert.deepEqual(view.current().state, { kind: "loading" });
  assert.equal(server.pending.length, 1);
  await settle(server.pending.shift(), new Response("{}", { status: 500 }));
  assert.deepEqual(view.current().state, { kind: "failed" });
  assert.equal(view.current().retrying, false);

  await act(async () => { view.current().refresh(); });
  assert.deepEqual(view.current().state, { kind: "failed" });
  assert.equal(view.current().retrying, true);
  await act(async () => { view.current().refresh(); });
  assert.equal(server.pending.length, 1);

  await settle(server.pending.shift(), Response.json([{ id: "mail", available: true }]));
  assert.equal(view.current().state.kind, "ready");
  assert.deepEqual([...view.current().state.available], ["mail"]);
  assert.equal(view.current().retrying, false);
  await view.unmount();
});

test("401では本人確認をやり直させ、状態は失敗にする", async () => {
  const server = deferredServer();
  let unauthorized = 0;
  const view = await mount({ enabled: true, identityKey: "user-a", onUnauthorized: () => { unauthorized += 1; } });
  await settle(server.pending.shift(), Response.json({}, { status: 401 }));
  assert.equal(unauthorized, 1);
  assert.deepEqual(view.current().state, { kind: "failed" });
  await view.unmount();
});

test("利用者が替わると前の結果を見せず確認中に戻り、無効なときは取得しない", async () => {
  const server = deferredServer();
  const props = { enabled: true, identityKey: "user-a", onUnauthorized: () => {} };
  const view = await mount(props);
  await settle(server.pending.shift(), Response.json([{ id: "mail", available: true }]));
  assert.equal(view.current().state.kind, "ready");

  await view.render({ ...props, identityKey: "user-b" });
  assert.deepEqual(view.current().state, { kind: "loading" });
  assert.equal(server.pending.length, 1);

  await view.render({ ...props, enabled: false, identityKey: "" });
  assert.deepEqual(view.current().state, { kind: "loading" });
  assert.equal(server.pending.length, 1);
  await view.unmount();
});

test("前の利用者の応答が切替後に届いても、新しい利用者の状態に混ぜない", async () => {
  const server = deferredServer();
  const props = { enabled: true, identityKey: "user-a", onUnauthorized: () => {} };
  const view = await mount(props);
  const stale = server.pending.shift();
  await view.render({ ...props, identityKey: "user-b" });
  await settle(stale, Response.json([{ id: "mail", available: true }]));
  assert.deepEqual(view.current().state, { kind: "loading" });
  await settle(server.pending.shift(), Response.json([{ id: "nurie", available: true }]));
  assert.deepEqual([...view.current().state.available], ["nurie"]);
  await view.unmount();
});
