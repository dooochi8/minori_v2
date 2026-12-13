import { validateOrganizationApplicationRejection } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  approveOrganizationApplication,
  listOpsOrganizationApplications,
  rejectOrganizationApplication,
  type DecideOrganizationApplicationResult,
} from "../../domain/organization-applications/service.js";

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
  readonly readJson?: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

function notFound(context: Context<AppEnvironment>): Response {
  return context.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, 404, NO_STORE);
}

function unavailable(context: Context<AppEnvironment>): Response {
  return context.json({ code: "OPS_UNAVAILABLE", message: "運営画面の情報を現在取得できません。" }, 503, NO_STORE);
}

function decisionResponse(context: Context<AppEnvironment>, result: DecideOrganizationApplicationResult): Response {
  if (result.kind === "decided") return context.json(result.application, 200, NO_STORE);
  if (result.kind === "not_found") {
    return context.json({ code: "ORGANIZATION_APPLICATION_NOT_FOUND", message: "申請が見つかりません。" }, 404, NO_STORE);
  }
  if (result.kind === "already_decided") {
    return context.json({ code: "ORGANIZATION_APPLICATION_DECIDED", message: "この申請はすでに承認または却下されています。" }, 409, NO_STORE);
  }
  return context.json({
    code: "ORGANIZATION_APPLICATION_APPLICANT_UNAVAILABLE",
    message: "申請者のアカウントが停止・削除されているか、メールが未確認のため承認できません。",
  }, 409, NO_STORE);
}

async function confirmedWritingOperator(
  context: Context<AppEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  if (options.isTrustedOrigin === undefined || !options.isTrustedOrigin(context.req.raw, context.env)) return null;
  return confirmedOperator(context, options, nowEpochMs);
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

  router.get("/ops/organization-applications", async (context) => {
    const nowEpochMs = options.now?.() ?? Date.now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      return context.json(await listOpsOrganizationApplications(context.env.DB), 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  router.post("/ops/organization-applications/:applicationId/approve", async (context) => {
    const nowEpochMs = options.now?.() ?? Date.now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      return decisionResponse(context, await approveOrganizationApplication(
        context.env.DB, operator.userId, context.req.param("applicationId"), nowEpochMs,
      ));
    } catch {
      return unavailable(context);
    }
  });

  router.post("/ops/organization-applications/:applicationId/reject", async (context) => {
    const nowEpochMs = options.now?.() ?? Date.now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null || options.readJson === undefined) return notFound(context);
    let body: unknown;
    try {
      body = await options.readJson(context.req.raw);
    } catch {
      body = null;
    }
    const validation = validateOrganizationApplicationRejection(body);
    if (!validation.ok) {
      return context.json({ code: "INVALID_REJECTION_REASON", message: "却下の理由を500文字以内で入力してください。" }, 400, NO_STORE);
    }
    try {
      return decisionResponse(context, await rejectOrganizationApplication(
        context.env.DB, operator.userId, context.req.param("applicationId"), validation.value.reason, nowEpochMs,
      ));
    } catch {
      return unavailable(context);
    }
  });

  return router;
}
