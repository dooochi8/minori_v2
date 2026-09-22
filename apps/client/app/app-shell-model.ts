import type { AuthenticatedSessionResponse } from "@minori/contracts";

export type SessionState =
  | { kind: "restoring" }
  | { kind: "signed_out"; message?: string }
  | { kind: "error"; message: string }
  | { kind: "authenticated"; session: AuthenticatedSessionResponse };

export type SessionRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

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

const SESSION_ERROR_MESSAGE =
  "Sessionを確認できませんでした。接続を確認して再度お試しください。";

function isAuthenticatedSession(
  value: unknown,
): value is AuthenticatedSessionResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AuthenticatedSessionResponse>;
  const user = candidate.user;
  return (
    candidate.status === "authenticated" &&
    typeof user === "object" &&
    user !== null &&
    typeof user.name === "string" &&
    typeof user.email === "string"
  );
}

export async function restoreSession(
  request: SessionRequest = fetch,
  signal?: AbortSignal,
): Promise<SessionState> {
  try {
    const init: RequestInit = {
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    };
    const response = await request("/api/auth/get-session", init);
    if (response.status === 401) return { kind: "signed_out" };
    if (!response.ok) {
      return { kind: "error", message: SESSION_ERROR_MESSAGE };
    }
    const body: unknown = await response.json();
    return isAuthenticatedSession(body)
      ? { kind: "authenticated", session: body }
      : { kind: "error", message: SESSION_ERROR_MESSAGE };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "error", message: SESSION_ERROR_MESSAGE };
  }
}

export type GardenStatus = "unconnected" | "empty" | "failed" | "ready";

export const GARDEN_STATUS_COPY: Record<
  GardenStatus,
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
  ready: {
    label: "利用する園",
    description: "現在選択している園を表示しています。",
  },
};

export const AI_APPS = [
  { id: "mail", name: "メール作成", description: "保護者向けメールの下書きを整えます。" },
  { id: "seisaku", name: "製作アイデア", description: "年齢や素材に合わせた製作案を考えます。" },
  { id: "nurie", name: "ぬりえ", description: "年齢に合った線画のぬりえを作ります。" },
  { id: "illust", name: "イラスト", description: "保育で使えるオリジナル画像を作ります。" },
  { id: "unlimited", name: "minori AI", description: "日々の相談や調べものを支えます。" },
  { id: "youroku", name: "指導要録", description: "記録をもとに文案と校正結果を作ります。" },
].map((app) => ({
  ...app,
  availability: "coming_soon" as const,
  href: null,
}));

export type ThemePreference = "light" | "dark" | "system";

export const THEME_STORAGE_KEY = "minori:theme";

export function normalizeTheme(value: unknown): ThemePreference {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "system";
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
