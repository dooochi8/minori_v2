import { EXPORT_LIMIT_LABEL, EXPORT_MAX_LIVE_JOBS, isApiIdentifier, isExportFormat, isExportScope, type ExportErrorCode, type ExportJob } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { ExportError, ExportService, type ExportPrincipal, type ExportRequest } from "../../domain/export/export-service.js";
import type { RequestBody } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";

type Environment = { Bindings: CloudflareBindings };

export interface ExportRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<ExportPrincipal | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

const IDEMPOTENCY_KEY = /^[\x21-\x7e]{16,128}$/u;

function invalid(): never {
  throw new ExportError("INVALID_REQUEST");
}

const ERROR_MESSAGES: Readonly<Record<ExportErrorCode, string>> = {
  INVALID_REQUEST: "入力内容を確認してください。",
  UNTRUSTED_ORIGIN: "この送信元からは操作できません。",
  VERIFIED_SESSION_REQUIRED: "メール確認済みのログインが必要です。",
  EXPORT_FORBIDDEN: "この園のデータを書き出す権限がありません。",
  EXPORT_MEMBERSHIP_CHANGED: "書き出しを受け付けた後に所属や権限が変わりました。もう一度書き出してください。",
  EXPORT_NOT_FOUND: "書き出しが見つからないか、期限が切れています。もう一度書き出してください。",
  EXPORT_TOO_LARGE: `書き出す量が上限（${EXPORT_LIMIT_LABEL}）を超えています。`,
  EXPORT_QUOTA_EXCEEDED: `書き出しは1時間に${EXPORT_MAX_LIVE_JOBS}回までです。時間をおいてもう一度お試しください。`,
  IDEMPOTENCY_PAYLOAD_CONFLICT: "同じ操作キーで別の内容が送られました。",
  AUTHORIZATION_CHANGED: "所属や権限が変わりました。画面を開き直してください。",
  EXPORT_UNAVAILABLE: "書き出しを現在利用できません。",
};

function parseRequest(value: unknown): ExportRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  if (!Object.keys(value).every((key) => key === "organization_id" || key === "scope" || key === "format")) invalid();
  if (!("organization_id" in value) || !("scope" in value) || !("format" in value)) invalid();
  const { organization_id: organizationId, scope, format } = value;
  if (!isApiIdentifier(organizationId) || !isExportScope(scope) || !isExportFormat(format)) invalid();
  return { organizationId, scope, format };
}

export function createExportRouter(options: ExportRouterOptions): Hono<Environment> {
  const router = new Hono<Environment>();

  async function handle(
    context: Context<Environment>,
    mutation: boolean,
    operation: (service: ExportService) => Promise<Response>,
  ): Promise<Response> {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      if ((mutation || context.req.header("origin")) && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return context.json({ code: "UNTRUSTED_ORIGIN", message: ERROR_MESSAGES.UNTRUSTED_ORIGIN }, 403);
      }
      if (new URL(context.req.url).search !== "") invalid();
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !isApiIdentifier(session.sessionId) || !isApiIdentifier(session.userId)) {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: ERROR_MESSAGES.VERIFIED_SESSION_REQUIRED }, 401);
      }
      return await operation(new ExportService(context.env.DB, session, options.now?.() ?? systemClock.epochMs()));
    } catch (error) {
      if (error instanceof ExportError) return context.json({ code: error.code, message: ERROR_MESSAGES[error.code] }, error.status);
      return context.json({ code: "EXPORT_UNAVAILABLE", message: ERROR_MESSAGES.EXPORT_UNAVAILABLE }, 503);
    }
  }

  router.post("/exports", (context) => handle(context, true, async (service) => {
    const key = context.req.header("idempotency-key");
    if (typeof key !== "string" || !IDEMPOTENCY_KEY.test(key)) invalid();
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind === "absent") invalid();
    const job: ExportJob = await service.create(parseRequest(received.value), key);
    return context.json(job, 202);
  }));

  router.get("/exports/:exportId", (context) => handle(context, false, async (service) => {
    const exportId = context.req.param("exportId");
    if (!isApiIdentifier(exportId)) invalid();
    const file = await service.deliver(exportId);
    return context.body(file.body, 200, {
      "content-type": file.contentType,
      "content-disposition": `attachment; filename="${file.filename}"`,
      "x-content-type-options": "nosniff",
    });
  }));

  return router;
}
