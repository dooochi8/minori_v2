import {
  isCore6FeatureId,
  OPS_CHANGE_REASON_MESSAGE,
  OPS_QUOTA_GRANT_INPUT_MESSAGE,
  REJECTION_REASON_MESSAGE,
  validateOpsChangeReason,
  validateOpsQuotaGrantInput,
  validateRejectionReason,
  type OpsFeatureSuspensionChange,
  type ReasonBodyValidation,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  approveOrganizationApplication,
  listOpsOrganizationApplications,
  rejectOrganizationApplication,
  type DecideOrganizationApplicationResult,
} from "../../domain/organization-applications/service.js";
import { changeFeatureSuspension } from "../../domain/ops/feature-suspensions.js";
import { createQuotaGrant, revokeQuotaGrant } from "../../domain/ops/quota-grants.js";
import {
  buildOpsOverview,
  isCurrentOperator,
  recordOverviewView,
  type OperatorSession,
} from "../../domain/ops/overview-service.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface OpsRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<OperatorSession | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
}

const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

type Undecided = Exclude<DecideOrganizationApplicationResult, { kind: "decided" }>["kind"];

const UNDECIDED_RESPONSES: Readonly<Record<Undecided, Readonly<{ status: 404 | 409; code: string; message: string }>>> = {
  not_found: { status: 404, code: "ORGANIZATION_APPLICATION_NOT_FOUND", message: "申請が見つかりません。" },
  already_decided: { status: 409, code: "ORGANIZATION_APPLICATION_DECIDED", message: "この申請はすでに承認または却下されています。" },
  applicant_unavailable: {
    status: 409,
    code: "ORGANIZATION_APPLICATION_APPLICANT_UNAVAILABLE",
    message: "申請者のアカウントが停止・削除されているか、メールが未確認のため承認できません。",
  },
  own_application: {
    status: 409,
    code: "ORGANIZATION_APPLICATION_OWN",
    message: "自分の申請は承認・却下できません。ほかの運営者が対応してください。",
  },
};

function notFound(context: Context<AppEnvironment>): Response {
  return context.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, 404, NO_STORE);
}

function unavailable(context: Context<AppEnvironment>): Response {
  return context.json({ code: "OPS_UNAVAILABLE", message: "運営画面の情報を現在取得できません。" }, 503, NO_STORE);
}

const CHANGE_REFUSALS = {
  feature_not_found: { status: 404, code: "FEATURE_NOT_FOUND", message: "AI App が見つかりません。" },
  organization_not_found: { status: 404, code: "ORGANIZATION_NOT_FOUND", message: "園が見つかりません。" },
  invalid_reason: { status: 400, code: "INVALID_OPS_CHANGE_REASON", message: OPS_CHANGE_REASON_MESSAGE },
  suspend_unchanged: { status: 409, code: "FEATURE_SUSPENSION_UNCHANGED", message: "この AI App はすでに止まっています。" },
  resume_unchanged: { status: 409, code: "FEATURE_SUSPENSION_UNCHANGED", message: "この AI App はすでに使える状態です。" },
  invalid_quota_grant: { status: 400, code: "INVALID_QUOTA_GRANT", message: OPS_QUOTA_GRANT_INPUT_MESSAGE },
  organization_inactive: {
    status: 409,
    code: "ORGANIZATION_INACTIVE",
    message: "この園は停止中または削除の手続き中のため、一時追加枠を付けられません。",
  },
  too_many_grants: {
    status: 409,
    code: "QUOTA_GRANT_LIMIT_REACHED",
    message: "この園の一時追加枠が多すぎます。期限の近いものを取り消してから追加してください。",
  },
  grant_not_found: { status: 404, code: "QUOTA_GRANT_NOT_FOUND", message: "一時追加枠が見つかりません。" },
  grant_inactive: { status: 409, code: "QUOTA_GRANT_INACTIVE", message: "この一時追加枠は、すでに取り消されたか期限が過ぎています。" },
} as const satisfies Readonly<Record<string, Readonly<{ status: 400 | 404 | 409; code: string; message: string }>>>;

function refusalResponse(context: Context<AppEnvironment>, refusal: keyof typeof CHANGE_REFUSALS): Response {
  const { status, code, message } = CHANGE_REFUSALS[refusal];
  return context.json({ code, message }, status, NO_STORE);
}

function decisionResponse(context: Context<AppEnvironment>, result: DecideOrganizationApplicationResult): Response {
  if (result.kind === "decided") return context.json(result.application, 200, NO_STORE);
  const { status, code, message } = UNDECIDED_RESPONSES[result.kind];
  return context.json({ code, message }, status, NO_STORE);
}

async function confirmedOperator(
  context: Context<AppEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  try {
    if (context.req.header("origin") && !options.isTrustedOrigin(context.req.raw, context.env)) return null;
    if (new URL(context.req.url).search !== "") return null;
    const session = await options.getVerifiedSession(context.req.raw, context.env);
    if (session === null) return null;
    return await isCurrentOperator(context.env.DB, session, nowEpochMs) ? session : null;
  } catch {
    return null;
  }
}

