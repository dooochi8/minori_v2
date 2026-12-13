import { Hono, type Context } from "hono";

import {
  acceptInvitation,
  createInvitation,
  type InvitationDelivery,
  type InvitationDeliverySender,
  type InvitationMutationResult,
  resendInvitation,
  revokeInvitation,
} from "../../domain/tenancy/invitation-service.js";
import type { RequestBody } from "../request-body.js";

type AppEnvironment = { Bindings: CloudflareBindings };
type HttpStatus = 200 | 201 | 202 | 400 | 401 | 403 | 404 | 409 | 429 | 503;

const MAX_IDENTIFIER_LENGTH = 128;
const MIN_OPERATION_ID_LENGTH = 16;
const MAX_OPERATION_ID_LENGTH = 128;
const MAX_TOKEN_LENGTH = 512;

export interface InvitationVerifiedSession {
  readonly sessionId: string;
  readonly userId: string;
}

export type InvitationDeliveryAdapter = (
  delivery: InvitationDelivery,
  context: { readonly bindings: CloudflareBindings },
) => Promise<void>;

export interface InvitationRouterOptions {
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<InvitationVerifiedSession | null>;
  readonly isTrustedOrigin: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  /** Parent-owned bounded JSON reader (the default app caps it at 4 KiB). */
  readonly readJson: (request: Request) => Promise<unknown>;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly deliverInvitation?: InvitationDeliveryAdapter;
  readonly now?: () => number;
}

function deliverySender(
  context: Context<AppEnvironment>,
  options: InvitationRouterOptions,
): InvitationDeliverySender | undefined {
  const deliverInvitation = options.deliverInvitation;
  if (deliverInvitation === undefined) return undefined;
  return (delivery) => deliverInvitation(delivery, { bindings: context.env });
}

function errorBody(code: string, message: string): Readonly<{ code: string; message: string }> {
  return { code, message };
}

function jsonResponse(
  context: Context<AppEnvironment>,
  body: unknown,
  status: HttpStatus,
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
  return typeof value === "string" && value.length > 0 && value.length <= MAX_IDENTIFIER_LENGTH &&
    value.trim() === value && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function isOperationId(value: unknown): value is string {
  return isBoundedIdentifier(value) && value.length >= MIN_OPERATION_ID_LENGTH && value.length <= MAX_OPERATION_ID_LENGTH &&
    !value.includes(",") && !hasControlCharacter(value);
}

function isToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_TOKEN_LENGTH &&
    value.trim() === value && !hasControlCharacter(value);
}

function hasControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 31 || code === 127) return true;
  }
  return false;
}

function hasExactlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const expected = new Set(keys);
  const actual = Object.keys(value);
  return actual.length === keys.length && actual.every((key) => expected.has(key));
}

function readOperationId(request: Request): string | null {
  const value = request.headers.get("Idempotency-Key");
  return isOperationId(value) ? value : null;
}

function readOrganizationId(context: Context<AppEnvironment>): string | null {
  const value = context.req.param("organizationId");
  return isBoundedIdentifier(value) ? value : null;
}

function readInvitationId(context: Context<AppEnvironment>): string | null {
  const value = context.req.param("invitationId");
  return isBoundedIdentifier(value) ? value : null;
}

function readNow(options: InvitationRouterOptions): number | null {
  try {
    const value = options.now?.() ?? Date.now();
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  } catch {
    return null;
  }
}

function trustedOrigin(
  context: Context<AppEnvironment>,
  options: InvitationRouterOptions,
): boolean {
  try {
    return options.isTrustedOrigin(context.req.raw, context.env) === true;
  } catch {
    return false;
  }
}

async function resolveSession(
  context: Context<AppEnvironment>,
  options: InvitationRouterOptions,
): Promise<InvitationVerifiedSession | Response> {
  let session: InvitationVerifiedSession | null;
  try {
    session = await options.getVerifiedSession(context.req.raw, context.env);
  } catch {
    return jsonResponse(
      context,
      errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"),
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

async function readJson(
  context: Context<AppEnvironment>,
  options: InvitationRouterOptions,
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

async function readEmptyBodyIfPresent(
  context: Context<AppEnvironment>,
  options: InvitationRouterOptions,
): Promise<Response | null> {
  let received: RequestBody;
  try {
    received = await options.readBody(context.req.raw);
  } catch {
    return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
  }
  if (received.kind === "absent") return null;
  const body = received.value;
  if (!isRecord(body) || Object.keys(body).length !== 0) {
    return jsonResponse(
      context,
      errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
      400,
    );
  }
  return null;
}

function publicInvitationBody(result: Extract<InvitationMutationResult, { ok: true }>): Record<string, unknown> {
  const body: Record<string, unknown> = {
    id: result.invitation.id,
    organization_id: result.invitation.organizationId,
    status: result.invitation.status,
    expires_at: new Date(result.invitation.expiresAtEpochMs).toISOString(),
  };
  if (result.invitation.deliveryStatus !== undefined) body.delivery_status = result.invitation.deliveryStatus;
  if (result.replayed === true) body.replayed = true;
  return body;
}

function mapFailure(
  context: Context<AppEnvironment>,
  result: Extract<InvitationMutationResult, { ok: false }>,
): Response {
  switch (result.reason) {
    case "invalid_input":
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    case "session_inactive":
    case "session_expired":
    case "identity_not_verified":
    case "identity_inactive":
      return jsonResponse(context, errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"), 401);
    case "invitation_not_found":
      return jsonResponse(context, errorBody("INVITATION_NOT_FOUND", "招待を確認できません。"), 404);
    case "invitation_forbidden":
      return jsonResponse(context, {
        ...errorBody("INVITATION_FORBIDDEN", "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。"),
        state: "invalid_or_wrong_account",
      }, 403);
    case "organization_inactive":
    case "membership_inactive":
    case "role_insufficient":
      return jsonResponse(context, errorBody("INVITATION_FORBIDDEN", "この招待操作は許可されていません。"), 403);
    case "invitation_expired":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "招待の状態が変わったため処理できません。"),
        state: "expired",
      }, 409);
    case "invitation_revoked":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "招待の状態が変わったため処理できません。"),
        state: "revoked",
      }, 409);
    case "invitation_accepted":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "招待の状態が変わったため処理できません。"),
        state: "accepted",
      }, 409);
    case "already_invited":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "この宛先にはすでに受け入れ待ちの招待があります。"),
        state: "already_invited",
      }, 409);
    case "already_member":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "招待の状態が変わったため処理できません。"),
        state: "already_member",
      }, 409);
    case "operation_conflict":
      return jsonResponse(context, {
        ...errorBody("INVITATION_CONFLICT", "招待の状態が変わったため処理できません。"),
        state: "unknown",
      }, 409);
    case "rate_limited":
      return jsonResponse(context, errorBody("INVITATION_RATE_LIMITED", "しばらく待ってから再送してください。"), 429);
    case "state_invalid":
    case "delivery_failed":
    case "delivery_unknown":
    case "unavailable":
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    default:
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
  }
}

