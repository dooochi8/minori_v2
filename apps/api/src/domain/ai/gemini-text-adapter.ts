import type { ProviderApiKey } from "../ai-keys/encryption.js";
import type { ProviderFetch } from "../ai-keys/provider-confirmation.js";
import {
  createGeminiGenerateContent, hasNonTextPayload,
  type GeminiCandidate, type GeminiOutputConfig,
} from "./gemini-generate-content.js";
import { unknownResult } from "./provider-http.js";
import type { ProviderAdapter, ProviderResult } from "./provider.js";

export interface GeminiTextAdapterOptions {
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
  readonly fetch: ProviderFetch;
  readonly timeoutMs: number;
}

const MODEL_ID_PATTERN = /^gemini-[a-z0-9][a-z0-9.-]{0,63}$/u;
const TEXT_OUTPUT: GeminiOutputConfig = { responseMimeType: "application/json" };

function decodeText({ finishReason, content }: GeminiCandidate): ProviderResult {
  if (finishReason === "MAX_TOKENS") return { kind: "repairable_failure", reason: "constraint_violation" };
  if (finishReason !== "STOP") return unknownResult("provider_result_invalid");
  if (content === "absent") return { kind: "repairable_failure", reason: "empty_output" };
  let output = "";
  for (const part of content) {
    if (hasNonTextPayload(part) || part.inlineData !== undefined || typeof part.text !== "string") {
      return unknownResult("provider_result_invalid");
    }
    output += part.text;
  }
  if (output.trim().length === 0) return { kind: "repairable_failure", reason: "empty_output" };
  return { kind: "succeeded", output, delivery: "complete" };
}

export function createGeminiTextAdapter(options: GeminiTextAdapterOptions): ProviderAdapter {
  const gemini = MODEL_ID_PATTERN.test(options.modelId)
    ? createGeminiGenerateContent(options, { maxInputBytes: 1024 * 1024, maxResponseBytes: 1024 * 1024 })
    : undefined;
  if (gemini === undefined) throw new Error("invalid_gemini_text_configuration");
  return {
    id: "gemini",
    modelId: gemini.modelId,
    capabilities: new Set(["text"]),
    execute: (request, signal) => gemini.generate(request, TEXT_OUTPUT, decodeText, signal),
  };
}
