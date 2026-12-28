import { isRecord } from "@minori/contracts";

import type { ProviderApiKey } from "../ai-keys/encryption.js";
import { googleErrorReasons, hasGoogleKeyRejectionReason } from "../ai-keys/google-errors.js";
import {
  BUSY_PROVIDER, REQUEST_NOT_SENT, exchangeWithProvider, isProviderConnection, isSendableRequest, readProviderError, rejectedRequest, unknownResult,
  unreadFailure, withoutBody, type ProviderConnection,
} from "./provider-http.js";
import type { ProviderRequest, ProviderResult } from "./provider.js";

interface GeminiConnection extends ProviderConnection {
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
}

export type GeminiOutputConfig =
  | { readonly responseMimeType: "application/json" }
  | {
      readonly responseModalities: readonly ["TEXT", "IMAGE"];
      readonly imageConfig: { readonly aspectRatio: string; readonly imageSize: string };
    };

export interface GeminiCandidate {
  readonly finishReason: string;
  readonly content: "absent" | readonly Record<string, unknown>[];
}

interface GeminiRequestBody {
  readonly store: false;
  readonly contents: readonly [{ readonly role: "user"; readonly parts: readonly [{ readonly text: string }] }];
  readonly generationConfig: GeminiOutputConfig & { readonly candidateCount: 1; readonly maxOutputTokens: number };
}

type GeminiDecode = (candidate: GeminiCandidate) => ProviderResult | Promise<ProviderResult>;

interface GeminiGenerateContent {
  readonly modelId: string;
  generate(request: ProviderRequest, output: GeminiOutputConfig, decode: GeminiDecode, signal?: AbortSignal): Promise<ProviderResult>;
}

const REFUSAL_REASONS = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);
const PROMPT_BLOCK_REASONS = new Set(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"]);
const NON_TEXT_PART_KEYS = ["fileData", "functionCall", "functionResponse", "executableCode", "codeExecutionResult"];

export function hasNonTextPayload(part: Record<string, unknown>): boolean {
  return NON_TEXT_PART_KEYS.some((key) => part[key] !== undefined);
}

export function createGeminiGenerateContent(
  connection: GeminiConnection,
  limits: { readonly maxInputBytes: number; readonly maxResponseBytes: number },
): GeminiGenerateContent | undefined {
  if (!isProviderConnection(connection)) return undefined;
  const { apiKey, modelId } = connection;
  return {
    modelId,
    async generate(request, output, decode, signal) {
      if (!isSendableRequest(request, limits.maxInputBytes)) return REQUEST_NOT_SENT;
      const body: GeminiRequestBody = {
        store: false,
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        generationConfig: { candidateCount: 1, maxOutputTokens: request.maxOutputTokens, ...output },
      };
      return exchangeWithProvider(connection, {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`,
        headers: () => ({ "x-goog-api-key": apiKey.revealForProviderRequest() }),
        body,
        maxResponseBytes: limits.maxResponseBytes,
        requestId: { bodyField: "responseId" },
        decode: (value) => decodeEnvelope(value, decode),
        classifyFailure,
      }, signal);
    },
  };
}

function decodePromptFeedback(value: Record<string, unknown>): ProviderResult | undefined {
  if (value.promptFeedback === undefined) return undefined;
  if (!isRecord(value.promptFeedback)) return unknownResult("provider_result_invalid");
  const block = value.promptFeedback.blockReason;
  if (typeof block === "string" && PROMPT_BLOCK_REASONS.has(block)) {
    return { kind: "refused", refusalCode: "provider_refusal" };
  }
  if (block !== undefined && block !== "BLOCK_REASON_UNSPECIFIED") {
    return unknownResult("provider_result_invalid");
  }
  return undefined;
}

async function decodeEnvelope(value: unknown, decode: GeminiDecode): Promise<ProviderResult> {
  if (!isRecord(value) || value.error !== undefined) return unknownResult("provider_result_invalid");
  const blocked = decodePromptFeedback(value);
  if (blocked !== undefined) return blocked;
  if (!Array.isArray(value.candidates) || value.candidates.length !== 1) {
    return unknownResult("provider_result_invalid");
  }
  const candidate: unknown = value.candidates[0];
  if (!isRecord(candidate) || typeof candidate.finishReason !== "string") {
    return unknownResult("provider_result_invalid");
  }
  const { finishReason } = candidate;
  if (REFUSAL_REASONS.has(finishReason)) return { kind: "refused", refusalCode: "provider_refusal" };
  if (candidate.content === undefined) return decode({ finishReason, content: "absent" });
  if (!isRecord(candidate.content)) return unknownResult("provider_result_invalid");
  if (candidate.content.parts === undefined) return decode({ finishReason, content: "absent" });
  if (!Array.isArray(candidate.content.parts)) return unknownResult("provider_result_invalid");
  const rawParts: unknown[] = candidate.content.parts;
  const parts: Record<string, unknown>[] = [];
  for (const part of rawParts) {
    if (!isRecord(part) || (part.thought !== undefined && typeof part.thought !== "boolean")) {
      return unknownResult("provider_result_invalid");
    }
    if (part.thought !== true) parts.push(part);
  }
  return decode({ finishReason, content: parts });
}

function classifyRejection(status: 400 | 401 | 402 | 403 | 404, error: Readonly<Record<string, unknown>>): ProviderResult {
  if (hasGoogleKeyRejectionReason(error) || (status === 401 && error.status === "UNAUTHENTICATED")) return rejectedRequest("forbidden", "key_rejected");
  if (status === 402 || (status === 400 && error.status === "FAILED_PRECONDITION") || googleErrorReasons(error).includes("BILLING_DISABLED")) {
    return rejectedRequest("quota_exhausted", "billing_blocked");
  }
  switch (status) {
    case 400: return rejectedRequest("invalid_request");
    case 401: return rejectedRequest("forbidden");
    case 403: return rejectedRequest("forbidden", error.status === "PERMISSION_DENIED" ? "permission_denied" : undefined);
    case 404: return rejectedRequest("unsupported_model", error.status === "NOT_FOUND" ? "model_unavailable" : undefined);
  }
}

async function classifyFailure(response: Response): Promise<ProviderResult> {
  const { status } = response;
  switch (status) {
    case 400:
    case 401:
    case 402:
    case 403:
    case 404: return classifyRejection(status, await readProviderError(response));
    case 429: return withoutBody(response, BUSY_PROVIDER);
    default: return unreadFailure(response);
  }
}
