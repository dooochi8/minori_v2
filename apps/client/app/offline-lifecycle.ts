import {
  createIndexedDbOfflineDraftStore,
  OfflineDraftStoreError,
  type OfflineDraftActiveUserTicket,
  type IndexedDbOfflineDraftStore,
  type OfflineDraftStoreErrorCode,
} from "@minori/features/offline";

type OfflineDraftLifecycleStore = Pick<
  IndexedDbOfflineDraftStore,
  | "getActiveUserId"
  | "getActiveUserTicket"
  | "switchActiveUser"
  | "clearForLogout"
>;

export type OfflineDraftLifecycleFailureCode =
  | OfflineDraftStoreErrorCode
  | "invalid_user_id";

export type OfflineDraftLifecycleTicket = OfflineDraftActiveUserTicket;

export type OfflineDraftLifecycleTicketResult =
  | { readonly ok: true; readonly ticket: OfflineDraftLifecycleTicket }
  | { readonly ok: false; readonly code: OfflineDraftLifecycleFailureCode };

export type OfflineDraftLifecycleResult =
  | { readonly ok: true; readonly userId: string | null }
  | { readonly ok: false; readonly code: OfflineDraftLifecycleFailureCode };

export const OFFLINE_CLEANUP_ERROR_MESSAGE =
  "端末の下書きを安全に消去できませんでした。保存領域を確認して、もう一度お試しください。";

export function cleanupSucceeded(result: OfflineDraftLifecycleResult): result is Extract<
  OfflineDraftLifecycleResult,
  { readonly ok: true }
> {
  return result.ok;
}

export function ticketSucceeded(
  result: OfflineDraftLifecycleTicketResult,
): result is Extract<OfflineDraftLifecycleTicketResult, { readonly ok: true }> {
  return result.ok;
}

export interface OfflineDraftLifecycle {
  /** Capture the shared marker before starting a session network request. */
  captureTicket(): Promise<OfflineDraftLifecycleTicketResult>;
  /**
   * Mark a successfully restored user as active. If another user was left in
   * the local marker, clear that user's drafts before exposing this user.
   */
  activate(
    userId: string,
    ticket?: OfflineDraftLifecycleTicket,
  ): Promise<OfflineDraftLifecycleResult>;
  /**
   * Remove the old user's drafts and marker. The marker is intentionally kept
   * on failure so a later refresh can retry cleanup before another user is
   * restored.
   */
  clearForLogout(
    userId?: string,
    ticket?: OfflineDraftLifecycleTicket,
  ): Promise<OfflineDraftLifecycleResult>;
  getCachedActiveUserId(): string | null;
}

export interface CreateOfflineDraftLifecycleOptions {
  readonly store?: OfflineDraftLifecycleStore;
  readonly indexedDB?: IDBFactory;
  readonly databaseName?: string;
}

export class OfflineDraftLifecycleError extends Error {
  readonly code: OfflineDraftLifecycleFailureCode;

  constructor(code: OfflineDraftLifecycleFailureCode, message: string) {
    super(message);
    this.name = "OfflineDraftLifecycleError";
    this.code = code;
  }
}

function errorCode(error: unknown): OfflineDraftLifecycleFailureCode {
  if (error instanceof OfflineDraftLifecycleError) return error.code;
  if (error instanceof OfflineDraftStoreError) return error.code;
  return "storage_failure";
}

function requireUserId(userId: string): string {
  if (typeof userId !== "string" || userId.length === 0) {
    throw new OfflineDraftLifecycleError(
      "invalid_user_id",
      "authenticated user identifier is invalid",
    );
  }
  return userId;
}

function browserIndexedDb(): IDBFactory | null {
  return typeof indexedDB === "undefined" ? null : indexedDB;
}

