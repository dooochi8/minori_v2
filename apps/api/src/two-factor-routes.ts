import {
  isTwoFactorEnrollmentResponse,
  validateReauthenticationInput,
  validateRecoveryCodeInput,
  validateTotpCodeInput,
  type PublicApiError,
  type TwoFactorCodeInput,
  type TwoFactorDisabledResponse,
  type TwoFactorEnrollmentResponse,
  type TwoFactorErrorCode,
  type TwoFactorStatusResponse,
} from "@minori/contracts";
import type { Context, Hono } from "hono";

import { createAuthRuntime, type AuthRuntime, type AuthRuntimeOptions } from "./auth.js";
import {
  authRequestFrom,
  copySetCookie,
  expiredCookies,
  hasSameOrigin,
  issuedSessionToken,
  NO_STORE_HEADERS,
  readBoundedJson,
  signedInUpstream,
  upstreamErrorCode,
  upstreamRetryAfter,
} from "./auth-http.js";
import {
  deleteSessionByToken,
  deleteUserSessions,
  readAccountAccess,
  resolveSession,
  type AuthenticatedUpstream,
} from "./session-state.js";
import {
  adoptRotatedSession,
  challengedUserId,
  claimTotpCode,
  isTotpCodeUsed,
  readTwoFactorEnabled,
} from "./two-factor-state.js";
import { systemClock } from "./platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };
type AppContext = Context<AppEnvironment>;

type RejectedStatus = 400 | 401 | 403 | 409 | 429 | 503;

const REJECTION_MESSAGES: Record<TwoFactorErrorCode, string> = {
  AUTHENTICATED_SESSION_REQUIRED: "ログインが必要です。",
  UNTRUSTED_ORIGIN: "この送信元は利用できません。",
  INVALID_REQUEST: "入力内容を確認してください。",
  REAUTHENTICATION_FAILED: "パスワードを確認してください。",
  INVALID_TWO_FACTOR_CODE: "コードの形式を確認してください。",
  TWO_FACTOR_ALREADY_ENABLED: "2段階認証はすでに有効です。",
  TWO_FACTOR_NOT_ENABLED: "2段階認証は有効になっていません。",
  TWO_FACTOR_SETUP_REQUIRED: "設定をはじめからやり直してください。",
  TWO_FACTOR_CODE_REJECTED: "コードが正しくありません。認証アプリの最新のコードを入力してください。",
  TWO_FACTOR_RECOVERY_CODE_REJECTED: "回復コードが正しくないか、すでに使われています。",
  TWO_FACTOR_CODE_REUSED: "このコードはすでに使われました。次のコードが表示されてから入力してください。",
  TWO_FACTOR_CHALLENGE_EXPIRED: "確認の有効期限が切れたか、失敗が続きました。メールアドレスとパスワードからログインし直してください。",
  TWO_FACTOR_LOCKED: "失敗が続いたため、しばらくコードを受け付けません。15分ほどおいてからログインし直してください。",
  TWO_FACTOR_RATE_LIMITED: "短い間に入力が続いたため、まだ確認していません。10秒ほど待ってから、もう一度お試しください。",
  ALREADY_SIGNED_IN: "すでにログインしています。",
  ACCOUNT_UNAVAILABLE: "このアカウントではログインできません。",
  TWO_FACTOR_UNAVAILABLE: "2段階認証を現在利用できません。",
};

function jsonResponse(body: unknown, status: number, headers = new Headers()): Response {
  headers.set("content-type", "application/json");
  for (const [name, value] of Object.entries(NO_STORE_HEADERS)) headers.set(name, value);
  return new Response(JSON.stringify(body), { status, headers });
}

function rejected(status: RejectedStatus, code: TwoFactorErrorCode, headers?: Headers): Response {
  const body: PublicApiError = { code, message: REJECTION_MESSAGES[code] };
  return jsonResponse(body, status, headers);
}

function developmentOrigin(context: AppContext): string | undefined {
  return context.env.APP_ENV === "development" ? context.env.AUTH_TRUSTED_ORIGIN : undefined;
}

type Guarded<T> =
  | { readonly kind: "ok"; readonly value: T }
  | { readonly kind: "rejected"; readonly response: Response };

async function readTrustedJson(context: AppContext): Promise<Guarded<unknown>> {
  if (!hasSameOrigin(context.req.raw, developmentOrigin(context))) {
    return { kind: "rejected", response: rejected(403, "UNTRUSTED_ORIGIN") };
  }
  try {
    return { kind: "ok", value: await readBoundedJson(context.req.raw) };
  } catch {
    return { kind: "rejected", response: rejected(400, "INVALID_REQUEST") };
  }
}

interface ActiveSession {
  readonly auth: AuthRuntime;
  readonly authenticated: AuthenticatedUpstream;
}

