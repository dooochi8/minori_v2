import {
  isApiIdentifier,
  SUPPORT_GRANT_MAX_DAYS,
  SUPPORT_GRANT_REASON_MAX_LENGTH,
  SUPPORT_GRANTS_ACTIVE_MAX_ITEMS,
  validateSupportGrantInput,
  type CreatedSupportGrant,
  type SupportGrantErrorCode,
  type SupportGrantList,
  type SupportGrantRevocation,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import { mayGrantSupportView } from "../../domain/support-access/conditions.js";
import { createSupportGrant, listSupportGrants, revokeSupportGrant, type SupportGrantCreateResult } from "../../domain/support-access/grants.js";
import { readOrganizationAccess, type OrganizationActor } from "../../domain/tenancy/organization-actor.js";
import { systemClock } from "../../platform/clock.js";
import { errorName } from "../../platform/failure.js";
import type { VerifiedSession, VerifiedSessionResolver } from "../../session-state.js";
import { hasIdempotencyKeyShape } from "../request-body.js";

type Environment = { Bindings: CloudflareBindings };

export interface SupportAccessRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly now?: () => number;
}

const REFUSALS: Readonly<Record<SupportGrantErrorCode, Readonly<{ status: 400 | 401 | 403 | 404 | 409 | 429 | 503; message: string }>>> = {
  INVALID_REQUEST: { status: 400, message: "入力内容を確認してください。" },
  INVALID_SUPPORT_GRANT_REASON: { status: 400, message: `相談の内容は1〜${SUPPORT_GRANT_REASON_MAX_LENGTH}文字で入力してください。タブや、いくつかを組み合わせた絵文字は使えません。` },
  INVALID_SUPPORT_GRANT_EXPIRY: { status: 400, message: `期限は今から${SUPPORT_GRANT_MAX_DAYS}日以内で選んでください。` },
  VERIFIED_SESSION_REQUIRED: { status: 401, message: "メール確認済みのログインが必要です。" },
  UNTRUSTED_ORIGIN: { status: 403, message: "この送信元からは操作できません。" },
  SUPPORT_GRANT_FORBIDDEN: { status: 403, message: "この内容の閲覧を許可できるのは、園の管理者だけです。" },
  ORGANIZATION_NOT_FOUND: { status: 404, message: "園が見つかりません。" },
  SUPPORT_RESOURCE_NOT_FOUND: { status: 404, message: "見せる内容が見つからないか、保存期間が過ぎています。" },
  SUPPORT_OPERATOR_NOT_FOUND: { status: 404, message: "担当者コードが見つかりません。サポートから届いたコードを確認してください。" },
  SUPPORT_GRANT_NOT_FOUND: { status: 404, message: "閲覧の許可が見つかりません。" },
  IDEMPOTENCY_PAYLOAD_CONFLICT: { status: 409, message: "同じ操作キーで別の内容が送られました。" },
  CONSENT_VERSION_OUTDATED: { status: 409, message: "説明の文面が新しくなりました。画面を再読み込みしてから許可してください。" },
  SUPPORT_GRANT_ENDED: { status: 409, message: "この許可は、すでに取り消されています。もう一度見せるときは、画面を開き直して許可してください。" },
  AUTHORIZATION_CHANGED: { status: 409, message: "所属や権限が変わりました。画面を開き直してください。" },
  SUPPORT_GRANT_LIMIT_REACHED: { status: 429, message: `有効な許可は、ほかの園の分も合わせて1人${SUPPORT_GRANTS_ACTIVE_MAX_ITEMS}件までです。使わない許可を取り消してください。` },
  SUPPORT_GRANT_UNAVAILABLE: { status: 503, message: "サポートの閲覧許可を現在利用できません。" },
};

const INPUT_REFUSALS = {
  invalid: "INVALID_REQUEST",
  invalid_operator: "INVALID_REQUEST",
  invalid_reason: "INVALID_SUPPORT_GRANT_REASON",
  invalid_expiry: "INVALID_SUPPORT_GRANT_EXPIRY",
  stale_version: "CONSENT_VERSION_OUTDATED",
} as const;

const CREATE_REFUSALS: Readonly<Record<Exclude<SupportGrantCreateResult["kind"], "created">, SupportGrantErrorCode>> = {
  idempotency_conflict: "IDEMPOTENCY_PAYLOAD_CONFLICT",
  ended: "SUPPORT_GRANT_ENDED",
  operator_not_found: "SUPPORT_OPERATOR_NOT_FOUND",
  resource_not_found: "SUPPORT_RESOURCE_NOT_FOUND",
  too_many_grants: "SUPPORT_GRANT_LIMIT_REACHED",
  authorization_changed: "AUTHORIZATION_CHANGED",
};