export function createOfflineDraftLifecycle(
  options: CreateOfflineDraftLifecycleOptions = {},
): OfflineDraftLifecycle {
  let store = options.store;
  let activeUserId: string | null = null;
  let queue: Promise<void> = Promise.resolve();
  let mutationSequence = 0;

  function getStore(): OfflineDraftLifecycleStore {
    if (store !== undefined) return store;
    const indexedDatabase = options.indexedDB ?? browserIndexedDb();
    if (indexedDatabase === null) {
      throw new OfflineDraftLifecycleError(
        "storage_unavailable",
        "offline draft storage is unavailable",
      );
    }
    store = createIndexedDbOfflineDraftStore({
      indexedDB: indexedDatabase,
      ...(options.databaseName ? { databaseName: options.databaseName } : {}),
    });
    return store;
  }

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = queue.then(operation, operation);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  function staleResult(): OfflineDraftLifecycleResult {
    return { ok: false, code: "stale_ticket" };
  }

  function requireTicket(value: OfflineDraftLifecycleTicket): OfflineDraftLifecycleTicket {
    if (
      typeof value === "object" &&
      value !== null &&
      (value.userId === null ||
        (typeof value.userId === "string" && value.userId.length > 0)) &&
      Number.isSafeInteger(value.markerGeneration) &&
      value.markerGeneration >= 0
    ) {
      return Object.freeze({
        userId: value.userId,
        markerGeneration: value.markerGeneration,
      });
    }
    throw new OfflineDraftLifecycleError(
      "stale_ticket",
      "offline draft active-user ticket failed validation",
    );
  }

  async function syncCachedActiveUserId(): Promise<void> {
    try {
      activeUserId = await getStore().getActiveUserId();
    } catch {
      // Preserve the last safe cache when storage cannot be read.
    }
  }

  async function captureTicket(): Promise<OfflineDraftLifecycleTicketResult> {
    return enqueue(async () => {
      try {
        const ticket = requireTicket(await getStore().getActiveUserTicket());
        activeUserId = ticket.userId;
        return { ok: true, ticket } as const;
      } catch (error) {
        return { ok: false, code: errorCode(error) } as const;
      }
    }).catch((error: unknown) => ({ ok: false, code: errorCode(error) }) as const);
  }

  async function resolveTicket(
    ticketInput: OfflineDraftLifecycleTicket | undefined,
  ): Promise<OfflineDraftLifecycleTicketResult> {
    if (ticketInput !== undefined) {
      try {
        return { ok: true, ticket: requireTicket(ticketInput) };
      } catch (error) {
        return { ok: false, code: errorCode(error) };
      }
    }
    return captureTicket();
  }

  async function activate(
    userIdInput: string,
    ticketInput?: OfflineDraftLifecycleTicket,
  ): Promise<OfflineDraftLifecycleResult> {
    let userId: string;
    try {
      userId = requireUserId(userIdInput);
    } catch (error) {
      return { ok: false, code: errorCode(error) };
    }

    const operationId = ++mutationSequence;
    const ticketResult = await resolveTicket(ticketInput);
    if (!ticketResult.ok) return ticketResult;

    return enqueue(async () => {
      if (operationId !== mutationSequence) return staleResult();
      try {
        await getStore().switchActiveUser(userId, ticketResult.ticket);
        activeUserId = userId;
        return { ok: true, userId } as const;
      } catch (error) {
        await syncCachedActiveUserId();
        return { ok: false, code: errorCode(error) } as const;
      }
    }).catch((error: unknown) => ({ ok: false, code: errorCode(error) }) as const);
  }

  async function clearForLogout(
    userIdInput?: string,
    ticketInput?: OfflineDraftLifecycleTicket,
  ): Promise<OfflineDraftLifecycleResult> {
    let requestedUserId: string | undefined;
    try {
      if (userIdInput !== undefined) requestedUserId = requireUserId(userIdInput);
    } catch (error) {
      return { ok: false, code: errorCode(error) };
    }

    const operationId = ++mutationSequence;
    const ticketResult = await resolveTicket(ticketInput);
    if (!ticketResult.ok) return ticketResult;
    const userId = requestedUserId ?? ticketResult.ticket.userId;

    return enqueue(async () => {
      if (operationId !== mutationSequence) return staleResult();
      try {
        await getStore().clearForLogout(userId, ticketResult.ticket);
        activeUserId =
          userId !== null && ticketResult.ticket.userId === userId
            ? null
            : ticketResult.ticket.userId;
        return { ok: true, userId } as const;
      } catch (error) {
        await syncCachedActiveUserId();
        return { ok: false, code: errorCode(error) } as const;
      }
    }).catch((error: unknown) => ({ ok: false, code: errorCode(error) }) as const);
  }

  return Object.freeze({
    captureTicket,
    activate,
    clearForLogout,
    getCachedActiveUserId: () => activeUserId,
  });
}

let sharedOfflineDraftLifecycle: OfflineDraftLifecycle | null = null;

export function getSharedOfflineDraftLifecycle(): OfflineDraftLifecycle {
  if (sharedOfflineDraftLifecycle === null) {
    sharedOfflineDraftLifecycle = createOfflineDraftLifecycle();
  }
  return sharedOfflineDraftLifecycle;
}

export function resetSharedOfflineDraftLifecycle(): void {
  sharedOfflineDraftLifecycle = null;
}
