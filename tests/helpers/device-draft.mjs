import { createIndexedDbOfflineDraftStore, createOfflineDraft, OFFLINE_DRAFT_TTL_MS } from "../../packages/features/dist/offline/index.js";

const ORGANIZATION_ID = "org-1";
const FEATURE_ID = "letter";
const SAVED_AT_MS = 1_000;
const READ_AT_MS = 2_000;
const FORM_CONTRACT = { allowedFields: ["topic"] };

export async function leaveDraftOnDevice(t, userId) {
  const store = createIndexedDbOfflineDraftStore({ indexedDB: globalThis.indexedDB });
  t.after(() => store.close());
  await store.save(createOfflineDraft({
    draftId: "left-on-device", userId, organizationId: ORGANIZATION_ID, text: "端末に残した下書き", formValues: { topic: ["保護者向け"] },
    submission: { featureId: FEATURE_ID, clientOperationId: "left-operation", idempotencyKey: "left-idempotency" },
  }, { nowMs: SAVED_AT_MS, ttlMs: OFFLINE_DRAFT_TTL_MS }, FORM_CONTRACT), {
    nowMs: SAVED_AT_MS, formContract: FORM_CONTRACT, expectedUpdatedAtMs: null, writeGuard: await store.captureWriteGuard(userId),
  });
  return async () => ({
    drafts: (await store.list({ userId, organizationId: ORGANIZATION_ID }, { nowMs: READ_AT_MS, featureId: FEATURE_ID, formContract: FORM_CONTRACT })).length,
    activeUserId: await store.getActiveUserId(),
  });
}
