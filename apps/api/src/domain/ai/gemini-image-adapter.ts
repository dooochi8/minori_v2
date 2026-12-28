import { IMAGE_GENERATION_POLICY, CORE6_IMAGE_OUTPUT, NURIE_PNG_BASE64_MAX_LENGTH, isRecord, parseNurieOutput } from "@minori/contracts";

import type { ProviderApiKey } from "../ai-keys/encryption.js";
import type { ProviderFetch } from "../ai-keys/provider-confirmation.js";
import {
  createGeminiGenerateContent, hasNonTextPayload,
  type GeminiCandidate, type GeminiOutputConfig,
} from "./gemini-generate-content.js";
import { unknownResult } from "./provider-http.js";
import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./provider.js";

export interface GeminiImageAdapterOptions {
  readonly providerId?: string;
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
  readonly fetch: ProviderFetch;
  readonly timeoutMs: number;
}

export interface GeminiImageAdapter extends ProviderAdapter {
  execute(request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResult>;
}

const SUPPORTED_MODELS = new Set(["gemini-3.1-flash-image", "gemini-3-pro-image"]);
const IMAGE_REFUSAL_REASONS = new Set([
  "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION", "ESCALATION", "PUP_LIMITED_DISABLED",
]);
const IMAGE_OUTPUT: GeminiOutputConfig = {
  responseModalities: ["TEXT", "IMAGE"],
  imageConfig: { aspectRatio: CORE6_IMAGE_OUTPUT.aspectRatio, imageSize: CORE6_IMAGE_OUTPUT.imageSize },
};

async function decodeImage({ finishReason, content }: GeminiCandidate): Promise<ProviderResult> {
  if (IMAGE_REFUSAL_REASONS.has(finishReason)) return { kind: "refused", refusalCode: "provider_refusal" };
  if (finishReason !== "STOP" && finishReason !== "NO_IMAGE") return unknownResult("provider_result_invalid");
  if (content === "absent") {
    return finishReason === "NO_IMAGE" ? { kind: "repairable_failure", reason: "empty_output" } : unknownResult("provider_result_invalid");
  }
  let output: string | undefined;
  for (const part of content) {
    if (hasNonTextPayload(part)) return unknownResult("provider_result_invalid");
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
  if (finishReason !== "STOP") return unknownResult("provider_result_invalid");
  const parsed = await parseNurieOutput(output);
  if (
    parsed.kind !== "image" || parsed.image.width !== CORE6_IMAGE_OUTPUT.width ||
    parsed.image.height !== CORE6_IMAGE_OUTPUT.height
  ) return unknownResult("provider_result_invalid");
  return { kind: "succeeded", output, delivery: "complete" };
}

export function createGeminiImageAdapter(options: GeminiImageAdapterOptions): GeminiImageAdapter {
  const gemini = SUPPORTED_MODELS.has(options.modelId)
    ? createGeminiGenerateContent(options, {
      maxInputBytes: IMAGE_GENERATION_POLICY.maxPromptBytes, maxResponseBytes: 8 * 1024 * 1024,
    })
    : undefined;
  if (gemini === undefined) throw new Error("invalid_gemini_image_configuration");
  return {
    id: options.providerId ?? "gemini",
    modelId: gemini.modelId,
    capabilities: new Set(["image"]),
    execute: (request, signal) => gemini.generate(request, IMAGE_OUTPUT, decodeImage, signal),
  };
}
