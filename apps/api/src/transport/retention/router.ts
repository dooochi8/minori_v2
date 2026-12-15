import { decodeRetentionChangeRequest, type ConversationRetentionDays, type RetentionErrorCode } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  ConversationRetentionError,
  ConversationRetentionService,
  type RetentionPrincipal,
} from "../../domain/retention/conversation-retention.js";
import type { RequestBody } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";

type Environment = { Bindings: CloudflareBindings };

export interface RetentionRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<RetentionPrincipal | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

const MESSAGES: Readonly<Record<RetentionErrorCode, string>> = {
  INVALID_REQUEST: "入力内容を確認してください。",
  RETENTION_DATA_TYPE_UNSUPPORTED: "この種類のデータの保持期間は変更できません。",
  RETENTION_DAYS_NOT_ALLOWED: "選べる保持期間から選んでください。",
  UNTRUSTED_ORIGIN: "この送信元からは操作できません。",
  VERIFIED_SESSION_REQUIRED: "メール確認済みのログインが必要です。",
  RETENTION_OWNER_REQUIRED: "保持期間を変更できるのは園のownerだけです。",
  ORGANIZATION_NOT_FOUND: "園が見つかりません。",
  RETENTION_CHANGE_PENDING: "すでに予約中の変更があります。取り消してから、もう一度お試しください。",
  RETENTION_CHANGE_APPLYING: "前の変更を既存のデータに適用しています。しばらくしてから、もう一度お試しください。",
  RETENTION_UNCHANGED: "現在と同じ保持期間です。",
  RETENTION_CHANGED: "保持期間の設定が更新されています。再取得して確認してください。",
  IDEMPOTENCY_PAYLOAD_CONFLICT: "同じ操作キーで異なる内容が送られました。",
  IDEMPOTENCY_RESULT_EXPIRED: "この操作の結果は保存期間を過ぎました。再取得して確認してください。",
  RETENTION_UNAVAILABLE: "保持期間の設定を現在利用できません。",
};

type OriginPolicy = "always_check" | "check_when_present";

function errorResponse(context: Context<Environment>, status: ConversationRetentionError["status"], code: RetentionErrorCode): Response {
  return context.json({ code, message: MESSAGES[code] }, status);
}

function invalid(code: RetentionErrorCode = "INVALID_REQUEST"): never {
  throw new ConversationRetentionError(400, code);
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 128 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function idempotencyKey(context: Context<Environment>): string {
  const value = context.req.header("idempotency-key");
  if (typeof value !== "string" || !/^[\x21-\x7e]{16,128}$/u.test(value)) invalid();
  return value;
}

function requireIdempotencyKey(context: Context<Environment>): void {
  idempotencyKey(context);
}

export function createRetentionRouter(options: RetentionRouterOptions) {
  const router = new Hono<Environment>();

  async function handle(context: Context<Environment>, originPolicy: OriginPolicy,
    operation: (service: ConversationRetentionService) => Promise<unknown>): Promise<Response> {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      const checksOrigin = originPolicy === "always_check" || context.req.header("origin") !== undefined;
      if (checksOrigin && !options.isTrustedOrigin(context.req.raw, context.env)) return errorResponse(context, 403, "UNTRUSTED_ORIGIN");
      if (new URL(context.req.url).search !== "") invalid();
      const organizationId = context.req.param("organizationId");
      if (!identifier(organizationId)) invalid();
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !identifier(session.sessionId) || !identifier(session.userId)) {
        return errorResponse(context, 401, "VERIFIED_SESSION_REQUIRED");
      }
      const service = new ConversationRetentionService(context.env.DB, session, options.now?.() ?? systemClock.epochMs(), organizationId);
      return context.json(await operation(service), 200);
    } catch (error) {
      if (error instanceof ConversationRetentionError) return errorResponse(context, error.status, error.code);
      return errorResponse(context, 503, "RETENTION_UNAVAILABLE");
    }
  }

  async function requestedDays(context: Context<Environment>): Promise<ConversationRetentionDays> {
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind === "absent") invalid();
    const decoded = decodeRetentionChangeRequest(received.value);
    if (!decoded.ok) invalid(decoded.code);
    return decoded.request.days;
  }

  router.get("/organizations/:organizationId/retention-policy", (context) =>
    handle(context, "check_when_present", (service) => service.read()));
  router.post("/organizations/:organizationId/retention-policy/preview", (context) => handle(context, "always_check", async (service) => {
    requireIdempotencyKey(context);
    return service.preview(await requestedDays(context));
  }));
  router.patch("/organizations/:organizationId/retention-policy", (context) => handle(context, "always_check", async (service) => {
    const key = idempotencyKey(context);
    return service.schedule(await requestedDays(context), key);
  }));
  router.delete("/organizations/:organizationId/retention-policy/pending", (context) => handle(context, "always_check", async (service) => {
    const key = idempotencyKey(context);
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind !== "absent") invalid();
    return service.cancel(key);
  }));
  return router;
}
