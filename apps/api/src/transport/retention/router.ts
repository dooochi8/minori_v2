import { isConversationRetentionDays, isRetentionDataType, type ConversationRetentionDays } from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  ConversationRetentionError,
  ConversationRetentionService,
  type RetentionPrincipal,
} from "../../domain/retention/conversation-retention.js";
import type { RequestBody } from "../request-body.js";

type Environment = { Bindings: CloudflareBindings };

export interface RetentionRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<RetentionPrincipal | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

const MESSAGES: Readonly<Record<ConversationRetentionError["status"], string>> = {
  400: "入力内容を確認してください。",
  401: "メール確認済みのログインが必要です。",
  403: "保持期間を変更できるのは園のownerだけです。",
  404: "園が見つかりません。",
  409: "保持期間の設定が更新されています。再取得して確認してください。",
  503: "保持期間の設定を現在利用できません。",
};

const CODE_MESSAGES: Readonly<Record<string, string>> = {
  RETENTION_CHANGE_PENDING: "すでに予約中の変更があります。取り消してから、もう一度お試しください。",
  RETENTION_CHANGE_APPLYING: "前の変更を既存のデータに適用しています。しばらくしてから、もう一度お試しください。",
  RETENTION_UNCHANGED: "現在と同じ保持期間です。",
  IDEMPOTENCY_PAYLOAD_CONFLICT: "同じ操作キーで異なる内容が送られました。",
  IDEMPOTENCY_RESULT_EXPIRED: "この操作の結果は保存期間を過ぎました。再取得して確認してください。",
};

function invalid(code = "INVALID_REQUEST"): never {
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

export function createRetentionRouter(options: RetentionRouterOptions) {
  const router = new Hono<Environment>();

  async function handle(context: Context<Environment>, mutation: boolean,
    operation: (service: ConversationRetentionService) => Promise<unknown>): Promise<Response> {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      if ((mutation || context.req.header("origin")) && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return context.json({ code: "UNTRUSTED_ORIGIN", message: "この送信元からは操作できません。" }, 403);
      }
      if (new URL(context.req.url).search !== "") invalid();
      const organizationId = context.req.param("organizationId");
      if (!identifier(organizationId)) invalid();
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !identifier(session.sessionId) || !identifier(session.userId)) {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: MESSAGES[401] }, 401);
      }
      const service = new ConversationRetentionService(context.env.DB, session, options.now?.() ?? Date.now(), organizationId);
      return context.json(await operation(service), 200);
    } catch (error) {
      if (error instanceof ConversationRetentionError) return context.json({ code: error.code, message: CODE_MESSAGES[error.code] ?? MESSAGES[error.status] }, error.status);
      return context.json({ code: "RETENTION_UNAVAILABLE", message: MESSAGES[503] }, 503);
    }
  }

  async function requestedDays(context: Context<Environment>): Promise<ConversationRetentionDays> {
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind === "absent") invalid();
    const input = received.value;
    if (typeof input !== "object" || input === null || Array.isArray(input)) invalid();
    const keys = Object.keys(input);
    if (keys.length !== 2 || !("data_type" in input) || !("days" in input)) invalid();
    if (!isRetentionDataType(input.data_type)) invalid();
    if (input.data_type !== "conversation") invalid("RETENTION_DATA_TYPE_UNSUPPORTED");
    if (!isConversationRetentionDays(input.days)) invalid("RETENTION_DAYS_NOT_ALLOWED");
    return input.days;
  }

  router.get("/organizations/:organizationId/retention-policy", (context) =>
    handle(context, false, (service) => service.read()));
  router.post("/organizations/:organizationId/retention-policy/preview", (context) => handle(context, true, async (service) => {
    idempotencyKey(context);
    return service.preview(await requestedDays(context));
  }));
  router.patch("/organizations/:organizationId/retention-policy", (context) => handle(context, true, async (service) => {
    const key = idempotencyKey(context);
    return service.schedule(await requestedDays(context), key);
  }));
  router.delete("/organizations/:organizationId/retention-policy/pending", (context) => handle(context, true, async (service) => {
    const key = idempotencyKey(context);
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind !== "absent") invalid();
    return service.cancel(key);
  }));
  return router;
}
