import assert from "node:assert/strict";
import { register } from "node:module";
import test, { beforeEach } from "node:test";
import { IDBDatabase, IDBFactory } from "fake-indexeddb";

import { ACCOUNT_DELETION_PENDING_CODE, CONSENT_REQUIRED_CODE } from "../packages/contracts/dist/index.js";
import { leaveDraftOnDevice } from "./helpers/device-draft.mjs";
import { holdDraftStorage } from "./helpers/hold-draft-storage.mjs";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.indexedDB = new IDBFactory();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useSession } = await import("../apps/client/dist/types/app/app-shell-hooks.js");
const { getSharedOfflineDraftLifecycle, OFFLINE_CLEANUP_ERROR_MESSAGE } = await import("../apps/client/dist/types/app/offline-lifecycle.js");
const { createSessionMemory, resetSharedSession, SESSION_ACTIVITY_PATH, SESSION_EXPIRED_MESSAGE, sharedSessionMemory } = await import("../apps/client/dist/types/app/app-shell-model.js");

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
  const { state, refresh, markSignedOut, markSessionExpired, recordActivity } = useSession();
  Object.assign(controls, { state, refresh, markSignedOut, markSessionExpired, recordActivity });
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

const SIGNED_OUT = { status: "signed_out" };
const DEPARTURE_MESSAGE = "ログアウトしました。";
const QUIET_ROUNDS = 20;

async function signedInProbe() {
  respondWith(200, { status: "authenticated", user: USER });
  const probe = await mountProbe();
  await settle(probe.seen, `authenticated:${USER.id}`);
  respondWith(200, SIGNED_OUT);
  return probe;
}

async function settleQuietly() {
  let rounds = 0;
  await waitUntil(() => (rounds += 1) > QUIET_ROUNDS);
}

async function refreshTo(probe, expected) {
  await act(async () => { probe.controls.refresh(); });
  await settle(probe.seen, expected);
}

const EXPIRY_ORDERS = {
  "期限切れに気づいた後で": (controls) => {
    controls.markSessionExpired();
    return controls.markSignedOut(DEPARTURE_MESSAGE);
  },
  "期限切れに気づく前に": (controls) => {
    const left = controls.markSignedOut(DEPARTURE_MESSAGE);
    controls.markSessionExpired();
    return left;
  },
};