async function requireSession(context: AppContext, options: AuthRuntimeOptions): Promise<Guarded<ActiveSession>> {
  const auth = createAuthRuntime(context.env, options);
  const resolution = await resolveSession(auth, context.req.raw, context.env.DB);
  if (resolution.kind !== "active") {
    return { kind: "rejected", response: rejected(401, "AUTHENTICATED_SESSION_REQUIRED") };
  }
  return { kind: "ok", value: { auth, authenticated: resolution.authenticated } };
}

async function callUpstream(context: AppContext, auth: AuthRuntime, path: string, body: unknown): Promise<Guarded<Response>> {
  const upstream = await auth.handler(authRequestFrom(context.req.raw, path, body));
  const retryAfter = upstreamRetryAfter(upstream);
  if (retryAfter === null) return { kind: "ok", value: upstream };
  return { kind: "rejected", response: rejected(429, "TWO_FACTOR_RATE_LIMITED", new Headers({ "retry-after": retryAfter })) };
}

type ChallengeKind = "totp" | "recovery";

interface Challenge {
  readonly upstreamPath: string;
  readonly validate: (input: unknown) => TwoFactorCodeInput | null;
}

const CHALLENGE: Record<ChallengeKind, Challenge> = {
  totp: { upstreamPath: "/api/auth/two-factor/verify-totp", validate: validateTotpCodeInput },
  recovery: { upstreamPath: "/api/auth/two-factor/verify-backup-code", validate: validateRecoveryCodeInput },
};

function challengeRejection(code: string | null, kind: ChallengeKind, headers: Headers): Response {
  switch (code) {
    case "INVALID_CODE":
      return rejected(401, "TWO_FACTOR_CODE_REJECTED", headers);
    case "INVALID_BACKUP_CODE":
      return rejected(401, "TWO_FACTOR_RECOVERY_CODE_REJECTED", headers);
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return rejected(429, "TWO_FACTOR_LOCKED", headers);
    case "INVALID_TWO_FACTOR_COOKIE":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return rejected(401, "TWO_FACTOR_CHALLENGE_EXPIRED", headers);
    case null:
      return kind === "recovery"
        ? rejected(401, "TWO_FACTOR_CHALLENGE_EXPIRED", headers)
        : rejected(503, "TWO_FACTOR_UNAVAILABLE", headers);
    default:
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", headers);
  }
}

async function completeSignInChallenge(
  context: AppContext,
  options: AuthRuntimeOptions,
  kind: ChallengeKind,
): Promise<Response> {
  const input = await readTrustedJson(context);
  if (input.kind === "rejected") return input.response;
  const validated = CHALLENGE[kind].validate(input.value);
  if (!validated) return rejected(400, "INVALID_TWO_FACTOR_CODE");
  const database = context.env.DB;
  const auth = createAuthRuntime(context.env, options);
  const resolution = await resolveSession(auth, context.req.raw, database);
  if (resolution.kind === "active" || resolution.kind === "deletion_pending") return rejected(409, "ALREADY_SIGNED_IN");
  if (kind === "totp") {
    const userId = await challengedUserId(database, context.req.raw);
    const use = { secret: context.env.AUTH_SECRET, code: validated.code, nowMs: systemClock.epochMs() };
    if (userId !== null && (await isTotpCodeUsed(database, { ...use, userId }))) {
      return rejected(401, "TWO_FACTOR_CODE_REUSED");
    }
  }
  const called = await callUpstream(context, auth, CHALLENGE[kind].upstreamPath, { code: validated.code });
  if (called.kind === "rejected") return called.response;
  const upstream = called.value;
  const headers = copySetCookie(upstream);
  if (!upstream.ok) return challengeRejection(await upstreamErrorCode(upstream), kind, headers);
  const signedIn = signedInUpstream(await upstream.json());
  const issuedToken = issuedSessionToken(headers);
  if (!signedIn || issuedToken === null || issuedToken !== signedIn.token) {
    if (signedIn) await deleteSessionByToken(database, signedIn.userId, signedIn.token);
    return rejected(503, "TWO_FACTOR_UNAVAILABLE", expiredCookies(headers));
  }
  if ((await readAccountAccess(database, signedIn.userId)) === "unavailable") {
    await deleteUserSessions(database, signedIn.userId);
    return rejected(403, "ACCOUNT_UNAVAILABLE", expiredCookies(headers));
  }
  if (
    kind === "totp" &&
    !(await claimTotpCode(database, {
      secret: context.env.AUTH_SECRET,
      userId: signedIn.userId,
      code: validated.code,
      nowMs: systemClock.epochMs(),
    }))
  ) {
    await deleteSessionByToken(database, signedIn.userId, signedIn.token);
    return rejected(401, "TWO_FACTOR_CODE_REUSED", expiredCookies(headers));
  }
  return jsonResponse(signedIn.response, 200, headers);
}

