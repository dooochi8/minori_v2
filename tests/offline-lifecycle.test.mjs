import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { IDBFactory } from "fake-indexeddb";
import fc from "fast-check";

import {
  createIndexedDbOfflineDraftStore,
  createOfflineDraft,
  OFFLINE_DRAFT_TTL_MS,
} from "../packages/features/dist/offline/index.js";
import {
  OFFLINE_CLEANUP_ERROR_MESSAGE,
  cleanupSucceeded,
  createOfflineDraftLifecycle,
  deviceDraftCleanupPresentation,
  ticketSucceeded,
} from "../apps/client/dist/types/app/offline-lifecycle.js";
import { createSignedInMarker, SIGNED_IN_MARKER_KEY } from "../apps/client/dist/types/app/signed-in-marker.js";
import { gardenSelection, GARDEN_SELECTION_KEY } from "../apps/client/dist/types/app/garden-selection.js";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const formContract = Object.freeze({ allowedFields: Object.freeze(["topic"]) });

function draft(userId, draftId) {
  return createOfflineDraft(
    {
      draftId,
      userId,
      organizationId: "org-1",
      text: `${userId}の下書き`,
      formValues: { topic: ["保護者向け"] },
      submission: {
        featureId: "letter",
        clientOperationId: `${draftId}-operation`,
        idempotencyKey: `${draftId}-idempotency`,
      },
    },
    { nowMs: 1_000, ttlMs: OFFLINE_DRAFT_TTL_MS },
    formContract,
  );
}

async function save(store, candidate) {
  await store.save(candidate, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
    writeGuard: await store.captureWriteGuard(candidate.userId),
  });
}

function list(store, userId) {
  return store.list(
    { userId, organizationId: "org-1" },
    { nowMs: 2_000, featureId: "letter", formContract },
  );
}

test("再読込後のuser.id切替で旧ユーザーの下書きだけを消去する", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-switch",
  });
  await save(store, draft("user-1", "old-draft"));
  await save(store, draft("user-2", "new-draft"));
  await store.switchActiveUser("user-1");

  const lifecycle = createOfflineDraftLifecycle({ store });
  assert.deepEqual(await lifecycle.activate("user-2"), { ok: true, userId: "user-2" });
  assert.deepEqual(await list(store, "user-1"), []);
  assert.deepEqual((await list(store, "user-2")).map(({ draftId }) => draftId), ["new-draft"]);
  assert.equal(await store.getActiveUserId(), "user-2");

  const activeTicket = await store.getActiveUserTicket();
  assert.deepEqual(await lifecycle.clearForLogout(undefined, activeTicket), {
    ok: true,
    userId: "user-2",
  });
  assert.deepEqual(await list(store, "user-2"), []);
  assert.equal(await store.getActiveUserId(), null);
  store.close();
});

test("account switch invalidates a delayed old-user write guard", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "offline-lifecycle-guard" });
  const oldDraft = draft("user-1", "old-draft");
  const delayedGuard = await store.captureWriteGuard("user-1");
  const lifecycle = createOfflineDraftLifecycle({ store });
  assert.deepEqual(await lifecycle.activate("user-1"), { ok: true, userId: "user-1" });
  assert.deepEqual(await lifecycle.activate("user-2"), { ok: true, userId: "user-2" });

  await assert.rejects(
    store.save(oldDraft, {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
      writeGuard: delayedGuard,
    }),
    (error) => error?.code === "write_invalidated",
  );
  assert.deepEqual(await list(store, "user-1"), []);
  store.close();
});

