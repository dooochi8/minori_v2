import { isExportFormat, isExportScope, type ExportJob } from "@minori/contracts";
import { Hono, type Context } from "hono";

import { ExportError, ExportService, type ExportPrincipal, type ExportRequest } from "../../domain/export/export-service.js";
import type { RequestBody } from "../request-body.js";

type Environment = { Bindings: CloudflareBindings };

export interface ExportRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<ExportPrincipal | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const IDEMPOTENCY_KEY = /^[\x21-\x7e]{16,128}$/u;

function identifier(value: unknown): value is string {
  return typeof value === "string" && IDENTIFIER.test(value);
}

function invalid(): never {
  throw new ExportError(400, "INVALID_REQUEST");
}

function errorMessage(error: ExportError): string {
  switch (error.code) {
    case "INVALID_REQUEST": return "入力内容を確認してください。";
    case "VERIFIED_SESSION_REQUIRED": return "メール確認済みのログインが必要です。";
    case "EXPORT_FORBIDDEN": return "この園のデータを書き出す権限がありません。";
    case "EXPORT_NOT_FOUND": return "書き出しが見つからないか、期限が切れています。もう一度書き出してください。";
    case "EXPORT_TOO_LARGE": return "書き出す量が上限（各項目1000件・本文の合計8MB）を超えています。";
    case "IDEMPOTENCY_PAYLOAD_CONFLICT": return "同じ操作キーで別の内容が送られました。";
    case "AUTHORIZATION_CHANGED": return "所属や権限が変わりました。画面を開き直してください。";
    default: return "書き出しを現在利用できません。";
  }
}

function parseRequest(value: unknown): ExportRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) invalid();
  if (!Object.keys(value).every((key) => key === "organization_id" || key === "scope" || key === "format")) invalid();
  if (!("organization_id" in value) || !("scope" in value) || !("format" in value)) invalid();
  const { organization_id: organizationId, scope, format } = value;
  if (!identifier(organizationId) || !isExportScope(scope) || !isExportFormat(format)) invalid();
  return { organizationId, scope, format };
}

function contentDisposition(filename: string): string {
  return `attachment; filename="${filename}"`;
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
        return context.json({ code: "UNTRUSTED_ORIGIN", message: "この送信元からは操作できません。" }, 403);
      }
      if (new URL(context.req.url).search !== "") invalid();
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !identifier(session.sessionId) || !identifier(session.userId)) {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: "メール確認済みのログインが必要です。" }, 401);
      }
      return await operation(new ExportService(context.env.DB, session, options.now?.() ?? Date.now()));
    } catch (error) {
      if (error instanceof ExportError) return context.json({ code: error.code, message: errorMessage(error) }, error.status);
      return context.json({ code: "EXPORT_UNAVAILABLE", message: "書き出しを現在利用できません。" }, 503);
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
    if (!identifier(exportId)) invalid();
    const file = await service.deliver(exportId);
    return context.body(file.body, 200, {
      "content-type": file.contentType,
      "content-disposition": contentDisposition(file.filename),
      "x-content-type-options": "nosniff",
    });
  }));

  return router;
}
