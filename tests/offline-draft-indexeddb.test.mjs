import assert from "node:assert/strict";
import test from "node:test";

import { IDBFactory, IDBObjectStore } from "fake-indexeddb";

import {
  createIndexedDbOfflineDraftStore,
  createOfflineDraft,
  OFFLINE_DRAFT_TTL_MS,
  OfflineDraftStoreError,
  OfflineDraftValidationError,
  updateOfflineDraft,
} from "../packages/features/dist/offline/index.js";

const formContract = Object.freeze({ allowedFields: Object.freeze(["topic"]) });

function draft(overrides = {}) {
  return createOfflineDraft(
    {
      draftId: "draft-1",
      userId: "user-1",
      organizationId: "org-1",
      text: "保存する本文",
      formValues: { topic: ["保護者向け"] },
      submission: {
        featureId: "letter",
        clientOperationId: "operation-1",
        idempotencyKey: "idempotency-1",
      },
      ...overrides,
    },
    { nowMs: 1_000, ttlMs: OFFLINE_DRAFT_TTL_MS },
    formContract,
  );
}

function assertStoreCode(code) {
  return (error) => {
    assert.equal(error instanceof OfflineDraftStoreError, true);
    assert.equal(error.code, code);
    return true;
  };
}

function openDatabase(indexedDB, name, version) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
  });
}

async function readAllDraftRows(indexedDB, name) {
  const database = await openDatabase(indexedDB, name, 1);
  const transaction = database.transaction(["drafts"], "readonly");
  const done = transactionDone(transaction);
  const request = transaction.objectStore("drafts").getAll();
  const rows = await new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await done;
  database.close();
  return rows;
}

async function saveWithCurrentGuard(store, candidate, options) {
  const writeGuard = await store.captureWriteGuard(candidate.userId);
  return store.save(candidate, { ...options, writeGuard });
}

test("persists, reloads, and explicitly deletes a draft in its exact scope", async () => {
  const indexedDB = new IDBFactory();
  const firstTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-draft-round-trip",
  });
  const saved = draft();

  await saveWithCurrentGuard(firstTab, saved, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  firstTab.close();

  const reloadedTab = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "offline-draft-round-trip",
  });
  assert.deepEqual(
    await reloadedTab.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [saved],
  );

  await reloadedTab.clearDraft({
    draftId: "draft-1",
    userId: "user-1",
    organizationId: "org-1",
  });
  assert.deepEqual(
    await reloadedTab.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [],
  );
  reloadedTab.close();
});

test("keeps user, organization, and feature scopes isolated during list and clear", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "scope" });
  const scopedDrafts = [
    draft(),
    draft({ draftId: "draft-org-2", organizationId: "org-2" }),
    draft({ draftId: "draft-user-2", userId: "user-2" }),
    draft({
      draftId: "draft-feature-2",
      submission: {
        featureId: "other-feature",
        clientOperationId: "operation-2",
        idempotencyKey: "idempotency-2",
      },
    }),
  ];
  for (const candidate of scopedDrafts) {
    await saveWithCurrentGuard(store, candidate, {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
    });
  }

  assert.deepEqual(
    await store.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [scopedDrafts[0]],
  );
  await store.clearScope({ userId: "user-1", organizationId: "org-1" });
  assert.deepEqual(
    await store.list(
      { userId: "user-1", organizationId: "org-2" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [scopedDrafts[1]],
  );
  assert.deepEqual(
    await store.list(
      { userId: "user-2", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [scopedDrafts[2]],
  );
  store.close();
});

test("rejects a stale revision from another tab without changing the stored draft", async () => {
  const indexedDB = new IDBFactory();
  const firstTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "revision" });
  const secondTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "revision" });
  const initial = draft();
  await saveWithCurrentGuard(firstTab, initial, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  const fromFirstTab = updateOfflineDraft(initial, { text: "first" }, 2_000, formContract);
  const fromSecondTab = updateOfflineDraft(initial, { text: "second" }, 3_000, formContract);

  await saveWithCurrentGuard(firstTab, fromFirstTab, {
    nowMs: 2_000,
    formContract,
    expectedUpdatedAtMs: 1_000,
  });
  await assert.rejects(
    saveWithCurrentGuard(secondTab, fromSecondTab, {
      nowMs: 3_000,
      formContract,
      expectedUpdatedAtMs: 1_000,
    }),
    assertStoreCode("write_conflict"),
  );
  assert.equal(
    (await secondTab.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 3_000, featureId: "letter", formContract },
    ))[0].text,
    "first",
  );
  firstTab.close();
  secondTab.close();
});

