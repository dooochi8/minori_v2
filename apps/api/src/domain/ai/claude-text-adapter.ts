import { isNonNegativeInteger, isPositiveInteger, isRecord } from "@minori/contracts";

import { systemClock } from "../../platform/clock.js";
import { anthropicHeaders } from "../ai-keys/anthropic-api.js";
import type { ProviderApiKey } from "../ai-keys/encryption.js";
import { CLAUDE_TEXT_POLICY, claudeMaxTokens, isClaudeModelId } from "./claude-models.js";
import { claudeOutputSchema } from "./claude-output-schema.js";
import { CLAUDE_SEARCH_POLICY, claudeSearchTool, readClaudeTurn, searchIsDisabled, type ClaudeSearchTool } from "./claude-web-search.js";
import {
  BUSY_PROVIDER, REQUEST_NOT_SENT, exchangeWithProvider, isProviderConnection, isSendableRequest, readProviderError, rejectedRequest, unknownResult,
  unreadFailure, withoutBody, type ProviderConnection,
} from "./provider-http.js";
import type { JsonSchema, ProviderAdapter, ProviderRequest, ProviderResult, ProviderTokenUsage } from "./provider.js";

export interface ClaudeTextAdapterOptions extends ProviderConnection {
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
  readonly now?: () => string;
}

type ClaudeMessage =
  | { readonly role: "user"; readonly content: string }
  | { readonly role: "assistant"; readonly content: readonly unknown[] };

export interface ClaudeRequestBody {
  readonly model: string;
  readonly max_tokens: number;
  readonly service_tier: "standard_only";
  readonly output_config: {
    readonly effort: "low" | "medium" | "high";
    readonly format?: { readonly type: "json_schema"; readonly schema: JsonSchema };
  };
  readonly tools?: readonly [ClaudeSearchTool];
  readonly messages: readonly [ClaudeMessage, ...ClaudeMessage[]];
}

const MAX_RESPONSE_BYTES = 1024 * 1024;
const MAX_SEARCH_RESPONSE_BYTES = 4 * 1024 * 1024;
const OWN_SPEND_LIMIT_MESSAGES = ["You have reached your specified API usage limits", "You have reached your specified workspace API usage limits"];
const MONTHLY_SPEND_LIMIT_CODES: readonly unknown[] = ["enforced_spend_limit_reached", "contract_spend_limit_reached"];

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
    ...(request.search === undefined ? {} : { tools: [claudeSearchTool(request.search)] }),
    messages: [{ role: "user", content: request.input }],
  };
}

function webSearchCount(value: Readonly<Record<string, unknown>>): number | null {
  const { server_tool_use: serverTools } = value;
  if (serverTools === undefined || serverTools === null) return 0;
  if (!isRecord(serverTools)) return null;
  const searches = serverTools.web_search_requests ?? 0;
  return isNonNegativeInteger(searches) ? searches : null;
}

function decodeUsage(value: unknown, searching: boolean): ProviderTokenUsage | null {
  if (!isRecord(value)) return null;
  const { input_tokens: inputTokens, output_tokens: outputTokens, cache_creation_input_tokens: cacheWrites, cache_read_input_tokens: cacheReads } = value;
  const usesCache = [cacheWrites, cacheReads].some((tokens) => tokens !== undefined && tokens !== null && tokens !== 0);
  if (!isNonNegativeInteger(inputTokens) || !isNonNegativeInteger(outputTokens) || usesCache) return null;
  const usage = { inputTokens, outputTokens, regionalRate: value.inference_geo !== "global" };
  if (!searching) return usage;
  const webSearches = webSearchCount(value);
  return webSearches === null ? null : { ...usage, webSearches };
}

function addedUsage(earlier: ProviderTokenUsage | null, later: ProviderTokenUsage | null): ProviderTokenUsage | null {
  if (earlier === null || later === null) return null;
  return {
    inputTokens: earlier.inputTokens + later.inputTokens,
    outputTokens: earlier.outputTokens + later.outputTokens,
    regionalRate: earlier.regionalRate || later.regionalRate,
    webSearches: (earlier.webSearches ?? 0) + (later.webSearches ?? 0),
  };
}

interface PausedTurn {
  readonly messages: readonly (readonly unknown[])[];
  readonly usage: ProviderTokenUsage | null;
}

interface TurnContext {
  readonly request: ProviderRequest;
  readonly paused: PausedTurn | null;
  readonly retrievedAt: string;
}

type DecodedMessage = { readonly result: ProviderResult; readonly paused?: PausedTurn };

function answerOf(content: readonly unknown[], { request, retrievedAt }: TurnContext, usage: { readonly usage?: ProviderTokenUsage }): ProviderResult {
  const turn = readClaudeTurn(content, { searching: request.search !== undefined, retrievedAt });
  if (turn === null) return unknownResult("provider_result_invalid");
  const { answers, search } = turn;
  if (search.kind === "failed") return { kind: "repairable_failure", reason: "temporary_failure", ...usage };
  const output = request.search !== undefined && request.outputSchema === null ? answers.join("") : answers.at(-1) ?? "";
  if (output.trim().length === 0) return { kind: "repairable_failure", reason: "empty_output", ...usage };
  return { kind: "succeeded", output, delivery: "complete", ...(search.kind === "searched" ? { sources: search.sources } : {}), ...usage };
}