class SupportGrantRefusal extends Error {
  constructor(readonly code: SupportGrantErrorCode) {
    super(code);
    this.name = "SupportGrantRefusal";
  }
}

export function createSupportAccessRouter(options: SupportAccessRouterOptions) {
  const router = new Hono<Environment>();
  const now = options.now ?? systemClock.epochMs;

  async function requireSession(context: Context<Environment>, changing: boolean): Promise<VerifiedSession> {
    const { raw: request } = context.req;
    if ((changing || context.req.header("origin") !== undefined) && !options.isTrustedOrigin(request, context.env)) {
      throw new SupportGrantRefusal("UNTRUSTED_ORIGIN");
    }
    if (new URL(request.url).search !== "") throw new SupportGrantRefusal("INVALID_REQUEST");
    const session = await options.getVerifiedSession(request, context.env);
    if (session === null) throw new SupportGrantRefusal("VERIFIED_SESSION_REQUIRED");
    return session;
  }

  function requireIdempotencyKey(context: Context<Environment>): string {
    const key = context.req.header("Idempotency-Key");
    if (!hasIdempotencyKeyShape(key)) throw new SupportGrantRefusal("INVALID_REQUEST");
    return key;
  }

  async function requireActiveMember(context: Context<Environment>, actor: OrganizationActor, nowEpochMs: number) {
    const access = await readOrganizationAccess(context.env.DB, actor, nowEpochMs);
    if (access.kind === "session_ended") throw new SupportGrantRefusal("VERIFIED_SESSION_REQUIRED");
    if (access.kind === "no_membership" || !access.organizationActive) throw new SupportGrantRefusal("ORGANIZATION_NOT_FOUND");
    return access;
  }

  async function create(context: Context<Environment>): Promise<CreatedSupportGrant> {
    const session = await requireSession(context, true);
    const idempotencyKey = requireIdempotencyKey(context);
    const nowEpochMs = now();
    const validation = validateSupportGrantInput(await options.readJson(context.req.raw).catch(() => null), nowEpochMs);
    if (!validation.ok) throw new SupportGrantRefusal(INPUT_REFUSALS[validation.reason]);
    const input = validation.value;
    const actor = { ...session, organizationId: input.organization_id };
    const access = await requireActiveMember(context, actor, nowEpochMs);
    if (!mayGrantSupportView(input.resource_type, access.role)) throw new SupportGrantRefusal("SUPPORT_GRANT_FORBIDDEN");
    const result = await createSupportGrant(context.env.DB, { actor, input, idempotencyKey, nowEpochMs });
    if (result.kind !== "created") throw new SupportGrantRefusal(CREATE_REFUSALS[result.kind]);
    return result.grant;
  }

  async function revoke(context: Context<Environment>): Promise<SupportGrantRevocation> {
    const session = await requireSession(context, true);
    requireIdempotencyKey(context);
    const grantId = context.req.param("grantId");
    if (!isApiIdentifier(grantId)) throw new SupportGrantRefusal("SUPPORT_GRANT_NOT_FOUND");
    const revoked = await revokeSupportGrant(context.env.DB, session, grantId, now());
    if (revoked === null) throw new SupportGrantRefusal("SUPPORT_GRANT_NOT_FOUND");
    return { revoked };
  }

  async function list(context: Context<Environment>): Promise<SupportGrantList> {
    const session = await requireSession(context, false);
    const organizationId = context.req.param("organizationId");
    if (!isApiIdentifier(organizationId)) throw new SupportGrantRefusal("INVALID_REQUEST");
    const nowEpochMs = now();
    const actor = { ...session, organizationId };
    await requireActiveMember(context, actor, nowEpochMs);
    return { organization_id: organizationId, grants: await listSupportGrants(context.env.DB, actor, nowEpochMs) };
  }

  const respond = (status: 200 | 201, handle: (context: Context<Environment>) => Promise<object>) => async (context: Context<Environment>) => {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      return context.json(await handle(context), status);
    } catch (error) {
      if (!(error instanceof SupportGrantRefusal)) console.error(JSON.stringify({ event: "support_access.unavailable", error: errorName(error) }));
      const code = error instanceof SupportGrantRefusal ? error.code : "SUPPORT_GRANT_UNAVAILABLE";
      const { status: refusalStatus, message } = REFUSALS[code];
      return context.json({ code, message }, refusalStatus);
    }
  };

  router.post("/support-access-grants", respond(201, create));
  router.delete("/support-access-grants/:grantId", respond(200, revoke));
  router.get("/organizations/:organizationId/support-access-grants", respond(200, list));
  return router;
}
