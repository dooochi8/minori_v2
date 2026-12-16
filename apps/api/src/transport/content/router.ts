import { Hono, type Context } from "hono";

import {
  TextDocumentsError,
  TextDocumentsRepository,
  type ShareCursor,
  type TextPrincipal,
} from "../../domain/content/text-documents.js";
import type { RequestBody } from "../request-body.js";
import { systemClock } from "../../platform/clock.js";
import { isArtifactCopyEvent } from "../../domain/kpi/artifact-usage.js";

type Environment = { Bindings: CloudflareBindings };
type RouteReply = Readonly<{ body: unknown; status: HttpStatus }> | Readonly<{ noContent: true }>;
type HttpStatus = 200 | 201 | 400 | 401 | 403 | 404 | 409 | 503;

export interface TextDocumentsRouterOptions {
  readonly getVerifiedSession: (request: Request, bindings: CloudflareBindings) => Promise<TextPrincipal | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  /** The parent supplies the bounded TEXT_HTTP_MAX_BYTES JSON reader. */
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly now?: () => number;
}

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 256 && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value < Number.MAX_SAFE_INTEGER;
}
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function keys(value: Record<string, unknown>, allowed: string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}
function invalid(): never { throw new TextDocumentsError(400, "INVALID_REQUEST"); }
function parameter(context: Context<Environment>, name: string): string {
  const value = context.req.param(name);
  if (!identifier(value)) invalid();
  return value;
}
function key(context: Context<Environment>): string {
  const value = context.req.header("idempotency-key");
  if (typeof value !== "string" || !/^[\x21-\x7e]{16,128}$/u.test(value)) invalid();
  return value;
}
function parseCursor(value: string | undefined): ShareCursor | undefined {
  if (value === undefined) return undefined;
  if (value.length > 512 || !/^[A-Za-z0-9_-]+$/u.test(value)) invalid();
  let decoded: string;
  try { decoded = atob(value.replaceAll("-", "+").replaceAll("_", "/")); } catch { invalid(); }
  const [createdAt, id, extra] = decoded.split("|");
  if (extra !== undefined || !identifier(id) || !createdAt || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(createdAt) ||
    !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) invalid();
  return { createdAt, id };
}

