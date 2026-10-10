import { Hono, type Context } from "hono";

import {
  changeMembershipRole,
  exitMembership,
  listMembers,
  type ListMembersResult,
  type MembershipMutationResult,
} from "../../domain/tenancy/membership-service.js";

type AppEnvironment = { Bindings: CloudflareBindings };

const MAX_IDENTIFIER_LENGTH = 128;
const MIN_OPERATION_ID_LENGTH = 16;
const MAX_OPERATION_ID_LENGTH = 128;
const TRUSTED_ROLES = new Set(["owner", "admin", "member"]);

type MembershipHttpStatus = 200 | 400 | 401 | 403 | 404 | 409 | 503;

export interface MembershipRouterOptions {
  /** Resolve the current Better Auth session at the parent application boundary. */
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<MembershipVerifiedSession | null>;
  /** Return true only for a request accepted by the parent same-origin policy. */
  readonly isTrustedOrigin: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  /** The parent owns the bounded (4 KiB) request-body reader. */
  readonly readJson: (request: Request) => Promise<unknown>;
  /** Injectable server clock for deterministic local tests. */
  readonly now?: () => number;
}

export interface MembershipVerifiedSession {
  readonly sessionId: string;
  readonly userId: string;
}

function errorBody(code: string, message: string): Readonly<{ code: string; message: string }> {
  return { code, message };
}

function jsonResponse(
  context: Context<AppEnvironment>,
  body: unknown,
  status: MembershipHttpStatus,
): Response {
  return context.json(body, status, {
    "cache-control": "no-store",
    pragma: "no-cache",
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isBoundedIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_IDENTIFIER_LENGTH &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function isBoundedOperationId(value: unknown): value is string {
  return (
    isBoundedIdentifier(value) &&
    value.length >= MIN_OPERATION_ID_LENGTH &&
    value.length <= MAX_OPERATION_ID_LENGTH
  );
}

function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => allowed.has(key));
}

function readRoleBody(
  body: unknown,
): { readonly role: "owner" | "admin" | "member"; readonly operationId: string } | null {
  if (!isRecord(body) || !hasExactlyKeys(body, ["role", "operationId"])) return null;
  if (typeof body.role !== "string" || !TRUSTED_ROLES.has(body.role)) return null;
  if (!isBoundedOperationId(body.operationId)) return null;
  return {
    role: body.role as "owner" | "admin" | "member",
    operationId: body.operationId,
  };
}

function readExitBody(body: unknown): { readonly operationId: string } | null {
  if (!isRecord(body) || !hasExactlyKeys(body, ["operationId"])) return null;
  return isBoundedOperationId(body.operationId)
    ? { operationId: body.operationId }
    : null;
}

function readOrganizationId(context: Context<AppEnvironment>): string | null {
  const organizationId = context.req.param("organizationId");
  return isBoundedIdentifier(organizationId) ? organizationId : null;
}

function readPath(context: Context<AppEnvironment>): {
  readonly organizationId: string;
  readonly targetMembershipId: string;
} | null {
  const organizationId = context.req.param("organizationId");
  const targetMembershipId = context.req.param("membershipId");
  return isBoundedIdentifier(organizationId) && isBoundedIdentifier(targetMembershipId)
    ? { organizationId, targetMembershipId }
    : null;
}

function readServerNow(options: MembershipRouterOptions): number | null {
  try {
    const nowEpochMs = options.now?.() ?? Date.now();
    return Number.isSafeInteger(nowEpochMs) && nowEpochMs >= 0 ? nowEpochMs : null;
  } catch {
    return null;
  }
}

function mapMutationResult(
  context: Context<AppEnvironment>,
  result: MembershipMutationResult,
): Response {
  if (result.ok) {
    return jsonResponse(
      context,
      result.replayed === true ? { ok: true, replayed: true } : { ok: true },
      200,
    );
  }

  switch (result.reason) {
    case "invalid_input":
      return jsonResponse(
        context,
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    case "identity_not_verified":
    case "identity_inactive":
    case "session_inactive":
    case "session_expired":
    case "subject_mismatch":
      return jsonResponse(
        context,
        errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
        401,
      );
    case "membership_ambiguous":
    case "state_invalid":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
        503,
      );
    case "operation_conflict":
    case "role_unchanged":
    case "stale_state":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_CONFLICT", "所属状態が変わったため処理できません。"),
        409,
      );
    case "organization_inactive":
    case "membership_inactive":
    case "tenant_mismatch":
    case "target_inactive":
    case "role_insufficient":
    case "private_content_not_owned":
    case "shared_visibility_insufficient":
    case "self_owner_promotion":
    case "owner_change_forbidden":
    case "last_owner_protected":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_FORBIDDEN", "この所属操作は許可されていません。"),
        403,
      );
    default:
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
        503,
      );
  }
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): Promise<MembershipVerifiedSession | Response> {
  let session: MembershipVerifiedSession | null;
  try {
    session = await options.getVerifiedSession(context.req.raw, context.env);
  } catch {
    return jsonResponse(
      context,
      errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
      503,
    );
  }
  if (
    session === null ||
    !isRecord(session) ||
    !isBoundedIdentifier(session.sessionId) ||
    !isBoundedIdentifier(session.userId)
  ) {
    return jsonResponse(
      context,
      errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
      401,
    );
  }
  return session;
}

async function readBody(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): Promise<unknown | Response> {
  try {
    return await options.readJson(context.req.raw);
  } catch {
    return jsonResponse(
      context,
      errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
      400,
    );
  }
}

function trustedOrigin(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): boolean {
  try {
    return options.isTrustedOrigin(context.req.raw, context.env) === true;
  } catch {
    return false;
  }
}

