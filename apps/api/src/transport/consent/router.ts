import { CONSENT_REQUIRED_CODE, isConsentIdentifier, validateConsentInput, type ConsentListResponse } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  createConsent,
  listConsents,
  userHasCurrentTermsPrivacyConsent,
  withdrawConsent,
} from "../../domain/consent/records.js";
import { supportGrantWithdrawalEffects } from "../../domain/support-access/grants.js";
import type { VerifiedSession, VerifiedSessionResolver } from "../../session-state.js";
import type { QualityImprovementConsentHooks } from "../feedback/consent-hooks.js";
import { hasIdempotencyKeyShape } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";
import { CONSENT_REQUIRED_MESSAGE } from "./gate.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface ConsentRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly endUserSessions: (
    request: Request,
    bindings: CloudflareBindings,
    userId: string,
  ) => Promise<Headers>;
  readonly qualityImprovement: QualityImprovementConsentHooks;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

const ERRORS = {
  INVALID_REQUEST: [400, "INVALID_REQUEST", "入力内容を確認してください。"],
  INVALID_IDEMPOTENCY_KEY: [400, "INVALID_REQUEST", "Idempotency-Key を確認してください。"],
  INVALID_CONSENT: [400, "INVALID_CONSENT", "入力内容を確認してください。"],
  UNSUPPORTED_CONSENT: [400, "INVALID_CONSENT", "この同意は現在記録できません。"],
  VERIFIED_SESSION_REQUIRED: [401, "VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"],
  UNTRUSTED_ORIGIN: [403, "UNTRUSTED_ORIGIN", "この送信元からは同意を変更できません。"],
  UNTRUSTED_READ_ORIGIN: [403, "UNTRUSTED_ORIGIN", "この送信元からは取得できません。"],
  CONSENT_REQUIRED: [403, CONSENT_REQUIRED_CODE, CONSENT_REQUIRED_MESSAGE],
  CONSENT_NOT_FOUND: [404, "CONSENT_NOT_FOUND", "同意の記録が見つかりません。"],
  RUN_NOT_FOUND: [404, "RUN_NOT_FOUND", "AI結果が見つかりません。"],
  CONSENT_VERSION_OUTDATED: [409, "CONSENT_VERSION_OUTDATED", "文書の版が新しくなりました。画面を再読み込みしてから同意してください。"],
  FEEDBACK_SNAPSHOT_UNAVAILABLE: [409, "FEEDBACK_SNAPSHOT_UNAVAILABLE", "この結果の本文は提供できません。"],
  CONSENT_UNAVAILABLE: [503, "CONSENT_UNAVAILABLE", "同意の記録を現在利用できません。"],
} as const satisfies Record<string, readonly [400 | 401 | 403 | 404 | 409 | 503, string, string]>;

function errorResponse(context: Context<AppEnvironment>, error: keyof typeof ERRORS): Response {
  const [status, code, message] = ERRORS[error];
  return context.json({ code, message }, status, NO_STORE);
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: ConsentRouterOptions,
): Promise<VerifiedSession | Response> {
  const session = await options.getVerifiedSession(context.req.raw, context.env);
  return session ?? errorResponse(context, "VERIFIED_SESSION_REQUIRED");
}

function rejectUntrustedMutation(
  context: Context<AppEnvironment>,
  options: ConsentRouterOptions,
): Response | null {
  if (!options.isTrustedOrigin(context.req.raw, context.env)) return errorResponse(context, "UNTRUSTED_ORIGIN");
  if (!hasIdempotencyKeyShape(context.req.header("Idempotency-Key"))) return errorResponse(context, "INVALID_IDEMPOTENCY_KEY");
  return null;
}

export function createConsentRouter(options: ConsentRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? (() => systemClock.epochMs());

  router.get("/consents", async (context) => {
    try {
      if (context.req.header("origin") !== undefined && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, "UNTRUSTED_READ_ORIGIN");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      const body: ConsentListResponse = { consents: await listConsents(context.env.DB, session.userId) };
      return context.json(body, 200, NO_STORE);
    } catch {
      return errorResponse(context, "CONSENT_UNAVAILABLE");
    }
  });

  router.post("/consents", async (context) => {
    try {
      const rejected = rejectUntrustedMutation(context, options);
      if (rejected !== null) return rejected;
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      let input: unknown;
      try {
        input = await options.readJson(context.req.raw);
      } catch {
        return errorResponse(context, "INVALID_REQUEST");
      }
      const validation = validateConsentInput(input);
      if (!validation.ok) {
        if (validation.reason === "stale_version") return errorResponse(context, "CONSENT_VERSION_OUTDATED");
        return errorResponse(context, validation.reason === "unsupported_purpose" ? "UNSUPPORTED_CONSENT" : "INVALID_CONSENT");
      }
      const nowMs = now();
      if (validation.value.purpose !== "terms_privacy" && !(await userHasCurrentTermsPrivacyConsent(context.env.DB, session.userId))) {
        return errorResponse(context, "CONSENT_REQUIRED");
      }
      if (validation.value.purpose === "quality_improvement") {
        const target = await options.qualityImprovement.checkTarget({
          request: context.req.raw, bindings: context.env, session, runId: validation.value.resource_scope, nowMs,
        });
        if (target === "not_found") return errorResponse(context, "RUN_NOT_FOUND");
        if (target === "not_providable") return errorResponse(context, "FEEDBACK_SNAPSHOT_UNAVAILABLE");
      }
      const record = await createConsent(context.env.DB, session.userId, validation.value, nowMs);
      return context.json(record, 201, NO_STORE);
    } catch {
      return errorResponse(context, "CONSENT_UNAVAILABLE");
    }
  });

  router.post("/consents/:consentId/withdraw", async (context) => {
    try {
      const rejected = rejectUntrustedMutation(context, options);
      if (rejected !== null) return rejected;
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      const consentId = context.req.param("consentId");
      if (!isConsentIdentifier(consentId)) return errorResponse(context, "CONSENT_NOT_FOUND");
      const nowMs = now();
      const result = await withdrawConsent(context.env.DB, session.userId, consentId, nowMs, [
        ...options.qualityImprovement.withdrawalEffects(context.env.DB, session.userId, consentId, nowMs),
        ...supportGrantWithdrawalEffects(context.env.DB, session.userId, consentId, nowMs),
      ]);
      if (result.kind === "not_found") return errorResponse(context, "CONSENT_NOT_FOUND");
      if (result.record.purpose !== "terms_privacy" || (await userHasCurrentTermsPrivacyConsent(context.env.DB, session.userId))) {
        return context.json(result.record, 200, NO_STORE);
      }
      const headers = await options.endUserSessions(context.req.raw, context.env, session.userId);
      for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify(result.record), { status: 200, headers });
    } catch {
      return errorResponse(context, "CONSENT_UNAVAILABLE");
    }
  });

  return router;
}
