import {
  decodePromptFeedback, generateContent, isGeminiApiKey, isGeminiTimeout, isRecord, isValidGeminiRequest, unknownResult,
  type GeminiFetch,
} from "./gemini-transport.js";
import type { ProviderAdapter, ProviderCapability, ProviderResult } from "./provider.js";

export interface GeminiTextAdapterOptions {
  readonly apiKey: string | undefined;
  readonly modelId: string;
  readonly fetch: GeminiFetch;
  readonly timeoutMs: number;
}

const MAX_INPUT_BYTES = 1024 * 1024;
const MAX_RESPONSE_BYTES = 1024 * 1024;
const MODEL_ID_PATTERN = /^gemini-[a-z0-9][a-z0-9.-]{0,63}$/u;
const REFUSAL_REASONS = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);
const TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text", "structured_output"]);

function decodeTextResponse(value: unknown): ProviderResult {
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
  if (REFUSAL_REASONS.has(candidate.finishReason)) return { kind: "refused", refusalCode: "provider_refusal" };
  if (candidate.finishReason === "MAX_TOKENS") return { kind: "repairable_failure", reason: "constraint_violation" };
  if (candidate.finishReason !== "STOP") return unknownResult("provider_result_invalid");
  if (candidate.content === undefined) return { kind: "repairable_failure", reason: "empty_output" };
  if (!isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) {
    return unknownResult("provider_result_invalid");
  }
  let output = "";
  for (const part of candidate.content.parts as unknown[]) {
    if (!isRecord(part) || (part.thought !== undefined && typeof part.thought !== "boolean")) {
      return unknownResult("provider_result_invalid");
    }
    if (part.thought === true) continue;
    if (Object.keys(part).some((key) => key !== "text" && key !== "thought" && key !== "thoughtSignature")) {
      return unknownResult("provider_result_invalid");
    }
    if (typeof part.text !== "string") return unknownResult("provider_result_invalid");
    output += part.text;
  }
  if (output.trim().length === 0) return { kind: "repairable_failure", reason: "empty_output" };
  return { kind: "succeeded", output, delivery: "complete" };
}

function closedAdapter(modelId: string): ProviderAdapter {
  return {
    id: "gemini",
    modelId,
    capabilities: new Set<ProviderCapability>(),
    async execute(): Promise<ProviderResult> {
      return { kind: "permanent_failure", errorCode: "provider_permanent_failure" };
    },
  };
}

export function createGeminiTextAdapter(options: GeminiTextAdapterOptions): ProviderAdapter {
  const { apiKey, modelId, fetch, timeoutMs } = options;
  if (
    (apiKey !== undefined && apiKey !== "" && !isGeminiApiKey(apiKey)) ||
    typeof modelId !== "string" || !MODEL_ID_PATTERN.test(modelId) ||
    typeof fetch !== "function" || !isGeminiTimeout(timeoutMs)
  ) throw new Error("invalid_gemini_text_configuration");
  if (apiKey === undefined || apiKey === "") return closedAdapter(modelId);
  const transport = { apiKey, modelId, fetch, timeoutMs, maxResponseBytes: MAX_RESPONSE_BYTES };
  return {
    id: "gemini",
    modelId,
    capabilities: TEXT_CAPABILITIES,
    async execute(request, signal): Promise<ProviderResult> {
      if (!isValidGeminiRequest(request, MAX_INPUT_BYTES)) return { kind: "permanent_failure", errorCode: "invalid_request" };
      return generateContent(transport, {
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        generationConfig: {
          candidateCount: 1,
          maxOutputTokens: request.maxOutputTokens,
          responseMimeType: "application/json",
        },
      }, decodeTextResponse, signal);
    },
  };
}
