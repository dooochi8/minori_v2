import {
  ACCOUNT_DELETION_PENDING_CODE,
  CONSENT_REQUIRED_CODE,
  CORE6_MANIFEST,
  COST_STOPPED_FEATURE_IDS,
  TEXT_HTTP_MAX_BYTES,
  featureAccess,
  publicFeatures,
  type EmailVerificationResponse,
  type FeatureManifest,
  AI_RUN_REQUEST_MAX_BYTES,
  NATIVE_SESSION_TOKEN_HEADER,
  type PublicApiError,
  type RegistrationAcceptedResponse,
  type TwoFactorRequiredResponse,
  type VerificationEmailAcceptedResponse,
  validateEmailVerificationInput,
  validateRegistrationInput,
  validateReauthenticationInput,
  validateSignInInput,
  validateVerificationEmailRequest,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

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
import { recordRegistrationConsents, userHasCurrentTermsPrivacyConsent } from "./domain/consent/records.js";
import {
  createAccountSessionResolver,
  createVerifiedSessionResolver,
  deleteSessionByToken,
  deleteUserSessions,
  readAccountAccess,
  readAccountAccessByEmail,
  resolveSession,
  SessionUnavailableError,
} from "./session-state.js";
import { CONSENT_REQUIRED_MESSAGE, createConsentGate } from "./transport/consent/gate.js";
import { createAiKeysRouter, type AiKeysRouterOptions } from "./transport/ai-keys/router.js";
import type { FeatureKeyProviders } from "./domain/ai-keys/attention.js";
import type { PasswordVerification } from "./domain/ai-keys/service.js";
import { createClientErrorsRouter, type ClientErrorsRouterOptions } from "./transport/client-errors/router.js";
import { createIosReleaseGate } from "./transport/ios-release-gate.js";
import { createConsentRouter } from "./transport/consent/router.js";
import { ACCOUNT_DELETION_PENDING_MESSAGE, createAccountDeletionRouter } from "./transport/account-deletion/router.js";
import { createQualityImprovementConsentHooks } from "./transport/feedback/consent-hooks.js";
import { createFeedbackRouter } from "./transport/feedback/router.js";
import { createTextDocumentsRouter } from "./transport/content/router.js";
import { createPreferencesRouter } from "./transport/preferences/router.js";
import { readBoundedBody } from "./transport/request-body.js";
import {
  authRequestFrom,
  clearSessionCookie,
  copySetCookie,
  errorBody,
  hasSameOrigin,
  isAuthUpstreamOutage,
  MAX_AUTH_BODY_BYTES,
  readBoundedJson,
  NO_STORE_HEADERS,
  parseSignInUpstream,
  SIGNED_OUT_RESPONSE,
  upstreamRetryAfter,
} from "./auth-http.js";
import { createRetentionRouter } from "./transport/retention/router.js";
import { createHealthChecker, HEALTH_REUSE_MS } from "./transport/health/check.js";
import { startScheduledRun } from "./transport/scheduled-worker.js";
import { errorName } from "./platform/failure.js";
import { createTenancyRouter } from "./transport/tenancy/router.js";
import { createMembershipRouter } from "./transport/tenancy/membership-router.js";
import { createManagementReadRouter } from "./transport/tenancy/management-router.js";
import { createCostLinesRouter } from "./transport/usage/cost-lines-router.js";
import { createUsageRouter } from "./transport/usage/router.js";
import type { CostStoppedReservations } from "./domain/usage/cost-lines.js";
import { createExportRouter } from "./transport/export/router.js";
import { createOpsRouter } from "./transport/ops/router.js";
import { createChatRunTrialRouter } from "./transport/chat-run/trial-router.js";
import { createOrganizationApplicationsRouter } from "./transport/organization-applications/router.js";
import { createInvitationRouter, type InvitationRouterOptions } from "./transport/tenancy/invitation-router.js";
import { createFilesRouter, type FilesRouterOptions } from "./transport/files/router.js";
import { createR2FileUploadDependencies } from "./transport/files/upload-dependencies.js";
import { createD1FileInitializeIdempotency } from "./domain/files/idempotency.js";
import { readAiAuthorizationSnapshot } from "./domain/ai/authorization.js";
import { createAiRunCancelRouter, createAiRunHistoryRouter, createAiRunRouter, type AiRunHistoryAuthorizationInput } from "./transport/ai-runs/router.js";
import { requiredAiKeyProvider } from "./domain/ai/provider-keys.js";
import { createDurableRunCancellation } from "./domain/ai/run-cancellation.js";
import { createDurableAiRunHistoryRepository, createDurableAiRunReadRepository } from "./transport/ai-runs/durable-repository.js";
import { createDurableAiRunHistoryEntryRepository } from "./transport/ai-runs/durable-history-entry.js";
import { createAiRunHistoryEntryRouter } from "./transport/ai-runs/history-entry-router.js";
import {
  createAiAcceptanceRouter,
  type AiAcceptanceServerConfig,
} from "./transport/ai-runs/acceptance-router.js";
import { buildAiWorkerRuntime, parseAiWorkerConfig, warnInvalidAiWorkerConfig, type AiWorkerConfig } from "./transport/ai-runs/worker-runtime.js";
import { WORKER_AI_DISPATCH_BATCHES, type WorkerAiDispatchSummary } from "./domain/ai/worker-dispatch.js";
import {
  createResendInvitationEmailSender,
  createResendVerificationEmailSender,
  isResendConfigured,
  isResendInvitationConfigured,
} from "./resend-email.js";
import { clientChannel, isNativeClientRequest, isTrustedRequestSource, issuedBearerSession } from "./native-client.js";
import { registerTwoFactorRoutes } from "./two-factor-routes.js";
import { systemClock } from "./platform/clock.js";
import { maintenanceGate } from "./maintenance.js";

type AppEnvironment = { Bindings: CloudflareBindings };

/** Server-only dependencies. The default app does not enable unsigned uploads. */
export interface AppServiceOptions {
  readonly aiAcceptance?: AiAcceptanceServerConfig;
  readonly aiDispatch?: (bindings: CloudflareBindings) => Promise<WorkerAiDispatchSummary>;
  readonly featureManifest?: readonly FeatureManifest[];
  readonly invitations?: Pick<InvitationRouterOptions, "deliverInvitation">;
  readonly clientErrors?: Pick<ClientErrorsRouterOptions, "now">;
  readonly aiKeys?: Pick<AiKeysRouterOptions, "fetchProvider" | "now">;
  readonly files?: Pick<
    FilesRouterOptions,
    "uploadOrigin" | "presignedUploadIssuer" | "authorizeFeature" | "initializeIdempotency" | "createInitializeIdempotency" | "createUploadDependencies"
  >;
}

const SIGN_IN_UNAVAILABLE_MESSAGE = "いまはログインできません。しばらくしてからもう一度お試しください。";
const SIGN_IN_RATE_LIMITED_MESSAGE = "短い間にログインが続いたため、まだ確認していません。10秒ほど待ってから、もう一度お試しください。";
const REAUTHENTICATION_UNAVAILABLE_MESSAGE = "いまはパスワードを確認できません。しばらくしてからもう一度お試しください。";

function aiRunGatewayError(
  code: "VERIFIED_SESSION_REQUIRED" | "AI_RUN_UNAVAILABLE",
  message: string,
): PublicApiError {
  return { code, message, request_id: crypto.randomUUID() };
}

function authorizeAiOrganizationAccess(unavailableCode: string) {
  return async ({ sessionId, userId, organizationId, bindings }: AiRunHistoryAuthorizationInput): Promise<boolean> => {
    const access = await readAiAuthorizationSnapshot(bindings.DB, {
      sessionId, userId, organizationId, nowEpochMs: systemClock.epochMs(),
    });
    if (!access.ok && access.reason === "state_invalid") throw new Error(unavailableCode);
    return access.ok;
  };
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
  if (options.sendVerificationEmail === undefined) {
    return {
      status: "verification_required",
      emailDelivery: "unavailable",
      resendAvailable: false,
      message: "登録を受け付けました。確認メールの配送は現在準備中です。",
    };
  }
  if (options.verificationEmailChannel === "email") {
    return {
      status: "verification_required",
      emailDelivery: "email",
      resendAvailable: true,
      message: "登録を受け付けました。届いた確認メールのリンクを開いてください。届かないときは再送してください。",
    };
  }
  return {
    status: "verification_required",
    emailDelivery: "test-only",
    resendAvailable: true,
    message: "登録を受け付けました。テスト用の確認手段で確認してください。",
  };
}

function rateLimitUnavailableResponse(context: Context<AppEnvironment>) {
  return context.json(
    errorBody("AUTH_RUNTIME_UNAVAILABLE", "認証サービスを現在利用できません。"),
    503,
  );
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

function acceptedFeatureKeyProviders(acceptance: AiAcceptanceServerConfig | undefined): FeatureKeyProviders {
  const accepted = Object.entries(acceptance?.features ?? {}).flatMap(([featureId, { providerId }]) => {
    const keyProvider = requiredAiKeyProvider(providerId);
    return keyProvider === null ? [] : [[featureId, keyProvider] as const];
  });
  return Object.fromEntries(accepted);
}

function costStoppedReservations(acceptance: AiAcceptanceServerConfig | undefined): CostStoppedReservations {
  return Object.fromEntries(COST_STOPPED_FEATURE_IDS.flatMap((featureId) => {
    const feature = acceptance?.features?.[featureId];
    return feature === undefined ? [] : [[featureId, feature.reservedProviderCostJpyMicros] as const];
  }));
}

function dispatchAccepted(dispatch: (bindings: CloudflareBindings) => Promise<WorkerAiDispatchSummary>) {
  return (context: Context<AppEnvironment>) => {
    context.executionCtx.waitUntil(logDispatch(dispatch(context.env)));
  };
}

async function logDispatch(dispatch: Promise<WorkerAiDispatchSummary>): Promise<void> {
  try {
    const summary = await dispatch;
    if (summary.candidates > 0) console.info(JSON.stringify({ event: "ai_dispatch", ...summary }));
  } catch (error) {
    console.warn(JSON.stringify({ event: "ai_dispatch_failed", error: errorName(error) }));
  }
}

export function createApp(options: AuthRuntimeOptions = {}, services: AppServiceOptions = {}) {
  const featureManifest = services.featureManifest ?? CORE6_MANIFEST;
  const acceptance = publishedAcceptance(services.aiAcceptance, featureManifest);
  const acceptedFeatures = { keyProviders: acceptedFeatureKeyProviders(acceptance), costStoppedReservations: costStoppedReservations(acceptance) };
  const app = new Hono<AppEnvironment>();

  async function verifyPassword(request: Request, bindings: CloudflareBindings, password: string): Promise<PasswordVerification> {
    const upstream = await createAuthRuntime(bindings, options).handler(
      authRequestFrom(request, "/api/auth/verify-password", { password }),
    );
    if (isAuthUpstreamOutage(upstream)) return "unavailable";
    return upstream.ok ? "verified" : "wrong";
  }

  app.onError((error, context) => {
    const code =
      error instanceof SessionUnavailableError
        ? error.code
        : error instanceof Error && error.message === "AUTH_RUNTIME_UNAVAILABLE"
          ? "AUTH_RUNTIME_UNAVAILABLE"
          : "INTERNAL_ERROR";
    return context.json(
      errorBody(code, "認証サービスを現在利用できません。"),
      503,
      NO_STORE_HEADERS,
    );
  });

  app.use("/api/*", maintenanceGate());

  const checkHealth = createHealthChecker();
  app.get("/api/health", async (context) => {
    const health = await checkHealth(context.env);
    return health.status === "ok"
      ? context.json(health, 200, NO_STORE_HEADERS)
      : context.json(health, 503, { ...NO_STORE_HEADERS, "retry-after": String(HEALTH_REUSE_MS / 1_000) });
  });
  app.use("/api/*", async (context, next) => {
    const channel = clientChannel(context.req.raw);
    if (channel.kind === "rejected") {
      return context.json(errorBody(channel.code, "この送信元からは利用できません。"), 400, NO_STORE_HEADERS);
    }
    await next();
  });

  app.use("/api/*", createIosReleaseGate());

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
      afterUserCreated: (user) =>
        recordRegistrationConsents(database, user.id, consents, user.createdAtMs).catch(() => undefined),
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
    await auth.handler(
      authRequestFrom(
        context.req.raw,
        "/api/auth/send-verification-email",
        {
          email: validation.email,
          callbackURL: normalizeReturnTo(validation.returnTo),
        },
      ),
    );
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
    if (!isTrustedRequestSource(context.req.raw, developmentOrigin)) {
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
    if (isAuthUpstreamOutage(upstream)) {
      return context.json(errorBody("SIGN_IN_UNAVAILABLE", SIGN_IN_UNAVAILABLE_MESSAGE), 503, NO_STORE_HEADERS);
    }
    const retryAfter = upstreamRetryAfter(upstream);
    if (retryAfter !== null) {
      return context.json(errorBody("SIGN_IN_RATE_LIMITED", SIGN_IN_RATE_LIMITED_MESSAGE), 429, { ...NO_STORE_HEADERS, "retry-after": retryAfter });
    }
    if (!upstream.ok) {
      return context.json(
        errorBody(
          "SIGN_IN_REJECTED",
          "メールアドレス、パスワード、または確認状態を確認してください。",
        ),
        upstream.status === 403 ? 403 : 401,
      );
    }
    const parsed = parseSignInUpstream(await upstream.json());
    if (parsed.kind === "invalid") {
      return context.json(errorBody("SIGN_IN_UNAVAILABLE", SIGN_IN_UNAVAILABLE_MESSAGE), 503, NO_STORE_HEADERS);
    }
    if (parsed.kind === "two_factor_required") {
      if (isNativeClientRequest(context.req.raw)) {
        return context.json(
          errorBody("NATIVE_TWO_FACTOR_UNAVAILABLE", "2段階認証を設定したアカウントは、今はWebからログインしてください。"),
          403,
          NO_STORE_HEADERS,
        );
      }
      if ((await readAccountAccessByEmail(context.env.DB, validated.email)) === "unavailable") {
        return context.json(
          errorBody("ACCOUNT_UNAVAILABLE", "このアカウントではログインできません。"),
          403,
        );
      }
      const response: TwoFactorRequiredResponse = { status: "two_factor_required" };
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: copySetCookie(upstream, new Headers({ "content-type": "application/json", ...NO_STORE_HEADERS })),
      });
    }
    const signedIn = parsed.signedIn;
    if ((await readAccountAccess(context.env.DB, signedIn.userId)) === "unavailable") {
      await deleteUserSessions(context.env.DB, signedIn.userId);
      return context.json(
        errorBody("ACCOUNT_UNAVAILABLE", "このアカウントではログインできません。"),
        403,
      );
    }
    if (isNativeClientRequest(context.req.raw)) {
      const sessionToken = upstream.headers.get(NATIVE_SESSION_TOKEN_HEADER);
      if (sessionToken === null || issuedBearerSession(sessionToken) !== signedIn.token) {
        await deleteSessionByToken(context.env.DB, signedIn.userId, signedIn.token);
        return context.json(errorBody("SIGN_IN_REJECTED", "ログインできませんでした。"), 503, NO_STORE_HEADERS);
      }
      return new Response(JSON.stringify(signedIn.response), {
        status: 200,
        headers: { "content-type": "application/json", ...NO_STORE_HEADERS, [NATIVE_SESSION_TOKEN_HEADER]: sessionToken },
      });
    }
    return new Response(JSON.stringify(signedIn.response), {
      status: 200,
      headers: copySetCookie(upstream, new Headers({ "content-type": "application/json" })),
    });
  });

  app.get("/api/auth/get-session", async (context) => {
    const auth = createAuthRuntime(context.env, options);
    const resolution = await resolveSession(auth, context.req.raw, context.env.DB);
    switch (resolution.kind) {
      case "signed_out":
        return context.json(SIGNED_OUT_RESPONSE, 200, NO_STORE_HEADERS);
      case "inactive":
        return new Response(
          JSON.stringify(errorBody("ACCOUNT_UNAVAILABLE", "このアカウントは利用できません。")),
          { status: 401, headers: await clearSessionCookie(auth, context.req.raw) },
        );
      case "expired":
        return new Response(
          JSON.stringify(errorBody("SESSION_EXPIRED", "Sessionの有効期限が切れました。")),
          { status: 401, headers: await clearSessionCookie(auth, context.req.raw) },
        );
      case "deletion_pending":
        return context.json(errorBody(ACCOUNT_DELETION_PENDING_CODE, ACCOUNT_DELETION_PENDING_MESSAGE), 403, NO_STORE_HEADERS);
      case "active":
        break;
    }
    const { authenticated } = resolution;
    if (!(await userHasCurrentTermsPrivacyConsent(context.env.DB, authenticated.session.userId))) {
      return context.json(errorBody(CONSENT_REQUIRED_CODE, CONSENT_REQUIRED_MESSAGE), 403, NO_STORE_HEADERS);
    }
    return context.json(authenticated.response, 200, NO_STORE_HEADERS);
  });

  app.post("/api/auth/session/activity", async (context) => {
    const developmentOrigin =
      context.env.APP_ENV === "development"
        ? context.env.AUTH_TRUSTED_ORIGIN
        : undefined;
    if (!isTrustedRequestSource(context.req.raw, developmentOrigin)) {
      return context.json(errorBody("UNTRUSTED_ORIGIN", "この送信元は利用できません。"), 403);
    }
    try {
      await readBoundedJson(context.req.raw);
    } catch {
      return context.json(errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const auth = createAuthRuntime(context.env, options);
    const resolution = await resolveSession(auth, context.req.raw, context.env.DB);
    if (resolution.kind !== "active") {
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    const { session } = resolution.authenticated;
    const now = systemClock.epochMs();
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
        session.id,
        session.userId,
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
    const reauthentication = validateReauthenticationInput(input);
    if (!reauthentication) {
      return context.json(errorBody("REAUTHENTICATION_FAILED", "パスワードを確認してください。"), 403);
    }
    const auth = createAuthRuntime(context.env, options);
    const resolution = await resolveSession(auth, context.req.raw, context.env.DB);
    if (resolution.kind !== "active") {
      return context.json(errorBody("AUTHENTICATED_SESSION_REQUIRED", "ログインが必要です。"), 401);
    }
    const verification = await verifyPassword(context.req.raw, context.env, reauthentication.password);
    if (verification === "unavailable") {
      return context.json(errorBody("REAUTHENTICATION_UNAVAILABLE", REAUTHENTICATION_UNAVAILABLE_MESSAGE), 503, NO_STORE_HEADERS);
    }
    if (verification === "wrong") {
      return context.json(errorBody("REAUTHENTICATION_FAILED", "パスワードを確認してください。"), 403);
    }
    await deleteUserSessions(context.env.DB, resolution.authenticated.session.userId);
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
    if (!isTrustedRequestSource(context.req.raw, developmentOrigin)) {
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
    if (isNativeClientRequest(context.req.raw)) return context.json(SIGNED_OUT_RESPONSE, 200, NO_STORE_HEADERS);
    return new Response(JSON.stringify(SIGNED_OUT_RESPONSE), {
      status: 200,
      headers: copySetCookie(upstream, new Headers({ "content-type": "application/json" })),
    });
  });

  const getVerifiedSession = createVerifiedSessionResolver((bindings) => createAuthRuntime(bindings, options));

  const serviceBoundary = {
    getVerifiedSession,
    isTrustedOrigin: (request: Request, bindings: CloudflareBindings) =>
      isTrustedRequestSource(
        request,
        bindings.APP_ENV === "development" ? bindings.AUTH_TRUSTED_ORIGIN : undefined,
      ),
    readJson: readBoundedJson,
    readBody: (request: Request) => readBoundedBody(request, MAX_AUTH_BODY_BYTES),
  };
  const authorizeFeedbackAccess = authorizeAiOrganizationAccess("FEEDBACK_STATE_UNAVAILABLE");
  app.route("/api/v1", createConsentRouter({
    ...serviceBoundary,
    qualityImprovement: createQualityImprovementConsentHooks(authorizeFeedbackAccess),
    endUserSessions: async (request, bindings, userId) => {
      await deleteUserSessions(bindings.DB, userId);
      return clearSessionCookie(createAuthRuntime(bindings, options), request);
    },
  }));
  app.route("/api/v1", createAccountDeletionRouter({
    getAccountSession: createAccountSessionResolver((bindings) => createAuthRuntime(bindings, options)),
    isTrustedOrigin: serviceBoundary.isTrustedOrigin,
    endUserSessions: (request, bindings) => clearSessionCookie(createAuthRuntime(bindings, options), request),
  }));
  app.route("/api/v1", createClientErrorsRouter({ ...services.clientErrors, ...serviceBoundary }));
  app.use("/api/v1/*", createConsentGate(getVerifiedSession));
  app.route("/api/v1", createTenancyRouter({ getVerifiedSession, acceptedFeatures }));
  app.route("/api/v1", createTextDocumentsRouter({
    ...serviceBoundary,
    readBody: (request) => readBoundedBody(request, TEXT_HTTP_MAX_BYTES),
  }));
  app.route("/api/v1", createRetentionRouter(serviceBoundary));
  app.route("/api/v1", createAiKeysRouter({ ...services.aiKeys, ...serviceBoundary, verifyPassword }));
  app.route("/api/v1", createCostLinesRouter(serviceBoundary));
  app.route("/api/v1", createMembershipRouter(serviceBoundary));
  app.route("/api/v1", createManagementReadRouter(serviceBoundary));
  app.route("/api/v1", createUsageRouter({ ...serviceBoundary, costStoppedReservations: acceptedFeatures.costStoppedReservations }));
  app.route("/api/v1", createExportRouter(serviceBoundary));
  app.route("/api/v1", createOpsRouter(serviceBoundary));
  app.route("/api/v1", createChatRunTrialRouter(serviceBoundary));
  app.route("/api/v1", createPreferencesRouter(serviceBoundary));
  app.route("/api/v1", createOrganizationApplicationsRouter(serviceBoundary));
  app.route("/api/v1", createFeedbackRouter({
    ...serviceBoundary,
    authorizeOrganizationAccess: authorizeFeedbackAccess,
  }));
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
    readJson: (request) => readBoundedJson(request, AI_RUN_REQUEST_MAX_BYTES),
    ...(services.aiDispatch === undefined ? {} : { onAccepted: dispatchAccepted(services.aiDispatch) }),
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
    authorizeOrganizationAccess: authorizeAiOrganizationAccess("AI_HISTORY_STATE_UNAVAILABLE"),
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
        nowEpochMs: systemClock.epochMs(),
      });
      return access.ok;
    },
  }));

  app.route("/api/v1/ai-runs", createAiRunCancelRouter({
    repository: (bindings) => createDurableAiRunReadRepository({ database: bindings.DB }),
    cancellation: (bindings) => createDurableRunCancellation(bindings.DB),
    getVerifiedSession,
    isTrustedOrigin: serviceBoundary.isTrustedOrigin,
    authorizeOrganizationAccess: authorizeAiOrganizationAccess("AI_CANCEL_STATE_UNAVAILABLE"),
  }));

  app.route("/api/v1/ai-runs", createAiRunHistoryEntryRouter({
    repository: (bindings) => createDurableAiRunHistoryEntryRepository({ database: bindings.DB }),
    getVerifiedSession,
    isTrustedOrigin: serviceBoundary.isTrustedOrigin,
    authorizeOrganizationAccess: authorizeAiOrganizationAccess("AI_HISTORY_ENTRY_STATE_UNAVAILABLE"),
  }));

  registerTwoFactorRoutes(app, options);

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