function finish(
  context: Context<AppEnvironment>,
  result: InvitationMutationResult,
  successStatus: 200 | 201 | 202,
): Response {
  return result.ok
    ? jsonResponse(context, publicInvitationBody(result), successStatus)
    : mapFailure(context, result);
}

export function createInvitationRouter(options: InvitationRouterOptions): Hono<AppEnvironment> {
  const router = new Hono<AppEnvironment>();

  router.post("/organizations/:organizationId/invitations", async (context) => {
    const request = context.req.raw;
    if (!trustedOrigin(context, options)) {
      return jsonResponse(context, errorBody("UNTRUSTED_ORIGIN", "この送信元からは招待を作成できません。"), 403);
    }
    const organizationId = readOrganizationId(context);
    const operationId = readOperationId(request);
    if (organizationId === null || operationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const rawBody = await readJson(context, options);
    if (rawBody instanceof Response) return rawBody;
    if (!isRecord(rawBody) || !hasExactlyKeys(rawBody, ["email", "role"]) ||
        typeof rawBody.email !== "string" || (rawBody.role !== "admin" && rawBody.role !== "member")) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    const sender = deliverySender(context, options);
    if (sender === undefined) {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
    try {
      return finish(
        context,
        await createInvitation(
          context.env.DB,
          {
            sessionId: session.sessionId,
            actorUserId: session.userId,
            organizationId,
            operationId,
            email: rawBody.email,
            role: rawBody.role,
            nowEpochMs,
          },
          sender,
        ),
        201,
      );
    } catch {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
  });

  router.post("/invitations/:invitationId/resend", async (context) => {
    if (!trustedOrigin(context, options)) {
      return jsonResponse(context, errorBody("UNTRUSTED_ORIGIN", "この送信元からは招待を再送できません。"), 403);
    }
    const invitationId = readInvitationId(context);
    const operationId = readOperationId(context.req.raw);
    if (invitationId === null || operationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const emptyBody = await readEmptyBodyIfPresent(context, options);
    if (emptyBody !== null) return emptyBody;
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    const sender = deliverySender(context, options);
    if (sender === undefined) {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
    try {
      return finish(
        context,
        await resendInvitation(
          context.env.DB,
          { sessionId: session.sessionId, actorUserId: session.userId, invitationId, operationId, nowEpochMs },
          sender,
        ),
        202,
      );
    } catch {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
  });

  router.post("/invitations/:invitationId/accept", async (context) => {
    const request = context.req.raw;
    if (!trustedOrigin(context, options)) {
      return jsonResponse(context, errorBody("UNTRUSTED_ORIGIN", "この送信元からは招待を受諾できません。"), 403);
    }
    const invitationId = readInvitationId(context);
    const operationId = readOperationId(request);
    if (invitationId === null || operationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const rawBody = await readJson(context, options);
    if (rawBody instanceof Response) return rawBody;
    if (!isRecord(rawBody) || !hasExactlyKeys(rawBody, ["token"]) || !isToken(rawBody.token)) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    try {
      return finish(
        context,
        await acceptInvitation(
          context.env.DB,
          { sessionId: session.sessionId, actorUserId: session.userId, invitationId, operationId, token: rawBody.token, nowEpochMs },
        ),
        200,
      );
    } catch {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
  });

  router.delete("/invitations/:invitationId", async (context) => {
    if (!trustedOrigin(context, options)) {
      return jsonResponse(context, errorBody("UNTRUSTED_ORIGIN", "この送信元からは招待を取消できません。"), 403);
    }
    const invitationId = readInvitationId(context);
    const operationId = readOperationId(context.req.raw);
    if (invitationId === null || operationId === null) {
      return jsonResponse(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    }
    const emptyBody = await readEmptyBodyIfPresent(context, options);
    if (emptyBody !== null) return emptyBody;
    const session = await resolveSession(context, options);
    if (session instanceof Response) return session;
    const nowEpochMs = readNow(options);
    if (nowEpochMs === null) return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    try {
      return finish(
        context,
        await revokeInvitation(
          context.env.DB,
          { sessionId: session.sessionId, actorUserId: session.userId, invitationId, operationId, nowEpochMs },
        ),
        200,
      );
    } catch {
      return jsonResponse(context, errorBody("INVITATION_UNAVAILABLE", "招待機能を現在利用できません。"), 503);
    }
  });

  return router;
}

export default createInvitationRouter;
