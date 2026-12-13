import { IMAGE_GENERATION_POLICY, CORE6_IMAGE_OUTPUT, NURIE_PNG_BASE64_MAX_LENGTH, parseNurieOutput } from "@minori/contracts";

import {
  decodePromptFeedback, generateContent, isGeminiApiKey, isGeminiTimeout, isRecord, isValidGeminiRequest, unknownResult,
  type GeminiFetch,
} from "./gemini-transport.js";
import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./provider.js";

export interface GeminiImageAdapterOptions {
  readonly apiKey: string;
  readonly modelId: string;
  readonly fetch: GeminiFetch;
  readonly timeoutMs: number;
}

export interface GeminiImageAdapter extends ProviderAdapter {
  execute(request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResult>;
}

const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_BYTES = IMAGE_GENERATION_POLICY.maxPromptBytes;
const SUPPORTED_MODELS = new Set(["gemini-3.1-flash-image", "gemini-3-pro-image"]);
const REFUSAL_REASONS = new Set([
  "SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
  "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION",
  "ESCALATION", "PUP_LIMITED_DISABLED",
]);

async function decodeResponse(value: unknown): Promise<ProviderResult> {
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
  if (REFUSAL_REASONS.has(candidate.finishReason)) {
    return { kind: "refused", refusalCode: "provider_refusal" };
  }
  if (candidate.finishReason !== "STOP" && candidate.finishReason !== "NO_IMAGE") {
    return unknownResult("provider_result_invalid");
  }
  if (candidate.content === undefined && candidate.finishReason === "NO_IMAGE") {
    return { kind: "repairable_failure", reason: "empty_output" };
  }
  if (!isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) {
    return unknownResult("provider_result_invalid");
  }
  let output: string | undefined;
  for (const part of candidate.content.parts as unknown[]) {
    if (!isRecord(part) || (part.thought !== undefined && typeof part.thought !== "boolean")) {
      return unknownResult("provider_result_invalid");
    }
    if (part.thought === true) continue;
    if (part.fileData !== undefined || part.functionCall !== undefined || part.functionResponse !== undefined) {
      return unknownResult("provider_result_invalid");
    }
    if (part.inlineData !== undefined) {
      if (
        output !== undefined || part.text !== undefined || !isRecord(part.inlineData) ||
        part.inlineData.mimeType !== "image/png" ||
        typeof part.inlineData.data !== "string" ||
        part.inlineData.data.length === 0 || part.inlineData.data.length > NURIE_PNG_BASE64_MAX_LENGTH
      ) return unknownResult("provider_result_invalid");
      output = part.inlineData.data;
    } else if (typeof part.text !== "string") {
      return unknownResult("provider_result_invalid");
    }
  }
  if (output === undefined) return { kind: "repairable_failure", reason: "empty_output" };
  if (candidate.finishReason !== "STOP") return unknownResult("provider_result_invalid");
  const parsed = await parseNurieOutput(output);
  if (
    parsed.kind !== "image" || parsed.image.width !== CORE6_IMAGE_OUTPUT.width ||
    parsed.image.height !== CORE6_IMAGE_OUTPUT.height
  ) return unknownResult("provider_result_invalid");
  return { kind: "succeeded", output, delivery: "complete" };
}

export function createGeminiImageAdapter(options: GeminiImageAdapterOptions): GeminiImageAdapter {
  const { apiKey, modelId, fetch, timeoutMs } = options;
  if (
    !isGeminiApiKey(apiKey) || !SUPPORTED_MODELS.has(modelId) ||
    typeof fetch !== "function" || !isGeminiTimeout(timeoutMs)
  ) throw new Error("invalid_gemini_image_configuration");
  const transport = { apiKey, modelId, fetch, timeoutMs, maxResponseBytes: MAX_RESPONSE_BYTES };
  return {
    id: "gemini",
    modelId,
    capabilities: new Set(["image"]),
    async execute(request, signal): Promise<ProviderResult> {
      if (!isValidGeminiRequest(request, MAX_INPUT_BYTES)) return { kind: "permanent_failure", errorCode: "invalid_request" };
      return generateContent(transport, {
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        generationConfig: {
          candidateCount: 1,
          maxOutputTokens: request.maxOutputTokens,
          responseModalities: ["TEXT", "IMAGE"],
          imageConfig: { aspectRatio: CORE6_IMAGE_OUTPUT.aspectRatio, imageSize: CORE6_IMAGE_OUTPUT.imageSize },
        },
      }, decodeResponse, signal);
    },
  };
}