function decodeMessage(value: unknown, context: TurnContext): DecodedMessage {
  if (!isRecord(value) || value.type !== "message" || value.role !== "assistant" || !Array.isArray(value.content)) {
    return { result: unknownResult("provider_result_invalid") };
  }
  const { request, paused } = context;
  const received: readonly unknown[] = value.content;
  const decoded = decodeUsage(value.usage, request.search !== undefined);
  const total = paused === null ? decoded : addedUsage(paused.usage, decoded);
  const usage = total === null ? {} : { usage: total };
  switch (value.stop_reason) {
    case "refusal": return { result: { kind: "refused", refusalCode: "provider_refusal", ...usage } };
    case "max_tokens":
    case "model_context_window_exceeded": return { result: { kind: "repairable_failure", reason: "constraint_violation", ...usage } };
    case "schema_enforcement_failed": return { result: { kind: "repairable_failure", reason: "schema_invalid", ...usage } };
    case "end_turn": return { result: answerOf([...(paused?.messages.flat() ?? []), ...received], context, usage) };
    case "pause_turn":
      if (request.search !== undefined) {
        return { result: { kind: "repairable_failure", reason: "temporary_failure", ...usage }, paused: { messages: [...(paused?.messages ?? []), received], usage: total } };
      }
      return { result: unknownResult("provider_result_invalid") };
    default: return { result: unknownResult("provider_result_invalid") };
  }
}

function chargedByEarlierMessage(result: ProviderResult, { usage }: PausedTurn): ProviderResult {
  if (result.kind === "permanent_failure") {
    const { uncharged: _uncharged, ...charged } = result;
    return charged;
  }
  if (result.kind !== "repairable_failure" || result.uncharged === undefined) return result;
  const { uncharged: _uncharged, ...charged } = result;
  return usage === null ? charged : { ...charged, usage };
}

function reachedOwnSpendLimit(error: Readonly<Record<string, unknown>>): boolean {
  const { type, message } = error;
  return type === "invalid_request_error" && typeof message === "string" && OWN_SPEND_LIMIT_MESSAGES.some((start) => message.startsWith(start));
}

function errorCode(error: Readonly<Record<string, unknown>>): unknown {
  return isRecord(error.details) ? error.details.error_code : undefined;
}

function classifyInvalidRequest(error: Readonly<Record<string, unknown>>, searching: boolean): ProviderResult {
  if (reachedOwnSpendLimit(error)) return rejectedRequest("quota_exhausted", "billing_blocked");
  return rejectedRequest(searching && searchIsDisabled(error) ? "forbidden" : "invalid_request");
}

async function classifyFailure(response: Response, searching: boolean): Promise<ProviderResult> {
  const { status } = response;
  switch (status) {
    case 400: return classifyInvalidRequest(await readProviderError(response), searching);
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
  const { apiKey, modelId, now = systemClock.isoString } = options;
  if (!isClaudeModelId(modelId) || !isProviderConnection(options)) throw new Error("invalid_claude_text_configuration");
  return {
    id: "claude",
    modelId,
    capabilities: new Set(["text", "structured_output", "search"]),
    async execute(request, signal) {
      if (!isSendableRequest(request, CLAUDE_TEXT_POLICY.maxPromptBytes)) return REQUEST_NOT_SENT;
      if (request.search !== undefined && !isPositiveInteger(request.search.maxSearches)) return REQUEST_NOT_SENT;
      const body = claudeRequestBody(modelId, request);
      if (body === null) return REQUEST_NOT_SENT;
      const searching = request.search !== undefined;
      const deadline = performance.now() + options.timeoutMs;
      const send = async (paused: PausedTurn | null, continuations: number): Promise<ProviderResult> => {
        const resumed = (paused?.messages ?? []).map((content) => ({ role: "assistant", content }) as const);
        const received: { paused?: PausedTurn } = {};
        const result = await exchangeWithProvider({ fetch: options.fetch, timeoutMs: Math.max(1, Math.floor(deadline - performance.now())) }, {
          url: "https://api.anthropic.com/v1/messages",
          headers: () => anthropicHeaders(apiKey),
          body: { ...body, messages: [...body.messages, ...resumed] },
          maxResponseBytes: searching ? MAX_SEARCH_RESPONSE_BYTES : MAX_RESPONSE_BYTES,
          requestId: { header: "request-id" },
          decode: (value) => {
            const decoded = decodeMessage(value, { request, paused, retrievedAt: now() });
            if (decoded.paused !== undefined) received.paused = decoded.paused;
            return decoded.result;
          },
          classifyFailure: (response) => classifyFailure(response, searching),
        }, signal);
        if (result.kind === "repairable_failure" && received.paused !== undefined && continuations < CLAUDE_SEARCH_POLICY.maxContinuations) {
          return send(received.paused, continuations + 1);
        }
        return paused === null ? result : chargedByEarlierMessage(result, paused);
      };
      return send(null, 0);
    },
  };
}
