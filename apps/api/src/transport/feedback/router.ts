import { validateFeedbackInput } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { findOwnedRun, submitFeedback } from "../../domain/feedback/submissions.js";
import type { VerifiedSessionResolver } from "../../session-state.js";
import { hasIdempotencyKeyShape, readBoundedJson } from "../request-body.js";
import type { AiRunHistoryAuthorizationInput } from "../ai-runs/router.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface FeedbackRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly authorizeOrganizationAccess: (input: AiRunHistoryAuthorizationInput) => Promise<boolean>;
  readonly now?: () => number;
}

const MAX_FEEDBACK_BODY_BYTES = 1_024;
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

const ERRORS = {
  INVALID_REQUEST: [400, "入力内容を確認してください。"],
  FEEDBACK_CONSENT_NOT_ALLOWED: [400, "本文の提供は、よくなかったと評価したときだけできます。"],
  VERIFIED_SESSION_REQUIRED: [401, "メール確認済みのログインが必要です。"],
  UNTRUSTED_ORIGIN: [403, "この送信元からは評価できません。"],
  RUN_NOT_FOUND: [404, "AI結果が見つかりません。"],
  FEEDBACK_RUN_NOT_RATEABLE: [409, "完了したAI結果だけを評価できます。"],
  FEEDBACK_SNAPSHOT_UNAVAILABLE: [409, "この結果の本文は提供できません。"],
  FEEDBACK_CONSENT_INVALID: [409, "本文の提供への同意を確認できません。もう一度お試しください。"],
  FEEDBACK_UNAVAILABLE: [503, "評価を現在送れません。"],
} as const satisfies Record<string, readonly [400 | 401 | 403 | 404 | 409 | 503, string]>;

function errorResponse(context: Context<AppEnvironment>, code: keyof typeof ERRORS): Response {
  const [status, message] = ERRORS[code];
  return context.json({ code, message }, status, NO_STORE);
}

export function createFeedbackRouter(options: FeedbackRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? (() => systemClock.epochMs());

  router.post("/feedback", async (context) => {
    try {
      const request = context.req.raw;
      if (!options.isTrustedOrigin(request, context.env)) return errorResponse(context, "UNTRUSTED_ORIGIN");
      if (!hasIdempotencyKeyShape(context.req.header("Idempotency-Key"))) return errorResponse(context, "INVALID_REQUEST");
      const session = await options.getVerifiedSession(request, context.env);
      if (session === null) return errorResponse(context, "VERIFIED_SESSION_REQUIRED");
      let input: unknown;
      try {
        input = await readBoundedJson(request, MAX_FEEDBACK_BODY_BYTES);
      } catch {
        return errorResponse(context, "INVALID_REQUEST");
      }
      const validation = validateFeedbackInput(input);
      if (!validation.ok) {
        return errorResponse(context, validation.reason === "invalid" ? "INVALID_REQUEST" : "FEEDBACK_CONSENT_NOT_ALLOWED");
      }
      const run = await findOwnedRun(context.env.DB, session.userId, validation.value.run_id);
      if (run === null) return errorResponse(context, "RUN_NOT_FOUND");
      const authorized = await options.authorizeOrganizationAccess({
        request,
        bindings: context.env,
        sessionId: session.sessionId,
        userId: session.userId,
        organizationId: run.organizationId,
      });
      if (!authorized) return errorResponse(context, "RUN_NOT_FOUND");
      if (!run.rateable) return errorResponse(context, "FEEDBACK_RUN_NOT_RATEABLE");
      const result = await submitFeedback(context.env.DB, session.userId, run, validation.value, now());
      if (result.kind === "snapshot_unavailable") return errorResponse(context, "FEEDBACK_SNAPSHOT_UNAVAILABLE");
      if (result.kind === "consent_invalid") return errorResponse(context, "FEEDBACK_CONSENT_INVALID");
      return context.json(result.response, 201, NO_STORE);
    } catch {
      return errorResponse(context, "FEEDBACK_UNAVAILABLE");
    }
  });

  return router;
}
