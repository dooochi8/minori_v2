import { Hono } from "hono";

import {
  listUserOrganizations,
  type VerifiedTenantSession,
} from "../../domain/tenancy/organization-service.js";
import type { FeatureKeyProviders } from "../../domain/ai-keys/attention.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface TenancyRouterOptions {
  /**
   * Resolve the Better Auth session at the parent app boundary. The router
   * still rechecks this projection against D1 before returning memberships.
   */
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<VerifiedTenantSession | null>;
  /**
   * Optional same-origin policy supplied by the parent app. The only route in
   * this router is a read-only GET, so CSRF protection is not required by
   * itself; a parent may still enforce its shared Origin policy here.
   */
  readonly isTrustedOrigin?: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  readonly featureKeyProviders: FeatureKeyProviders;
  readonly now?: () => number;
}

function errorBody(code: string, message: string) {
  return { code, message };
}

export function createTenancyRouter(options: TenancyRouterOptions) {
  const router = new Hono<AppEnvironment>();

  router.get("/organizations", async (context) => {
    if (
      options.isTrustedOrigin &&
      !options.isTrustedOrigin(context.req.raw, context.env)
    ) {
      return context.json(
        errorBody("UNTRUSTED_ORIGIN", "この送信元からは園情報を取得できません。"),
        403,
      );
    }

    let verifiedSession: VerifiedTenantSession | null;
    try {
      verifiedSession = await options.getVerifiedSession(
        context.req.raw,
        context.env,
      );
    } catch {
      return context.json(
        errorBody("TENANCY_UNAVAILABLE", "園情報を現在利用できません。"),
        503,
      );
    }
    if (verifiedSession === null) {
      return context.json(
        errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
        401,
      );
    }

    try {
      const listed = await listUserOrganizations(
        context.env.DB,
        verifiedSession,
        options.featureKeyProviders,
        options.now?.() ?? systemClock.epochMs(),
      );
      if (!listed.ok) {
        return context.json(
          errorBody(
            listed.reason === "session_invalid"
              ? "VERIFIED_SESSION_REQUIRED"
              : "TENANCY_UNAVAILABLE",
            listed.reason === "session_invalid"
              ? "メール確認済みのログインが必要です。"
              : "園情報を現在利用できません。",
          ),
          listed.reason === "session_invalid" ? 401 : 503,
        );
      }
      return context.json(
        { userId: listed.userId, organizations: listed.organizations },
        200,
        { "cache-control": "no-store", pragma: "no-cache" },
      );
    } catch {
      return context.json(
        errorBody("TENANCY_UNAVAILABLE", "園情報を現在利用できません。"),
        503,
      );
    }
  });

  return router;
}

export default createTenancyRouter;
