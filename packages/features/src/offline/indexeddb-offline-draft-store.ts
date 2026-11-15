import {
  OfflineDraftValidationError,
  offlineDraftStillLive,
  restoreOfflineDraft,
  upsertOfflineDraft,
} from "./offline-draft.js";
import type {
  OfflineDraft,
  OfflineDraftFormContract,
} from "./offline-draft.js";

const DATABASE_VERSION = 1;
const DRAFT_STORE = "drafts";
const GENERATION_STORE = "user-generations";
const ACTIVE_USER_METADATA_KEY = "__minori_active_user__";

export type OfflineDraftStoreErrorCode =
  | "storage_unavailable"
  | "upgrade_blocked"
  | "quota_exceeded"
  | "storage_failure"
  | "corrupt_row"
  | "write_conflict"
  | "write_invalidated"
  | "stale_ticket";

export class OfflineDraftStoreError extends Error {
  readonly code: OfflineDraftStoreErrorCode;

  constructor(code: OfflineDraftStoreErrorCode, message: string) {
    super(message);
    this.name = "OfflineDraftStoreError";
    this.code = code;
  }
}

export interface OfflineDraftWriteGuard {
  readonly userId: string;
  readonly generation: number;
}

export interface OfflineDraftActiveUserTicket {
  readonly userId: string | null;
  readonly markerGeneration: number;
}

export interface IndexedDbOfflineDraftStoreOptions {
  readonly indexedDB: IDBFactory;
  readonly databaseName?: string;
}

export interface SaveOfflineDraftOptions {
  readonly nowMs: number;
  readonly formContract: OfflineDraftFormContract;
  /** null means create-only; a number is the revision observed by the caller. */
  readonly expectedUpdatedAtMs: number | null;
  /** Capture before asynchronous preparation when logout/account switch can race. */
  readonly writeGuard: OfflineDraftWriteGuard;
}

export interface RestoreOfflineDraftOptions {
  readonly nowMs: number;
  readonly featureId: string;
  readonly formContract: OfflineDraftFormContract;
}

export interface IndexedDbOfflineDraftStore {
  captureWriteGuard(userId: string): Promise<OfflineDraftWriteGuard>;
  /** Read the last authenticated user marker without storing a token or session payload. */
  getActiveUserId(): Promise<string | null>;
  /** Read the marker identity and its monotonic generation for a CAS ticket. */
  getActiveUserTicket(): Promise<OfflineDraftActiveUserTicket>;
  /** Atomically clear a previous marker owner and publish the next user marker. */
  switchActiveUser(
    userId: string,
    expectedTicket?: OfflineDraftActiveUserTicket,
  ): Promise<void>;
  save(draft: OfflineDraft, options: SaveOfflineDraftOptions): Promise<void>;
  list(
    scope: { readonly userId: string; readonly organizationId: string },
    options: RestoreOfflineDraftOptions,
  ): Promise<readonly OfflineDraft[]>;
  clearDraft(target: {
    readonly draftId: string;
    readonly userId: string;
    readonly organizationId: string;
  }): Promise<void>;
  clearScope(scope: {
    readonly userId: string;
    readonly organizationId: string;
  }): Promise<void>;
  clearForLogout(
    userId: string | null,
    expectedTicket?: OfflineDraftActiveUserTicket,
  ): Promise<void>;
  clearForAccountSwitch(previousUserId: string): Promise<void>;
  clearExpired(nowMs: number): Promise<number>;
  close(): void;
}

interface GenerationRow {
  readonly userId: string;
  readonly generation: number;
  readonly activeUserId?: string | null;
  readonly markerGeneration?: number;
}

