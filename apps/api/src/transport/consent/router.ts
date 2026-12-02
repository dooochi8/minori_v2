import { validateTermsPrivacyConsentInput, type ConsentListResponse } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  createTermsPrivacyConsent,
  hasCurrentTermsPrivacyConsent,
  listConsents,
  withdrawConsent,
} from "../../domain/consent/records.js";

type AppEnvironment = { Bindings: CloudflareBindings };

interface ConsentSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface ConsentRouterOptions {
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<ConsentSession | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly endUserSessions: (
    request: Request,
    bindings: CloudflareBindings,
    userId: string,
  ) => Promise<Headers>;
  readonly now?: () => number;
}

const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/u;
const CONSENT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/u;
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

type ErrorStatus = 400 | 401 | 403 | 404 | 503;

function errorResponse(
  context: Context<AppEnvironment>,
  status: ErrorStatus,
  code: string,
  message: string,
): Response {
  return context.json({ code, message }, status, NO_STORE);
}

function unavailable(context: Context<AppEnvironment>): Response {
  return errorResponse(context, 503, "CONSENT_UNAVAILABLE", "同意の記録を現在利用できません。");
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: ConsentRouterOptions,
): Promise<ConsentSession | Response> {
  const session = await options.getVerifiedSession(context.req.raw, context.env);
  if (session === null) {
    return errorResponse(context, 401, "VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。");
  }
  return session;
}

function rejectUntrustedMutation(
  context: Context<AppEnvironment>,
  options: ConsentRouterOptions,
): Response | null {
  if (!options.isTrustedOrigin(context.req.raw, context.env)) {
    return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは同意を変更できません。");
  }
  if (!IDEMPOTENCY_KEY_PATTERN.test(context.req.header("Idempotency-Key") ?? "")) {
    return errorResponse(context, 400, "INVALID_REQUEST", "Idempotency-Key を確認してください。");
  }
  return null;
}

export function createConsentRouter(options: ConsentRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = () => options.now?.() ?? Date.now();

  router.get("/consents", async (context) => {
    try {
      if (context.req.header("origin") !== undefined && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは取得できません。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      const body: ConsentListResponse = { consents: await listConsents(context.env.DB, session.userId) };
      return context.json(body, 200, NO_STORE);
    } catch {
      return unavailable(context);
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
        return errorResponse(context, 400, "INVALID_REQUEST", "入力内容を確認してください。");
      }
      const validation = validateTermsPrivacyConsentInput(input);
      if (!validation.ok) {
        const message = validation.reason === "stale_version"
          ? "最新の版に同意してください。画面を再読み込みしてください。"
          : validation.reason === "unsupported_purpose"
            ? "この同意は現在記録できません。"
            : "入力内容を確認してください。";
        return errorResponse(context, 400, "INVALID_CONSENT", message);
      }
      const record = await createTermsPrivacyConsent(context.env.DB, session.userId, validation.value, now());
      return context.json(record, 201, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  router.post("/consents/:consentId/withdraw", async (context) => {
    try {
      const rejected = rejectUntrustedMutation(context, options);
      if (rejected !== null) return rejected;
      const consentId = context.req.param("consentId");
      if (!CONSENT_ID_PATTERN.test(consentId)) {
        return errorResponse(context, 404, "CONSENT_NOT_FOUND", "同意の記録が見つかりません。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      const result = await withdrawConsent(context.env.DB, session.userId, consentId, now());
      if (result.kind === "not_found") {
        return errorResponse(context, 404, "CONSENT_NOT_FOUND", "同意の記録が見つかりません。");
      }
      if (await hasCurrentTermsPrivacyConsent(context.env.DB, session.userId)) {
        return context.json(result.record, 200, NO_STORE);
      }
      const headers = await options.endUserSessions(context.req.raw, context.env, session.userId);
      for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
      headers.set("content-type", "application/json");
      return new Response(JSON.stringify(result.record), { status: 200, headers });
    } catch {
      return unavailable(context);
    }
  });

  return router;
}