test("rejects same-tick content updates instead of silently overwriting", async () => {
  const indexedDB = new IDBFactory();
  const firstTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "same-tick" });
  const initial = draft();
  await saveWithCurrentGuard(firstTab, initial, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });

  await assert.rejects(
    saveWithCurrentGuard(firstTab, { ...initial, text: "same tick replacement" }, {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: 1_000,
    }),
    assertStoreCode("write_conflict"),
  );
  firstTab.close();
});

test("closing during a pending open settles the caller with storage_unavailable", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "close-pending-open" });
  const pending = store.captureWriteGuard("user-1");
  store.close();

  await assert.rejects(
    Promise.race([
      pending,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error("pending open did not settle")), 50),
      ),
    ]),
    assertStoreCode("storage_unavailable"),
  );
});

test("logout and account switch invalidate delayed writes while preserving other users", async () => {
  const indexedDB = new IDBFactory();
  const firstTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "generation" });
  const secondTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "generation" });
  const delayedGuard = await firstTab.captureWriteGuard("user-1");
  const otherUser = draft({ draftId: "other-user", userId: "user-2" });
  await saveWithCurrentGuard(firstTab, otherUser, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });

  await secondTab.clearForLogout("user-1");
  await assert.rejects(
    firstTab.save(draft(), {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
      writeGuard: delayedGuard,
    }),
    assertStoreCode("write_invalidated"),
  );
  assert.deepEqual(
    await firstTab.list(
      { userId: "user-2", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [otherUser],
  );

  const switchGuard = await firstTab.captureWriteGuard("user-1");
  await secondTab.clearForAccountSwitch("user-1");
  await assert.rejects(
    firstTab.save(draft(), {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
      writeGuard: switchGuard,
    }),
    assertStoreCode("write_invalidated"),
  );
  firstTab.close();
  secondTab.close();
});

test("atomic active-user switch reads the current marker across tabs before clearing", async () => {
  const indexedDB = new IDBFactory();
  const firstTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "active-user-switch" });
  const secondTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "active-user-switch" });
  const oldDraft = draft();
  await saveWithCurrentGuard(firstTab, oldDraft, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  await firstTab.switchActiveUser("user-1");
  const delayedGuard = await firstTab.captureWriteGuard("user-1");

  await secondTab.switchActiveUser("user-2");
  assert.equal(await firstTab.getActiveUserId(), "user-2");
  assert.deepEqual(
    await firstTab.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [],
  );
  await assert.rejects(
    firstTab.save(oldDraft, {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
      writeGuard: delayedGuard,
    }),
    assertStoreCode("write_invalidated"),
  );
  firstTab.close();
  secondTab.close();
});