function mapListResult(
  context: Context<AppEnvironment>,
  result: ListMembersResult,
): Response {
  if (result.ok) {
    return jsonResponse(context, { members: result.members }, 200);
  }

  switch (result.reason) {
    case "invalid_input":
      return jsonResponse(
        context,
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    case "identity_not_verified":
    case "identity_inactive":
    case "session_inactive":
    case "session_expired":
      return jsonResponse(
        context,
        errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
        401,
      );
    case "not_found":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_NOT_FOUND", "所属を確認できません。"),
        404,
      );
    case "organization_inactive":
    case "membership_inactive":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_FORBIDDEN", "この所属情報は参照できません。"),
        403,
      );
    case "membership_ambiguous":
    case "state_invalid":
      return jsonResponse(
        context,
        errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
        503,
      );
    default:
      return mapUnexpectedListReason(result.reason);
  }
}

function mapUnexpectedListReason(_reason: never): never {
  throw new Error("Unhandled listMembers reason");
}

async function handleList(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): Promise<Response> {
  if (!trustedOrigin(context, options)) {
    return jsonResponse(
      context,
      errorBody("UNTRUSTED_ORIGIN", "この送信元からは所属を取得できません。"),
      403,
    );
  }
  const session = await resolveSession(context, options);
  if (session instanceof Response) return session;
  const organizationId = readOrganizationId(context);
  const nowEpochMs = readServerNow(options);
  if (organizationId === null || nowEpochMs === null) {
    return jsonResponse(
      context,
      errorBody(
        nowEpochMs === null ? "MEMBERSHIP_UNAVAILABLE" : "INVALID_REQUEST",
        nowEpochMs === null
          ? "所属情報を現在利用できません。"
          : "入力内容を確認してください。",
      ),
      nowEpochMs === null ? 503 : 400,
    );
  }

  try {
    return mapListResult(
      context,
      await listMembers(context.env.DB, {
        sessionId: session.sessionId,
        actorUserId: session.userId,
        organizationId,
        nowEpochMs,
      }),
    );
  } catch {
    return jsonResponse(
      context,
      errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
      503,
    );
  }
}

async function handleRoleChange(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): Promise<Response> {
  if (!trustedOrigin(context, options)) {
    return jsonResponse(
      context,
      errorBody("UNTRUSTED_ORIGIN", "この送信元からは所属を変更できません。"),
      403,
    );
  }
  const session = await resolveSession(context, options);
  if (session instanceof Response) return session;
  const path = readPath(context);
  const body = await readBody(context, options);
  if (path === null || body instanceof Response) {
    return body instanceof Response
      ? body
      : jsonResponse(
          context,
          errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
          400,
        );
  }
  const parsed = readRoleBody(body);
  const nowEpochMs = readServerNow(options);
  if (parsed === null || nowEpochMs === null) {
    return jsonResponse(
      context,
      errorBody(
        nowEpochMs === null ? "MEMBERSHIP_UNAVAILABLE" : "INVALID_REQUEST",
        nowEpochMs === null
          ? "所属情報を現在利用できません。"
          : "入力内容を確認してください。",
      ),
      nowEpochMs === null ? 503 : 400,
    );
  }

  try {
    return mapMutationResult(
      context,
      await changeMembershipRole(context.env.DB, {
        sessionId: session.sessionId,
        actorUserId: session.userId,
        organizationId: path.organizationId,
        targetMembershipId: path.targetMembershipId,
        operationId: parsed.operationId,
        nextRole: parsed.role,
        nowEpochMs,
      }),
    );
  } catch {
    return jsonResponse(
      context,
      errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
      503,
    );
  }
}

async function handleExit(
  context: Context<AppEnvironment>,
  options: MembershipRouterOptions,
): Promise<Response> {
  if (!trustedOrigin(context, options)) {
    return jsonResponse(
      context,
      errorBody("UNTRUSTED_ORIGIN", "この送信元からは所属を変更できません。"),
      403,
    );
  }
  const session = await resolveSession(context, options);
  if (session instanceof Response) return session;
  const path = readPath(context);
  const body = await readBody(context, options);
  if (path === null || body instanceof Response) {
    return body instanceof Response
      ? body
      : jsonResponse(
          context,
          errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
          400,
        );
  }
  const parsed = readExitBody(body);
  const nowEpochMs = readServerNow(options);
  if (parsed === null || nowEpochMs === null) {
    return jsonResponse(
      context,
      errorBody(
        nowEpochMs === null ? "MEMBERSHIP_UNAVAILABLE" : "INVALID_REQUEST",
        nowEpochMs === null
          ? "所属情報を現在利用できません。"
          : "入力内容を確認してください。",
      ),
      nowEpochMs === null ? 503 : 400,
    );
  }

  try {
    return mapMutationResult(
      context,
      await exitMembership(context.env.DB, {
        sessionId: session.sessionId,
        actorUserId: session.userId,
        organizationId: path.organizationId,
        targetMembershipId: path.targetMembershipId,
        operationId: parsed.operationId,
        nowEpochMs,
      }),
    );
  } catch {
    return jsonResponse(
      context,
      errorBody("MEMBERSHIP_UNAVAILABLE", "所属情報を現在利用できません。"),
      503,
    );
  }
}

export function createMembershipRouter(options: MembershipRouterOptions) {
  const router = new Hono<AppEnvironment>();

  router.get(
    "/organizations/:organizationId/members",
    (context) => handleList(context, options),
  );
  router.patch(
    "/organizations/:organizationId/members/:membershipId/role",
    (context) => handleRoleChange(context, options),
  );
  router.delete(
    "/organizations/:organizationId/members/:membershipId",
    (context) => handleExit(context, options),
  );

  return router;
}

export default createMembershipRouter;
