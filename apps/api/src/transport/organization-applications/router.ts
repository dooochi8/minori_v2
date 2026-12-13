import { validateOrganizationApplicationInput, type OrganizationApplicationInputRejection } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  isOrganizationApplicationsAccepting,
  listMyOrganizationApplications,
  submitOrganizationApplication,
} from "../../domain/organization-applications/service.js";
import type { VerifiedSession, VerifiedSessionResolver } from "../../session-state.js";
import { hasIdempotencyKeyShape } from "../request-body.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export interface OrganizationApplicationsRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
}

const PATH = "/organization-applications";
const NO_STORE = { "cache-control": "no-store", pragma: "no-cache" } as const;

const REJECTION_MESSAGES: Readonly<Record<OrganizationApplicationInputRejection, string>> = {
  invalid_shape: "入力内容を確認してください。",
  invalid_organization_name: "園名を256文字以内で入力してください。",
  invalid_prefecture: "都道府県を選んでください。",
  invalid_applicant_role: "申請者の役職を40文字以内で入力してください。",
  invalid_contact_email: "連絡先のメールアドレスを確認してください。",
};

type ErrorStatus = 400 | 401 | 403 | 409 | 503;

function errorResponse(context: Context<AppEnvironment>, status: ErrorStatus, code: string, message: string): Response {
  return context.json({ code, message }, status, NO_STORE);
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: OrganizationApplicationsRouterOptions,
): Promise<VerifiedSession | Response> {
  const session = await options.getVerifiedSession(context.req.raw, context.env);
  if (session === null) {
    return errorResponse(context, 401, "VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。");
  }
  return session;
}

export function createOrganizationApplicationsRouter(options: OrganizationApplicationsRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? Date.now;

  router.get(PATH, async (context) => {
    try {
      if (context.req.header("origin") !== undefined && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは取得できません。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      const applications = await listMyOrganizationApplications(context.env.DB, session.userId);
      return context.json({ accepting: isOrganizationApplicationsAccepting(context.env), applications }, 200, NO_STORE);
    } catch {
      return errorResponse(context, 503, "ORGANIZATION_APPLICATIONS_UNAVAILABLE", "園の新設申請を現在利用できません。");
    }
  });

  router.post(PATH, async (context) => {
    try {
      if (!options.isTrustedOrigin(context.req.raw, context.env)) {
        return errorResponse(context, 403, "UNTRUSTED_ORIGIN", "この送信元からは申請できません。");
      }
      const idempotencyKey = context.req.header("Idempotency-Key");
      if (idempotencyKey === undefined || !hasIdempotencyKeyShape(idempotencyKey)) {
        return errorResponse(context, 400, "INVALID_REQUEST", "Idempotency-Key を確認してください。");
      }
      const session = await resolveSession(context, options);
      if (session instanceof Response) return session;
      if (!isOrganizationApplicationsAccepting(context.env)) {
        return errorResponse(context, 403, "ORGANIZATION_APPLICATIONS_CLOSED", "現在は招待制のため、園の新設申請を受け付けていません。");
      }
      let input: unknown;
      try {
        input = await options.readJson(context.req.raw);
      } catch {
        return errorResponse(context, 400, "INVALID_REQUEST", "入力内容を確認してください。");
      }
      const validation = validateOrganizationApplicationInput(input);
      if (!validation.ok) {
        return errorResponse(context, 400, "INVALID_ORGANIZATION_APPLICATION", REJECTION_MESSAGES[validation.reason]);
      }
      const result = await submitOrganizationApplication(context.env.DB, session.userId, idempotencyKey, validation.value, now());
      if (result.kind === "pending_exists") {
        return errorResponse(context, 409, "ORGANIZATION_APPLICATION_PENDING", "審査中の申請があります。結果が出るまでお待ちください。");
      }
      if (result.kind === "idempotency_conflict") {
        return errorResponse(context, 409, "IDEMPOTENCY_CONFLICT", "同じ操作で別の内容が送られました。画面を読み込み直してください。");
      }
      return context.json(result.application, 201, NO_STORE);
    } catch {
      return errorResponse(context, 503, "ORGANIZATION_APPLICATIONS_UNAVAILABLE", "園の新設申請を現在利用できません。");
    }
  });

  return router;
}
