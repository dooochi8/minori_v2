import { Hono, type Context } from "hono";

import {
  buildOpsOverview,
  isCurrentOperator,
  recordOverviewView,
  type OperatorSession,
} from "../../domain/ops/overview-service.js";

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

async function confirmedOperator(
  context: Context<AppEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  try {
    if (context.req.header("origin") && options.isTrustedOrigin &&
      !options.isTrustedOrigin(context.req.raw, context.env)) return null;
    if (new URL(context.req.url).search !== "") return null;
    const session = await options.getVerifiedSession(context.req.raw, context.env);
    if (session === null) return null;
    return await isCurrentOperator(context.env.DB, session, nowEpochMs) ? session : null;
  } catch {
    return null;
  }
}

export function createOpsRouter(options: OpsRouterOptions) {
  const router = new Hono<AppEnvironment>();
  router.get("/ops/overview", async (context) => {
    const nowEpochMs = options.now?.() ?? Date.now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      const overview = await buildOpsOverview(context.env.DB, operator.userId, nowEpochMs);
      const operatorAfterRead = await isCurrentOperator(context.env.DB, operator, nowEpochMs);
      if (!operatorAfterRead) return notFound(context);
      await recordOverviewView(context.env.DB, operator.userId, nowEpochMs);
      return context.json(overview, 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });
  return router;
}
