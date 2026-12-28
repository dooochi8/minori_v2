import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useGardens } = await import("../apps/client/dist/types/app/garden-hooks.js");
const { gardenSelection } = await import("../apps/client/dist/types/app/garden-selection.js");

const USER = "user-revalidate";
const gardensBody = (role) => ({
  userId: USER,
  organizations: [{ id: "garden-a", name: "garden-a", slug: "garden-a", role, suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] } }],
});
const ok = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function deferredFetch() {
  let respond = () => undefined;
  const pending = new Promise((resolve) => { respond = resolve; });
  globalThis.fetch = () => pending;
  return respond;
}

async function settle(rendered, kind) {
  for (let attempt = 0; attempt < 20 && rendered.at(-1)?.kind !== kind; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function mountGardens() {
  const rendered = [];
  let hook = null;
  const report = (next) => {
    hook = next;
    rendered.push(next.state);
  };
  function Harness({ onRender }) {
    onRender(useGardens({ identityKey: USER }));
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(Harness, { onRender: report }));
    await settle(rendered, "ready");
  });
  return {
    rendered,
    current: () => hook,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

test("revalidateは表示中の園を読み込み中に戻さず、新しいRoleに差し替える", async () => {
  gardenSelection.clear(USER);
  globalThis.fetch = async () => ok(gardensBody("owner"));
  const view = await mountGardens();
  assert.equal(view.rendered.at(-1).kind, "ready");
  const respond = deferredFetch();
  const before = view.rendered.length;
  let outcome;
  await act(async () => { outcome = view.current().revalidate(); });
  assert.equal(view.rendered.at(-1).kind, "ready", "応答を待つ間も表示中の園を残す");
  await act(async () => {
    respond(ok(gardensBody("admin")));
    for (let attempt = 0; attempt < 20 && view.rendered.at(-1).gardens?.[0]?.role !== "admin"; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
  assert.deepEqual(view.rendered.slice(before).filter((state) => state.kind !== "ready").map((state) => state.kind), []);
  assert.equal(view.rendered.at(-1).gardens[0].role, "admin");
  assert.equal(await outcome, "updated");
  await view.unmount();
});

test("revalidateが失敗しても、表示中の園を消さない", async () => {
  gardenSelection.clear(USER);
  globalThis.fetch = async () => ok(gardensBody("owner"));
  const view = await mountGardens();
  globalThis.fetch = async () => new Response("", { status: 500 });
  const before = view.rendered.length;
  await act(async () => {
    assert.equal(await view.current().revalidate(), "kept");
    for (let attempt = 0; attempt < 5; attempt += 1) await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.deepEqual(view.rendered.slice(before).filter((state) => state.kind !== "ready").map((state) => state.kind), []);
  assert.equal(view.rendered.at(-1).gardens[0].role, "owner");
  await view.unmount();
});

test("表示中の園がないときのrevalidateは、これまでどおり読み込み中を出す", async () => {
  gardenSelection.clear(USER);
  globalThis.fetch = async () => new Response("", { status: 500 });
  const rendered = [];
  let hook = null;
  const report = (next) => {
    hook = next;
    rendered.push(next.state);
  };
  function Harness({ onRender }) {
    onRender(useGardens({ identityKey: USER }));
    return null;
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(Harness, { onRender: report }));
    await settle(rendered, "failed");
  });
  assert.equal(rendered.at(-1).kind, "failed");
  const respond = deferredFetch();
  await act(async () => { hook.revalidate(); });
  assert.equal(rendered.at(-1).kind, "loading", "表示中の園がなければ読み込み中を出す");
  await act(async () => {
    respond(ok(gardensBody("member")));
    await settle(rendered, "ready");
  });
  assert.equal(rendered.at(-1).kind, "ready");
  await act(async () => { root.unmount(); });
  container.remove();
});
