import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { IDBFactory } from "fake-indexeddb";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.indexedDB = new IDBFactory();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useSession } = await import("../apps/client/dist/types/app/app-shell-hooks.js");
const { createSessionMemory } = await import("../apps/client/dist/types/app/app-shell-model.js");

const USER = { id: "user-memory-1", name: "みのり先生", email: "minori@example.com" };
const SETTLE_ATTEMPTS = 200;

function respondWith(status, body) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function Probe({ seen }) {
  const { state } = useSession();
  seen.push(state.kind === "authenticated" ? `authenticated:${state.session.user.id}` : state.kind);
  return createElement("output", null, state.kind);
}

async function mountProbe() {
  const seen = [];
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe, { seen })));
  return { seen, unmount: () => act(async () => root.unmount()) };
}

async function settle(seen, expected) {
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && seen.at(-1) !== expected; attempt += 1) {
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
  assert.equal(seen.at(-1), expected, `最後の状態: ${seen.join(" → ")}`);
}

test("ログインを確かめた後に開いた画面は、確認中の画面をはさまずに前の利用者で描き、裏で確かめ直す", async () => {
  respondWith(200, { status: "authenticated", user: USER });
  const first = await mountProbe();
  assert.equal(first.seen[0], "restoring", "最初の画面はまだ誰か分からないので確認中から始める");
  await settle(first.seen, `authenticated:${USER.id}`);
  await first.unmount();

  let checks = 0;
  globalThis.fetch = async () => {
    checks += 1;
    return new Response(JSON.stringify({ status: "authenticated", user: USER }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const next = await mountProbe();
  assert.equal(next.seen[0], `authenticated:${USER.id}`);
  assert.ok(!next.seen.includes("restoring"), `次の画面で確認中をはさんだ: ${next.seen.join(" → ")}`);
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && checks === 0; attempt += 1) {
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
  assert.equal(checks, 1, "次の画面でもログイン状態を確かめ直す");
  await settle(next.seen, `authenticated:${USER.id}`);
  await next.unmount();
});

test("確かめ直してログアウト済みと分かったら、その画面はログアウトの表示に変わり、次の画面は確認中から始める", async () => {
  respondWith(401, {});
  const stale = await mountProbe();
  assert.equal(stale.seen[0], `authenticated:${USER.id}`);
  await settle(stale.seen, "signed_out");
  await stale.unmount();

  respondWith(200, { status: "authenticated", user: USER });
  const after = await mountProbe();
  assert.equal(after.seen[0], "restoring", `ログアウトの後に前の利用者を出した: ${after.seen.join(" → ")}`);
  await settle(after.seen, `authenticated:${USER.id}`);
  await after.unmount();
});

test("覚えるのはログイン済みの状態だけで、ほかの状態を受けたら忘れる", () => {
  const memory = createSessionMemory();
  assert.equal(memory.recall(), null);
  const authenticated = { kind: "authenticated", session: { status: "authenticated", user: USER } };
  memory.remember(authenticated);
  assert.equal(memory.recall(), authenticated);
  for (const state of [{ kind: "restoring" }, { kind: "signed_out" }, { kind: "error", message: "x" }, { kind: "cleanup_failed", message: "x" }, { kind: "consent_required" }, { kind: "deletion_pending" }]) {
    memory.remember(authenticated);
    memory.remember(state);
    assert.equal(memory.recall(), null, `${state.kind} の後も覚えている`);
  }
});