async function confirmedWritingOperator(
  context: Context<AppEnvironment>,
  options: OpsRouterOptions,
  nowEpochMs: number,
): Promise<OperatorSession | null> {
  if (!options.isTrustedOrigin(context.req.raw, context.env)) return null;
  return confirmedOperator(context, options, nowEpochMs);
}

async function readReason(
  options: OpsRouterOptions,
  request: Request,
  validate: (body: unknown) => ReasonBodyValidation,
): Promise<string | null> {
  const body = await options.readJson(request).catch(() => null);
  const validation = validate(body);
  return validation.ok ? validation.value.reason : null;
}

export function createOpsRouter(options: OpsRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? systemClock.epochMs;

  router.get("/ops/overview", async (context) => {
    const nowEpochMs = now();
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
    const nowEpochMs = now();
    const operator = await confirmedOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    try {
      return context.json(await listOpsOrganizationApplications(context.env.DB, operator.userId, nowEpochMs), 200, NO_STORE);
    } catch {
      return unavailable(context);
    }
  });

  const decide = (action: "approve" | "reject") => async (context: Context<AppEnvironment>) => {
    const nowEpochMs = now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    const applicationId = context.req.param("applicationId") ?? "";
    try {
      if (action === "approve") {
        return decisionResponse(context, await approveOrganizationApplication(context.env.DB, operator.userId, applicationId, nowEpochMs));
      }
      const reason = await readReason(options, context.req.raw, validateRejectionReason);
      if (reason === null) {
        return context.json({ code: "INVALID_REJECTION_REASON", message: REJECTION_REASON_MESSAGE }, 400, NO_STORE);
      }
      return decisionResponse(context, await rejectOrganizationApplication(context.env.DB, operator.userId, applicationId, reason, nowEpochMs));
    } catch {
      return unavailable(context);
    }
  };
  router.post("/ops/organization-applications/:applicationId/approve", decide("approve"));
  router.post("/ops/organization-applications/:applicationId/reject", decide("reject"));

  const changeFeature = (change: OpsFeatureSuspensionChange) => async (context: Context<AppEnvironment>) => {
    const nowEpochMs = now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    const organizationId = context.req.param("organizationId") ?? "";
    const featureId = context.req.param("featureId");
    if (!isCore6FeatureId(featureId)) return refusalResponse(context, "feature_not_found");
    try {
      const reason = await readReason(options, context.req.raw, validateOpsChangeReason);
      if (reason === null) return refusalResponse(context, "invalid_reason");
      const result = await changeFeatureSuspension(context.env.DB, {
        operatorUserId: operator.userId, organizationId, featureId, change, reason, nowEpochMs,
      });
      if (result.kind === "changed") return context.json(result.organization, 200, NO_STORE);
      if (result.kind === "not_operator") return notFound(context);
      return refusalResponse(context, result.kind === "unchanged" ? `${change}_unchanged` : result.kind);
    } catch {
      return unavailable(context);
    }
  };
  router.post("/ops/organizations/:organizationId/features/:featureId/suspend", changeFeature("suspend"));
  router.post("/ops/organizations/:organizationId/features/:featureId/resume", changeFeature("resume"));

  router.post("/ops/organizations/:organizationId/features/:featureId/quota-grants", async (context) => {
    const nowEpochMs = now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    const organizationId = context.req.param("organizationId");
    const featureId = context.req.param("featureId");
    if (!isCore6FeatureId(featureId)) return refusalResponse(context, "feature_not_found");
    try {
      const body = await options.readJson(context.req.raw).catch(() => null);
      const input = validateOpsQuotaGrantInput(body, nowEpochMs);
      if (!input.ok) return refusalResponse(context, "invalid_quota_grant");
      const result = await createQuotaGrant(context.env.DB, {
        grantId: crypto.randomUUID(), operatorUserId: operator.userId, organizationId, featureId, nowEpochMs, ...input.value,
      });
      if (result.kind === "changed") return context.json(result.organization, 201, NO_STORE);
      if (result.kind === "not_operator") return notFound(context);
      return refusalResponse(context, result.kind);
    } catch {
      return unavailable(context);
    }
  });

  router.post("/ops/organizations/:organizationId/quota-grants/:grantId/revoke", async (context) => {
    const nowEpochMs = now();
    const operator = await confirmedWritingOperator(context, options, nowEpochMs);
    if (operator === null) return notFound(context);
    const organizationId = context.req.param("organizationId");
    const grantId = context.req.param("grantId");
    try {
      const reason = await readReason(options, context.req.raw, validateOpsChangeReason);
      if (reason === null) return refusalResponse(context, "invalid_reason");
      const result = await revokeQuotaGrant(context.env.DB, { grantId, operatorUserId: operator.userId, organizationId, reason, nowEpochMs });
      if (result.kind === "changed") return context.json(result.organization, 200, NO_STORE);
      if (result.kind === "not_operator") return notFound(context);
      return refusalResponse(context, result.kind);
    } catch {
      return unavailable(context);
    }
  });

  return router;
}