for (const [order, leave] of Object.entries(EXPIRY_ORDERS)) {
  test(`${order}本人のログアウトが成立したら、期限切れでなくログアウトの文を出す`, async () => {
    const { controls, unmount } = await signedInProbe();
    await act(async () => { await leave(controls); });
    assert.deepEqual(controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
    await unmount();
  });
}

test("操作の記録が401なら、期限切れの文を出してログアウトする", async () => {
  const { controls, unmount } = await signedInProbe();
  respondWith(401, {});
  let recorded = null;
  await act(async () => { recorded = await controls.recordActivity(); });
  assert.equal(recorded, "signed_out");
  await waitUntil(() => controls.state.kind === "signed_out");
  assert.deepEqual(controls.state, { kind: "signed_out", message: SESSION_EXPIRED_MESSAGE });
  await unmount();
});

test("期限切れに気づいたら、ほかの読み込みが確かめ直しても期限切れの文を残す", async () => {
  const { controls, unmount } = await signedInProbe();
  await act(async () => {
    controls.markSessionExpired();
    controls.refresh();
  });
  await waitUntil(() => controls.state.kind === "signed_out");
  assert.deepEqual(controls.state, { kind: "signed_out", message: SESSION_EXPIRED_MESSAGE });
  await unmount();
});

test("ログアウトの後片付けの途中と終わった後は、確かめ直しが失敗する状態でもログアウトの文を出す", async (t) => {
  const { controls, unmount } = await signedInProbe();
  respondWith(503, {});
  const release = await holdDraftStorage(t);
  await act(async () => {
    void controls.markSignedOut(DEPARTURE_MESSAGE);
    controls.refresh();
  });
  assert.deepEqual(controls.state, { kind: "restoring" });
  await act(async () => { controls.refresh(); });
  await settleQuietly();
  assert.deepEqual(controls.state, { kind: "restoring" });
  await release();
  await waitUntil(() => controls.state.kind !== "restoring");
  assert.deepEqual(controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
  await act(async () => { controls.refresh(); });
  await settleQuietly();
  assert.deepEqual(controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
  await unmount();
});

test("ログアウトすると、端末の下書きと利用者の印を消してからログアウトの文を出す", async (t) => {
  const { controls, unmount } = await signedInProbe();
  const onDevice = await leaveDraftOnDevice(t, USER.id);
  assert.deepEqual(await onDevice(), { drafts: 1, activeUserId: USER.id });
  await act(async () => { await controls.markSignedOut(DEPARTURE_MESSAGE); });
  assert.deepEqual(controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
  assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
  await unmount();
});

async function failToLeave(t, probe) {
  const captured = await getSharedOfflineDraftLifecycle().captureTicket();
  assert.equal(captured.ok, true);
  const broken = t.mock.method(IDBDatabase.prototype, "transaction", () => { throw new Error("storage is broken"); });
  let left = null;
  await act(async () => { left = await probe.controls.markSignedOut(DEPARTURE_MESSAGE, captured.ticket); });
  broken.mock.restore();
  assert.equal(left, false, "後片付けが終わっていないのに、ログアウトできたと伝えた");
  assert.deepEqual(probe.controls.state, { kind: "cleanup_failed", message: OFFLINE_CLEANUP_ERROR_MESSAGE });
}

test("ログアウトの後片付けに失敗したら、もう一度確かめられて、終わるとログアウトの文を出す", async (t) => {
  const probe = await signedInProbe();
  await failToLeave(t, probe);
  await refreshTo(probe, "signed_out");
  assert.deepEqual(probe.controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
  await probe.unmount();
});

const rejection = (code) => ({ code, message: "この操作はできません。", request_id: "still-signed-in" });
const STILL_SIGNED_IN = {
  [`authenticated:${USER.id}`]: [200, { status: "authenticated", user: USER }],
  consent_required: [403, rejection(CONSENT_REQUIRED_CODE)],
  deletion_pending: [403, rejection(ACCOUNT_DELETION_PENDING_CODE)],
};

for (const [shown, answer] of Object.entries(STILL_SIGNED_IN)) {
  test(`後片付けに失敗した後もログインが残っていたら（${shown}）、次のログアウトに前の文を持ち越さない`, async (t) => {
    const probe = await signedInProbe();
    await failToLeave(t, probe);
    respondWith(...answer);
    await refreshTo(probe, shown);
    respondWith(200, SIGNED_OUT);
    await refreshTo(probe, "signed_out");
    assert.deepEqual(probe.controls.state, { kind: "signed_out" });
    await probe.unmount();
  });
}

const STANDING_UNCONFIRMED = {
  maintenance: [503, { "minori-maintenance": "closed" }],
  error: [500, {}],
};

for (const [shown, [status, headers]] of Object.entries(STANDING_UNCONFIRMED)) {
  test(`後片付けに失敗した後、ログインが残っているか確かめられなければ（${shown}）、確かめ直せてログアウトの文も残す`, async (t) => {
    const probe = await signedInProbe();
    await failToLeave(t, probe);
    globalThis.fetch = async () => new Response("{}", { status, headers });
    await refreshTo(probe, shown);
    respondWith(200, SIGNED_OUT);
    await refreshTo(probe, "signed_out");
    assert.deepEqual(probe.controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
    await probe.unmount();
  });
}

const PREVIOUS_USER_ID = "user-memory-previous";

async function leavePreviousUser(t) {
  const lifecycle = getSharedOfflineDraftLifecycle();
  assert.equal((await lifecycle.activate(PREVIOUS_USER_ID)).ok, true);
  const onDevice = await leaveDraftOnDevice(t, PREVIOUS_USER_ID);
  assert.deepEqual(await onDevice(), { drafts: 1, activeUserId: PREVIOUS_USER_ID });
  return { onDevice, ticket: (await lifecycle.captureTicket()).ticket };
}

async function probeWaitingToActivate(t) {
  const hold = { release: null };
  globalThis.fetch = async () => {
    hold.release = await holdDraftStorage(t);
    void getSharedOfflineDraftLifecycle().captureTicket();
    return new Response(JSON.stringify({ status: "authenticated", user: USER }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const probe = await mountProbe();
  await waitUntil(() => hold.release !== null);
  await settleQuietly();
  assert.deepEqual(probe.controls.state, { kind: "restoring" }, "利用者の印を書くのを待っていない");
  respondWith(200, SIGNED_OUT);
  return { probe, release: hold.release };
}

test("前の利用者の印がある端末で、次の利用者の印を書けずにログアウトになったら、前の利用者の下書きと印を消す", async (t) => {
  const { onDevice } = await leavePreviousUser(t);
  let broken = null;
  globalThis.fetch = async () => {
    broken = t.mock.method(IDBDatabase.prototype, "transaction", () => { throw new Error("storage is broken"); });
    return new Response(JSON.stringify({ status: "authenticated", user: USER }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const probe = await mountProbe();
  await settle(probe.seen, "cleanup_failed");
  broken.mock.restore();
  respondWith(200, SIGNED_OUT);
  await refreshTo(probe, "signed_out");
  assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
  await probe.unmount();
});

test("前の利用者の印がある端末で、次の利用者の印を書く順番を待つ間にログアウトしたら、どちらの下書きと印も残さない", async (t) => {
  const { onDevice, ticket } = await leavePreviousUser(t);
  const { probe, release } = await probeWaitingToActivate(t);
  await act(async () => { void probe.controls.markSignedOut(DEPARTURE_MESSAGE, ticket); });
  await release();
  await settle(probe.seen, "signed_out");
  assert.deepEqual(probe.controls.state, { kind: "signed_out", message: DEPARTURE_MESSAGE });
  assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
  await probe.unmount();
});

test("利用者の印を書く順番を待つ間にログアウトして、終わる前に画面を離れても、どちらの下書きと印も残さない", async (t) => {
  const { onDevice, ticket } = await leavePreviousUser(t);
  const { probe, release } = await probeWaitingToActivate(t);
  await act(async () => { void probe.controls.markSignedOut(DEPARTURE_MESSAGE, ticket); });
  await probe.unmount();
  await release();
  await settleQuietly();
  assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
});

test("前の利用者の印がある端末で、次の利用者の印を書けない間に確かめ直してログアウト済みと分かったら、前の利用者の下書きと印を消す", async (t) => {
  const { onDevice } = await leavePreviousUser(t);
  const { probe, release } = await probeWaitingToActivate(t);
  const { transaction } = IDBDatabase.prototype;
  const failsOnce = t.mock.method(IDBDatabase.prototype, "transaction", transaction);
  failsOnce.mock.mockImplementationOnce(() => { throw new Error("storage is broken"); });
  await act(async () => { probe.controls.refresh(); });
  await release();
  await settle(probe.seen, "signed_out");
  assert.ok(failsOnce.mock.callCount() > 1, "印の書き込みを失敗させていない");
  assert.deepEqual(await onDevice(), { drafts: 0, activeUserId: null });
  await probe.unmount();
});
