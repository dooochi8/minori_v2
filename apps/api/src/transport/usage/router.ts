import { isUsageIdentifier } from "@minori/contracts";
import { Hono } from "hono";

import { readOrganizationUsage } from "../../domain/usage/read-service.js";
import type { CostStoppedReservations } from "../../domain/usage/cost-lines.js";
import type { ManagementReadRouterOptions } from "../tenancy/management-router.js";
import { systemClock } from "../../platform/clock.js";

export interface UsageRouterOptions extends ManagementReadRouterOptions {
  readonly costStoppedReservations: CostStoppedReservations;
}

export function createUsageRouter(options: UsageRouterOptions) {
  const router = new Hono<{ Bindings: CloudflareBindings }>();
  router.get("/organizations/:organizationId/usage", async (context) => {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    const unavailable = () => context.json({
      code: "USAGE_UNAVAILABLE", message: "利用状況を現在取得できません。",
    }, 503);
    try {
      if (context.req.header("origin") && options.isTrustedOrigin &&
        !options.isTrustedOrigin(context.req.raw, context.env)) {
        return context.json({ code: "UNTRUSTED_ORIGIN", message: "この送信元からは取得できません。" }, 403);
      }
      const organizationId = context.req.param("organizationId");
      // This first slice supports only the current JST month, never silently ignores a period filter.
      if (!isUsageIdentifier(organizationId) || new URL(context.req.url).search !== "") {
        return context.json({ code: "INVALID_REQUEST", message: "園と入力内容を確認してください。" }, 400);
      }
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !isUsageIdentifier(session.sessionId) || !isUsageIdentifier(session.userId)) {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: "メール確認済みのログインが必要です。" }, 401);
      }
      const result = await readOrganizationUsage(context.env.DB, session, organizationId, options.costStoppedReservations, options.now?.() ?? systemClock.epochMs());
      if (result.ok) return context.json(result.usage);
      if (result.reason === "session_invalid") {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: "再度ログインしてください。" }, 401);
      }
      if (result.reason === "state_invalid") return unavailable();
      return context.json({ code: "USAGE_FORBIDDEN", message: "この園の利用状況を表示する権限がありません。" }, 403);
    } catch {
      return unavailable();
    }
  });
  return router;
}