test("清掃失敗は次ユーザーを復元せず、再試行でのみ進める", async () => {
  let activeUserId = "user-1";
  let markerGeneration = 4;
  let failOnce = true;
  const calls = [];
  const store = {
    async getActiveUserId() {
      calls.push("get");
      return activeUserId;
    },
    async getActiveUserTicket() {
      calls.push("ticket");
      return { userId: activeUserId, markerGeneration };
    },
    async clearForLogout(userId) {
      calls.push(["logout", userId]);
    },
    async switchActiveUser(userId) {
      calls.push(["switch", activeUserId, userId]);
      if (failOnce) {
        failOnce = false;
        throw new Error("storage unavailable");
      }
      activeUserId = userId;
      markerGeneration += 1;
    },
  };
  const lifecycle = createOfflineDraftLifecycle({ store });

  assert.deepEqual(await lifecycle.activate("user-2"), {
    ok: false,
    code: "storage_failure",
  });
  assert.equal(lifecycle.getCachedActiveUserId(), "user-1");
  assert.equal(activeUserId, "user-1");

  assert.deepEqual(await lifecycle.activate("user-2"), { ok: true, userId: "user-2" });
  assert.equal(activeUserId, "user-2");
  assert.deepEqual(calls, [
    "ticket",
    ["switch", "user-1", "user-2"],
    "get",
    "ticket",
    ["switch", "user-1", "user-2"],
  ]);
});

test("遅延した旧tabのactivateは新しいmarkerと下書きを消さない", async () => {
  const indexedDB = new IDBFactory();
  const delayedTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-stale-activate",
  });
  const currentTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-stale-activate",
  });
  const lifecycle = createOfflineDraftLifecycle({ store: delayedTab });
  const requestTicket = await lifecycle.captureTicket();
  assert.equal(requestTicket.ok, true);
  if (!requestTicket.ok) return;

  const currentDraft = draft("user-b", "user-b-draft");
  await save(currentTab, currentDraft);
  await currentTab.switchActiveUser("user-b");

  assert.deepEqual(
    await lifecycle.activate("user-a", requestTicket.ticket),
    { ok: false, code: "stale_ticket" },
  );
  assert.deepEqual(await delayedTab.getActiveUserTicket(), {
    userId: "user-b",
    markerGeneration: 1,
  });
  assert.deepEqual(await list(delayedTab, "user-b"), [currentDraft]);
  delayedTab.close();
  currentTab.close();
});

test("遅延した401は開始時にowner不明なら新しいuserの下書きを消さない", async () => {
  const indexedDB = new IDBFactory();
  const delayedTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-stale-401",
  });
  const currentTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-stale-401",
  });
  const lifecycle = createOfflineDraftLifecycle({ store: delayedTab });
  const requestTicket = await lifecycle.captureTicket();
  assert.equal(requestTicket.ok, true);
  if (!requestTicket.ok) return;
  assert.deepEqual(requestTicket.ticket, { userId: null, markerGeneration: 0 });

  const currentDraft = draft("user-b", "user-b-draft");
  await save(currentTab, currentDraft);
  await currentTab.switchActiveUser("user-b");

  assert.deepEqual(
    await lifecycle.clearForLogout(undefined, requestTicket.ticket),
    { ok: false, code: "stale_ticket" },
  );
  assert.deepEqual(await delayedTab.getActiveUserTicket(), {
    userId: "user-b",
    markerGeneration: 1,
  });
  assert.deepEqual(await list(delayedTab, "user-b"), [currentDraft]);
  delayedTab.close();
  currentTab.close();
});

test("同一userの再activate後のlogoutはticketを読み直して下書きを0件にする", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-aba",
  });
  const lifecycle = createOfflineDraftLifecycle({ store });
  const initialTicket = await store.getActiveUserTicket();
  await store.switchActiveUser("user-a", initialTicket);
  const oldTicket = await store.getActiveUserTicket();
  await save(store, draft("user-a", "user-a-draft"));

  await store.switchActiveUser("user-a", oldTicket);
  assert.deepEqual(await lifecycle.clearForLogout("user-a", oldTicket), {
    ok: true,
    userId: "user-a",
  });
  assert.deepEqual(await store.getActiveUserTicket(), {
    userId: null,
    markerGeneration: 3,
  });
  assert.deepEqual(await list(store, "user-a"), []);
  store.close();
});

test("別userのactivateで古くなったclearは相手の下書きを消さない", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-lifecycle-other-user-clear",
  });
  const lifecycle = createOfflineDraftLifecycle({ store });
  const initialTicket = await store.getActiveUserTicket();
  await store.switchActiveUser("user-a", initialTicket);
  const oldTicket = await store.getActiveUserTicket();
  const otherDraft = draft("user-b", "user-b-draft");
  await save(store, otherDraft);
  await store.switchActiveUser("user-b", oldTicket);

  const cleanup = await lifecycle.clearForLogout("user-a", oldTicket);
  assert.deepEqual(cleanup, { ok: false, code: "stale_ticket" });
  assert.equal(cleanup.sameUser, undefined);
  assert.deepEqual(await list(store, "user-b"), [otherDraft]);
  assert.equal(await store.getActiveUserId(), "user-b");
  store.close();
});

