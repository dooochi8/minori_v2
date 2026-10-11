import { Hono, type Context } from "hono";

import {
  listManagementInvitations,
  listManagementMembers,
  type ManagementInvitation,
  type ManagementMember,
  type ManagementReadFailureReason,
  type ManagementVerifiedSession,
} from "../../domain/tenancy/management-read-service.js";

type AppEnvironment = { Bindings: CloudflareBindings };
type ManagementHttpStatus = 200 | 400 | 401 | 403 | 503;

const MAX_IDENTIFIER_LENGTH = 128;

export interface ManagementReadRouterOptions {
  /** Resolve the current Better Auth session at the parent app boundary. */
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<ManagementVerifiedSession | null>;
  /** Optional same-origin policy. Read-only requests may omit Origin. */
  readonly isTrustedOrigin?: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  /** Injectable server clock for deterministic local tests. */
  readonly now?: () => number;
}

function errorBody(code: string, message: string): Readonly<{ code: string; message: string }> {
  return { code, message };
}

function jsonResponse(
  context: Context<AppEnvironment>,
  body: unknown,
  status: ManagementHttpStatus,
): Response {
  return context.json(body, status, {
    "cache-control": "no-store",
    pragma: "no-cache",
  });
}

function isBoundedIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH &&
    value.trim() === value && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function readOrganizationId(context: Context<AppEnvironment>): string | null {
  const value = context.req.param("organizationId");
  return isBoundedIdentifier(value) ? value : null;
}

function trustedOrigin(
  context: Context<AppEnvironment>,
  options: ManagementReadRouterOptions,
): boolean {
  if (options.isTrustedOrigin === undefined) return true;
  // Same-origin browser GETs may omit Origin. Authentication, current
  // membership, and manager role remain mandatory; an explicit Origin is
  // still checked by the parent policy to avoid cross-origin disclosure.
  if (!context.req.raw.headers.get("origin")) return true;
  try {
    return options.isTrustedOrigin(context.req.raw, context.env) === true;
  } catch {
    return false;
  }
}

function readNow(options: ManagementReadRouterOptions): number | null {
  try {
    const value = options.now?.() ?? Date.now();
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: ManagementReadRouterOptions,
): Promise<ManagementVerifiedSession | Response> {
  let session: ManagementVerifiedSession | null;
  try {
    session = await options.getVerifiedSession(context.req.raw, context.env);
  } catch {
    return jsonResponse(
      context,
      errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
      503,
    );
  }
  if (
    session === null ||
    typeof session !== "object" ||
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

function mapFailure(
  context: Context<AppEnvironment>,
  reason: ManagementReadFailureReason,
): Response {
  switch (reason) {
    case "session_invalid":
      return jsonResponse(
        context,
        errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
        401,
      );
    case "organization_inactive":
    case "membership_inactive":
    case "role_insufficient":
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_FORBIDDEN", "この園の管理情報を表示する権限がありません。"),
        403,
      );
    case "state_invalid":
    default:
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
        503,
      );
  }
}

function publicMember(member: ManagementMember): Record<string, unknown> {
  return {
    membershipId: member.membershipId,
    userId: member.userId,
    name: member.name,
    email: member.email,
    role: member.role,
    status: member.status,
  };
}

function publicInvitation(invitation: ManagementInvitation): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: invitation.id,
    email: invitation.email,
    role: invitation.role,
    status: invitation.status,
    expiresAt: new Date(invitation.expiresAtEpochMs).toISOString(),
  };
  if (invitation.deliveryStatus !== undefined) body.deliveryStatus = invitation.deliveryStatus;
  return body;
}

export function createManagementReadRouter(options: ManagementReadRouterOptions): Hono<AppEnvironment> {
  const router = new Hono<AppEnvironment>();

  router.get("/organizations/:organizationId/management/members", async (context) => {
    if (!trustedOrigin(context, options)) {
      return jsonResponse(
        context,
        errorBody("UNTRUSTED_ORIGIN", "この送信元から園の管理情報を取得できません。"),
        403,
      );
    }
    const organizationId = readOrganizationId(context);
    if (organizationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) {
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
        503,
      );
    }
    try {
      const listed = await listManagementMembers(context.env.DB, session, organizationId, nowEpochMs);
      if (!listed.ok) return mapFailure(context, listed.reason);
      return jsonResponse(
        context,
        {
          userId: listed.userId,
          organizationId: listed.organizationId,
          members: listed.members.map(publicMember),
        },
        200,
      );
    } catch {
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
        503,
      );
    }
  });

  router.get("/organizations/:organizationId/invitations", async (context) => {
    if (!trustedOrigin(context, options)) {
      return jsonResponse(
        context,
        errorBody("UNTRUSTED_ORIGIN", "この送信元から園の管理情報を取得できません。"),
        403,
      );
    }
    const organizationId = readOrganizationId(context);
    if (organizationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) {
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
        503,
      );
    }
    try {
      const listed = await listManagementInvitations(context.env.DB, session, organizationId, nowEpochMs);
      if (!listed.ok) return mapFailure(context, listed.reason);
      return jsonResponse(
        context,
        {
          userId: listed.userId,
          organizationId: listed.organizationId,
          invitations: listed.invitations.map(publicInvitation),
        },
        200,
      );
    } catch {
      return jsonResponse(
        context,
        errorBody("MANAGEMENT_UNAVAILABLE", "園の管理情報を現在利用できません。"),
        503,
      );
    }
  });

  return router;
}

export default createManagementReadRouter;
