import {
  ACCOUNT_DELETION_PENDING_CODE,
  CONSENT_REQUIRED_CODE,
  CORE6_FEATURES,
  isAppUpdateRequired,
  isAuthenticatedSessionResponse,
  isPublicApiError,
  isSignedOutResponse,
  MAINTENANCE_HEADER,
  MAINTENANCE_HEADER_CLOSED,
  type AuthenticatedSessionResponse,
  type Core6FeatureId,
} from "@minori/contracts";
import { readBoundedJson } from "./bounded-json.js";
import type { GardenNotice } from "./garden-model.js";
import type { StoredDatasetScriptOptions } from "./platform/stored-dataset-script.js";
import { apiFetch } from "./platform/api-fetch.js";

export type SessionState =
  | { kind: "restoring" }
  | { kind: "signed_out"; message?: string }
  | { kind: "cleanup_failed"; message: string }
  | { kind: "error"; message: string }
  | { kind: "consent_required" }
  | { kind: "deletion_pending" }
  | { kind: "maintenance" }
  | { kind: "update_required" }
  | { kind: "authenticated"; session: AuthenticatedSessionResponse };

export type SessionRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export const SESSION_ACTIVITY_PATH = "/api/auth/session/activity";
export const SESSION_ACTIVITY_INTERVAL_MS = 5 * 60 * 1_000;

export type SessionActivityResult =
  | "recorded"
  | "throttled"
  | "signed_out"
  | "failed";

export type SessionActivityTracker = {
  record(
    request?: SessionRequest,
    subscriberGeneration?: number,
  ): Promise<SessionActivityResult>;
  reset(): void;
  beginSessionRestore(): void;
  getGeneration(): number;
  isGenerationCurrent(generation: number): boolean;
};

export function shouldApplySessionActivityResult(
  result: SessionActivityResult,
  isCurrentAttempt: boolean,
  isCurrentTracker: boolean,
  isCurrentGeneration = true,
): boolean {
  return (
    result === "signed_out" &&
    isCurrentAttempt &&
    isCurrentTracker &&
    isCurrentGeneration
  );
}

export type ScheduleAfter = (delayMs: number, task: () => void) => () => void;

type SessionActivityTrackerOptions = {
  schedule: ScheduleAfter;
  intervalMs?: number;
  now?: () => number;
  timeoutMs?: number;
};

/**
 * Explicit user actions may refresh a session, but polling and restore must
 * never do so. Keeping this as a small stateful boundary makes that contract
 * testable without coupling it to a React component.
 */
export function createSessionActivityTracker(
  options: SessionActivityTrackerOptions,
): SessionActivityTracker {
  const schedule = options.schedule;
  const intervalMs = options.intervalMs ?? SESSION_ACTIVITY_INTERVAL_MS;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? 5_000;
  let lastRecordedAt = Number.NEGATIVE_INFINITY;
  let inFlight: {
    generation: number;
    promise: Promise<SessionActivityResult>;
  } | null = null;
  let generation = 0;
  let resetEpoch = 0;

  return {
    record(
      request: SessionRequest = apiFetch,
      subscriberGeneration = generation,
    ) {
      if (inFlight) {
        if (inFlight.generation === subscriberGeneration) return inFlight.promise;
        return inFlight.promise.then((result) =>
          result === "signed_out" ? "failed" : result,
        );
      }

      const startedAt = now();
      if (startedAt - lastRecordedAt < intervalMs) {
        return Promise.resolve("throttled");
      }

      const requestGeneration = generation;
      const requestResetEpoch = resetEpoch;
      const controller = new AbortController();
      let settled = false;
      let cancelTimeout: (() => void) | undefined;
      let responseBodyReader: ReadableStreamDefaultReader<Uint8Array> | null = null;
      async function consumeResponseBody(response: Response): Promise<void> {
        if (!response.body) return;
        const reader = response.body.getReader();
        responseBodyReader = reader;
        try {
          while (true) {
            const chunk = await reader.read();
            if (chunk.done) return;
          }
        } finally {
          if (responseBodyReader === reader) responseBodyReader = null;
          reader.releaseLock();
        }
      }
      const responsePromise = Promise.resolve()
        .then(() => request(SESSION_ACTIVITY_PATH, {
          method: "POST",
          credentials: "same-origin",
          headers: { "content-type": "application/json" },
          body: "{}",
          signal: controller.signal,
        }))
        .then(async (response): Promise<SessionActivityResult> => {
          if (settled) return "failed";
          await consumeResponseBody(response);
          if (settled) return "failed";
          if (response.status === 401) return "signed_out";
          if (!response.ok) return "failed";
          if (resetEpoch === requestResetEpoch) lastRecordedAt = now();
          return "recorded";
        })
        .catch(() => "failed" as const);
      const timeoutPromise = new Promise<SessionActivityResult>((resolve) => {
        cancelTimeout = schedule(timeoutMs, () => {
          settled = true;
          controller.abort();
          if (responseBodyReader) {
            void responseBodyReader.cancel().catch(() => undefined);
          }
          resolve("failed");
        });
      });
      const pending = Promise.race([responsePromise, timeoutPromise]).finally(() => {
        settled = true;
        cancelTimeout?.();
      });
      const tracked = pending.finally(() => {
        if (inFlight?.promise === tracked) inFlight = null;
      });
      inFlight = { generation: requestGeneration, promise: tracked };
      return tracked;
    },
    reset() {
      generation += 1;
      resetEpoch += 1;
      lastRecordedAt = Number.NEGATIVE_INFINITY;
      inFlight = null;
    },
    beginSessionRestore() {
      generation += 1;
    },
    getGeneration() {
      return generation;
    },
    isGenerationCurrent(currentGeneration: number) {
      return currentGeneration === generation;
    },
  };
}

