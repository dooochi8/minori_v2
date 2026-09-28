import assert from "node:assert/strict";
import test from "node:test";

import { IDBFactory } from "fake-indexeddb";

import {
  createIndexedDbOfflineDraftStore,
  createOfflineDraft,
} from "../packages/features/dist/offline/index.js";
import { createOfflineDraftLifecycle } from "../apps/client/app/offline-lifecycle.ts";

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
    { nowMs: 1_000, ttlMs: 60_000 },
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

  assert.deepEqual(await lifecycle.clearForLogout("user-2"), { ok: true, userId: "user-2" });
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
  let failOnce = true;
  const calls = [];
  const store = {
    async getActiveUserId() {
      calls.push("get");
      return activeUserId;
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
    ["switch", "user-1", "user-2"],
    "get",
    ["switch", "user-1", "user-2"],
  ]);
});

test("IndexedDBが利用できない場合は認証主体の復元を許可しない", async () => {
  const lifecycle = createOfflineDraftLifecycle({ indexedDB: undefined });
  assert.deepEqual(await lifecycle.activate("user-1"), {
    ok: false,
    code: "storage_unavailable",
  });
});
