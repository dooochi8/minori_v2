import { scheduleAfter, type CancelScheduled } from "../../platform/scheduler.js";

import type { ProviderAcceptanceUnknownCode, ProviderRequest, ProviderResult } from "./provider.js";

export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>;

export interface GeminiTransport {
  readonly apiKey: string;
  readonly modelId: string;
  readonly fetch: GeminiFetch;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
}

export type GeminiDecode = (value: unknown) => ProviderResult | Promise<ProviderResult>;

const PROVIDER_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const PROMPT_BLOCK_REASONS = new Set(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"]);

export function unknownResult(errorCode: ProviderAcceptanceUnknownCode): ProviderResult {
  return { kind: "acceptance_unknown", errorCode };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isGeminiApiKey(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/u.test(value);
}

export function isGeminiTimeout(value: unknown): value is number {
  return Number.isSafeInteger(value) && typeof value === "number" && value >= 1 && value <= 300_000;
}

export function isValidGeminiRequest(request: ProviderRequest, maxInputBytes: number): boolean {
  return (
    typeof request.input === "string" && request.input.trim().length > 0 &&
    new TextEncoder().encode(request.input).byteLength <= maxInputBytes &&
    Number.isSafeInteger(request.maxOutputTokens) && request.maxOutputTokens >= 1 &&
    request.maxOutputTokens <= 2_147_483_647
  );
}

export function decodePromptFeedback(value: Record<string, unknown>): ProviderResult | undefined {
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
  transport: GeminiTransport,
  decode: GeminiDecode,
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
    (declaredLength !== null && (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > transport.maxResponseBytes))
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
      if (length > transport.maxResponseBytes) return unknownResult("provider_result_invalid");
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
    if (isRecord(value) && typeof value.responseId === "string" && PROVIDER_REQUEST_ID_PATTERN.test(value.responseId)) {
      onRequestId(value.responseId);
    }
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    const result = await decode(value);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    return result;
  } catch {
    return unknownResult("provider_result_invalid");
  }
}

export async function generateContent(
  transport: GeminiTransport,
  requestBody: unknown,
  decode: GeminiDecode,
  signal?: AbortSignal,
): Promise<ProviderResult> {
  if (signal?.aborted) return unknownResult("provider_execution_state_unknown");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${transport.modelId}:generateContent`;
  const deadline = performance.now() + transport.timeoutMs;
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
    cancelTimeout = scheduleAfter(transport.timeoutMs, () => {
      resolve(unknownResult("provider_timeout"));
      controller.abort();
    });
  });
  const operation = async (): Promise<ProviderResult> => {
    try {
      const response = await transport.fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": transport.apiKey },
        redirect: "error",
        signal: controller.signal,
        body: JSON.stringify(requestBody),
      });
      if (controller.signal.aborted) {
        void response.body?.cancel().catch(() => {});
        return unknownResult("provider_execution_state_unknown");
      }
      return await readResponse(response, transport, decode, controller.signal, deadline, (id) => { providerRequestId = id; });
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
}