let sharedSessionActivityTracker: SessionActivityTracker | null = null;
let sharedSessionActivityKey: string | null = null;

export function getSharedSessionActivityTracker(
  sessionKey: string,
  schedule: ScheduleAfter,
): SessionActivityTracker {
  if (
    sharedSessionActivityTracker === null ||
    sharedSessionActivityKey !== sessionKey
  ) {
    sharedSessionActivityTracker = createSessionActivityTracker({ schedule });
    sharedSessionActivityKey = sessionKey;
  } else {
    sharedSessionActivityTracker.beginSessionRestore();
  }
  return sharedSessionActivityTracker;
}

export type AuthenticatedSessionState = Extract<SessionState, { kind: "authenticated" }>;

export function createSessionMemory() {
  let last: AuthenticatedSessionState | null = null;
  return {
    recall(): AuthenticatedSessionState | null {
      return last;
    },
    remember(state: SessionState): void {
      last = state.kind === "authenticated" ? state : null;
    },
    forget(): void {
      last = null;
    },
  };
}

export const sharedSessionMemory = createSessionMemory();

export function resetSharedSession(): void {
  sharedSessionMemory.forget();
  sharedSessionActivityTracker?.reset();
  sharedSessionActivityTracker = null;
  sharedSessionActivityKey = null;
}