test("generationが0でないmarkerでもticketを読んで下書きを消し、再読取できる", async () => {
  const indexedDB = new IDBFactory();
  const name = "offline-lifecycle-nonzero-generation";
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  await save(store, draft("user-1", "owned"));
  await save(store, draft("user-2", "other"));
  store.close();

  const database = await new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  const transaction = database.transaction(["user-generations"], "readwrite");
  transaction.objectStore("user-generations").put({
    userId: "__minori_active_user__",
    generation: 1,
    activeUserId: "user-1",
    markerGeneration: 2,
  });
  await new Promise((resolve, reject) => {
    transaction.oncomplete = resolve;
    transaction.onabort = () => reject(transaction.error);
  });
  database.close();

  const reloaded = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const lifecycle = createOfflineDraftLifecycle({ store: reloaded });
  const ticket = await lifecycle.captureTicket();
  assert.deepEqual(ticket, {
    ok: true,
    ticket: { userId: "user-1", markerGeneration: 2 },
  });
  if (!ticket.ok) return;
  assert.deepEqual(await lifecycle.clearForLogout("user-1", ticket.ticket), {
    ok: true,
    userId: "user-1",
  });
  assert.deepEqual(await list(reloaded, "user-1"), []);
  assert.deepEqual((await list(reloaded, "user-2")).map(({ draftId }) => draftId), ["other"]);
  assert.deepEqual(await lifecycle.captureTicket(), {
    ok: true,
    ticket: { userId: null, markerGeneration: 3 },
  });
  reloaded.close();
});

test("stale_ticketはログイン欄を塞がず、他の失敗は後片付け失敗の表示のままにする", () => {
  assert.equal(
    deviceDraftCleanupPresentation({ ok: false, code: "stale_ticket" }),
    "sign_in",
  );
  assert.equal(
    deviceDraftCleanupPresentation({ ok: false, code: "stale_ticket", sameUser: true }),
    "local_cleanup",
  );
  assert.equal(
    deviceDraftCleanupPresentation({ ok: false, code: "corrupt_row" }),
    "local_cleanup",
  );
  assert.equal(
    deviceDraftCleanupPresentation({ ok: true, userId: "user-1" }),
    "continue",
  );
});

test("重なったactivateは先行をstaleにし、後続だけが前の利用者の下書きを消す", async () => {
  const indexedDB = new IDBFactory();
  const name = "offline-lifecycle-overlap-activate";
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  await save(store, draft("user-a", "user-a-draft"));
  await save(store, draft("user-b", "user-b-draft"));
  await store.switchActiveUser("user-a");
  const lifecycle = createOfflineDraftLifecycle({ store });

  const first = lifecycle.activate("user-c");
  const second = lifecycle.activate("user-d");

  assert.deepEqual(await first, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await second, { ok: true, userId: "user-d" });
  assert.deepEqual(await list(store, "user-a"), []);
  assert.deepEqual((await list(store, "user-b")).map(({ draftId }) => draftId), ["user-b-draft"]);
  assert.equal(await store.getActiveUserId(), "user-d");
  store.close();
});

test("obsoleteなlifecycle queue操作はstore呼び出し前に破棄する", async () => {
  let releaseFirstTicket;
  let markFirstTicketStarted;
  const firstTicketStarted = new Promise((resolve) => {
    markFirstTicketStarted = resolve;
  });
  const firstTicketRelease = new Promise((resolve) => {
    releaseFirstTicket = resolve;
  });
  let activeUserId = null;
  let markerGeneration = 0;
  const switches = [];
  const store = {
    async getActiveUserId() {
      return activeUserId;
    },
    async getActiveUserTicket() {
      markFirstTicketStarted?.();
      await firstTicketRelease;
      return { userId: activeUserId, markerGeneration };
    },
    async switchActiveUser(userId) {
      switches.push(userId);
      activeUserId = userId;
      markerGeneration += 1;
    },
    async clearForLogout() {},
  };
  const lifecycle = createOfflineDraftLifecycle({ store });
  const first = lifecycle.activate("user-a");
  await firstTicketStarted;
  const second = lifecycle.activate("user-b");
  releaseFirstTicket();

  assert.deepEqual(await first, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await second, { ok: true, userId: "user-b" });
  assert.deepEqual(switches, ["user-b"]);
});