interface ActiveUserMarker {
  readonly userId: string | null;
  readonly markerGeneration: number;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storedDraftExpired(value: unknown, nowMs: number): boolean {
  if (!isRecord(value) || typeof value.expiresAtMs !== "number") return false;
  if (
    typeof value.createdAtMs === "number" &&
    Number.isSafeInteger(value.createdAtMs) &&
    Number.isSafeInteger(value.expiresAtMs)
  ) {
    return !offlineDraftStillLive(value.createdAtMs, value.expiresAtMs, nowMs);
  }
  return nowMs >= value.expiresAtMs;
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB request failed"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("IndexedDB transaction aborted"));
    transaction.onerror = () => {
      // `abort` is the terminal event; keep this handler to prevent silent failures.
    };
  });
}

async function readStoredRows(
  objectStore: IDBObjectStore,
): Promise<readonly { readonly key: IDBValidKey; readonly value: unknown }[]> {
  const [values, keys] = await Promise.all([
    requestResult(objectStore.getAll() as IDBRequest<unknown[]>),
    requestResult(objectStore.getAllKeys()),
  ]);
  const inconsistent = () => new OfflineDraftStoreError(
    "storage_failure",
    "offline draft keys and rows are inconsistent",
  );
  if (values.length !== keys.length) throw inconsistent();
  return values.map((value, index) => {
    const key = keys[index];
    if (key === undefined) throw inconsistent();
    return { key, value };
  });
}

function mapStorageError(error: unknown): Error {
  if (
    error instanceof OfflineDraftStoreError ||
    error instanceof OfflineDraftValidationError
  ) {
    return error;
  }
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return new OfflineDraftStoreError(
      "quota_exceeded",
      "offline draft storage quota was exceeded",
    );
  }
  return new OfflineDraftStoreError(
    "storage_failure",
    "offline draft storage operation failed",
  );
}

function storeClosedWhileOpeningError(): OfflineDraftStoreError {
  return new OfflineDraftStoreError(
    "storage_unavailable",
    "offline draft store was closed while opening",
  );
}

function requireTimestamp(value: unknown, fieldName: string): number {
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 0
  ) {
    throw new OfflineDraftValidationError(
      "invalid_timestamp",
      `${fieldName} must be a non-negative safe integer`,
    );
  }
  return value;
}

function generationFrom(value: unknown): number {
  if (value === undefined) return 0;
  if (
    isRecord(value) &&
    typeof value.generation === "number" &&
    Number.isSafeInteger(value.generation) &&
    value.generation >= 0
  ) {
    return value.generation;
  }
  throw new OfflineDraftStoreError(
    "corrupt_row",
    "offline draft generation metadata failed validation",
  );
}

function activeUserMarkerFrom(value: unknown): ActiveUserMarker {
  if (value === undefined) {
    return { userId: null, markerGeneration: 0 };
  }
  if (
    isRecord(value) &&
    value.userId === ACTIVE_USER_METADATA_KEY &&
    // Writers store 0. A non-zero safe integer is still this marker:
    // markerGeneration is the CAS counter, and rejecting the row blocks
    // cleanup before any delete.
    typeof value.generation === "number" &&
    Number.isSafeInteger(value.generation) &&
    value.generation >= 0 &&
    (value.activeUserId === null ||
      (typeof value.activeUserId === "string" && value.activeUserId.length > 0)) &&
    (value.markerGeneration === undefined ||
      (typeof value.markerGeneration === "number" &&
        Number.isSafeInteger(value.markerGeneration) &&
        value.markerGeneration >= 0))
  ) {
    return {
      userId: value.activeUserId ?? null,
      // Marker rows written before CAS support are a safe generation-zero
      // legacy ticket. The first successful mutation upgrades the row.
      markerGeneration:
        typeof value.markerGeneration === "number" ? value.markerGeneration : 0,
    };
  }
  throw new OfflineDraftStoreError(
    "corrupt_row",
    "offline draft active-user metadata failed validation",
  );
}

function markerMatches(
  current: ActiveUserMarker,
  expected: OfflineDraftActiveUserTicket,
): boolean {
  return (
    current.userId === expected.userId &&
    current.markerGeneration === expected.markerGeneration
  );
}

