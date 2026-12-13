import { CONSENT_REQUIRED_CODE } from "@minori/contracts";
import { createMiddleware } from "hono/factory";

import { userHasCurrentTermsPrivacyConsent } from "../../domain/consent/records.js";
import { SessionUnavailableError, type VerifiedSessionResolver } from "../../session-state.js";

export const CONSENT_REQUIRED_MESSAGE = "利用規約とプライバシーポリシーへの同意が必要です。";

const NO_STORE = { "cache-control": "no-store" } as const;

export function createConsentGate(getVerifiedSession: VerifiedSessionResolver) {
  return createMiddleware<{ Bindings: CloudflareBindings }>(async (context, next) => {
    try {
      const session = await getVerifiedSession(context.req.raw, context.env);
      if (session !== null && !(await userHasCurrentTermsPrivacyConsent(context.env.DB, session.userId))) {
        return context.json({ code: CONSENT_REQUIRED_CODE, message: CONSENT_REQUIRED_MESSAGE }, 403, NO_STORE);
      }
    } catch (error) {
      if (error instanceof SessionUnavailableError) throw error;
      return context.json(
        { code: "CONSENT_UNAVAILABLE", message: "同意の記録を現在利用できません。" },
        503,
        NO_STORE,
      );
    }
    await next();
  });
}
