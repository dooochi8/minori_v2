import assert from "node:assert/strict";
import { register } from "node:module";
import test, { beforeEach } from "node:test";
import { IDBFactory } from "fake-indexeddb";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.indexedDB = new IDBFactory();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useSession } = await import("../apps/client/dist/types/app/app-shell-hooks.js");
const { createSessionMemory, resetSharedSession, SESSION_ACTIVITY_PATH, sharedSessionMemory } = await import("../apps/client/dist/types/app/app-shell-model.js");

const USER = { id: "user-memory-1", name: "みのり先生", email: "minori@example.com" };
const SETTLE_ATTEMPTS = 200;
const AUTHENTICATED = { kind: "authenticated", session: { status: "authenticated", user: USER } };

beforeEach(() => {
  resetSharedSession();
});

function respondWith(status, body) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function Probe({ seen, controls }) {
  const { state, markSignedOut, recordActivity } = useSession();
  Object.assign(controls, { markSignedOut, recordActivity });
  seen.push(state.kind === "authenticated" ? `authenticated:${state.session.user.id}` : state.kind);
  return createElement("output", null, state.kind);
}

async function mountProbe() {
  const seen = [];
  const controls = {};
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe, { seen, controls })));
  return { seen, controls, unmount: () => act(async () => root.unmount()) };
}

async function waitUntil(done) {
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && !done(); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setImmediate(resolve)); });
  }
}

async function settle(seen, expected) {
  await waitUntil(() => seen.at(-1) === expected);
  assert.equal(seen.at(-1), expected, `最後の状態: ${seen.join(" → ")}`);
}

function requestedPath(input) {
  return new URL(typeof input === "string" ? input : input.url, "http://localhost").pathname;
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
  await waitUntil(() => checks > 0);
  assert.equal(checks, 1, "次の画面でもログイン状態を確かめ直す");
  await settle(next.seen, `authenticated:${USER.id}`);
  await next.unmount();
});

test("確かめ直してログアウト済みと分かったら、その画面はログアウトの表示に変わり、次の画面は確認中から始める", async () => {
  sharedSessionMemory.remember(AUTHENTICATED);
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
  const authenticated = AUTHENTICATED;
  memory.remember(authenticated);
  assert.equal(memory.recall(), authenticated);
  for (const state of [{ kind: "restoring" }, { kind: "signed_out" }, { kind: "error", message: "x" }, { kind: "cleanup_failed", message: "x" }, { kind: "consent_required" }, { kind: "deletion_pending" }, { kind: "maintenance" }]) {
    memory.remember(authenticated);
    memory.remember(state);
    assert.equal(memory.recall(), null, `${state.kind} の後も覚えている`);
  }
});

test("ログアウトを始めたら、終わる前に画面を移っても、次の画面は前の利用者を出さない", async () => {
  sharedSessionMemory.remember(AUTHENTICATED);
  respondWith(200, { status: "authenticated", user: USER });
  const leaving = await mountProbe();
  await settle(leaving.seen, `authenticated:${USER.id}`);
  void leaving.controls.markSignedOut("ログアウトしました。");
  await leaving.unmount();

  const next = await mountProbe();
  assert.equal(next.seen[0], "restoring", `ログアウトの途中で移った次の画面が前の利用者を出した: ${next.seen.join(" → ")}`);
  await next.unmount();
});

test("前の利用者で描いた画面は、確かめ直しの途中でも操作の記録を送る", async () => {
  sharedSessionMemory.remember(AUTHENTICATED);
  const requested = [];
  globalThis.fetch = async (input) => {
    const pathname = requestedPath(input);
    requested.push(pathname);
    if (pathname === SESSION_ACTIVITY_PATH) return new Response(JSON.stringify({ status: "authenticated", user: USER }), { status: 200, headers: { "content-type": "application/json" } });
    return new Promise(() => {});
  };
  const cached = await mountProbe();
  assert.equal(cached.seen.at(-1), `authenticated:${USER.id}`);
  let result = null;
  await act(async () => { result = await cached.controls.recordActivity(); });
  assert.notEqual(result, "failed", "確かめ直しが終わるまで操作の記録を捨てた");
  assert.ok(requested.includes(SESSION_ACTIVITY_PATH), `操作の記録を送らなかった: ${requested.join(", ")}`);
  await cached.unmount();
});