test("下書き消去の成否はokだけで決まり、失敗文言は一箇所にある", async () => {
  assert.equal(
    OFFLINE_CLEANUP_ERROR_MESSAGE,
    "端末の下書きを安全に消去できませんでした。保存領域を確認して、もう一度お試しください。",
  );
  assert.equal(cleanupSucceeded({ ok: true, userId: "user-a" }), true);
  assert.equal(cleanupSucceeded({ ok: false, code: "storage_failure" }), false);
  assert.equal(ticketSucceeded({ ok: true, ticket: { userId: "user-a" } }), true);
  assert.equal(ticketSucceeded({ ok: false, code: "storage_failure" }), false);
  const [login, hooks, lifecycle] = await Promise.all([
    readFile(new URL("../apps/client/app/routes/login.tsx", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/app-shell-hooks.ts", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/app/offline-lifecycle.ts", import.meta.url), "utf8"),
  ]);
  assert.equal(
    [login, hooks, lifecycle].filter((source) => source.includes(OFFLINE_CLEANUP_ERROR_MESSAGE)).length,
    1,
  );
  assert.match(login, /cleanupSucceeded/u);
  assert.match(hooks, /ticketSucceeded/u);
  assert.doesNotMatch(login, /function cleanupSucceeded/u);
  assert.doesNotMatch(hooks, /function ticketSucceeded/u);
});

test("IndexedDBが利用できない場合は認証主体の復元を許可しない", async () => {
  const lifecycle = createOfflineDraftLifecycle({ indexedDB: undefined });
  assert.deepEqual(await lifecycle.activate("user-1"), {
    ok: false,
    code: "storage_unavailable",
  });
});