test("reads a non-zero active-user generation and clears only that user's drafts", async () => {
  const indexedDB = new IDBFactory();
  const name = "nonzero-active-user-generation";
  const initial = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const owned = draft({ draftId: "owned", userId: "user-1" });
  const other = draft({
    draftId: "other",
    userId: "user-2",
    submission: {
      featureId: "letter",
      clientOperationId: "other-operation",
      idempotencyKey: "other-idempotency",
    },
  });
  await saveWithCurrentGuard(initial, owned, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  await saveWithCurrentGuard(initial, other, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  initial.close();

  const database = await openDatabase(indexedDB, name, 1);
  const transaction = database.transaction(["user-generations"], "readwrite");
  const done = transactionDone(transaction);
  transaction.objectStore("user-generations").put({
    userId: "__minori_active_user__",
    generation: 1,
    activeUserId: "user-1",
    markerGeneration: 2,
  });
  await done;
  database.close();

  const reloaded = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  assert.deepEqual(await reloaded.getActiveUserTicket(), {
    userId: "user-1",
    markerGeneration: 2,
  });
  await assert.rejects(
    reloaded.clearForLogout("user-1", { userId: "user-1", markerGeneration: 0 }),
    assertStoreCode("stale_ticket"),
  );
  assert.deepEqual(
    (await readAllDraftRows(indexedDB, name)).map((row) => row.draftId).sort(),
    ["other", "owned"],
  );
  await reloaded.clearForLogout("user-1", { userId: "user-1", markerGeneration: 2 });
  assert.deepEqual(
    (await readAllDraftRows(indexedDB, name)).map((row) => row.draftId),
    ["other"],
  );
  assert.deepEqual(await reloaded.getActiveUserTicket(), {
    userId: null,
    markerGeneration: 3,
  });
  reloaded.close();
});

test("accepts a legacy active-user marker and upgrades its ticket generation", async () => {
  const indexedDB = new IDBFactory();
  const name = "legacy-active-user-marker";
  const initial = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const oldDraft = draft();
  await saveWithCurrentGuard(initial, oldDraft, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  initial.close();

  const database = await openDatabase(indexedDB, name, 1);
  const transaction = database.transaction(["user-generations"], "readwrite");
  const done = transactionDone(transaction);
  transaction.objectStore("user-generations").put({
    userId: "__minori_active_user__",
    generation: 0,
    activeUserId: "user-1",
  });
  await done;
  database.close();

  const reloaded = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  assert.deepEqual(await reloaded.getActiveUserTicket(), {
    userId: "user-1",
    markerGeneration: 0,
  });
  await reloaded.switchActiveUser("user-2", {
    userId: "user-1",
    markerGeneration: 0,
  });
  assert.deepEqual(await reloaded.getActiveUserTicket(), {
    userId: "user-2",
    markerGeneration: 1,
  });
  assert.deepEqual(
    await reloaded.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [],
  );
  reloaded.close();
});

test("requires a user-bound write guard for every save", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "required-guard" });

  await assert.rejects(
    store.save(draft(), {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
    }),
    assertStoreCode("write_invalidated"),
  );
  store.close();
});

test("removes expired drafts without extending their explicit lifetime", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "expiry" });
  const saved = draft();
  await saveWithCurrentGuard(store, saved, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });

  assert.equal(
    (
      await store.list(
        { userId: "user-1", organizationId: "org-1" },
        { nowMs: saved.expiresAtMs - 1, featureId: "letter", formContract },
      )
    ).length,
    1,
  );
  assert.deepEqual(
    await store.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: saved.expiresAtMs, featureId: "letter", formContract },
    ),
    [],
  );
  assert.equal(await store.clearExpired(saved.expiresAtMs), 0);
  store.close();
});

function legacyStoredDraft(draftId, createdAtMs) {
  const base = draft({ draftId });
  return {
    ...base,
    submission: {
      featureId: "letter",
      clientOperationId: `${draftId}-operation`,
      idempotencyKey: `${draftId}-idempotency`,
    },
    createdAtMs,
    updatedAtMs: createdAtMs,
    expiresAtMs: createdAtMs + OFFLINE_DRAFT_TTL_MS * 2,
  };
}

async function plantDraftRows(indexedDB, databaseName, rows) {
  const opener = createIndexedDbOfflineDraftStore({ indexedDB, databaseName });
  await opener.captureWriteGuard("user-1");
  opener.close();
  await new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("drafts", "readwrite");
      const drafts = transaction.objectStore("drafts");
      for (const row of rows) drafts.put(row);
      transaction.oncomplete = () => {
        database.close();
        resolve();
      };
      transaction.onerror = () => reject(transaction.error);
    };
  });
}

test("caps an existing IndexedDB row at 7 days from creation", async () => {
  const nowMs = 1_700_000_000_000;
  const past = legacyStoredDraft("past", nowMs - OFFLINE_DRAFT_TTL_MS - 1);
  const inside = legacyStoredDraft("inside", nowMs - OFFLINE_DRAFT_TTL_MS + 1);
  const indexedDB = new IDBFactory();
  await plantDraftRows(indexedDB, "legacy-ttl-cap", [past, inside]);
  const store = createIndexedDbOfflineDraftStore({
    indexedDB,
    databaseName: "legacy-ttl-cap",
  });

  assert.equal(past.expiresAtMs > nowMs, true);
  assert.equal(inside.expiresAtMs > nowMs, true);
  assert.equal(await store.clearExpired(nowMs), 1);
  assert.deepEqual(
    (
      await store.list(
        { userId: "user-1", organizationId: "org-1" },
        { nowMs, featureId: "letter", formContract },
      )
    ).map(({ draftId }) => draftId),
    ["inside"],
  );
  store.close();

  const restoreDb = new IDBFactory();
  await plantDraftRows(restoreDb, "legacy-ttl-restore", [past]);
  const restoreStore = createIndexedDbOfflineDraftStore({
    indexedDB: restoreDb,
    databaseName: "legacy-ttl-restore",
  });
  assert.deepEqual(
    await restoreStore.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs, featureId: "letter", formContract },
    ),
    [],
  );
  restoreStore.close();
});

