import {
  validateReauthenticationInput,
  validateRecoveryCodeInput,
  validateTotpCodeInput,
  type PublicApiError,
  type TwoFactorCodeInput,
  type TwoFactorDisabledResponse,
  type TwoFactorEnrollmentResponse,
  type TwoFactorStatusResponse,
} from "@minori/contracts";
import type { Context, Hono } from "hono";

import { createAuthRuntime, type AuthRuntime, type AuthRuntimeOptions } from "./auth.js";
import {
  authRequestFrom,
  copySetCookie,
  errorBody,
  hasSameOrigin,
  readBoundedJson,
  signedInUpstream,
} from "./auth-http.js";
import {
  authenticatedUpstream,
  deleteSession,
  deleteUserSessions,
  getSessionRequest,
  hasActiveAccount,
  isWithinSessionDeadlines,
  type AuthenticatedUpstream,
} from "./session-state.js";

type AppEnvironment = { Bindings: CloudflareBindings };
type AppContext = Context<AppEnvironment>;

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

type RejectedStatus = 400 | 401 | 403 | 409 | 429 | 503;

function jsonResponse(body: unknown, status: number, headers = new Headers()): Response {
  headers.set("content-type", "application/json");
  for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status, headers });
}

function rejected(status: RejectedStatus, code: string, message: string, headers?: Headers): Response {
  const body: PublicApiError = errorBody(code, message);
  return jsonResponse(body, status, headers);
}

async function upstreamErrorCode(upstream: Response): Promise<string | null> {
  try {
    const body: unknown = await upstream.json();
    if (typeof body !== "object" || body === null) return null;
    const code = (body as { code?: unknown }).code;
    return typeof code === "string" ? code : null;
  } catch {
    return null;
  }
}

function developmentOrigin(context: AppContext): string | undefined {
  return context.env.APP_ENV === "development" ? context.env.AUTH_TRUSTED_ORIGIN : undefined;
}

type JsonInput =
  | { readonly kind: "ok"; readonly value: unknown }
  | { readonly kind: "rejected"; readonly response: Response };

async function readTrustedJson(context: AppContext): Promise<JsonInput> {
  if (!hasSameOrigin(context.req.raw, developmentOrigin(context))) {
    return { kind: "rejected", response: rejected(403, "UNTRUSTED_ORIGIN", "この送信元は利用できません。") };
  }
  try {
    return { kind: "ok", value: await readBoundedJson(context.req.raw) };
  } catch {
    return { kind: "rejected", response: rejected(400, "INVALID_REQUEST", "入力内容を確認してください。") };
  }
}

type AuthenticatedGuard = { readonly kind: "authenticated"; readonly auth: AuthRuntime; readonly authenticated: AuthenticatedUpstream };
type RejectedGuard = { readonly kind: "rejected"; readonly response: Response };
type SessionGuard = AuthenticatedGuard | RejectedGuard | { readonly kind: "signed_out"; readonly auth: AuthRuntime };

async function resolveSession(context: AppContext, options: AuthRuntimeOptions): Promise<SessionGuard> {
  const auth = createAuthRuntime(context.env, options);
  const upstream = await auth.handler(getSessionRequest(context.req.raw));
  const authenticated = upstream.ok ? authenticatedUpstream(await upstream.json()) : null;
  if (!authenticated) return { kind: "signed_out", auth };
  const { session } = authenticated;
  if (!(await hasActiveAccount(context.env.DB, session.userId))) {
    await deleteUserSessions(context.env.DB, session.userId);
    return { kind: "rejected", response: rejected(401, "AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。") };
  }
  if (!isWithinSessionDeadlines(session)) {
    await deleteSession(context.env.DB, session.id, session.userId);
    return { kind: "rejected", response: rejected(401, "AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。") };
  }
  return { kind: "authenticated", auth, authenticated };
}

