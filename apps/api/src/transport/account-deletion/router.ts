import {
  DELETION_CANCEL_EXPIRED_CODE,
  LAST_OWNER_DELETION_FORBIDDEN_CODE,
  LAST_OWNER_DELETION_MESSAGE,
  REAUTHENTICATION_REQUIRED_CODE,
  validateDeletionInput,
  type DeletionRequestList,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  cancelAccountDeletion,
  listPendingAccountDeletions,
  requestAccountDeletion,
} from "../../domain/account-deletion/requests.js";
import { NO_STORE_HEADERS } from "../../auth-http.js";
import type { AccountSessionResolver } from "../../session-state.js";
import { hasIdempotencyKeyShape, readBoundedJson } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

export const ACCOUNT_DELETION_PENDING_MESSAGE =
  "このアカウントは削除の手続き中です。期限までなら削除を取り消せます。";

export interface AccountDeletionRouterOptions {
  readonly getAccountSession: AccountSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly endUserSessions: (request: Request, bindings: CloudflareBindings) => Promise<Headers>;
  readonly now?: () => number;
}

const MAX_DELETION_BODY_BYTES = 1_024;

const ERRORS = {
  INVALID_REQUEST: [400, "入力内容を確認してください。"],
  DELETION_SCOPE_UNSUPPORTED: [400, "いまはアカウントの削除だけを受け付けています。"],
  VERIFIED_SESSION_REQUIRED: [401, "メール確認済みのログインが必要です。"],
  UNTRUSTED_ORIGIN: [403, "この送信元からは操作できません。"],
  DELETION_FORBIDDEN: [403, "自分のアカウントだけを削除できます。"],
  [REAUTHENTICATION_REQUIRED_CODE]: [403, "安全のため、もう一度ログインしてから削除してください。"],
  [LAST_OWNER_DELETION_FORBIDDEN_CODE]: [403, LAST_OWNER_DELETION_MESSAGE],
  DELETION_NOT_FOUND: [404, "削除の依頼が見つかりません。"],
  DELETION_ALREADY_REQUESTED: [409, "すでに削除の手続き中です。"],
  [DELETION_CANCEL_EXPIRED_CODE]: [409, "取り消せる期限を過ぎています。"],
  DELETION_UNAVAILABLE: [503, "削除の手続きを現在受け付けられません。"],
} as const satisfies Record<string, readonly [400 | 401 | 403 | 404 | 409 | 503, string]>;

type DeletionErrorCode = keyof typeof ERRORS;

function errorResponse(context: Context<AppEnvironment>, code: DeletionErrorCode): Response {
  const [status, message] = ERRORS[code];
  return context.json({ code, message }, status, NO_STORE_HEADERS);
}

export function createAccountDeletionRouter(options: AccountDeletionRouterOptions) {
  const router = new Hono<AppEnvironment>();
  const now = options.now ?? (() => systemClock.epochMs());

  router.get("/deletion-requests", async (context) => {
    try {
      const session = await options.getAccountSession(context.req.raw, context.env);
      if (session === null) return errorResponse(context, "VERIFIED_SESSION_REQUIRED");
      const items = await listPendingAccountDeletions(context.env.DB, session.userId, now());
      return context.json({ items } satisfies DeletionRequestList, 200, NO_STORE_HEADERS);
    } catch {
      return errorResponse(context, "DELETION_UNAVAILABLE");
    }
  });

  router.post("/deletion-requests", async (context) => {
    try {
      const request = context.req.raw;
      if (!options.isTrustedOrigin(request, context.env)) return errorResponse(context, "UNTRUSTED_ORIGIN");
      const idempotencyKey = context.req.header("Idempotency-Key");
      if (!hasIdempotencyKeyShape(idempotencyKey)) return errorResponse(context, "INVALID_REQUEST");
      const session = await options.getAccountSession(request, context.env);
      if (session === null) return errorResponse(context, "VERIFIED_SESSION_REQUIRED");
      let input: unknown;
      try {
        input = await readBoundedJson(request, MAX_DELETION_BODY_BYTES);
      } catch {
        return errorResponse(context, "INVALID_REQUEST");
      }
      const validation = validateDeletionInput(input);
      if (!validation.ok) {
        return errorResponse(context, validation.reason === "invalid" ? "INVALID_REQUEST" : "DELETION_SCOPE_UNSUPPORTED");
      }
      if (validation.value.resource_id !== session.userId) return errorResponse(context, "DELETION_FORBIDDEN");
      const outcome = await requestAccountDeletion(context.env.DB, {
        userId: session.userId,
        sessionId: session.sessionId,
        sessionCreatedAtMs: session.sessionCreatedAtMs,
        idempotencyKey,
        nowEpochMs: now(),
      });
      switch (outcome.kind) {
        case "accepted": {
          const headers = await options.endUserSessions(request, context.env);
          headers.set("content-type", "application/json");
          for (const [name, value] of Object.entries(NO_STORE_HEADERS)) headers.set(name, value);
          return new Response(JSON.stringify(outcome.job), { status: 202, headers });
        }
        case "replayed":
          return context.json(outcome.job, 202, NO_STORE_HEADERS);
        case "reauthentication_required":
          return errorResponse(context, REAUTHENTICATION_REQUIRED_CODE);
        case "last_owner":
          return errorResponse(context, LAST_OWNER_DELETION_FORBIDDEN_CODE);
        case "already_requested":
          return errorResponse(context, "DELETION_ALREADY_REQUESTED");
        case "account_unavailable":
          return errorResponse(context, "VERIFIED_SESSION_REQUIRED");
      }
    } catch {
      return errorResponse(context, "DELETION_UNAVAILABLE");
    }
  });

  router.post("/deletion-requests/:requestId/cancel", async (context) => {
    try {
      const request = context.req.raw;
      if (!options.isTrustedOrigin(request, context.env)) return errorResponse(context, "UNTRUSTED_ORIGIN");
      if (!hasIdempotencyKeyShape(context.req.header("Idempotency-Key"))) return errorResponse(context, "INVALID_REQUEST");
      const session = await options.getAccountSession(request, context.env);
      if (session === null) return errorResponse(context, "VERIFIED_SESSION_REQUIRED");
      const outcome = await cancelAccountDeletion(context.env.DB, {
        userId: session.userId,
        requestId: context.req.param("requestId"),
        nowEpochMs: now(),
      });
      switch (outcome.kind) {
        case "cancelled":
          return context.json(outcome.job, 200, NO_STORE_HEADERS);
        case "not_found":
          return errorResponse(context, "DELETION_NOT_FOUND");
        case "expired":
          return errorResponse(context, DELETION_CANCEL_EXPIRED_CODE);
      }
    } catch {
      return errorResponse(context, "DELETION_UNAVAILABLE");
    }
  });

  return router;
}