test("does not replace an expired row with the same draft ID and a longer TTL", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "no-ttl-extension" });
  const saved = draft();
  await saveWithCurrentGuard(store, saved, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  const recreated = createOfflineDraft(
    {
      draftId: "draft-1",
      userId: "user-1",
      organizationId: "org-1",
      text: "new lifetime",
      formValues: { topic: ["保護者向け"] },
      submission: {
        featureId: "letter",
        clientOperationId: "operation-1",
        idempotencyKey: "idempotency-1",
      },
    },
    { nowMs: saved.expiresAtMs, ttlMs: OFFLINE_DRAFT_TTL_MS },
    formContract,
  );

  await assert.rejects(
    saveWithCurrentGuard(store, recreated, {
      nowMs: saved.expiresAtMs,
      formContract,
      expectedUpdatedAtMs: null,
    }),
    assertStoreCode("write_conflict"),
  );
  store.close();
});

test("preserves the original idempotency key across persisted updates", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "idempotency" });
  const initial = draft();
  await saveWithCurrentGuard(store, initial, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  const changedKey = {
    ...updateOfflineDraft(initial, { text: "changed" }, 2_000, formContract),
    submission: { ...initial.submission, idempotencyKey: "replacement" },
  };

  await assert.rejects(
    saveWithCurrentGuard(store, changedKey, {
      nowMs: 2_000,
      formContract,
      expectedUpdatedAtMs: 1_000,
    }),
    (error) => {
      assert.equal(error instanceof OfflineDraftValidationError, true);
      assert.equal(error.code, "idempotency_conflict");
      return true;
    },
  );
  store.close();
});

test("cannot move a persisted draft ID into another user or organization", async () => {
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: "scope-conflict" });
  await saveWithCurrentGuard(store, draft(), {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });

  await assert.rejects(
    saveWithCurrentGuard(store, draft({ userId: "user-2" }), {
      nowMs: 1_000,
      formContract,
      expectedUpdatedAtMs: null,
    }),
    (error) => {
      assert.equal(error instanceof OfflineDraftValidationError, true);
      assert.equal(error.code, "draft_scope_conflict");
      return true;
    },
  );
  store.close();
});

