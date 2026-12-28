import {
  AI_FEATURE_SUSPENDED_CODE,
  AI_FEATURE_SUSPENDED_MESSAGE,
  EXTERNAL_AI_CONSENT_REQUIRED_CODE,
  EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE,
  isRecord,
  ORGANIZATION_AI_KEY_UNAVAILABLE_CODE,
  ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE,
  ORGANIZATION_COST_STOPPED_CODE,
  ORGANIZATION_COST_STOPPED_MESSAGE,
} from "@minori/contracts";
import { Hono, type Context } from "hono";

import {
  readAiAuthorizationSnapshot,
  type AiAuthorizationSnapshot,
  createDurableAiRepository,
  DurableAiRepositoryError,
} from "../../domain/ai/index.js";
import { isAiFeatureId, type AiFeatureId } from "../../domain/ai/feature.js";
import { requiredAiKeyProvider } from "../../domain/ai/provider-keys.js";
import { resolveAiKeyring } from "../../domain/ai-keys/encryption.js";
import { userHasCurrentExternalAiConsent } from "../../domain/consent/records.js";
import { advanceDueConversationRetentionThenRead, type ConversationRetentionStamp } from "../../domain/retention/conversation-retention.js";
import { UsageRepositoryError } from "../../domain/usage/repository.js";
import { createJstMonthlyPeriod } from "../../domain/usage/index.js";
import { systemClock } from "../../platform/clock.js";

type AppEnvironment = { Bindings: CloudflareBindings };

const MAX_IDENTIFIER_LENGTH = 128;
const MAX_INPUT_DEPTH = 8;
const MAX_INPUT_KEYS_PER_OBJECT = 64;
const MAX_INPUT_ARRAY_ITEMS = 64;
const MAX_INPUT_STRING_LENGTH = 4_096;
const RESERVED_INPUT_KEYS = new Set([
  "actor",
  "actorid",
  "actoruserid",
  "acceptedat",
  "budget",
  "creditlimit",
  "idempotency",
  "idempotencykey",
  "model",
  "modelid",
  "now",
  "organization",
  "organizationid",
  "provider",
  "providerid",
  "quota",
  "reservation",
  "reservationid",
  "run",
  "runid",
  "session",
  "sessionid",
  "time",
  "timestamp",
  "user",
  "userid",
]);

export type { AiFeatureId };

export interface AiAcceptanceFeatureConfig {
  readonly providerId: string;
  readonly modelId: string;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: number;
  readonly reservedProviderCostJpyMicros: number;
  readonly userCreditLimit: number;
  readonly providerCostJpyMicrosLimit: number;
  /** Feature-specific server-owned schema gate. Must return the literal true. */
  readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean;
}

export interface AiAcceptanceServerConfig {
  readonly features: Partial<Record<AiFeatureId, AiAcceptanceFeatureConfig>>;
}

export interface AiAcceptanceRouterOptions {
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<{ sessionId: string; userId: string } | null>;
  readonly isTrustedOrigin: (
    request: Request,
    bindings: CloudflareBindings,
  ) => boolean;
  readonly readJson: (request: Request) => Promise<unknown>;
  /** Missing configuration intentionally makes this route unavailable (503). */
  readonly serverConfig?: AiAcceptanceServerConfig;
  readonly now?: () => number;
  readonly onAccepted?: (context: Context<AppEnvironment>) => void;
}

interface ParsedBody {
  readonly featureId: AiFeatureId;
  readonly input: Readonly<Record<string, unknown>>;
  readonly fileIds: readonly string[];
  readonly parentRunId?: string;
  readonly canonicalJson: string;
}

async function readJsonOrNull(
  readJson: (request: Request) => Promise<unknown>,
  request: Request,
): Promise<unknown> {
  try {
    return await readJson(request);
  } catch {
    return null;
  }
}

function errorBody(code: string, message: string) {
  return { code, message };
}

function response(
  context: Context<AppEnvironment>,
  body: unknown,
  status: 202 | 400 | 401 | 403 | 404 | 409 | 410 | 429 | 503,
) {
  return context.json(body, status, {
    "cache-control": "no-store",
    pragma: "no-cache",
  });
}

function isIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_IDENTIFIER_LENGTH &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function normalizedKey(value: string): string {
  return value.toLowerCase().replace(/[-_]/gu, "");
}

function isReservedInputKey(value: string): boolean {
  return RESERVED_INPUT_KEYS.has(normalizedKey(value));
}

