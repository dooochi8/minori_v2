import { scheduleAfter, type CancelScheduled } from "../../platform/scheduler.js";
import { IMAGE_GENERATION_POLICY, CORE6_IMAGE_OUTPUT, NURIE_PNG_BASE64_MAX_LENGTH, parseNurieOutput } from "@minori/contracts";

import type { ProviderAdapter, ProviderRequest, ProviderResult } from "./provider.js";

export interface GeminiImageAdapterOptions {
  readonly providerId?: string;
  readonly apiKey: string;
  readonly modelId: string;
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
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
const BLOCK_REASONS = new Set(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"]);

function unknownResult(errorCode: "provider_timeout" | "provider_execution_state_unknown" | "provider_result_invalid"): ProviderResult {
  return { kind: "acceptance_unknown", errorCode };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function decodeResponse(value: unknown): Promise<ProviderResult> {
  if (!isRecord(value) || value.error !== undefined) return unknownResult("provider_result_invalid");
  if (value.promptFeedback !== undefined) {
    if (!isRecord(value.promptFeedback)) return unknownResult("provider_result_invalid");
    const block = value.promptFeedback.blockReason;
    if (typeof block === "string" && BLOCK_REASONS.has(block)) {
      return { kind: "refused", refusalCode: "provider_refusal" };
    }
    if (block !== undefined && block !== "BLOCK_REASON_UNSPECIFIED") {
      return unknownResult("provider_result_invalid");
    }
  }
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

function httpFailure(status: number): ProviderResult {
  switch (status) {
    case 400: return { kind: "permanent_failure", errorCode: "invalid_request" };
    case 401:
    case 403: return { kind: "permanent_failure", errorCode: "forbidden" };
    case 404: return { kind: "permanent_failure", errorCode: "unsupported_model" };
    case 429: return { kind: "repairable_failure", reason: "temporary_failure" };
    case 408:
    case 504: return unknownResult("provider_timeout");
    default: return unknownResult("provider_execution_state_unknown");
  }
}

async function readResponse(
  response: Response,
  signal: AbortSignal,
  deadline: number,
  onRequestId: (id: string) => void,
): Promise<ProviderResult> {
  if (response.redirected) {
    void response.body?.cancel().catch(() => {});
    return unknownResult("provider_execution_state_unknown");
  }
  if (response.status !== 200) {
    void response.body?.cancel().catch(() => {});
    return httpFailure(response.status);
  }
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
  const declaredLength = response.headers.get("content-length");
  if (
    contentType !== "application/json" || response.body === null ||
    (declaredLength !== null && (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > MAX_RESPONSE_BYTES))
  ) {
    void response.body?.cancel().catch(() => {});
    return unknownResult("provider_result_invalid");
  }
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let length = 0;
  let body = "";
  try {
    while (true) {
      if (performance.now() >= deadline) return unknownResult("provider_timeout");
      const chunk = await reader.read();
      if (chunk.done) break;
      length += chunk.value.byteLength;
      if (length > MAX_RESPONSE_BYTES) return unknownResult("provider_result_invalid");
      try {
        body += decoder.decode(chunk.value, { stream: true });
      } catch {
        return unknownResult("provider_result_invalid");
      }
    }
    try {
      body += decoder.decode();
    } catch {
      return unknownResult("provider_result_invalid");
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
  try {
    const value: unknown = JSON.parse(body);
    if (isRecord(value) && typeof value.responseId === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value.responseId)) {
      onRequestId(value.responseId);
    }
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    const result = await decodeResponse(value);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    return result;
  } catch {
    return unknownResult("provider_result_invalid");
  }
}

export function isUsableGeminiApiKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/u.test(value);
}

export function createGeminiImageAdapter(options: GeminiImageAdapterOptions): GeminiImageAdapter {
  const { providerId = "gemini", apiKey, modelId, fetch: send, timeoutMs } = options;
  if (
    !isUsableGeminiApiKey(apiKey) ||
    !SUPPORTED_MODELS.has(modelId) ||
    typeof send !== "function" || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000
  ) throw new Error("invalid_gemini_image_configuration");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelId}:generateContent`;
  return {
    id: providerId,
    modelId,
    capabilities: new Set(["image"]),
    async execute(request, signal): Promise<ProviderResult> {
      if (
        typeof request.input !== "string" || request.input.trim().length === 0 ||
        new TextEncoder().encode(request.input).byteLength > MAX_INPUT_BYTES ||
        !Number.isSafeInteger(request.maxOutputTokens) || request.maxOutputTokens < 1 ||
        request.maxOutputTokens > 2_147_483_647
      ) return { kind: "permanent_failure", errorCode: "invalid_request" };
      if (signal?.aborted) return unknownResult("provider_execution_state_unknown");
      const deadline = performance.now() + timeoutMs;
      const controller = new AbortController();
      let providerRequestId: string | undefined;
      let cancelTimeout: CancelScheduled | undefined;
      let onAbort: (() => void) | undefined;
      const cancelled = new Promise<ProviderResult>((resolve) => {
        onAbort = () => {
          resolve(unknownResult("provider_execution_state_unknown"));
          controller.abort();
        };
        signal?.addEventListener("abort", onAbort, { once: true });
        cancelTimeout = scheduleAfter(timeoutMs, () => {
          resolve(unknownResult("provider_timeout"));
          controller.abort();
        });
      });
      const operation = async (): Promise<ProviderResult> => {
        try {
          const response = await send(url, {
            method: "POST",
            headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
            redirect: "error",
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: request.input }] }],
              generationConfig: {
                candidateCount: 1,
                maxOutputTokens: request.maxOutputTokens,
                responseModalities: ["TEXT", "IMAGE"],
                imageConfig: { aspectRatio: CORE6_IMAGE_OUTPUT.aspectRatio, imageSize: CORE6_IMAGE_OUTPUT.imageSize },
              },
            }),
          });
          if (controller.signal.aborted) {
            void response.body?.cancel().catch(() => {});
            return unknownResult("provider_execution_state_unknown");
          }
          return await readResponse(response, controller.signal, deadline, (id) => { providerRequestId = id; });
        } catch {
          return unknownResult("provider_execution_state_unknown");
        }
      };
      try {
        const result = await Promise.race([operation(), cancelled]);
        const outcome = performance.now() >= deadline ? unknownResult("provider_timeout") : result;
        return providerRequestId === undefined ? outcome : { ...outcome, providerRequestId };
      } finally {
        cancelTimeout?.();
        if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
        controller.abort();
      }
    },
  };
}