async function requireSession(context: AppContext, options: AuthRuntimeOptions): Promise<AuthenticatedGuard | RejectedGuard> {
  const guard = await resolveSession(context, options);
  if (guard.kind !== "signed_out") return guard;
  return { kind: "rejected", response: rejected(401, "AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。") };
}

function challengeRejection(code: string | null, headers: Headers): Response {
  switch (code) {
    case "INVALID_CODE":
    case "INVALID_BACKUP_CODE":
      return rejected(401, "TWO_FACTOR_CODE_REJECTED", "コードが正しくありません。もう一度入力してください。", headers);
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return rejected(429, "TWO_FACTOR_LOCKED", "失敗が続いたため、しばらくコードを受け付けません。15分ほどおいてからログインし直してください。", headers);
    case "INVALID_TWO_FACTOR_COOKIE":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return rejected(401, "TWO_FACTOR_CHALLENGE_EXPIRED", "確認の有効期限が切れたか、失敗が続きました。メールアドレスとパスワードからログインし直してください。", headers);
    default:
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", "2段階認証を現在確認できません。", headers);
  }
}

type ChallengeKind = "totp" | "recovery";

const CHALLENGE_PATH: Record<ChallengeKind, string> = {
  totp: "/api/auth/two-factor/verify-totp",
  recovery: "/api/auth/two-factor/verify-backup-code",
};

const CHALLENGE_INPUT: Record<ChallengeKind, (input: unknown) => TwoFactorCodeInput | null> = {
  totp: validateTotpCodeInput,
  recovery: validateRecoveryCodeInput,
};

async function completeSignInChallenge(
  context: AppContext,
  options: AuthRuntimeOptions,
  kind: ChallengeKind,
): Promise<Response> {
  const input = await readTrustedJson(context);
  if (input.kind === "rejected") return input.response;
  const validated = CHALLENGE_INPUT[kind](input.value);
  if (!validated) return rejected(400, "INVALID_TWO_FACTOR_CODE", "コードの形式を確認してください。");
  const guard = await resolveSession(context, options);
  if (guard.kind === "rejected") return guard.response;
  if (guard.kind === "authenticated") {
    return rejected(409, "ALREADY_SIGNED_IN", "すでにログインしています。");
  }
  const upstream = await guard.auth.handler(
    authRequestFrom(context.req.raw, CHALLENGE_PATH[kind], { code: validated.code }),
  );
  const headers = copySetCookie(upstream);
  if (!upstream.ok) return challengeRejection(await upstreamErrorCode(upstream), headers);
  const signedIn = signedInUpstream(await upstream.json());
  if (!signedIn) return rejected(503, "TWO_FACTOR_UNAVAILABLE", "ログインできませんでした。", headers);
  if (!(await hasActiveAccount(context.env.DB, signedIn.userId))) {
    await deleteUserSessions(context.env.DB, signedIn.userId);
    return rejected(403, "ACCOUNT_UNAVAILABLE", "このアカウントではログインできません。", headers);
  }
  return jsonResponse(signedIn.response, 200, headers);
}

async function readTwoFactorEnabled(database: D1Database, userId: string): Promise<boolean> {
  const row = await database
    .prepare("SELECT two_factor_enabled FROM user WHERE id = ?")
    .bind(userId)
    .first<{ two_factor_enabled: number | null }>();
  return row?.two_factor_enabled === 1;
}

async function listSessionIds(database: D1Database, userId: string): Promise<string[]> {
  const rows = await database
    .prepare("SELECT id FROM session WHERE user_id = ?")
    .bind(userId)
    .all<{ id: string }>();
  return rows.results.map((row) => row.id);
}

async function deleteSessionsById(database: D1Database, userId: string, sessionIds: readonly string[]): Promise<void> {
  if (sessionIds.length === 0) return;
  await database.batch(
    sessionIds.map((sessionId) =>
      database.prepare("DELETE FROM session WHERE id = ? AND user_id = ?").bind(sessionId, userId),
    ),
  );
}