test("garden hookなしの確定logoutでも同本人の園候補を消去する", async () => {
  const previousWindow = globalThis.window;
  gardenSelection.clear(null);
  const values = new Map([["minori.garden-selection.v1", JSON.stringify({ version: 1, userId: "user-a", gardenId: "garden-b" })]]);
  globalThis.window = { sessionStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
  gardenSelection.write("user-a", "garden-b");
  const store = createIndexedDbOfflineDraftStore({ indexedDB: new IDBFactory(), databaseName: "garden-logout-no-hook" });
  try {
    const lifecycle = createOfflineDraftLifecycle({ store });
    await lifecycle.activate("user-a");
    assert.equal(values.has("minori.garden-selection.v1"), true, "同本人activateは候補を維持");
    assert.deepEqual(await lifecycle.clearForLogout("user-a"), { ok: true, userId: "user-a" });
    assert.equal(values.has("minori.garden-selection.v1"), false, "確定logout後は園候補なし");
  } finally {
    store.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
});

async function gardenLifecycleTest(name, action, removeFails = false) {
  const previousWindow = globalThis.window;
  gardenSelection.clear(null);
  const values = new Map();
  globalThis.window = { sessionStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => { if (removeFails) throw new Error("denied"); values.delete(key); },
  } };
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const other = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  try { await action({ store, other, lifecycle: createOfflineDraftLifecycle({ store }), values }); }
  finally {
    gardenSelection.clear(null); store.close(); other.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
}

test("初期captureは候補を残し、本人不明の確定401 cleanupは除去する", () => gardenLifecycleTest("garden-initial-401", async ({lifecycle,values}) => {
  gardenSelection.write("user-a", "garden-b");
  const captured = await lifecycle.captureTicket();assert.equal(captured.ok,true);
  assert.equal(values.has(GARDEN_SELECTION_KEY),true);
  assert.deepEqual(await lifecycle.clearForLogout(undefined,captured.ticket),{ok:true,userId:null});
  assert.equal(values.has(GARDEN_SELECTION_KEY),false);
  assert.equal(gardenSelection.read("user-a"),undefined);
}));

test("本人切替はA候補を外し、A→B→AでもB候補を移さない", () => gardenLifecycleTest("garden-user-aba", async ({lifecycle,values}) => {
  await lifecycle.activate("user-a");gardenSelection.write("user-a","garden-b");
  await lifecycle.activate("user-b");assert.equal(values.has(GARDEN_SELECTION_KEY),false);
  gardenSelection.write("user-b","garden-b");
  await lifecycle.activate("user-a");assert.equal(gardenSelection.read("user-a"),undefined);
  assert.equal(values.has(GARDEN_SELECTION_KEY),false);
}));

test("旧tabのactivate/401/logoutは新本人Bの園候補と下書きを消さない", () => gardenLifecycleTest("garden-stale-ticket", async ({store,other,lifecycle,values}) => {
  await lifecycle.activate("user-a");const old=await store.getActiveUserTicket();
  await other.switchActiveUser("user-b",old);await save(other,draft("user-b","current-b"));
  gardenSelection.activate("user-b");gardenSelection.write("user-b","garden-b");const before=values.get(GARDEN_SELECTION_KEY);
  assert.equal((await lifecycle.activate("user-a",old)).ok,false);
  assert.equal((await lifecycle.clearForLogout("user-a",old)).ok,false);
  assert.equal((await lifecycle.clearForLogout(undefined,{userId:null,markerGeneration:0})).ok,false);
  assert.equal(values.get(GARDEN_SELECTION_KEY),before);
  assert.deepEqual((await list(other,"user-b")).map(x=>x.draftId),["current-b"]);
}));

test("同本人stale ticketの既存復旧logoutでも園候補を消す", () => gardenLifecycleTest("garden-same-user-recovery", async ({store,other,lifecycle,values}) => {
  await lifecycle.activate("user-a");const old=await store.getActiveUserTicket();
  await other.switchActiveUser("user-a",old);gardenSelection.write("user-a","garden-b");
  assert.deepEqual(await lifecycle.clearForLogout("user-a",old),{ok:true,userId:"user-a"});
  assert.equal(values.has(GARDEN_SELECTION_KEY),false);
}));

test("候補remove拒否はSession cleanup結果を変えず同document再loginにも復活しない", () => gardenLifecycleTest("garden-remove-denied", async ({lifecycle,values}) => {
  await lifecycle.activate("user-a");gardenSelection.write("user-a","garden-b");
  assert.deepEqual(await lifecycle.clearForLogout("user-a"),{ok:true,userId:"user-a"});
  assert.equal(values.has(GARDEN_SELECTION_KEY),true,"永続値削除は失敗のまま");
  await lifecycle.activate("user-a");assert.equal(gardenSelection.read("user-a"),undefined);
  await lifecycle.activate("user-b");assert.equal(gardenSelection.read("user-b"),undefined);
  assert.deepEqual(await lifecycle.clearForLogout("user-b"),{ok:true,userId:"user-b"});
  await lifecycle.activate("user-a");assert.equal(gardenSelection.read("user-a"),undefined);
},true));

test("ログインが確かまると端末にログイン中の印が付き、ログアウトとSession切れで消え、古いtabの操作では変わらない", async () => {
  const previousWindow = globalThis.window;
  const values = new Map();
  globalThis.window = { localStorage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
  const store = createIndexedDbOfflineDraftStore({ indexedDB: new IDBFactory(), databaseName: "signed-in-marker" });
  const marker = createSignedInMarker(() => window.localStorage);
  try {
    const lifecycle = createOfflineDraftLifecycle({ store });
    const beforeLogin = await lifecycle.captureTicket();
    assert.equal(marker.read(), "signed_out");
    await lifecycle.activate("user-a");
    assert.equal(values.get(SIGNED_IN_MARKER_KEY), "1");
    assert.deepEqual(await lifecycle.clearForLogout(undefined, beforeLogin.ticket), { ok: false, code: "stale_ticket" });
    assert.equal(marker.read(), "signed_in", "ログイン前に始めた確認の遅い応答では消さない");
    assert.equal((await lifecycle.clearForLogout("user-a")).ok, true);
    assert.equal(marker.read(), "signed_out");
    await lifecycle.activate("user-b");
    assert.equal(marker.read(), "signed_in");
    const expired = await lifecycle.captureTicket();
    assert.equal((await lifecycle.clearForLogout(undefined, expired.ticket)).ok, true);
    assert.equal(marker.read(), "signed_out");
  } finally {
    store.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
});

function deviceStorage() {
  const values = new Map();
  return { values, storage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
}

function withSignedInDevice(name, action) {
  return async () => {
    const previousWindow = globalThis.window;
    const local = deviceStorage();
    const session = deviceStorage();
    globalThis.window = { localStorage: local.storage, sessionStorage: session.storage };
    gardenSelection.clear(null);
    const indexedDB = new IDBFactory();
    const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
    const otherTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
    const clearing = Promise.withResolvers();
    let switching = Promise.withResolvers();
    const hooks = { afterClear: async () => {} };
    const lifecycle = createOfflineDraftLifecycle({ store: {
      ...store,
      async clearForLogout(userId, ticket) {
        clearing.resolve();
        await store.clearForLogout(userId, ticket);
        await hooks.afterClear();
      },
      switchActiveUser(userId, ticket) {
        switching.resolve();
        return store.switchActiveUser(userId, ticket);
      },
    } });
    try {
      await lifecycle.activate("user-a");
      gardenSelection.write("user-a", "garden-a");
      await save(store, draft("user-a", "user-a-draft"));
      const { ticket } = await lifecycle.captureTicket();
      switching = Promise.withResolvers();
      await action({
        lifecycle, ticket, hooks, otherTab, clearing: clearing.promise, switching: switching.promise,
        marker: createSignedInMarker(() => local.storage),
        onDevice: async () => ({
          activeUserId: await store.getActiveUserId(),
          drafts: (await list(store, "user-a")).length,
          marker: local.values.has(SIGNED_IN_MARKER_KEY),
          gardenOf: JSON.parse(session.values.get(GARDEN_SELECTION_KEY) ?? "null")?.userId ?? null,
        }),
      });
    } finally {
      gardenSelection.clear(null);
      store.close();
      otherTab.close();
      if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
    }
  };
}

const NOTHING_LEFT = { activeUserId: null, drafts: 0, marker: false, gardenOf: null };

test("期限切れの後片付けの途中でログアウトの後片付けが始まっても、下書き・ログイン中の印・園の選択を残さない", withSignedInDevice("cleanup-overlap", async ({ lifecycle, ticket, clearing, onDevice }) => {
  assert.deepEqual(await onDevice(), { activeUserId: "user-a", drafts: 1, marker: true, gardenOf: "user-a" });
  const expired = lifecycle.clearForLogout("user-a", ticket);
  await clearing;
  const signedOut = lifecycle.clearForLogout("user-a", ticket);
  assert.deepEqual(await expired, { ok: true, userId: "user-a" });
  assert.deepEqual(await signedOut, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), NOTHING_LEFT);
}));

test("後片付けの途中で始まった同じ利用者の復元が古い札で断られても、印と園の選択を残さない", withSignedInDevice("cleanup-then-stale-activate", async ({ lifecycle, ticket, clearing, onDevice }) => {
  const cleanup = lifecycle.clearForLogout("user-a", ticket);
  await clearing;
  const restored = lifecycle.activate("user-a", ticket);
  assert.equal((await cleanup).ok, true);
  assert.deepEqual(await restored, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), NOTHING_LEFT);
}));

test("別のタブが先にログアウトを済ませていたら、このタブの後片付けも園の選択と印を消す", withSignedInDevice("cleanup-after-other-tab", async ({ lifecycle, ticket, otherTab, onDevice }) => {
  await otherTab.clearForLogout("user-a", ticket);
  assert.deepEqual(await lifecycle.clearForLogout("user-a", ticket), { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), NOTHING_LEFT);
}));

test("後片付けの途中で別の利用者がログインしたら、その利用者の印を残す", withSignedInDevice("cleanup-then-login", async ({ lifecycle, ticket, clearing, onDevice }) => {
  const cleanup = lifecycle.clearForLogout("user-a", ticket);
  await clearing;
  const login = lifecycle.activate("user-b");
  assert.equal((await cleanup).ok, true);
  assert.deepEqual(await login, { ok: true, userId: "user-b" });
  gardenSelection.write("user-b", "garden-b");
  assert.deepEqual(await onDevice(), { activeUserId: "user-b", drafts: 0, marker: true, gardenOf: "user-b" });
}));

test("別の利用者のログインの途中で前の利用者の後片付けが始まっても、ログインした利用者の印を残し、前の利用者の園の選択を消す", withSignedInDevice("login-then-cleanup", async ({ lifecycle, ticket, switching, onDevice }) => {
  const login = lifecycle.activate("user-b", ticket);
  await switching;
  const cleanup = lifecycle.clearForLogout("user-a", ticket);
  assert.deepEqual(await login, { ok: true, userId: "user-b" });
  assert.deepEqual(await cleanup, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), { activeUserId: "user-b", drafts: 0, marker: true, gardenOf: null });
}));

test("次の利用者のログインの途中で、前の利用者の後片付けがもう一度始まっても、次の利用者の印を付ける", withSignedInDevice("logout-login-late-cleanup", async ({ lifecycle, ticket, switching, onDevice }) => {
  assert.equal((await lifecycle.clearForLogout("user-a", ticket)).ok, true);
  assert.deepEqual(await onDevice(), NOTHING_LEFT);
  const login = lifecycle.activate("user-b");
  await switching;
  const late = lifecycle.clearForLogout("user-a", ticket);
  assert.deepEqual(await login, { ok: true, userId: "user-b" });
  assert.deepEqual(await late, { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), { activeUserId: "user-b", drafts: 0, marker: true, gardenOf: null });
}));

test("後片付けを確定した直後に別のタブで別の利用者がログインしたら、その利用者の印を残す", withSignedInDevice("cleanup-then-other-tab-login", async ({ lifecycle, ticket, hooks, otherTab, marker, onDevice }) => {
  hooks.afterClear = async () => {
    await otherTab.switchActiveUser("user-b");
    marker.remember();
  };
  assert.equal((await lifecycle.clearForLogout("user-a", ticket)).ok, true);
  assert.deepEqual(await onDevice(), { activeUserId: "user-b", drafts: 0, marker: true, gardenOf: null });
}));

test("別の利用者のログインが先に確定していたら、遅れた後片付けはその利用者の印を残し、自分の園の選択だけを消す", withSignedInDevice("late-cleanup-after-login", async ({ lifecycle, ticket, otherTab, marker, onDevice }) => {
  await otherTab.switchActiveUser("user-b", ticket);
  marker.remember();
  assert.deepEqual(await lifecycle.clearForLogout("user-a", ticket), { ok: false, code: "stale_ticket" });
  assert.deepEqual(await onDevice(), { activeUserId: "user-b", drafts: 0, marker: true, gardenOf: null });
}));

const lifecycleStep = fc.record({
  kind: fc.constantFrom("clear", "activate"),
  userId: fc.constantFrom("user-a", "user-b"),
  ticket: fc.constantFrom("at_start", "just_before", "none"),
  turnsBefore: fc.integer({ min: 0, max: 12 }),
});

test("後片付けとログインがどの順で重なっても、印は端末の利用者の有無と一致し、いない利用者の園の選択を残さない", async () => {
  await fc.assert(fc.asyncProperty(fc.array(lifecycleStep, { minLength: 1, maxLength: 5 }), (steps) =>
    withSignedInDevice("cleanup-any-order", async ({ lifecycle, ticket: atStart, onDevice }) => {
      const results = [];
      for (const { kind, userId, ticket: source, turnsBefore } of steps) {
        for (let turn = 0; turn < turnsBefore; turn += 1) await nextTurn();
        const ticket = source === "at_start" ? atStart : source === "just_before" ? (await lifecycle.captureTicket()).ticket : undefined;
        results.push(kind === "clear" ? lifecycle.clearForLogout(userId, ticket) : lifecycle.activate(userId, ticket));
      }
      await Promise.all(results);
      const left = await onDevice();
      assert.equal(left.marker, left.activeUserId !== null);
      if (left.gardenOf !== null) assert.equal(left.gardenOf, left.activeUserId);
      if (left.activeUserId !== "user-a") assert.equal(left.drafts, 0);
    })()), fuzzOptions({ numRuns: 300 }));
});
