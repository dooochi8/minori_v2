import {
  decodeAiKeyDeletion,
  decodeAiKeyRecheck,
  decodeAiKeyRegistration,
  isAiKeyProvider,
  isApiIdentifier,
  type AiKeyErrorCode,
  type AiKeyProvider,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import { resolveAiKeyring } from "../../domain/ai-keys/encryption.js";
import { createProviderKeyConfirmation, type ProviderFetch } from "../../domain/ai-keys/provider-confirmation.js";
import { AiKeyError, createAiKeyService, type PasswordVerification } from "../../domain/ai-keys/service.js";
import { systemClock } from "../../platform/clock.js";
import { errorName } from "../../platform/failure.js";
import type { VerifiedSessionResolver } from "../../session-state.js";
import type { RequestBody } from "../request-body.js";

type Environment = { Bindings: CloudflareBindings };

export interface AiKeysRouterOptions {
  readonly getVerifiedSession: VerifiedSessionResolver;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly readBody: (request: Request) => Promise<RequestBody>;
  readonly verifyPassword: (request: Request, bindings: CloudflareBindings, password: string) => Promise<PasswordVerification>;
  readonly fetchProvider?: ProviderFetch;
  readonly now?: () => number;
}

type RefusalStatus = 400 | 401 | 403 | 404 | 409 | 422 | 429 | 503;

const REFUSALS: Readonly<Record<AiKeyErrorCode, Readonly<{ status: RefusalStatus; message: string }>>> = {
  INVALID_REQUEST: { status: 400, message: "入力内容を確認してください。" },
  AI_KEY_FORMAT_INVALID: { status: 400, message: "APIキーの形を確認してください。途中に空白や全角の文字があると登録できません。" },
  AI_KEY_PAID_CONFIRMATION_REQUIRED: { status: 400, message: "請求先を設定した有料のキーであることを確かめてください。" },
  VERIFIED_SESSION_REQUIRED: { status: 401, message: "メール確認済みのログインが必要です。" },
  UNTRUSTED_ORIGIN: { status: 403, message: "この送信元からは操作できません。" },
  REAUTHENTICATION_FAILED: { status: 403, message: "パスワードを確認してください。" },
  AI_KEY_OWNER_REQUIRED: { status: 403, message: "APIキーを変更できるのは園のownerだけです。" },
  AI_KEY_PROVIDER_NOT_FOUND: { status: 404, message: "このAI事業者のキーは扱っていません。" },
  ORGANIZATION_NOT_FOUND: { status: 404, message: "園が見つかりません。" },
  AI_KEY_CHANGED: { status: 409, message: "APIキーの登録が更新されています。再取得して確認してください。" },
  AI_KEY_REJECTED: { status: 422, message: "このAPIキーはAI事業者に受け付けられませんでした。キーを確認してください。" },
  REAUTHENTICATION_LIMITED: { status: 429, message: "パスワードの入力を続けて間違えたため、しばらく操作できません。" },
  AI_KEY_CONFIRMATION_LIMITED: { status: 429, message: "APIキーの確認の回数が上限に達しました。しばらく待ってからお試しください。" },
  AI_KEY_UNCONFIRMED: { status: 503, message: "いまはAPIキーを確認できませんでした。登録は変わっていません。しばらくしてからもう一度お試しください。" },
  REAUTHENTICATION_UNAVAILABLE: { status: 503, message: "いまはパスワードを確認できません。しばらくしてからもう一度お試しください。" },
  AI_KEY_REGISTRATION_CLOSED: { status: 503, message: "いまはAPIキーの登録を受け付けていません。" },
  AI_KEY_UNAVAILABLE: { status: 503, message: "APIキーの設定を現在利用できません。" },
};

type AiKeyService = ReturnType<typeof createAiKeyService>;

export function createAiKeysRouter(options: AiKeysRouterOptions) {
  const router = new Hono<Environment>();
  const confirmProviderApiKey = createProviderKeyConfirmation(options.fetchProvider ?? ((url, init) => fetch(url, init)));

  function refuse(context: Context<Environment>, error: AiKeyError): Response {
    const { status, message } = REFUSALS[error.code];
    if (error.retryAfterSeconds !== undefined) context.header("retry-after", String(error.retryAfterSeconds));
    return context.json({ code: error.code, message }, status);
  }

  async function openService(context: Context<Environment>): Promise<AiKeyService> {
    const { raw: request } = context.req;
    const checksOrigin = request.method !== "GET" || request.headers.has("origin");
    if (checksOrigin && !options.isTrustedOrigin(request, context.env)) throw new AiKeyError("UNTRUSTED_ORIGIN");
    const organizationId = context.req.param("organizationId");
    if (!isApiIdentifier(organizationId) || new URL(request.url).search !== "") throw new AiKeyError("INVALID_REQUEST");
    const session = await options.getVerifiedSession(request, context.env);
    if (session === null) throw new AiKeyError("VERIFIED_SESSION_REQUIRED");
    return createAiKeyService({
      database: context.env.DB,
      attemptSecret: context.env.AUTH_SECRET,
      resolveKeyring: () => resolveAiKeyring(context.env),
      actor: { sessionId: session.sessionId, userId: session.userId, organizationId },
      now: options.now ?? systemClock.epochMs,
      confirmProviderApiKey,
      verifyPassword: (password) => options.verifyPassword(request, context.env, password),
    });
  }

  async function respond(context: Context<Environment>, operation: (service: AiKeyService) => Promise<object>): Promise<Response> {
    context.header("cache-control", "no-store");
    context.header("pragma", "no-cache");
    try {
      return context.json(await operation(await openService(context)), 200);
    } catch (error) {
      if (error instanceof AiKeyError) return refuse(context, error);
      console.error(JSON.stringify({ event: "ai_keys.unavailable", error: errorName(error) }));
      return refuse(context, new AiKeyError("AI_KEY_UNAVAILABLE"));
    }
  }

  function requestedProvider(context: Context<Environment>): AiKeyProvider {
    const provider = context.req.param("provider");
    if (!isAiKeyProvider(provider)) throw new AiKeyError("AI_KEY_PROVIDER_NOT_FOUND");
    return provider;
  }

  async function requestedChange(context: Context<Environment>): Promise<unknown> {
    const body = await options.readBody(context.req.raw).catch(() => null);
    if (body?.kind !== "json") throw new AiKeyError("INVALID_REQUEST");
    return body.value;
  }

  router.get("/organizations/:organizationId/ai-keys", (context) => respond(context, (service) => service.read()));

  router.put("/organizations/:organizationId/ai-keys/:provider", (context) => respond(context, async (service) => {
    const provider = requestedProvider(context);
    const decoded = decodeAiKeyRegistration(provider, await requestedChange(context));
    if (!decoded.ok) throw new AiKeyError(decoded.code);
    return service.register(provider, decoded.request);
  }));

  router.post("/organizations/:organizationId/ai-keys/:provider/recheck", (context) => respond(context, async (service) => {
    const provider = requestedProvider(context);
    const request = decodeAiKeyRecheck(await requestedChange(context));
    if (request === null) throw new AiKeyError("INVALID_REQUEST");
    return service.recheck(provider, request);
  }));

  router.post("/organizations/:organizationId/ai-keys/:provider/deletion", (context) => respond(context, async (service) => {
    const provider = requestedProvider(context);
    const request = decodeAiKeyDeletion(await requestedChange(context));
    if (request === null) throw new AiKeyError("INVALID_REQUEST");
    return service.remove(provider, request);
  }));

  return router;
}
