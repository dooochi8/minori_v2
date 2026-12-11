import { Hono, type Context } from "hono";

import { readOpsOverview, type OperatorSession } from "../../domain/ops/overview-service.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface OpsRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<OperatorSession | null>;
  readonly isTrustedOrigin?: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

function notFound(context: Context<AppEnvironment>): Response {
  return context.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, 404, NO_STORE);
}

function unavailable(context: Context<AppEnvironment>): Response {
  return context.json({ code: "OPS_UNAVAILABLE", message: "運営画面の情報を現在取得できません。" }, 503, NO_STORE);
}

export function createOpsRouter(options: OpsRouterOptions) {
  const router = new Hono<AppEnvironment>();
  router.get("/ops/overview", async (context) => {
    try {
      if (context.req.header("origin") && options.isTrustedOrigin &&
        !options.isTrustedOrigin(context.req.raw, context.env)) return notFound(context);
      if (new URL(context.req.url).search !== "") return notFound(context);
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (session === null) return notFound(context);
      const result = await readOpsOverview(context.env.DB, session, options.now?.() ?? Date.now());
      if (result.ok) return context.json(result.overview, 200, NO_STORE);
      return result.reason === "not_operator" ? notFound(context) : unavailable(context);
    } catch {
      return unavailable(context);
    }
  });
  return router;
}
