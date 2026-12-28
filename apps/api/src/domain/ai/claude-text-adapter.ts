import { isRecord } from "@minori/contracts";

import { anthropicHeaders } from "../ai-keys/anthropic-api.js";
import type { ProviderApiKey } from "../ai-keys/encryption.js";
import { CLAUDE_TEXT_POLICY, claudeMaxTokens, isClaudeModelId } from "./claude-models.js";
import { claudeOutputSchema } from "./claude-output-schema.js";
import {
  BUSY_PROVIDER, REQUEST_NOT_SENT, exchangeWithProvider, isProviderConnection, isSendableRequest, readProviderError, rejectedRequest, unknownResult,
  unreadFailure, withoutBody, type ProviderConnection,
} from "./provider-http.js";
import type { JsonSchema, ProviderAdapter, ProviderRequest, ProviderResult, ProviderTokenUsage } from "./provider.js";

export interface ClaudeTextAdapterOptions extends ProviderConnection {
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
}

export interface ClaudeRequestBody {
  readonly model: string;
  readonly max_tokens: number;
  readonly service_tier: "standard_only";
  readonly output_config: {
    readonly effort: "low" | "medium" | "high";
    readonly format?: { readonly type: "json_schema"; readonly schema: JsonSchema };
  };
  readonly messages: readonly [{ readonly role: "user"; readonly content: string }];
}

const MAX_RESPONSE_BYTES = 1024 * 1024;
const OWN_SPEND_LIMIT_MESSAGES = ["You have reached your specified API usage limits", "You have reached your specified workspace API usage limits"];
const MONTHLY_SPEND_LIMIT_CODES: readonly unknown[] = ["enforced_spend_limit_reached", "contract_spend_limit_reached"];
const IGNORED_BLOCKS = new Set(["thinking", "redacted_thinking"]);

export function claudeRequestBody(modelId: string, request: ProviderRequest): ClaudeRequestBody | null {
  const schema = request.outputSchema === null ? undefined : claudeOutputSchema(request.outputSchema);
  if (schema === null) return null;
  return {
    model: modelId,
    max_tokens: claudeMaxTokens(request.maxOutputTokens),
    service_tier: "standard_only",
    output_config: {
      effort: CLAUDE_TEXT_POLICY.effort,
      ...(schema === undefined ? {} : { format: { type: "json_schema", schema } }),
    },
    messages: [{ role: "user", content: request.input }],
  };
}

function isTokenCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function decodeUsage(value: unknown): { readonly usage?: ProviderTokenUsage } {
  if (!isRecord(value)) return {};
  const { input_tokens: inputTokens, output_tokens: outputTokens, cache_creation_input_tokens: cacheWrites, cache_read_input_tokens: cacheReads } = value;
  const usesCache = [cacheWrites, cacheReads].some((tokens) => tokens !== undefined && tokens !== null && tokens !== 0);
  if (!isTokenCount(inputTokens) || !isTokenCount(outputTokens) || usesCache) return {};
  return { usage: { inputTokens, outputTokens, regionalRate: value.inference_geo !== "global" } };
}

function lastText(content: readonly unknown[]): string | null | undefined {
  let text: string | null = null;
  for (const block of content) {
    if (!isRecord(block) || typeof block.type !== "string") return undefined;
    if (IGNORED_BLOCKS.has(block.type)) continue;
    if (block.type !== "text" || typeof block.text !== "string") return undefined;
    text = block.text;
  }
  return text;
}

function decodeMessage(value: unknown): ProviderResult {
  if (!isRecord(value) || value.type !== "message" || value.role !== "assistant" || !Array.isArray(value.content)) {
    return unknownResult("provider_result_invalid");
  }
  const usage = decodeUsage(value.usage);
  switch (value.stop_reason) {
    case "refusal": return { kind: "refused", refusalCode: "provider_refusal", ...usage };
    case "max_tokens":
    case "model_context_window_exceeded": return { kind: "repairable_failure", reason: "constraint_violation", ...usage };
    case "schema_enforcement_failed": return { kind: "repairable_failure", reason: "schema_invalid", ...usage };
    case "end_turn": {
      const output = lastText(value.content);
      if (output === undefined) return unknownResult("provider_result_invalid");
      return output === null || output.trim().length === 0
        ? { kind: "repairable_failure", reason: "empty_output", ...usage }
        : { kind: "succeeded", output, delivery: "complete", ...usage };
    }
    default: return unknownResult("provider_result_invalid");
  }
}

function reachedOwnSpendLimit(error: Readonly<Record<string, unknown>>): boolean {
  const { type, message } = error;
  return type === "invalid_request_error" && typeof message === "string" && OWN_SPEND_LIMIT_MESSAGES.some((start) => message.startsWith(start));
}

function errorCode(error: Readonly<Record<string, unknown>>): unknown {
  return isRecord(error.details) ? error.details.error_code : undefined;
}

async function classifyFailure(response: Response): Promise<ProviderResult> {
  const { status } = response;
  switch (status) {
    case 400: return reachedOwnSpendLimit(await readProviderError(response)) ? rejectedRequest("quota_exhausted", "billing_blocked") : rejectedRequest("invalid_request");
    case 401: return rejectedRequest("forbidden", (await readProviderError(response)).type === "authentication_error" ? "key_rejected" : undefined);
    case 402: return withoutBody(response, rejectedRequest("quota_exhausted", "billing_blocked"));
    case 403: return rejectedRequest("forbidden", (await readProviderError(response)).type === "permission_error" ? "permission_denied" : undefined);
    case 404: return rejectedRequest("unsupported_model", (await readProviderError(response)).type === "not_found_error" ? "model_unavailable" : undefined);
    case 429: return MONTHLY_SPEND_LIMIT_CODES.includes(errorCode(await readProviderError(response))) ? rejectedRequest("quota_exhausted", "billing_blocked") : BUSY_PROVIDER;
    case 529: return (await readProviderError(response)).type === "overloaded_error" ? BUSY_PROVIDER : unknownResult("provider_execution_state_unknown");
    default: return unreadFailure(response);
  }
}

export function createClaudeTextAdapter(options: ClaudeTextAdapterOptions): ProviderAdapter {
  const { apiKey, modelId } = options;
  if (!isClaudeModelId(modelId) || !isProviderConnection(options)) throw new Error("invalid_claude_text_configuration");
  return {
    id: "claude",
    modelId,
    capabilities: new Set(["text", "structured_output"]),
    async execute(request, signal) {
      if (!isSendableRequest(request, CLAUDE_TEXT_POLICY.maxPromptBytes)) return REQUEST_NOT_SENT;
      const body = claudeRequestBody(modelId, request);
      if (body === null) return REQUEST_NOT_SENT;
      return exchangeWithProvider(options, {
        url: "https://api.anthropic.com/v1/messages",
        headers: () => anthropicHeaders(apiKey),
        body,
        maxResponseBytes: MAX_RESPONSE_BYTES,
        requestId: { header: "request-id" },
        decode: decodeMessage,
        classifyFailure,
      }, signal);
    },
  };
}