function isJsonValue(value: unknown, depth = 0, codePointStrings = false): boolean {
  if (depth > MAX_INPUT_DEPTH) return false;
  if (value === null || typeof value === "boolean") return true;
  if (typeof value === "string") return (codePointStrings ? [...value].length : value.length) <= MAX_INPUT_STRING_LENGTH;
  if (typeof value === "number") {
    return Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value));
  }
  if (Array.isArray(value)) {
    return (
      value.length <= MAX_INPUT_ARRAY_ITEMS &&
      value.every((item) => isJsonValue(item, depth + 1, codePointStrings))
    );
  }
  if (!isRecord(value)) return false;
  const keys = Object.keys(value);
  return (
    keys.length <= MAX_INPUT_KEYS_PER_OBJECT &&
    keys.every(
      (key) =>
        key.length > 0 &&
        key.length <= MAX_IDENTIFIER_LENGTH &&
        !isReservedInputKey(key) &&
        isJsonValue(value[key], depth + 1, codePointStrings),
    )
  );
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "number") {
    return JSON.stringify(value);
  }
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (!isRecord(value)) throw new Error("input is not JSON-serializable");
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

function parseFeatureId(value: unknown): AiFeatureId | null {
  return isAiFeatureId(value) ? value : null;
}

function parseBody(value: unknown): ParsedBody | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value).sort();
  if (
    keys.some((key) => !["feature_id", "file_ids", "input", "parent_run_id"].includes(key)) ||
    value.feature_id === undefined ||
    value.input === undefined
  ) {
    return null;
  }
  const featureId = parseFeatureId(value.feature_id);
  if (featureId === null || !isRecord(value.input) || !isJsonValue(value.input, 0, true)) {
    return null;
  }

  let fileIds: readonly string[] = [];
  if (value.file_ids !== undefined) {
    if (
      !Array.isArray(value.file_ids) ||
      value.file_ids.length > MAX_INPUT_ARRAY_ITEMS ||
      !value.file_ids.every((fileId) => isIdentifier(fileId))
    ) {
      return null;
    }
    fileIds = value.file_ids;
  }
  if (value.parent_run_id !== undefined && !isIdentifier(value.parent_run_id)) return null;
  const parent = value.parent_run_id === undefined ? {} : { parent_run_id: value.parent_run_id };
  const normalized = {
    ...parent,
    feature_id: featureId,
    input: value.input,
    file_ids: fileIds,
  };
  return {
    featureId,
    input: value.input,
    fileIds,
    canonicalJson: canonicalJson(normalized),
    ...(value.parent_run_id === undefined ? {} : { parentRunId: value.parent_run_id as string }),
  };
}

function validIdempotencyKey(value: string | null): value is string {
  return (
    value !== null &&
    value.length >= 16 &&
    value.length <= MAX_IDENTIFIER_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function validNow(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function currentJstPeriod(nowEpochMs: number) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "numeric",
  }).formatToParts(new Date(nowEpochMs));
  const year = Number(parts.find((part) => part.type === "year")?.value);
  const month = Number(parts.find((part) => part.type === "month")?.value);
  return createJstMonthlyPeriod(year, month);
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

function authorizationResponse(
  context: Context<AppEnvironment>,
  reason: "session_invalid" | "membership_inactive" | "state_invalid",
) {
  if (reason === "session_invalid") {
    return response(
      context,
      errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
      401,
    );
  }
  if (reason === "membership_inactive") {
    return response(
      context,
      errorBody("ORGANIZATION_ACCESS_DENIED", "この園へのアクセス権がありません。"),
      403,
    );
  }
  return response(
    context,
    errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
    503,
  );
}

function configIsValid(config: unknown): config is AiAcceptanceFeatureConfig {
  if (!isRecord(config)) return false;
  const {
    providerId,
    modelId,
    userCreditUnit,
    reservedUserCredits,
    reservedProviderCostJpyMicros,
    userCreditLimit,
    providerCostJpyMicrosLimit,
    validateInput,
  } = config;
  return (
    isIdentifier(providerId) &&
    isIdentifier(modelId) &&
    isIdentifier(userCreditUnit) &&
    typeof validateInput === "function" &&
    isNonnegativeSafeInteger(reservedUserCredits) &&
    isNonnegativeSafeInteger(reservedProviderCostJpyMicros) &&
    reservedProviderCostJpyMicros >= 1 &&
    isNonnegativeSafeInteger(userCreditLimit) &&
    userCreditLimit >= reservedUserCredits &&
    isNonnegativeSafeInteger(providerCostJpyMicrosLimit) &&
    providerCostJpyMicrosLimit >= reservedProviderCostJpyMicros
  );
}

export type AiAcceptanceFeatureSettings = Omit<AiAcceptanceFeatureConfig, "validateInput">;

const FEATURE_SETTING_KEY_SET: Readonly<Record<keyof AiAcceptanceFeatureSettings, true>> = {
  providerId: true,
  modelId: true,
  userCreditUnit: true,
  reservedUserCredits: true,
  reservedProviderCostJpyMicros: true,
  userCreditLimit: true,
  providerCostJpyMicrosLimit: true,
};

function isFeatureSettingKey(key: string): key is keyof AiAcceptanceFeatureSettings {
  return Object.hasOwn(FEATURE_SETTING_KEY_SET, key);
}

export const AI_ACCEPTANCE_FEATURE_SETTING_KEYS: readonly (keyof AiAcceptanceFeatureSettings)[] =
  Object.keys(FEATURE_SETTING_KEY_SET).filter(isFeatureSettingKey);

export function parseAiAcceptanceFeatureConfig(
  value: unknown,
  validateInput: AiAcceptanceFeatureConfig["validateInput"],
): AiAcceptanceFeatureConfig | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (
    keys.length !== AI_ACCEPTANCE_FEATURE_SETTING_KEYS.length ||
    !AI_ACCEPTANCE_FEATURE_SETTING_KEYS.every((key) => keys.includes(key))
  ) return null;
  const config = { ...value, validateInput };
  return configIsValid(config) ? config : null;
}

function isNonnegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function createAiAcceptanceRouter(
  options: AiAcceptanceRouterOptions,
): Hono<AppEnvironment> {
  const router = new Hono<AppEnvironment>();

  const acceptRun = async (context: Context<AppEnvironment>, organizationId: string, request: Request, regenerationRequestFingerprint?: string) => {
    if (!isIdentifier(organizationId)) {
      return response(
        context,
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }

    try {
      if (options.isTrustedOrigin(request, context.env) !== true) {
        return response(
          context,
          errorBody("UNTRUSTED_ORIGIN", "この送信元からはAIを実行できません。"),
          403,
        );
      }
    } catch {
      return response(
        context,
        errorBody("UNTRUSTED_ORIGIN", "この送信元からはAIを実行できません。"),
        403,
      );
    }

    const idempotencyKey = request.headers.get("idempotency-key");
    if (!validIdempotencyKey(idempotencyKey)) {
      return response(
        context,
        errorBody("INVALID_REQUEST", "Idempotency-Keyを確認してください。"),
        400,
      );
    }

    let verifiedSession: { sessionId: string; userId: string } | null;
    try {
      verifiedSession = await options.getVerifiedSession(request, context.env);
    } catch {
      return response(
        context,
        errorBody("AUTHENTICATION_UNAVAILABLE", "認証サービスを現在利用できません。"),
        503,
      );
    }
    if (
      verifiedSession === null ||
      !isIdentifier(verifiedSession.sessionId) ||
      !isIdentifier(verifiedSession.userId)
    ) {
      return response(
        context,
        errorBody("VERIFIED_SESSION_REQUIRED", "メール確認済みのログインが必要です。"),
        401,
      );
    }

    if (
      options.serverConfig === undefined ||
      !isRecord(options.serverConfig) ||
      !isRecord(options.serverConfig.features)
    ) {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }

    const parsedBody = parseBody(await readJsonOrNull(options.readJson, request));
    if (parsedBody === null) {
      return response(
        context,
        errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
        400,
      );
    }
    if (parsedBody.fileIds.length > 0) {
      return response(
        context,
        errorBody("AI_FILE_INPUT_UNAVAILABLE", "添付ファイル付きAI受付は準備中です。"),
        503,
      );
    }

    const featureConfig = options.serverConfig.features[parsedBody.featureId];
    if (featureConfig === undefined || !configIsValid(featureConfig)) {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "このAI機能は現在利用できません。"),
        503,
      );
    }
    let featureInputAccepted: boolean;
    try {
      featureInputAccepted = featureConfig.validateInput(parsedBody.input) === true;
    } catch {
      featureInputAccepted = false;
    }
    if (!featureInputAccepted) {
      return response(
        context,
        errorBody("INVALID_FEATURE_INPUT", "機能の入力内容を確認してください。"),
        400,
      );
    }

    const nowEpochMs = options.now?.() ?? systemClock.epochMs();
    if (!validNow(nowEpochMs)) {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }
    const acceptedAt = new Date(nowEpochMs).toISOString();
    let authorization: AiAuthorizationSnapshot;
    try {
      const checked = await readAiAuthorizationSnapshot(context.env.DB, {
        sessionId: verifiedSession.sessionId,
        userId: verifiedSession.userId,
        organizationId,
        nowEpochMs,
      });
      if (!checked.ok) return authorizationResponse(context, checked.reason);
      authorization = checked.snapshot;
      if (!(await userHasCurrentExternalAiConsent(context.env.DB, verifiedSession.userId))) {
        return response(
          context,
          errorBody(EXTERNAL_AI_CONSENT_REQUIRED_CODE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE),
          403,
        );
      }
    } catch {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }

    if (requiredAiKeyProvider(featureConfig.providerId) !== null && (await resolveAiKeyring(context.env)).kind !== "ready") {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }

    let inputRetention: ConversationRetentionStamp;
    try {
      inputRetention = await advanceDueConversationRetentionThenRead(context.env.DB, organizationId, nowEpochMs);
    } catch {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }

    let payloadFingerprint: string;
    try {
      payloadFingerprint = await sha256Hex(parsedBody.canonicalJson);
    } catch {
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }

    let accepted: Awaited<ReturnType<ReturnType<typeof createDurableAiRepository>["acceptRun"]>>;
    try {
      accepted = await createDurableAiRepository(context.env.DB).acceptRun({
        organizationId,
        userId: verifiedSession.userId,
        featureId: parsedBody.featureId,
        ...(regenerationRequestFingerprint === undefined ? {} : { regenerationRequestFingerprint }),
        ...(parsedBody.parentRunId === undefined ? {} : { parentRunId: parsedBody.parentRunId }),
        operation: `form-run:${parsedBody.featureId}`,
        idempotencyKey,
        payloadFingerprint,
        acceptedAt,
        providerId: featureConfig.providerId,
        modelId: featureConfig.modelId,
        inputJson: parsedBody.canonicalJson,
        inputRetention,
        authorization,
        usage: {
          userCreditLimit: featureConfig.userCreditLimit,
          providerCostJpyMicrosLimit: featureConfig.providerCostJpyMicrosLimit,
          reservation: {
            period: currentJstPeriod(nowEpochMs),
            userCreditUnit: featureConfig.userCreditUnit,
            reservedUserCredits: featureConfig.reservedUserCredits,
            reservedProviderCostJpyMicros:
              featureConfig.reservedProviderCostJpyMicros,
          },
        },
      });
    } catch (error) {
      if (error instanceof DurableAiRepositoryError) {
        if (error.code === "IDEMPOTENCY_PAYLOAD_CONFLICT") {
          return response(
            context,
            errorBody("IDEMPOTENCY_CONFLICT", "同じキーで別の入力は受付できません。"),
            409,
          );
        }
        if (error.code === "AUTHORIZATION_CONFLICT") {
          return response(
            context,
            errorBody("ORGANIZATION_ACCESS_DENIED", "この園へのアクセス権がありません。"),
            403,
          );
        }
        if (error.code === "FEATURE_SUSPENDED") {
          return response(
            context,
            errorBody(AI_FEATURE_SUSPENDED_CODE, AI_FEATURE_SUSPENDED_MESSAGE),
            403,
          );
        }
        if (error.code === "ORGANIZATION_AI_KEY_UNAVAILABLE") {
          return response(
            context,
            errorBody(ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE),
            403,
          );
        }
        if (error.code === "ORGANIZATION_COST_STOPPED") {
          return response(context, errorBody(ORGANIZATION_COST_STOPPED_CODE, ORGANIZATION_COST_STOPPED_MESSAGE), 429);
        }
        if (error.code === "INVALID_INPUT") {
          return response(
            context,
            errorBody("INVALID_REQUEST", "入力内容を確認してください。"),
            400,
          );
        }
      }
      if (error instanceof UsageRepositoryError && error.code === "QUOTA_EXCEEDED") {
        return response(
          context,
          errorBody("QUOTA_EXCEEDED", "利用枠を超えています。"),
          429,
        );
      }
      return response(
        context,
        errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"),
        503,
      );
    }
    options.onAccepted?.(context);
    return response(
      context,
      {
        run_id: accepted.run.id,
        conversation_id: null,
        turn_id: null,
        parent_run_id: accepted.run.parentRunId,
        status: accepted.run.status,
      },
      202,
    );
  };

  router.post("/organizations/:organizationId/ai-runs", (context) => acceptRun(context, context.req.param("organizationId"), context.req.raw));

  router.post("/ai-runs/:runId/regenerations", async (context) => {
    const runId = context.req.param("runId");
    if (!isIdentifier(runId)) return response(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
    try {
      if (!options.isTrustedOrigin(context.req.raw, context.env)) return response(context, errorBody("UNTRUSTED_ORIGIN", "この送信元からはAIを実行できません。"), 403);
      const session = await options.getVerifiedSession(context.req.raw, context.env);
      if (session === null) return response(context, errorBody("VERIFIED_SESSION_REQUIRED", "ログインが必要です。"), 401);
      const repository = createDurableAiRepository(context.env.DB);
      const parent = await repository.getRun(runId);
      if (parent === null || parent.userId !== session.userId) return response(context, errorBody("RUN_NOT_FOUND", "実行結果が見つかりません。"), 404);
      const nowEpochMs = options.now?.() ?? systemClock.epochMs();
      const authorization = await readAiAuthorizationSnapshot(context.env.DB, { sessionId: session.sessionId, userId: session.userId, organizationId: parent.organizationId, nowEpochMs });
      if (!authorization.ok) return authorizationResponse(context, authorization.reason);
      const featureId = parseFeatureId(parent.featureId);
      if (featureId === null || !isRecord(options.serverConfig) || !isRecord(options.serverConfig.features) || !configIsValid(options.serverConfig.features[featureId])) return response(context, errorBody("AI_UNAVAILABLE", "このAI機能は現在利用できません。"), 503);
      const body = await readJsonOrNull(options.readJson, context.req.raw);
      if (!isRecord(body) || Object.keys(body).some((key) => key !== "input_override") || (body.input_override !== undefined && (!isRecord(body.input_override) || !isJsonValue(body.input_override, 0, true)))) return response(context, errorBody("INVALID_REQUEST", "入力内容を確認してください。"), 400);
      const idempotencyKey = context.req.header("idempotency-key") ?? null;
      if (!validIdempotencyKey(idempotencyKey)) return response(context, errorBody("INVALID_REQUEST", "Idempotency-Keyを確認してください。"), 400);
      const requestFingerprint = await sha256Hex(canonicalJson({ parent_run_id: parent.id, ...body }));
      try {
        const existing = await repository.findRegenerationReceipt({ organizationId: parent.organizationId, userId: session.userId, featureId: parent.featureId, parentRunId: parent.id, idempotencyKey, requestFingerprint, authorization: authorization.snapshot });
        if (existing !== null) return response(context, { run_id: existing.id, conversation_id: null, turn_id: null, parent_run_id: existing.parentRunId, status: existing.status }, 202);
      } catch (error) {
        if (error instanceof DurableAiRepositoryError && error.code === "IDEMPOTENCY_PAYLOAD_CONFLICT") return response(context, errorBody("IDEMPOTENCY_CONFLICT", "同じキーで別の入力は受付できません。"), 409);
        throw error;
      }
      const previous = body.input_override === undefined ? await repository.getRunInput(runId, { organizationId: parent.organizationId, userId: session.userId, now: new Date(nowEpochMs).toISOString() }) : null;
      const previousBody: unknown = previous === null ? null : JSON.parse(previous.inputJson);
      const input = body.input_override ?? (isRecord(previousBody) ? previousBody.input : undefined);
      if (input === undefined) return response(context, errorBody("RUN_INPUT_EXPIRED", "元の入力の保存期限が過ぎています。入力を指定して再生成してください。"), 410);
      const url = new URL(context.req.url);
      url.pathname = `/organizations/${encodeURIComponent(parent.organizationId)}/ai-runs`;
      const forwarded = new Request(url, { method: "POST", headers: context.req.raw.headers, body: JSON.stringify({ feature_id: parent.featureId, input, parent_run_id: parent.id }) });
      return acceptRun(context, parent.organizationId, forwarded, requestFingerprint);
    } catch {
      return response(context, errorBody("AI_UNAVAILABLE", "AI受付を現在利用できません。"), 503);
    }
  });

  return router;
}

export default createAiAcceptanceRouter;