test("removes a corrupt row only inside the requested scope and reports it", async () => {
  const indexedDB = new IDBFactory();
  const name = "corrupt";
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const otherUser = draft({ draftId: "other-user", userId: "user-2" });
  await saveWithCurrentGuard(store, otherUser, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
  });
  store.close();

  const database = await openDatabase(indexedDB, name, 1);
  const transaction = database.transaction(["drafts"], "readwrite");
  const done = transactionDone(transaction);
  transaction.objectStore("drafts").put({
    ...draft(),
    formValues: { token: "must-not-restore" },
  });
  await done;
  database.close();

  const reopened = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  await assert.rejects(
    reopened.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    assertStoreCode("corrupt_row"),
  );
  assert.deepEqual(
    await reopened.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [],
  );
  assert.deepEqual(
    await reopened.list(
      { userId: "user-2", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [otherUser],
  );
  reopened.close();
});

test("uses IndexedDB primary keys to remove numeric-key corrupt rows only in scope", async () => {
  const indexedDB = new IDBFactory();
  const name = "corrupt-numeric-key";
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  await store.captureWriteGuard("user-1");
  store.close();

  const database = await openDatabase(indexedDB, name, 1);
  const transaction = database.transaction(["drafts"], "readwrite");
  const done = transactionDone(transaction);
  const objectStore = transaction.objectStore("drafts");
  objectStore.put({ ...draft(), draftId: 42, formValues: { token: "corrupt" } });
  objectStore.put({
    ...draft({ userId: "user-2", organizationId: "org-2" }),
    draftId: 43,
    formValues: { token: "other scope" },
  });
  await done;
  database.close();

  const reopened = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  await assert.rejects(
    reopened.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    assertStoreCode("corrupt_row"),
  );
  assert.deepEqual(
    await reopened.list(
      { userId: "user-1", organizationId: "org-1" },
      { nowMs: 2_000, featureId: "letter", formContract },
    ),
    [],
  );
  assert.deepEqual((await readAllDraftRows(indexedDB, name)).map((row) => row.draftId), [43]);

  const targetDatabase = await openDatabase(indexedDB, name, 1);
  const targetTransaction = targetDatabase.transaction(["drafts"], "readwrite");
  const targetDone = transactionDone(targetTransaction);
  targetTransaction.objectStore("drafts").put({
    ...draft(),
    draftId: 44,
    formValues: { token: "logout cleanup" },
  });
  await targetDone;
  targetDatabase.close();
  await reopened.clearForLogout("user-1");
  assert.deepEqual((await readAllDraftRows(indexedDB, name)).map((row) => row.draftId), [43]);
  reopened.close();
});

test("close wins over a delayed blocked event while opening", async () => {
  const blockedFactory = new IDBFactory();
  const oldDatabase = await openDatabase(blockedFactory, "close-blocked", 1);
  const upgradingFactory = {
    open: (name, version) => blockedFactory.open(name, version + 1),
  };
  const blockedStore = createIndexedDbOfflineDraftStore({
    indexedDB: upgradingFactory,
    databaseName: "close-blocked",
  });
  const blockedPending = blockedStore.captureWriteGuard("user-1");
  blockedStore.close();
  try {
    await assert.rejects(blockedPending, assertStoreCode("storage_unavailable"));
  } finally {
    oldDatabase.close();
  }
});

test("close wins over a delayed error event while opening", async () => {
  let delayedRequest;
  const delayedErrorFactory = {
    open: () => {
      delayedRequest = {
        error: new DOMException("delayed open failure", "UnknownError"),
      };
      queueMicrotask(() => delayedRequest.onerror?.());
      return delayedRequest;
    },
  };
  const errorStore = createIndexedDbOfflineDraftStore({
    indexedDB: delayedErrorFactory,
    databaseName: "close-error",
  });
  const errorPending = errorStore.captureWriteGuard("user-1");
  errorStore.close();
  await assert.rejects(errorPending, assertStoreCode("storage_unavailable"));
});

test("surfaces upgrade blocking and quota failures with stable codes", async () => {
  const blockedFactory = new IDBFactory();
  const oldDatabase = await openDatabase(blockedFactory, "blocked", 1);
  const upgradingFactory = {
    open: (name, version) => blockedFactory.open(name, version + 1),
  };
  const blockedStore = createIndexedDbOfflineDraftStore({
    indexedDB: upgradingFactory,
    databaseName: "blocked",
  });
  await assert.rejects(
    blockedStore.captureWriteGuard("user-1"),
    assertStoreCode("upgrade_blocked"),
  );
  oldDatabase.close();
  blockedStore.close();

  let errorRequest;
  const errorFactory = {
    open: () => {
      errorRequest = { error: new DOMException("open failed", "UnknownError") };
      queueMicrotask(() => errorRequest.onerror?.());
      return errorRequest;
    },
  };
  const errorStore = createIndexedDbOfflineDraftStore({
    indexedDB: errorFactory,
    databaseName: "open-error",
  });
  await assert.rejects(
    errorStore.captureWriteGuard("user-1"),
    assertStoreCode("storage_failure"),
  );
  errorStore.close();

  const quotaFactory = new IDBFactory();
  const quotaStore = createIndexedDbOfflineDraftStore({
    indexedDB: quotaFactory,
    databaseName: "quota",
  });
  const originalPut = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function quotaFailure() {
    throw new DOMException("full", "QuotaExceededError");
  };
  try {
    await assert.rejects(
      saveWithCurrentGuard(quotaStore, draft(), {
        nowMs: 1_000,
        formContract,
        expectedUpdatedAtMs: null,
      }),
      assertStoreCode("quota_exceeded"),
    );
  } finally {
    IDBObjectStore.prototype.put = originalPut;
    quotaStore.close();
  }
});