export function createTextDocumentsRouter(options: TextDocumentsRouterOptions) {
  const router = new Hono<Environment>();
  router.use("*", async (context, next) => {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    await next();
  });

  async function handle(context: Context<Environment>, mutation: boolean,
    operation: (repository: TextDocumentsRepository) => Promise<RouteReply>): Promise<Response> {
    try {
      if ((mutation || context.req.header("origin")) && !options.isTrustedOrigin(context.req.raw, context.env)) {
        return context.json({ code: "UNTRUSTED_ORIGIN", message: "この送信元からは操作できません。" }, 403);
      }
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (!session || !identifier(session.sessionId) || !identifier(session.userId)) {
        return context.json({ code: "VERIFIED_SESSION_REQUIRED", message: "メール確認済みのログインが必要です。" }, 401);
      }
      const organizationId = context.req.header("x-minori-organization-id");
      if (!identifier(organizationId)) invalid();
      const repository = new TextDocumentsRepository(context.env.DB, session, options.now?.() ?? systemClock.epochMs(), organizationId);
      const result = await operation(repository);
      if ("noContent" in result) return context.body(null, 204);
      return context.json(result.body, result.status);
    } catch (error) {
      if (error instanceof TextDocumentsError) {
        return context.json({ code: error.code, message: error.status === 409 ? "内容が更新されています。再取得して確認してください。" : "対象と入力内容を確認してください。" }, error.status);
      }
      return context.json({ code: "CONTENT_UNAVAILABLE", message: "文書を現在利用できません。" }, 503);
    }
  }
  async function optionalBody(context: Context<Environment>): Promise<Record<string, unknown> | undefined> {
    let received: RequestBody;
    try { received = await options.readBody(context.req.raw); } catch { invalid(); }
    if (received.kind === "absent") return undefined;
    if (!record(received.value)) invalid();
    return received.value;
  }
  async function body(context: Context<Environment>): Promise<Record<string, unknown>> {
    return await optionalBody(context) ?? invalid();
  }
  function noQuery(context: Context<Environment>): void {
    if (new URL(context.req.url).search !== "") invalid();
  }

  router.get("/artifacts/:artifactId", (context) => handle(context, false, async (repository) => {
    noQuery(context);
    return { body: await repository.getArtifact(parameter(context, "artifactId")), status: 200 };
  }));
  router.post("/artifacts/:artifactId/drafts", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const input = await optionalBody(context);
    if (input !== undefined && (!keys(input, ["initial_text"]) || typeof input.initial_text !== "string")) invalid();
    return repository.createDraft(parameter(context, "artifactId"), key(context), input?.initial_text as string | undefined);
  }));
  router.get("/drafts/:draftId", (context) => handle(context, false, async (repository) => {
    noQuery(context);
    return { body: await repository.getDraft(parameter(context, "draftId")), status: 200 };
  }));
  router.put("/drafts/:draftId", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const draftId = parameter(context, "draftId");
    const idempotencyKey = key(context);
    const input = await body(context);
    if (!keys(input, ["expected_revision", "text", "create_version"]) || !positive(input.expected_revision) || typeof input.text !== "string" ||
      (input.create_version !== undefined && typeof input.create_version !== "boolean")) invalid();
    return repository.saveDraft(draftId, idempotencyKey, input.expected_revision, input.text, input.create_version === true);
  }));
  router.get("/drafts/:draftId/versions", (context) => handle(context, false, async (repository) => {
    noQuery(context);
    return { body: await repository.listVersions(parameter(context, "draftId")), status: 200 };
  }));
  router.post("/drafts/:draftId/versions/:version/restore", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const draftId = parameter(context, "draftId");
    const rawVersion = context.req.param("version");
    const version = Number(rawVersion);
    if (!/^[1-9]\d*$/u.test(rawVersion) || !positive(version)) invalid();
    const idempotencyKey = key(context);
    const input = await body(context);
    if (!keys(input, ["expected_revision"]) || !positive(input.expected_revision)) invalid();
    return repository.restoreVersion(draftId, version, idempotencyKey, input.expected_revision);
  }));
  router.post("/artifacts/:artifactId/shares", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const artifactId = parameter(context, "artifactId");
    const idempotencyKey = key(context);
    const input = await body(context);
    if (!keys(input, ["visibility", "draft_revision", "draft_id"]) || !positive(input.draft_revision) ||
      (input.draft_id !== undefined && !identifier(input.draft_id)) ||
      (input.visibility !== "organization" && input.visibility !== "administrators")) invalid();
    return repository.createShare(artifactId, idempotencyKey, input.visibility, input.draft_revision, input.draft_id as string | undefined);
  }));
  router.post("/usage-events", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const input = await body(context);
    if (!keys(input, ["event", "artifact_id"]) || !isArtifactCopyEvent(input.event) || !identifier(input.artifact_id)) invalid();
    await repository.recordCopy(input.artifact_id);
    return { noContent: true };
  }));
  router.get("/shared-artifacts/:shareId", (context) => handle(context, false, async (repository) => {
    noQuery(context);
    return { body: await repository.getShare(parameter(context, "shareId")), status: 200 };
  }));
  router.delete("/shared-artifacts/:shareId", (context) => handle(context, true, async (repository) => {
    noQuery(context);
    const shareId = parameter(context, "shareId");
    const idempotencyKey = key(context);
    const input = await body(context);
    if (!keys(input, ["reason"]) || (input.reason !== undefined && (typeof input.reason !== "string" || [...input.reason].length > 1000))) invalid();
    return repository.removeShare(shareId, idempotencyKey, input.reason as string | undefined);
  }));
  router.get("/organizations/:organizationId/shared-artifacts", (context) => handle(context, false, async (repository) => {
    const organizationId = parameter(context, "organizationId");
    const query = new URL(context.req.url).searchParams;
    if ([...query.keys()].some((name) => !["visibility", "cursor"].includes(name)) || query.getAll("visibility").length > 1 || query.getAll("cursor").length > 1) invalid();
    const visibility = query.get("visibility") ?? undefined;
    if (visibility !== undefined && visibility !== "organization" && visibility !== "administrators") invalid();
    return { body: await repository.listShares(organizationId, visibility, parseCursor(query.get("cursor") ?? undefined)), status: 200 };
  }));
  return router;
}
