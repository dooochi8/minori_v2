import {
  CONSENT_REQUIRED_CODE,
  CORE6_MANIFEST,
  TEXT_HTTP_MAX_BYTES,
  createHealthResponse,
  featureAccess,
  publicFeatures,
  type EmailVerificationResponse,
  type FeatureManifest,
  type PublicApiError,
  type RegistrationAcceptedResponse,
  type AuthenticatedSessionResponse,
  type SignedOutResponse,
  type VerificationEmailAcceptedResponse,
  validateEmailVerificationInput,
  validateRegistrationInput,
  validateSignInInput,
  validateVerificationEmailRequest,
} from "@minori/contracts";
import { Hono, type Context } from "hono";
import { createMiddleware } from "hono/factory";

import {
  assertAuthBindings,
  createAuthRuntime,
  SESSION_ABSOLUTE_SECONDS,
  SESSION_IDLE_SECONDS,
  type AuthRuntimeOptions,
} from "./auth.js";
import {
  consumeAuthEmailRateLimit,
  trustedAuthRequestSource,
} from "./auth-rate-limit.js";
import {
  consumeEmailVerificationChallenge,
  normalizeReturnTo,
} from "./email-verification.js";
import { hasCurrentTermsPrivacyConsent, recordRegistrationConsents } from "./domain/consent/records.js";
import { createConsentRouter } from "./transport/consent/router.js";
import { createTextDocumentsRouter } from "./transport/content/router.js";
import { readBoundedBody, readBoundedJson as readBoundedJsonBody } from "./transport/request-body.js";
import { createTenancyRouter } from "./transport/tenancy/router.js";
import { createMembershipRouter } from "./transport/tenancy/membership-router.js";
import { createManagementReadRouter } from "./transport/tenancy/management-router.js";
import { createUsageRouter } from "./transport/usage/router.js";
import { createInvitationRouter, type InvitationRouterOptions } from "./transport/tenancy/invitation-router.js";
import { createFilesRouter, type FilesRouterOptions } from "./transport/files/router.js";
import { createR2FileUploadDependencies } from "./transport/files/upload-dependencies.js";
import { createD1FileInitializeIdempotency } from "./domain/files/idempotency.js";
import { readAiAuthorizationSnapshot } from "./domain/ai/authorization.js";
import { createAiRunHistoryRouter, createAiRunRouter } from "./transport/ai-runs/router.js";
import { createDurableAiRunHistoryRepository, createDurableAiRunReadRepository } from "./transport/ai-runs/durable-repository.js";
import {
  createAiAcceptanceRouter,
  type AiAcceptanceServerConfig,
} from "./transport/ai-runs/acceptance-router.js";

type AppEnvironment = { Bindings: CloudflareBindings };

/** Server-only dependencies. The default app does not enable unsigned uploads. */
export interface AppServiceOptions {
  readonly aiAcceptance?: AiAcceptanceServerConfig;
  readonly featureManifest?: readonly FeatureManifest[];
  readonly invitations?: Pick<InvitationRouterOptions, "deliverInvitation">;
  readonly files?: Pick<
    FilesRouterOptions,
    "uploadOrigin" | "presignedUploadIssuer" | "authorizeFeature" | "initializeIdempotency" | "createInitializeIdempotency" | "createUploadDependencies"
  >;
}

const MAX_AUTH_BODY_BYTES = 4_096;
// Two Illust fields of 4096 code points can occupy 98,304 bytes as escaped surrogate pairs.
const MAX_AI_REQUEST_BODY_BYTES = 128 * 1024;

function errorBody(code: string, message: string): PublicApiError {
  return { code, message };
}

function aiRunGatewayError(
  code: "VERIFIED_SESSION_REQUIRED" | "AI_RUN_UNAVAILABLE",
  message: string,
): PublicApiError {
  return { code, message, request_id: crypto.randomUUID() };
}

function hasSameOrigin(
  request: Request,
  developmentOrigin?: string,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;

  try {
    const normalizedOrigin = new URL(origin).origin;
    return (
      normalizedOrigin === new URL(request.url).origin ||
      normalizedOrigin === developmentOrigin
    );
  } catch {
    return false;
  }
}

export async function readBoundedJson(request: Request, maxBytes = MAX_AUTH_BODY_BYTES): Promise<unknown> {
  return readBoundedJsonBody(request, maxBytes);
}