export function createSessionAttemptGuard() {
  let currentAttempt = 0;
  return {
    begin() {
      currentAttempt += 1;
      return currentAttempt;
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}

export const SESSION_ERROR_MESSAGE =
  "ログイン状態を確認できませんでした。接続を確認して再度お試しください。";

export const SESSION_EXPIRED_MESSAGE = "ログインの有効期限が切れました。ログインし直してください。";

export const SESSION_RESPONSE_MAX_BYTES = 4 * 1024;

const SESSION_RESPONSE_LIMITS = {
  maxBytes: SESSION_RESPONSE_MAX_BYTES,
  tooLargeError: "SESSION_RESPONSE_TOO_LARGE",
  missingBodyError: "SESSION_RESPONSE_MISSING",
};

export function isMaintenanceRejection(response: Response): boolean {
  return response.status === 503 && response.headers.get(MAINTENANCE_HEADER) === MAINTENANCE_HEADER_CLOSED;
}

export async function restoreSession(
  request: SessionRequest = apiFetch,
  signal?: AbortSignal,
): Promise<SessionState> {
  try {
    const init: RequestInit = {
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    };
    const response = await request("/api/auth/get-session", init);
    if (response.status === 401) {
      await response.body?.cancel().catch(() => undefined);
      return { kind: "signed_out" };
    }
    if (response.status === 403) {
      const body = await readBoundedJson(response, SESSION_RESPONSE_LIMITS);
      if (isPublicApiError(body) && body.code === CONSENT_REQUIRED_CODE) return { kind: "consent_required" };
      if (isPublicApiError(body) && body.code === ACCOUNT_DELETION_PENDING_CODE) return { kind: "deletion_pending" };
      if (isAppUpdateRequired(response.status, body)) return { kind: "update_required" };
      return { kind: "error", message: SESSION_ERROR_MESSAGE };
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return isMaintenanceRejection(response) ? { kind: "maintenance" } : { kind: "error", message: SESSION_ERROR_MESSAGE };
    }
    const body = await readBoundedJson(response, SESSION_RESPONSE_LIMITS);
    if (isSignedOutResponse(body)) return { kind: "signed_out" };
    return isAuthenticatedSessionResponse(body)
      ? { kind: "authenticated", session: body }
      : { kind: "error", message: SESSION_ERROR_MESSAGE };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "error", message: SESSION_ERROR_MESSAGE };
  }
}

export const GARDEN_NOTICE_COPY: Record<
  GardenNotice,
  { label: string; description: string }
> = {
  unconnected: {
    label: "園情報は未接続です",
    description: "園の所属APIが未接続のため、所属先をまだ表示できません。",
  },
  empty: {
    label: "所属する園がありません",
    description: "所属先への招待または新しい園の登録をお待ちください。",
  },
  failed: {
    label: "園情報を表示できません",
    description: "園情報の取得に失敗しました。時間をおいて再度お試しください。",
  },
};

const AI_APP_PRESENTATION = {
  mail: {
    description: "保護者向けメールの下書きを整えます。",
    href: "/ai/mail",
  },
  seisaku: {
    description: "年齢や素材に合わせた製作案を考えます。",
    href: "/ai/seisaku",
  },
  nurie: {
    description: "年齢に合った線画のぬりえを作ります。",
    href: "/ai/nurie",
  },
  illust: {
    description: "保育で使えるオリジナル画像を作ります。",
    href: "/ai/illust",
  },
  unlimited: {
    description: "日々の相談や調べものを支えます。",
    href: null,
  },
  youroku: {
    description: "記録をもとに文案と校正結果を作ります。",
    href: "/ai/youroku",
  },
  geki: {
    description: "人数と学年に合わせた劇の台本を作ります。",
    href: "/ai/geki",
  },
  otayori: {
    description: "日々の様子や行事を伝える文章を作ります。",
    href: "/ai/otayori",
  },
  denwa: {
    description: "電話で話す順と伝え方を整理します。",
    href: "/ai/denwa",
  },
  hiyari: {
    description: "ヒヤリハットの報告文を整えます。",
    href: "/ai/hiyari",
  },
  asobi: {
    description: "年齢と場所に合わせた遊びを提案します。",
    href: "/ai/asobi",
  },
  hattatsu: {
    description: "気になる場面での関わり方を考えます。",
    href: "/ai/hattatsu",
  },
  ehon: {
    description: "テーマや年齢に合う絵本を紹介します。",
    href: "/ai/ehon",
  },
  kotoba: {
    description: "子どもに伝わる前向きな言葉に変えます。",
    href: "/ai/kotoba",
  },
} as const satisfies Record<
  Core6FeatureId,
  {
    readonly description: string;
    readonly href: string | null;
  }
>;

export const AI_APPS = CORE6_FEATURES.map((feature) => {
  const presentation = AI_APP_PRESENTATION[feature.id];
  return {
    id: feature.id,
    name: feature.name,
    description: presentation.description,
    href: presentation.href,
  };
});

export const OPENABLE_APPS = AI_APPS.filter((app) => app.href !== null);

export const THEME_PREFERENCES = ["light", "dark", "system"] as const;

export type ThemePreference = (typeof THEME_PREFERENCES)[number];

export const THEME_STORAGE_KEY = "minori:theme";

function isThemePreference(value: unknown): value is ThemePreference {
  return THEME_PREFERENCES.some((theme) => theme === value);
}

export function normalizeTheme(value: unknown): ThemePreference {
  return isThemePreference(value) ? value : "system";
}

type ThemeStorage = Pick<Storage, "getItem" | "setItem">;
type ThemeStorageAccessor = () => ThemeStorage;

export function readThemePreference(getStorage: ThemeStorageAccessor): ThemePreference {
  try {
    const storage = getStorage();
    return normalizeTheme(storage.getItem(THEME_STORAGE_KEY));
  } catch {
    return "system";
  }
}

export function writeThemePreference(
  getStorage: ThemeStorageAccessor,
  theme: ThemePreference,
): boolean {
  try {
    const storage = getStorage();
    storage.setItem(THEME_STORAGE_KEY, theme);
    return true;
  } catch {
    return false;
  }
}

export const THEME_DATASET_SCRIPT = {
  storageKey: THEME_STORAGE_KEY,
  datasetKey: "theme",
  allowed: THEME_PREFERENCES,
  fallback: "system",
} as const satisfies StoredDatasetScriptOptions<ThemePreference>;

export type ThemeStore = {
  readonly get: () => ThemePreference;
  readonly set: (theme: ThemePreference) => void;
  readonly subscribe: (listener: () => void) => () => void;
};

export function createThemeStore(getStorage: ThemeStorageAccessor): ThemeStore {
  let current: ThemePreference | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => {
      current ??= readThemePreference(getStorage);
      return current;
    },
    set: (theme) => {
      current = theme;
      writeThemePreference(getStorage, theme);
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
