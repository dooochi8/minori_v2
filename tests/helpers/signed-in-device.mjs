import { IDBFactory } from "fake-indexeddb";

import { createIndexedDbOfflineDraftStore, createOfflineDraft, OFFLINE_DRAFT_TTL_MS } from "../../packages/features/dist/offline/index.js";
import { gardenSelection, GARDEN_SELECTION_KEY } from "../../apps/client/dist/types/app/garden-selection.js";
import { createOfflineDraftLifecycle } from "../../apps/client/dist/types/app/offline-lifecycle.js";
import { SIGNED_IN_MARKER_KEY } from "../../apps/client/dist/types/app/signed-in-marker.js";

export const formContract = Object.freeze({ allowedFields: Object.freeze(["topic"]) });
export const NOTHING_LEFT = Object.freeze({ activeUserId: null, drafts: 0, marker: false, gardenOf: null });

export function draft(userId, draftId) {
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

export async function save(store, candidate) {
  await store.save(candidate, {
    nowMs: 1_000,
    formContract,
    expectedUpdatedAtMs: null,
    writeGuard: await store.captureWriteGuard(candidate.userId),
  });
}

export function list(store, userId) {
  return store.list(
    { userId, organizationId: "org-1" },
    { nowMs: 2_000, featureId: "letter", formContract },
  );
}

export function memoryStorage() {
  const values = new Map();
  return { values, storage: {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  } };
}

export async function withDevice(name, action) {
  const previousWindow = globalThis.window;
  const local = memoryStorage();
  const session = memoryStorage();
  globalThis.window = { localStorage: local.storage, sessionStorage: session.storage };
  gardenSelection.clear(null);
  const indexedDB = new IDBFactory();
  const store = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  const otherTab = createIndexedDbOfflineDraftStore({ indexedDB, databaseName: name });
  try {
    await action({ store, otherTab, local, session });
  } finally {
    gardenSelection.clear(null);
    store.close();
    otherTab.close();
    if (previousWindow === undefined) delete globalThis.window; else globalThis.window = previousWindow;
  }
}

function watchedStore(store) {
  const clearing = Promise.withResolvers();
  const switching = Promise.withResolvers();
  return { clearing: clearing.promise, switching: switching.promise, watched: {
    ...store,
    clearForLogout(userId, ticket) {
      clearing.resolve();
      return store.clearForLogout(userId, ticket);
    },
    switchActiveUser(userId, ticket) {
      switching.resolve();
      return store.switchActiveUser(userId, ticket);
    },
  } };
}

export function withSignedInDevice(name, action) {
  return withDevice(name, async ({ store, otherTab, local, session }) => {
    await createOfflineDraftLifecycle({ store }).activate("user-a");
    gardenSelection.write("user-a", "garden-a");
    await save(store, draft("user-a", "user-a-draft"));
    const { watched, ...started } = watchedStore(store);
    const lifecycle = createOfflineDraftLifecycle({ store: watched });
    const { ticket } = await lifecycle.captureTicket();
    await action({
      ...started, store: watched, lifecycle, ticket, otherTab,
      rememberSignedIn: () => local.values.set(SIGNED_IN_MARKER_KEY, "1"),
      onDevice: async () => ({
        activeUserId: await store.getActiveUserId(),
        drafts: (await list(store, "user-a")).length,
        marker: local.values.has(SIGNED_IN_MARKER_KEY),
        gardenOf: JSON.parse(session.values.get(GARDEN_SELECTION_KEY) ?? "null")?.userId ?? null,
      }),
    });
  });
}