function parseEnrollment(value: unknown): TwoFactorEnrollmentResponse | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as { totpURI?: unknown; backupCodes?: unknown };
  if (
    typeof candidate.totpURI !== "string" ||
    !Array.isArray(candidate.backupCodes) ||
    !candidate.backupCodes.every((code): code is string => typeof code === "string")
  ) {
    return null;
  }
  return { status: "confirmation_required", totpUri: candidate.totpURI, recoveryCodes: candidate.backupCodes };
}

export function registerTwoFactorRoutes(app: Hono<AppEnvironment>, options: AuthRuntimeOptions): void {
  app.get("/api/auth/two-factor/status", async (context) => {
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const body: TwoFactorStatusResponse = {
      enabled: await readTwoFactorEnabled(context.env.DB, guard.authenticated.session.userId),
    };
    return jsonResponse(body, 200);
  });

  app.post("/api/auth/two-factor/enable", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateReauthenticationInput(input.value);
    if (!validated) return rejected(403, "REAUTHENTICATION_FAILED", "パスワードを確認してください。");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const upstream = await guard.auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/two-factor/enable", { password: validated.password, method: "totp" }),
    );
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      if (code === "INVALID_PASSWORD") return rejected(403, "REAUTHENTICATION_FAILED", "パスワードを確認してください。");
      if (code === "TOTP_ALREADY_ENABLED") return rejected(409, "TWO_FACTOR_ALREADY_ENABLED", "2段階認証はすでに有効です。");
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", "2段階認証を現在設定できません。");
    }
    const enrollment = parseEnrollment(await upstream.json());
    if (!enrollment) return rejected(503, "TWO_FACTOR_UNAVAILABLE", "2段階認証を現在設定できません。");
    return jsonResponse(enrollment, 200, copySetCookie(upstream));
  });

  app.post("/api/auth/two-factor/confirm", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateTotpCodeInput(input.value);
    if (!validated) return rejected(400, "INVALID_TWO_FACTOR_CODE", "コードの形式を確認してください。");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const upstream = await guard.auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/two-factor/verify-totp", { code: validated.code }),
    );
    const headers = copySetCookie(upstream);
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      if (code === "INVALID_CODE") return rejected(401, "TWO_FACTOR_CODE_REJECTED", "コードが正しくありません。認証アプリの最新のコードを入力してください。", headers);
      if (code === "TOTP_NOT_ENABLED") return rejected(409, "TWO_FACTOR_SETUP_REQUIRED", "設定をはじめからやり直してください。", headers);
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", "2段階認証を現在設定できません。", headers);
    }
    const body: TwoFactorStatusResponse = { enabled: true };
    return jsonResponse(body, 200, headers);
  });

  app.post("/api/auth/two-factor/disable", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateReauthenticationInput(input.value);
    if (!validated) return rejected(403, "REAUTHENTICATION_FAILED", "パスワードを確認してください。");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const { userId } = guard.authenticated.session;
    if (!(await readTwoFactorEnabled(context.env.DB, userId))) {
      return rejected(409, "TWO_FACTOR_NOT_ENABLED", "2段階認証は有効になっていません。");
    }
    const previousSessionIds = await listSessionIds(context.env.DB, userId);
    const upstream = await guard.auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/two-factor/disable", { password: validated.password }),
    );
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      if (code === "INVALID_PASSWORD") return rejected(403, "REAUTHENTICATION_FAILED", "パスワードを確認してください。");
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", "2段階認証を現在解除できません。");
    }
    await deleteSessionsById(context.env.DB, userId, previousSessionIds);
    const body: TwoFactorDisabledResponse = { status: "disabled" };
    return jsonResponse(body, 200, copySetCookie(upstream));
  });

  app.post("/api/auth/two-factor/verify-totp", (context) => completeSignInChallenge(context, options, "totp"));
  app.post("/api/auth/two-factor/verify-recovery-code", (context) => completeSignInChallenge(context, options, "recovery"));
}