function authRequestFrom(
  source: Request,
  path: string,
  body: unknown,
): Request {
  const url = new URL(source.url);
  url.pathname = path;
  url.search = "";
  const headers = new Headers(source.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");

  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function unavailableAuthResponse(context: Context<AppEnvironment>) {
  return context.json(
    errorBody(
      "AUTH_ROUTE_NOT_AVAILABLE",
      "この認証機能は現在利用できません。",
    ),
    404,
  );
}

function registrationAcceptedResponse(
  options: AuthRuntimeOptions,
): RegistrationAcceptedResponse {
  const deliveryAvailable = options.sendVerificationEmail !== undefined;
  return {
    status: "verification_required",
    emailDelivery: deliveryAvailable ? "test-only" : "unavailable",
    resendAvailable: deliveryAvailable,
    message: deliveryAvailable
      ? "登録を受け付けました。テスト用の確認手段で確認してください。"
      : "登録を受け付けました。確認メールの配送は現在準備中です。",
  };
}

function rateLimitUnavailableResponse(context: Context<AppEnvironment>) {
  return context.json(
    errorBody("AUTH_RUNTIME_UNAVAILABLE", "認証サービスを現在利用できません。"),
    503,
  );
}

function copySetCookie(upstream: Response, headers = new Headers()): Headers {
  const cookieHeaders = upstream.headers as Headers & {
    getSetCookie?: () => string[];
  };
  const setCookies = cookieHeaders.getSetCookie?.() ?? [];
  if (setCookies.length > 0) {
    for (const setCookie of setCookies) headers.append("set-cookie", setCookie);
  } else {
    const setCookie = upstream.headers.get("set-cookie");
    if (setCookie) headers.append("set-cookie", setCookie);
  }
  return headers;
}

interface AuthenticatedUpstream {
  response: AuthenticatedSessionResponse;
  session: {
    id: string;
    token: string;
    userId: string;
    createdAtMs: number;
    updatedAtMs: number;
  };
}

interface SignedInUpstream {
  response: AuthenticatedSessionResponse;
  userId: string;
  token: string;
}

function signedInUpstream(value: unknown): SignedInUpstream | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as {
    token?: unknown;
    user?: {
      id?: unknown;
      emailVerified?: unknown;
      name?: unknown;
      email?: unknown;
    };
  };
  if (
    candidate.user?.emailVerified !== true ||
    typeof candidate.user.id !== "string" ||
    candidate.user.id.length === 0 ||
    typeof candidate.user.name !== "string" ||
    typeof candidate.user.email !== "string" ||
    typeof candidate.token !== "string"
  ) {
    return null;
  }
  return {
    response: {
      status: "authenticated",
      user: {
        id: candidate.user.id,
        name: candidate.user.name,
        email: candidate.user.email,
      },
    },
    userId: candidate.user.id,
    token: candidate.token,
  };
}

function timestamp(value: unknown): number | null {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : null;
}

function authenticatedUpstream(value: unknown): AuthenticatedUpstream | null {
  if (typeof value !== "object" || value === null) return null;
  const candidate = value as {
    user?: { emailVerified?: unknown; name?: unknown; email?: unknown };
    session?: {
      id?: unknown;
      token?: unknown;
      userId?: unknown;
      createdAt?: unknown;
      updatedAt?: unknown;
    };
  };
  const createdAtMs = timestamp(candidate.session?.createdAt);
  const updatedAtMs = timestamp(candidate.session?.updatedAt);
  if (
    candidate.user?.emailVerified !== true ||
    typeof candidate.user.name !== "string" ||
    typeof candidate.user.email !== "string" ||
    typeof candidate.session?.id !== "string" ||
    typeof candidate.session.token !== "string" ||
    typeof candidate.session.userId !== "string" ||
    candidate.session.userId.length === 0 ||
    createdAtMs === null ||
    updatedAtMs === null
  ) {
    return null;
  }
  return {
    response: {
      status: "authenticated",
      user: {
        id: candidate.session.userId,
        name: candidate.user.name,
        email: candidate.user.email,
      },
    },
    session: {
      id: candidate.session.id,
      token: candidate.session.token,
      userId: candidate.session.userId,
      createdAtMs,
      updatedAtMs,
    },
  };
}

function getSessionRequest(source: Request): Request {
  const url = new URL(source.url);
  url.pathname = "/api/auth/get-session";
  url.search = "";
  return new Request(url, { method: "GET", headers: source.headers });
}

function isWithinSessionDeadlines(session: AuthenticatedUpstream["session"]): boolean {
  const now = Date.now();
  return (
    now < session.createdAtMs + SESSION_ABSOLUTE_SECONDS * 1_000 &&
    now < session.updatedAtMs + SESSION_IDLE_SECONDS * 1_000
  );
}

async function hasActiveAccount(database: D1Database, userId: string): Promise<boolean> {
  const state = await database
    .prepare("SELECT status FROM user_account_states WHERE user_id = ?")
    .bind(userId)
    .first<{ status: string }>();
  return state?.status === "active";
}

async function deleteUserSessions(database: D1Database, userId: string): Promise<void> {
  await database.prepare("DELETE FROM session WHERE user_id = ?").bind(userId).run();
}

async function deleteSession(
  database: D1Database,
  sessionId: string,
  userId: string,
): Promise<void> {
  await database
    .prepare("DELETE FROM session WHERE id = ? AND user_id = ?")
    .bind(sessionId, userId)
    .run();
}

async function clearSessionCookie(
  auth: ReturnType<typeof createAuthRuntime>,
  source: Request,
): Promise<Headers> {
  const upstream = await auth.handler(
    authRequestFrom(source, "/api/auth/sign-out", {}),
  );
  return copySetCookie(upstream, new Headers({ "content-type": "application/json" }));
}

function consentRequiredError(): PublicApiError {
  return {
    code: CONSENT_REQUIRED_CODE,
    message: "利用規約とプライバシーポリシーへの同意が必要です。",
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function publishedAcceptance(
  config: AiAcceptanceServerConfig | undefined,
  manifest: readonly FeatureManifest[],
): AiAcceptanceServerConfig | undefined {
  if (config === undefined || !isPlainRecord(config) || !isPlainRecord(config.features)) {
    return config;
  }
  const features: AiAcceptanceServerConfig["features"] = {};
  for (const featureId of Object.keys(config.features) as Array<keyof typeof config.features>) {
    const feature = config.features[featureId];
    if (feature !== undefined && featureAccess(featureId, manifest).allowed) {
      features[featureId] = feature;
    }
  }
  if (Object.keys(features).length === 0) return undefined;
  return { ...config, features };
}

export function createApp(options: AuthRuntimeOptions = {}, services: AppServiceOptions = {}) {
  const featureManifest = services.featureManifest ?? CORE6_MANIFEST;
  const acceptance = publishedAcceptance(services.aiAcceptance, featureManifest);
  const app = new Hono<AppEnvironment>();

  app.onError((error, context) => {
    const code =
      error instanceof Error && error.message === "AUTH_RUNTIME_UNAVAILABLE"
        ? "AUTH_RUNTIME_UNAVAILABLE"
        : "INTERNAL_ERROR";
    return context.json(
      errorBody(code, "認証サービスを現在利用できません。"),
      503,
    );
  });

  app.get("/api/health", (context) => context.json(createHealthResponse()));

  app.post("/api/auth/sign-up/email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは登録できません。"),
        403,
      );
    }

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }

    const validation = validateRegistrationInput(input);
    if (!validation.ok) {
      return context.json(
        errorBody("INVALID_REGISTRATION", validation.message),
        400,
      );
    }

    let rateLimit;
    try {
      rateLimit = await consumeAuthEmailRateLimit({
        database: context.env.DB,
        email: validation.value.email,
        source: trustedAuthRequestSource(context.req.raw),
        secret: context.env.AUTH_SECRET,
      });
    } catch {
      return rateLimitUnavailableResponse(context);
    }
    if (!rateLimit.allowed) {
      return context.json(registrationAcceptedResponse(options), 202);
    }

    const { consents, ...credentials } = validation.value;
    const database = context.env.DB;
    const auth = createAuthRuntime(context.env, options, {
      afterUserCreated: (user) => recordRegistrationConsents(database, user.id, consents, user.createdAtMs),
    });
    const upstream = await auth.handler(
      authRequestFrom(
        context.req.raw,
        "/api/auth/sign-up/email",
        credentials,
      ),
    );

    if (!upstream.ok) {
      if (upstream.status < 500) {
        return context.json(registrationAcceptedResponse(options), 202);
      }
      return context.json(
        errorBody(
          "REGISTRATION_REJECTED",
          "登録を受け付けられませんでした。時間をおいて再度お試しください。",
        ),
        upstream.status >= 500 ? 503 : 400,
      );
    }

    return context.json(registrationAcceptedResponse(options), 202);
  });

  app.post("/api/auth/send-verification-email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは再送できません。"),
        403,
      );
    }
    if (!options.sendVerificationEmail) {
      return context.json(
        errorBody(
          "EMAIL_DELIVERY_UNAVAILABLE",
          "確認メールの再送は現在利用できません。",
        ),
        503,
      );
    }

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }
    const validation = validateVerificationEmailRequest(input);
    if (!validation) {
      return context.json(
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }

    let rateLimit;
    try {
      rateLimit = await consumeAuthEmailRateLimit({
        database: context.env.DB,
        email: validation.email,
        source: trustedAuthRequestSource(context.req.raw),
        secret: context.env.AUTH_SECRET,
      });
    } catch {
      return rateLimitUnavailableResponse(context);
    }
    if (!rateLimit.allowed) {
      return context.json({ status: "accepted" } satisfies VerificationEmailAcceptedResponse);
    }

    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(
      authRequestFrom(
        context.req.raw,
        "/api/auth/send-verification-email",
        {
          email: validation.email,
          callbackURL: normalizeReturnTo(validation.returnTo),
        },
      ),
    );
    if (!upstream.ok) {
      if (upstream.status < 500) {
        return context.json({ status: "accepted" } satisfies VerificationEmailAcceptedResponse);
      }
      return context.json(
        errorBody("RESEND_REJECTED", "再送を受け付けられませんでした。"),
        upstream.status >= 500 ? 503 : 400,
      );
    }
    const response: VerificationEmailAcceptedResponse = { status: "accepted" };
    return context.json(response);
  });

  app.post("/api/auth/verify-email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは確認できません。"),
        403,
      );
    }
    assertAuthBindings(context.env);

    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(
        errorBody("INVALID_REQUEST", "確認リンクを確認してください。"),
        400,
      );
    }
    const validation = validateEmailVerificationInput(input);
    if (!validation) {
      return context.json(
        errorBody("INVALID_REQUEST", "確認リンクを確認してください。"),
        400,
      );
    }

    const result = await consumeEmailVerificationChallenge(
      context.env.DB,
      validation.token,
    );
    if (!result.ok) {
      return context.json(
        errorBody(
          "VERIFICATION_LINK_INVALID",
          "この確認リンクは無効、使用済み、または期限切れです。",
        ),
        400,
      );
    }

    const response: EmailVerificationResponse = {
      status: "verified",
      continueTo: normalizeReturnTo(validation.returnTo),
    };
    return context.json(response);
  });

  app.on(["GET", "HEAD"], "/api/auth/verify-email", (context) =>
    context.json(
      errorBody(
        "VERIFICATION_CONFIRMATION_REQUIRED",
        "画面で確認操作を行ってください。",
      ),
      405,
      { Allow: "POST" },
    ),
  );

  app.post("/api/auth/sign-in/email", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からはログインできません。"),
        403,
      );
    }
    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const validated = validateSignInInput(input);
    if (!validated) {
      return context.json(errorBody("INVALID_SIGN_IN", "入力内容を確認してください。"), 400);
    }
    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/sign-in/email", validated),
    );
    if (!upstream.ok) {
      return context.json(
        errorBody(
          "SIGN_IN_REJECTED",
          "メールアドレス、パスワード、または確認状態を確認してください。",
        ),
        upstream.status === 403 ? 403 : 401,
      );
    }
    const signedIn = signedInUpstream(await upstream.json());
    if (!signedIn) {
      return context.json(errorBody("SIGN_IN_REJECTED", "ログインできませんでした。"), 503);
    }
    if (!(await hasActiveAccount(context.env.DB, signedIn.userId))) {
      await deleteUserSessions(context.env.DB, signedIn.userId);
      return context.json(
        errorBody("ACCOUNT_UNAVAILABLE", "このアカウントではログインできません。"),
        403,
      );
    }
    return new Response(JSON.stringify(signedIn.response), {
      status: 200,
      headers: copySetCookie(upstream, new Headers({ "content-type": "application/json" })),
    });
  });

  app.get("/api/auth/get-session", async (context) => {
    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(getSessionRequest(context.req.raw));
    const authenticated = upstream.ok
      ? authenticatedUpstream(await upstream.json())
      : null;
    if (!authenticated) {
      return context.json(
        errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"),
        401,
      );
    }
    if (!(await hasActiveAccount(context.env.DB, authenticated.session.userId))) {
      await deleteUserSessions(context.env.DB, authenticated.session.userId);
      return new Response(
        JSON.stringify(errorBody("ACCOUNT_UNAVAILABLE", "このアカウントは利用できません。")),
        { status: 401, headers: await clearSessionCookie(auth, context.req.raw) },
      );
    }
    if (!isWithinSessionDeadlines(authenticated.session)) {
      await deleteSession(
        context.env.DB,
        authenticated.session.id,
        authenticated.session.userId,
      );
      return new Response(
        JSON.stringify(errorBody("SESSION_EXPIRED", "Sessionの有効期限が切れました。")),
        { status: 401, headers: await clearSessionCookie(auth, context.req.raw) },
      );
    }
    const noStore = { "cache-control": "no-store", pragma: "no-cache" } as const;
    if (!(await hasCurrentTermsPrivacyConsent(context.env.DB, authenticated.session.userId))) {
      return context.json(consentRequiredError(), 403, noStore);
    }
    return context.json(authenticated.response, 200, noStore);
  });

  app.post("/api/auth/session/activity", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(errorBody("UNTRUSTED_ORIGIN", "この送信元は利用できません。"), 403);
    }
    try {
      await readBoundedJson(context.req.raw);
    } catch {
      return context.json(errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(getSessionRequest(context.req.raw));
    const authenticated = upstream.ok
      ? authenticatedUpstream(await upstream.json())
      : null;
    if (!authenticated) {
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    if (!(await hasActiveAccount(context.env.DB, authenticated.session.userId))) {
      await deleteUserSessions(context.env.DB, authenticated.session.userId);
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    if (!isWithinSessionDeadlines(authenticated.session)) {
      await deleteSession(
        context.env.DB,
        authenticated.session.id,
        authenticated.session.userId,
      );
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    const now = Date.now();
    const updated = await context.env.DB.prepare(
      `UPDATE session SET updated_at = ?
       WHERE id = ? AND user_id = ?
         AND created_at > ? AND updated_at > ? AND expires_at > ?
         AND EXISTS (
           SELECT 1 FROM user_account_states
           WHERE user_id = session.user_id AND status = 'active'
         )`,
    )
      .bind(
        now,
        authenticated.session.id,
        authenticated.session.userId,
        now - SESSION_ABSOLUTE_SECONDS * 1_000,
        now - SESSION_IDLE_SECONDS * 1_000,
        now,
      )
      .run();
    if (updated.meta.changes !== 1) {
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    return context.json({ status: "active" as const });
  });

  app.post("/api/auth/revoke-all", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(errorBody("UNTRUSTED_ORIGIN", "この送信元は利用できません。"), 403);
    }
    let input: unknown;
    try {
      input = await readBoundedJson(context.req.raw);
    } catch {
      return context.json(errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const password =
      typeof input === "object" && input !== null &&
      typeof (input as { password?: unknown }).password === "string"
        ? (input as { password: string }).password
        : "";
    if (password.length < 12 || password.length > 128) {
      return context.json(errorBody("REAUTHENTICATION_FAILED", "パスワードを確認してください。"), 403);
    }
    const auth = createAuthRuntime(context.env, options);
    const upstreamSession = await auth.handler(getSessionRequest(context.req.raw));
    const authenticated = upstreamSession.ok
      ? authenticatedUpstream(await upstreamSession.json())
      : null;
    if (!authenticated) {
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    if (!(await hasActiveAccount(context.env.DB, authenticated.session.userId))) {
      await deleteUserSessions(context.env.DB, authenticated.session.userId);
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    if (!isWithinSessionDeadlines(authenticated.session)) {
      await deleteSession(
        context.env.DB,
        authenticated.session.id,
        authenticated.session.userId,
      );
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    const verified = await auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/verify-password", { password }),
    );
    if (!verified.ok) {
      return context.json(errorBody("REAUTHENTICATION_FAILED", "パスワードを確認してください。"), 403);
    }
    await deleteUserSessions(context.env.DB, authenticated.session.userId);
    return new Response(JSON.stringify({ status: "all_sessions_revoked" as const }), {
      status: 200,
      headers: await clearSessionCookie(auth, context.req.raw),
    });
  });

  app.post("/api/auth/sign-out", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!hasSameOrigin(context.req.raw, developmentOrigin)) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からはログアウトできません。"),
        403,
      );
    }
    try {
      await readBoundedJson(context.req.raw);
    } catch {
      return context.json(errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const auth = createAuthRuntime(context.env, options);
    const upstream = await auth.handler(
      authRequestFrom(context.req.raw, "/api/auth/sign-out", {}),
    );
    if (!upstream.ok) {
      return context.json(errorBody("SIGN_OUT_FAILED", "ログアウトできませんでした。"), 503);
    }
    const response: SignedOutResponse = { status: "signed_out" };
    return new Response(JSON.stringify(response), {
      status: 200,
      headers: copySetCookie(upstream, new Headers({ "content-type": "application/json" })),
    });
  });

  const resolveVerifiedSession = async (
    request: Request,
    bindings: CloudflareBindings,
  ) => {
    const auth = createAuthRuntime(bindings, options);
    const upstream = await auth.handler(getSessionRequest(request));
    if (!upstream.ok) return null;
    const authenticated = authenticatedUpstream(await upstream.json());
    if (!authenticated) {
      return null;
    }
    const account = await bindings.DB
      .prepare("SELECT status FROM user_account_states WHERE user_id = ?")
      .bind(authenticated.session.userId)
      .first<{ status: string }>();
    if (
      account === null ||
      !["active", "suspended", "deleted"].includes(account.status)
    ) {
      // Projection corruption is retryable; do not revoke a valid session.
      throw new Error("ACCOUNT_STATE_UNAVAILABLE");
    }
    if (account.status !== "active") {
      await deleteUserSessions(bindings.DB, authenticated.session.userId);
      return null;
    }
    if (!isWithinSessionDeadlines(authenticated.session)) {
      await deleteSession(
        bindings.DB,
        authenticated.session.id,
        authenticated.session.userId,
      );
      return null;
    }
    return { sessionId: authenticated.session.id, userId: authenticated.session.userId };
  };
  const verifiedSessions = new WeakMap<Request, ReturnType<typeof resolveVerifiedSession>>();
  const getVerifiedSession = (request: Request, bindings: CloudflareBindings) => {
    const known = verifiedSessions.get(request);
    if (known !== undefined) return known;
    const resolved = resolveVerifiedSession(request, bindings);
    verifiedSessions.set(request, resolved);
    return resolved;
  };

  const requireCurrentConsent = createMiddleware<AppEnvironment>(async (context, next) => {
    const path = new URL(context.req.url).pathname;
    if (path === "/api/v1/consents" || path.startsWith("/api/v1/consents/")) {
      await next();
      return;
    }
    let session: Awaited<ReturnType<typeof getVerifiedSession>>;
    try {
      session = await getVerifiedSession(context.req.raw, context.env);
    } catch {
      await next();
      return;
    }
    if (session !== null && !(await hasCurrentTermsPrivacyConsent(context.env.DB, session.userId))) {
      return context.json(consentRequiredError(), 403, { "cache-control": "no-store" });
    }
    await next();
  });
  app.use("/api/v1/*", requireCurrentConsent);

  app.route("/api/v1", createTenancyRouter({ getVerifiedSession }));
  const serviceBoundary = {
    getVerifiedSession,
    isTrustedOrigin: (request: Request, bindings: CloudflareBindings) =>
      hasSameOrigin(
        request,
        bindings.APP_ENV === "development" ? bindings.AUTH_TRUSTED_ORIGIN : undefined,
      ),
    readJson: readBoundedJson,
    readBody: (request: Request) => readBoundedBody(request, MAX_AUTH_BODY_BYTES),
  };
  app.route("/api/v1", createTextDocumentsRouter({
    ...serviceBoundary,
    readBody: (request) => readBoundedBody(request, TEXT_HTTP_MAX_BYTES),
  }));
  app.route("/api/v1", createConsentRouter({
    ...serviceBoundary,
    endUserSessions: async (request, bindings, userId) => {
      await deleteUserSessions(bindings.DB, userId);
      return clearSessionCookie(createAuthRuntime(bindings, options), request);
    },
  }));
  app.route("/api/v1", createMembershipRouter(serviceBoundary));
  app.route("/api/v1", createManagementReadRouter(serviceBoundary));
  app.route("/api/v1", createUsageRouter(serviceBoundary));
  app.route("/api/v1", createInvitationRouter({
    ...services.invitations,
    ...serviceBoundary,
  }));
  app.route("/api/v1", createFilesRouter({
    createUploadDependencies: createR2FileUploadDependencies,
    ...services.files,
    ...serviceBoundary,
    createInitializeIdempotency: services.files?.createInitializeIdempotency ??
      ((bindings) => createD1FileInitializeIdempotency(bindings.DB)),
  }));
  app.route("/api/v1", createAiAcceptanceRouter({
    ...(acceptance === undefined ? {} : { serverConfig: acceptance }),
    ...serviceBoundary,
    readJson: (request) => readBoundedJson(request, MAX_AI_REQUEST_BODY_BYTES),
  }));

  app.on("GET", "/api/v1/organizations/:organizationId/ai-runs", async (context, next) => {
    context.header("cache-control", "no-store");
    if (context.req.raw.headers.has("origin") && !serviceBoundary.isTrustedOrigin(context.req.raw, context.env)) {
      return context.json(errorBody("UNTRUSTED_ORIGIN", "この送信元からは実行履歴を取得できません。"), 403);
    }
    await next();
  });
  app.route("/api/v1", createAiRunHistoryRouter({
    repository: (bindings) => createDurableAiRunHistoryRepository({ database: bindings.DB }),
    getVerifiedSession,
    authorizeOrganizationAccess: async ({ sessionId, userId, organizationId, bindings }) => {
      const access = await readAiAuthorizationSnapshot(bindings.DB, {
        sessionId, userId, organizationId, nowEpochMs: Date.now(),
      });
      if (!access.ok && access.reason === "state_invalid") throw new Error("AI_HISTORY_STATE_UNAVAILABLE");
      return access.ok;
    },
  }));

  app.on("GET", ["/api/v1/ai-runs/:runId", "/api/v1/ai-runs/:runId/events"], async (context, next) => {
    context.header("cache-control", "no-store");
    try {
      if (!(await getVerifiedSession(context.req.raw, context.env))) {
        return context.json(
          aiRunGatewayError("VERIFIED_SESSION_REQUIRED", "ログインが必要です。"),
          401,
        );
      }
    } catch {
      return context.json(
        aiRunGatewayError("AI_RUN_UNAVAILABLE", "実行結果を現在取得できません。"),
        503,
      );
    }
    await next();
  });
  app.route("/api/v1/ai-runs", createAiRunRouter({
    repository: (bindings) => createDurableAiRunReadRepository({ database: bindings.DB }),
    authorizeRunAccess: async ({ request, run, bindings }) => {
      const verified = await getVerifiedSession(request, bindings);
      if (verified === null || verified.userId !== run.userId) return false;
      const access = await readAiAuthorizationSnapshot(bindings.DB, {
        sessionId: verified.sessionId,
        userId: verified.userId,
        organizationId: run.organizationId,
        nowEpochMs: Date.now(),
      });
      return access.ok;
    },
  }));

  app.all("/api/auth/organization/*", async (context) => {
    const verified = await getVerifiedSession(context.req.raw, context.env);
    if (!verified) {
      return context.json(
        errorBody(
          "VERIFIED_SESSION_REQUIRED",
          "メール確認済みのログインが必要です。",
        ),
        401,
      );
    }
    return context.json(
      errorBody(
        "ORGANIZATION_ROUTE_NOT_AVAILABLE",
        "園の作成・参加機能は現在利用できません。",
      ),
      404,
    );
  });

  app.get("/api/v1/features", async (context) => {
    const verified = await getVerifiedSession(context.req.raw, context.env);
    if (!verified) {
      return context.json(
        errorBody(
          "VERIFIED_SESSION_REQUIRED",
          "メール確認済みのログインが必要です。",
        ),
        401,
      );
    }
    return context.json(publicFeatures(featureManifest));
  });

  app.all("/api/auth/*", unavailableAuthResponse);

  return app;
}

export const app = createApp();

export default app;

export { createAuthRuntime } from "./auth.js";
export type {
  AuthRuntimeOptions,
  VerificationEmailDelivery,
  VerificationEmailSender,
} from "./auth.js";