const sendToResend: typeof fetch = (input, init) => fetch(input, init);

export interface WorkerMailDelivery {
  readonly auth: AuthRuntimeOptions;
  readonly invitations?: AppServiceOptions["invitations"];
}

const resendVerification: AuthRuntimeOptions = {
  sendVerificationEmail: createResendVerificationEmailSender(sendToResend),
  verificationEmailChannel: "email",
};

const resendInvitations: AppServiceOptions["invitations"] = {
  deliverInvitation: createResendInvitationEmailSender(sendToResend),
};

const RESEND_MAIL = {
  none: { auth: {} },
  verification: { auth: resendVerification },
  invitations: { auth: {}, invitations: resendInvitations },
  both: { auth: resendVerification, invitations: resendInvitations },
} as const satisfies Record<string, WorkerMailDelivery>;

function resendMailKind(env: CloudflareBindings): keyof typeof RESEND_MAIL {
  const verification = isResendConfigured(env);
  const invitations = isResendInvitationConfigured(env);
  if (verification) return invitations ? "both" : "verification";
  return invitations ? "invitations" : "none";
}

function workerAiServices(config: AiWorkerConfig): AppServiceOptions {
  if (config.kind !== "configured") return {};
  const runtime = buildAiWorkerRuntime(config);
  return {
    featureManifest: runtime.featureManifest,
    aiAcceptance: runtime.acceptance,
    aiDispatch: (bindings) => runtime.dispatch(bindings, WORKER_AI_DISPATCH_BATCHES.afterAcceptance),
  };
}

