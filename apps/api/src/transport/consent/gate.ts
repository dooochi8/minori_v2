import { CONSENT_REQUIRED_CODE } from "@minori/contracts";
import { createMiddleware } from "hono/factory";

import { userHasCurrentTermsPrivacyConsent } from "../../domain/consent/records.js";
import type { VerifiedSession, VerifiedSessionResolver } from "../../session-state.js";

export const CONSENT_REQUIRED_MESSAGE = "利用規約とプライバシーポリシーへの同意が必要です。";

export function createConsentGate(getVerifiedSession: VerifiedSessionResolver) {
  return createMiddleware<{ Bindings: CloudflareBindings }>(async (context, next) => {
    let session: VerifiedSession | null;
    try {
      session = await getVerifiedSession(context.req.raw, context.env);
    } catch {
      await next();
      return;
    }
    if (session !== null && !(await userHasCurrentTermsPrivacyConsent(context.env.DB, session.userId))) {
      return context.json(
        { code: CONSENT_REQUIRED_CODE, message: CONSENT_REQUIRED_MESSAGE },
        403,
        { "cache-control": "no-store" },
      );
    }
    await next();
  });
}