async function rotatedSessionHeaders(
  database: D1Database,
  session: AuthenticatedUpstream["session"],
  upstream: Response,
): Promise<Headers> {
  const headers = copySetCookie(upstream);
  const result = await adoptRotatedSession(database, {
    userId: session.userId,
    createdAtMs: session.createdAtMs,
    issued: headers,
  });
  if (result === "kept") return headers;
  await deleteUserSessions(database, session.userId);
  return expiredCookies(headers);
}

function enrollmentFrom(value: unknown): TwoFactorEnrollmentResponse | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate: unknown = {
    status: "confirmation_required",
    totpUri: "totpURI" in value ? value.totpURI : undefined,
    recoveryCodes: "backupCodes" in value ? value.backupCodes : undefined,
  };
  return isTwoFactorEnrollmentResponse(candidate) ? candidate : null;
}

export function registerTwoFactorRoutes(app: Hono<AppEnvironment>, options: AuthRuntimeOptions): void {
  app.get("/api/auth/two-factor/status", async (context) => {
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const body: TwoFactorStatusResponse = {
      enabled: await readTwoFactorEnabled(context.env.DB, guard.value.authenticated.session.userId),
    };
    return jsonResponse(body, 200);
  });

  app.post("/api/auth/two-factor/enable", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateReauthenticationInput(input.value);
    if (!validated) return rejected(403, "REAUTHENTICATION_FAILED");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const called = await callUpstream(context, guard.value.auth, "/api/auth/two-factor/enable", { password: validated.password, method: "totp" });
    if (called.kind === "rejected") return called.response;
    const upstream = called.value;
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      if (code === "INVALID_PASSWORD") return rejected(403, "REAUTHENTICATION_FAILED");
      if (code === "TOTP_ALREADY_ENABLED") return rejected(409, "TWO_FACTOR_ALREADY_ENABLED");
      return rejected(503, "TWO_FACTOR_UNAVAILABLE");
    }
    const enrollment = enrollmentFrom(await upstream.json());
    if (!enrollment) return rejected(503, "TWO_FACTOR_UNAVAILABLE");
    return jsonResponse(enrollment, 200, copySetCookie(upstream));
  });

  app.post("/api/auth/two-factor/confirm", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateTotpCodeInput(input.value);
    if (!validated) return rejected(400, "INVALID_TWO_FACTOR_CODE");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const { session } = guard.value.authenticated;
    const database = context.env.DB;
    if (await readTwoFactorEnabled(database, session.userId)) return rejected(409, "TWO_FACTOR_ALREADY_ENABLED");
    const called = await callUpstream(context, guard.value.auth, "/api/auth/two-factor/verify-totp", { code: validated.code });
    if (called.kind === "rejected") return called.response;
    const upstream = called.value;
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      const headers = copySetCookie(upstream);
      if (code === "INVALID_CODE") return rejected(401, "TWO_FACTOR_CODE_REJECTED", headers);
      if (code === "TOTP_NOT_ENABLED") return rejected(409, "TWO_FACTOR_SETUP_REQUIRED", headers);
      return rejected(503, "TWO_FACTOR_UNAVAILABLE", headers);
    }
    await claimTotpCode(database, {
      secret: context.env.AUTH_SECRET,
      userId: session.userId,
      code: validated.code,
      nowMs: systemClock.epochMs(),
    });
    const body: TwoFactorStatusResponse = { enabled: true };
    return jsonResponse(body, 200, await rotatedSessionHeaders(database, session, upstream));
  });

  app.post("/api/auth/two-factor/disable", async (context) => {
    const input = await readTrustedJson(context);
    if (input.kind === "rejected") return input.response;
    const validated = validateReauthenticationInput(input.value);
    if (!validated) return rejected(403, "REAUTHENTICATION_FAILED");
    const guard = await requireSession(context, options);
    if (guard.kind === "rejected") return guard.response;
    const { session } = guard.value.authenticated;
    const database = context.env.DB;
    if (!(await readTwoFactorEnabled(database, session.userId))) return rejected(409, "TWO_FACTOR_NOT_ENABLED");
    const called = await callUpstream(context, guard.value.auth, "/api/auth/two-factor/disable", { password: validated.password });
    if (called.kind === "rejected") return called.response;
    const upstream = called.value;
    if (!upstream.ok) {
      const code = await upstreamErrorCode(upstream);
      if (code === "INVALID_PASSWORD") return rejected(403, "REAUTHENTICATION_FAILED");
      return rejected(503, "TWO_FACTOR_UNAVAILABLE");
    }
    const body: TwoFactorDisabledResponse = { status: "disabled" };
    return jsonResponse(body, 200, await rotatedSessionHeaders(database, session, upstream));
  });

  app.post("/api/auth/two-factor/verify-totp", (context) => completeSignInChallenge(context, options, "totp"));
  app.post("/api/auth/two-factor/verify-recovery-code", (context) => completeSignInChallenge(context, options, "recovery"));
}