export function createWorker<MailKind extends string>(
  mailDeliveries: Readonly<Record<MailKind, WorkerMailDelivery>>,
  mailKind: (env: CloudflareBindings) => MailKind,
  services: Pick<AppServiceOptions, "aiKeys"> = {},
): ExportedHandler<CloudflareBindings> {
  const apps = new Map<string, ReturnType<typeof createApp>>();
  const workerApp = (env: CloudflareBindings) => {
    const kind = mailKind(env);
    const ai = parseAiWorkerConfig(env);
    const key = JSON.stringify([kind, ai.kind === "configured" ? ai.key : ai.kind]);
    const cached = apps.get(key);
    if (cached !== undefined) return cached;
    warnInvalidAiWorkerConfig(ai);
    const mail = mailDeliveries[kind];
    const created = createApp(mail.auth, {
      ...services,
      ...(mail.invitations === undefined ? {} : { invitations: mail.invitations }),
      ...workerAiServices(ai),
    });
    apps.set(key, created);
    return created;
  };
  return {
    fetch: (request, env, context) => workerApp(env).fetch(request, env, context),
    scheduled: (controller, env, context) => startScheduledRun(controller, env, context),
  };
}

export default createWorker(RESEND_MAIL, resendMailKind);

export { ChatRunTrial } from "./transport/chat-run/trial.js";
export { createAuthRuntime } from "./auth.js";
export type {
  AuthRuntimeOptions,
  VerificationEmailChannel,
  VerificationEmailDelivery,
  VerificationEmailSender,
} from "./auth.js";
export { createResendVerificationEmailSender } from "./resend-email.js";
export { readBoundedJson } from "./auth-http.js";