function nextMarkerGeneration(current: number): number {
  const next = current + 1;
  if (!Number.isSafeInteger(next)) {
    throw new OfflineDraftStoreError(
      "storage_failure",
      "offline draft active-user marker generation overflowed",
    );
  }
  return next;
}

function belongsToUser(value: unknown, userId: string): boolean {
  return isRecord(value) && value.userId === userId;
}

function belongsToScope(
  value: unknown,
  scope: { readonly userId: string; readonly organizationId: string },
): boolean {
  return (
    isRecord(value) &&
    belongsToUser(value, scope.userId) &&
    value.organizationId === scope.organizationId
  );
}

function belongsToFeature(value: unknown, featureId: string): boolean {
  return (
    isRecord(value) &&
    isRecord(value.submission) &&
    value.submission.featureId === featureId
  );
}

function hasMatchingIdempotencyKey(value: unknown, draft: OfflineDraft): boolean {
  return (
    belongsToScope(value, draft) &&
    isRecord(value) &&
    value.draftId !== draft.draftId &&
    isRecord(value.submission) &&
    value.submission.idempotencyKey === draft.submission.idempotencyKey
  );
}

export function createIndexedDbOfflineDraftStore(
  options: IndexedDbOfflineDraftStoreOptions,
): IndexedDbOfflineDraftStore {
  const databaseName = options.databaseName ?? "minori-offline-drafts";
  let databasePromise: Promise<IDBDatabase> | undefined;
  let closed = false;

  function openDatabase(): Promise<IDBDatabase> {
    if (closed) {
      return Promise.reject(
        new OfflineDraftStoreError("storage_unavailable", "offline draft store is closed"),
      );
    }
    if (databasePromise !== undefined) return databasePromise;

    databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
      let settled = false;
      let request: IDBOpenDBRequest;
      try {
        request = options.indexedDB.open(databaseName, DATABASE_VERSION);
      } catch {
        reject(
          new OfflineDraftStoreError(
            "storage_unavailable",
            "IndexedDB is unavailable",
          ),
        );
        return;
      }

      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(DRAFT_STORE)) {
          database.createObjectStore(DRAFT_STORE, { keyPath: "draftId" });
        }
        if (!database.objectStoreNames.contains(GENERATION_STORE)) {
          database.createObjectStore(GENERATION_STORE, { keyPath: "userId" });
        }
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        if (closed) {
          reject(storeClosedWhileOpeningError());
          return;
        }
        reject(
          new OfflineDraftStoreError(
            "upgrade_blocked",
            "offline draft database upgrade is blocked by another tab",
          ),
        );
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        if (closed) {
          reject(storeClosedWhileOpeningError());
          return;
        }
        reject(mapStorageError(request.error));
      };
      request.onsuccess = () => {
        const database = request.result;
        if (settled) {
          database.close();
          return;
        }
        if (closed) {
          settled = true;
          database.close();
          reject(storeClosedWhileOpeningError());
          return;
        }
        settled = true;
        database.onversionchange = () => {
          database.close();
          databasePromise = undefined;
        };
        resolve(database);
      };
    });
    databasePromise.catch(() => {
      databasePromise = undefined;
    });
    return databasePromise;
  }

  async function runTransaction<T>(
    stores: readonly string[],
    mode: IDBTransactionMode,
    operation: (transaction: IDBTransaction) => Promise<T>,
  ): Promise<T> {
    try {
      const database = await openDatabase();
      const transaction = database.transaction(stores, mode);
      const done = transactionDone(transaction);
      try {
        const result = await operation(transaction);
        await done;
        return result;
      } catch (error) {
        try {
          transaction.abort();
        } catch {
          // It may already have aborted or completed.
        }
        await done.catch(() => undefined);
        throw error;
      }
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  async function captureWriteGuard(userId: string): Promise<OfflineDraftWriteGuard> {
    if (userId === ACTIVE_USER_METADATA_KEY) {
      throw new OfflineDraftStoreError(
        "storage_failure",
        "user identifier is reserved for offline draft metadata",
      );
    }
    const generation = await runTransaction(
      [GENERATION_STORE],
      "readonly",
      async (transaction) =>
        generationFrom(
          await requestResult(
            transaction.objectStore(GENERATION_STORE).get(userId) as IDBRequest<unknown>,
          ),
        ),
    );
    return Object.freeze({ userId, generation });
  }

  async function getActiveUserId(): Promise<string | null> {
    const ticket = await getActiveUserTicket();
    return ticket.userId;
  }

  async function getActiveUserTicket(): Promise<OfflineDraftActiveUserTicket> {
    return runTransaction(
      [GENERATION_STORE],
      "readonly",
      async (transaction) =>
        activeUserMarkerFrom(
          await requestResult(
            transaction
              .objectStore(GENERATION_STORE)
              .get(ACTIVE_USER_METADATA_KEY) as IDBRequest<unknown>,
          ),
        ),
    );
  }

  async function switchActiveUser(
    userId: string,
    expectedTicket?: OfflineDraftActiveUserTicket,
  ): Promise<void> {
    if (
      typeof userId !== "string" ||
      userId.length === 0 ||
      userId === ACTIVE_USER_METADATA_KEY
    ) {
      throw new OfflineDraftStoreError(
        "storage_failure",
        "active user identifier is invalid",
      );
    }
    await runTransaction(
      [DRAFT_STORE, GENERATION_STORE],
      "readwrite",
      async (transaction) => {
        const draftStore = transaction.objectStore(DRAFT_STORE);
        const generationStore = transaction.objectStore(GENERATION_STORE);
        const currentMarker = activeUserMarkerFrom(
          await requestResult(
            generationStore.get(ACTIVE_USER_METADATA_KEY) as IDBRequest<unknown>,
          ),
        );
        if (expectedTicket !== undefined && !markerMatches(currentMarker, expectedTicket)) {
          throw new OfflineDraftStoreError(
            "stale_ticket",
            "offline draft active-user switch ticket is stale",
          );
        }
        const previousUserId = currentMarker.userId;
        if (previousUserId !== null && previousUserId !== userId) {
          const storedRows = await readStoredRows(draftStore);
          for (const { key, value: rawRow } of storedRows) {
            if (belongsToUser(rawRow, previousUserId)) {
              await requestResult(draftStore.delete(key));
            }
          }
          const current = generationFrom(
            await requestResult(
              generationStore.get(previousUserId) as IDBRequest<unknown>,
            ),
          );
          const next = nextMarkerGeneration(current);
          await requestResult(
            generationStore.put({ userId: previousUserId, generation: next }),
          );
        }
        await requestResult(
          generationStore.put({
            userId: ACTIVE_USER_METADATA_KEY,
            generation: 0,
            activeUserId: userId,
            markerGeneration: nextMarkerGeneration(currentMarker.markerGeneration),
          } satisfies GenerationRow),
        );
      },
    );
  }

  async function save(
    draftInput: OfflineDraft,
    saveOptions: SaveOfflineDraftOptions,
  ): Promise<void> {
    if (saveOptions.expectedUpdatedAtMs !== null) {
      requireTimestamp(
        saveOptions.expectedUpdatedAtMs,
        "expectedUpdatedAtMs",
      );
    }
    const draft = restoreOfflineDraft(
      draftInput,
      saveOptions.nowMs,
      saveOptions.formContract,
    );
    if (
      !isRecord(saveOptions.writeGuard) ||
      saveOptions.writeGuard.userId !== draft.userId ||
      typeof saveOptions.writeGuard.generation !== "number" ||
      !Number.isSafeInteger(saveOptions.writeGuard.generation) ||
      saveOptions.writeGuard.generation < 0
    ) {
      throw new OfflineDraftStoreError(
        "write_invalidated",
        "offline draft write guard belongs to another user",
      );
    }

    await runTransaction(
      [DRAFT_STORE, GENERATION_STORE],
      "readwrite",
      async (transaction) => {
        const draftStore = transaction.objectStore(DRAFT_STORE);
        const generationStore = transaction.objectStore(GENERATION_STORE);
        const [rawRows, generationRow] = await Promise.all([
          requestResult(draftStore.getAll() as IDBRequest<unknown[]>),
          requestResult(generationStore.get(draft.userId) as IDBRequest<unknown>),
        ]);
        const generation = generationFrom(generationRow);
        if (saveOptions.writeGuard.generation !== generation) {
          throw new OfflineDraftStoreError(
            "write_invalidated",
            "offline draft write was invalidated by logout or account switch",
          );
        }

        const existingRaw = rawRows.find(
          (candidate) => isRecord(candidate) && candidate.draftId === draft.draftId,
        );
        let existing: OfflineDraft | undefined;
        if (existingRaw !== undefined) {
          if (
            !belongsToScope(existingRaw, draft) ||
            !belongsToFeature(existingRaw, draft.submission.featureId) ||
            !isRecord(existingRaw) ||
            !isRecord(existingRaw.submission) ||
            existingRaw.submission.clientOperationId !==
              draft.submission.clientOperationId
          ) {
            throw new OfflineDraftValidationError(
              "draft_scope_conflict",
              "a draft ID cannot move across users, organizations or operations",
            );
          }
          if (
            existingRaw.submission.idempotencyKey !== draft.submission.idempotencyKey
          ) {
            throw new OfflineDraftValidationError(
              "idempotency_conflict",
              "an existing draft must retain its original idempotency key",
            );
          }
          try {
            existing = restoreOfflineDraft(
              existingRaw,
              saveOptions.nowMs,
              saveOptions.formContract,
            );
          } catch (error) {
            if (
              error instanceof OfflineDraftValidationError &&
              error.code === "draft_expired"
            ) {
              throw new OfflineDraftStoreError(
                "write_conflict",
                "an expired offline draft cannot be silently extended",
              );
            } else {
              throw new OfflineDraftStoreError(
                "corrupt_row",
                "stored offline draft failed validation",
              );
            }
          }
        }

        if (
          (saveOptions.expectedUpdatedAtMs === null && existing !== undefined) ||
          (typeof saveOptions.expectedUpdatedAtMs === "number" &&
            (existing === undefined ||
              existing.updatedAtMs !== saveOptions.expectedUpdatedAtMs))
        ) {
          throw new OfflineDraftStoreError(
            "write_conflict",
            "offline draft changed in another tab",
          );
        }
        if (existing !== undefined && draft.updatedAtMs <= existing.updatedAtMs) {
          throw new OfflineDraftStoreError(
            "write_conflict",
            "offline draft updates require a strictly newer revision",
          );
        }
        if (rawRows.some((candidate) => hasMatchingIdempotencyKey(candidate, draft))) {
          throw new OfflineDraftValidationError(
            "idempotency_conflict",
            "an idempotency key cannot identify multiple drafts in one scope",
          );
        }

        upsertOfflineDraft(existing === undefined ? [] : [existing], draft);
        await requestResult(draftStore.put(draft));
      },
    );
  }

  async function list(
    scope: { readonly userId: string; readonly organizationId: string },
    restoreOptions: RestoreOfflineDraftOptions,
  ): Promise<readonly OfflineDraft[]> {
    const result = await runTransaction([DRAFT_STORE], "readwrite", async (transaction) => {
      const draftStore = transaction.objectStore(DRAFT_STORE);
      const storedRows = await readStoredRows(draftStore);
      const restored: OfflineDraft[] = [];
      let corrupt = false;
      for (const { key, value: rawRow } of storedRows) {
        if (
          !belongsToScope(rawRow, scope) ||
          !belongsToFeature(rawRow, restoreOptions.featureId)
        ) {
          continue;
        }
        try {
          restored.push(
            restoreOfflineDraft(
              rawRow,
              restoreOptions.nowMs,
              restoreOptions.formContract,
            ),
          );
        } catch (error) {
          await requestResult(draftStore.delete(key));
          if (
            !(error instanceof OfflineDraftValidationError) ||
            error.code !== "draft_expired"
          ) {
            corrupt = true;
          }
        }
      }
      return { drafts: Object.freeze(restored), corrupt };
    });
    if (result.corrupt) {
      throw new OfflineDraftStoreError(
        "corrupt_row",
        "stored offline draft failed validation and was removed",
      );
    }
    return result.drafts;
  }

  async function deleteMatching(
    predicate: (value: unknown) => boolean,
    invalidateUserId?: string | null,
    expectedTicket?: OfflineDraftActiveUserTicket,
  ): Promise<void> {
    const storeNames =
      invalidateUserId === undefined && expectedTicket === undefined
        ? [DRAFT_STORE]
        : [DRAFT_STORE, GENERATION_STORE];
    await runTransaction(storeNames, "readwrite", async (transaction) => {
      const draftStore = transaction.objectStore(DRAFT_STORE);
      const generationStore =
        invalidateUserId !== undefined || expectedTicket !== undefined
          ? transaction.objectStore(GENERATION_STORE)
          : undefined;
      const currentMarker = generationStore === undefined
        ? undefined
        : activeUserMarkerFrom(
            await requestResult(
              generationStore.get(ACTIVE_USER_METADATA_KEY) as IDBRequest<unknown>,
            ),
          );
      if (
        expectedTicket !== undefined &&
        currentMarker !== undefined &&
        !markerMatches(currentMarker, expectedTicket)
      ) {
        throw new OfflineDraftStoreError(
          "stale_ticket",
          "offline draft logout ticket is stale",
        );
      }
      const storedRows = await readStoredRows(draftStore);
      for (const { key, value: rawRow } of storedRows) {
        if (predicate(rawRow)) {
          await requestResult(draftStore.delete(key));
        }
      }
      if (invalidateUserId !== undefined) {
        if (generationStore === undefined || currentMarker === undefined) {
          throw new OfflineDraftStoreError(
            "storage_failure",
            "offline draft generation store is unavailable",
          );
        }
        if (invalidateUserId === null) return;
        const current = generationFrom(
          await requestResult(
            generationStore.get(invalidateUserId) as IDBRequest<unknown>,
          ),
        );
        const next = nextMarkerGeneration(current);
        const row: GenerationRow = { userId: invalidateUserId, generation: next };
        await requestResult(generationStore.put(row));

        if (currentMarker.userId === invalidateUserId) {
          await requestResult(
            generationStore.put({
              userId: ACTIVE_USER_METADATA_KEY,
              generation: 0,
              activeUserId: null,
              markerGeneration: nextMarkerGeneration(currentMarker.markerGeneration),
            } satisfies GenerationRow),
          );
        }
      }
    });
  }

  const store: IndexedDbOfflineDraftStore = {
    captureWriteGuard,
    getActiveUserId,
    getActiveUserTicket,
    switchActiveUser,
    save,
    list,
    clearDraft: async (target) =>
      deleteMatching(
        (value) =>
          belongsToScope(value, target) &&
          isRecord(value) &&
          value.draftId === target.draftId,
      ),
    clearScope: async (scope) => deleteMatching((value) => belongsToScope(value, scope)),
    clearForLogout: async (userId, expectedTicket) =>
      deleteMatching(
        (value) => userId !== null && belongsToUser(value, userId),
        userId,
        expectedTicket,
      ),
    clearForAccountSwitch: async (previousUserId) =>
      deleteMatching((value) => belongsToUser(value, previousUserId), previousUserId),
    clearExpired: async (nowMs) => {
      const validNowMs = requireTimestamp(nowMs, "nowMs");
      let removed = 0;
      await deleteMatching((value) => {
        const expired = storedDraftExpired(value, validNowMs);
        if (expired) removed += 1;
        return expired;
      });
      return removed;
    },
    close: () => {
      closed = true;
      databasePromise?.then((database) => database.close()).catch(() => undefined);
      databasePromise = undefined;
    },
  };
  return Object.freeze(store);
}
