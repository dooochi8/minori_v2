import { isRecord, type AiKeyFailureKind } from "@minori/contracts";

import { readBoundedResponseJson } from "../../platform/bounded-bytes.js";
import { scheduleAfter, type CancelScheduled } from "../../platform/scheduler.js";
import type { ProviderApiKey } from "../ai-keys/encryption.js";
import { googleErrorReasons, hasGoogleKeyRejectionReason } from "../ai-keys/google-errors.js";

import {
  optionalProviderRequestId, type ProviderAcceptanceUnknownCode, type ProviderPermanentErrorCode, type ProviderRequest, type ProviderResult,
} from "./provider.js";

export type GeminiFetch = (url: string, init: RequestInit) => Promise<Response>;

interface GeminiConnection {
  readonly apiKey: ProviderApiKey;
  readonly modelId: string;
  readonly fetch: GeminiFetch;
  readonly timeoutMs: number;
}

interface GeminiTransport extends GeminiConnection {
  readonly maxResponseBytes: number;
  readonly maxInputBytes: number;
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

const ERROR_RESPONSE_LIMITS = { maxBytes: 64 * 1024, timeoutMs: 5_000 };
const REFUSAL_REASONS = new Set(["SAFETY", "RECITATION", "LANGUAGE", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII"]);
const PROMPT_BLOCK_REASONS = new Set(["SAFETY", "OTHER", "BLOCKLIST", "PROHIBITED_CONTENT", "IMAGE_SAFETY"]);
const NON_TEXT_PART_KEYS = ["fileData", "functionCall", "functionResponse", "executableCode", "codeExecutionResult"];

export function unknownResult(errorCode: ProviderAcceptanceUnknownCode): ProviderResult {
  return { kind: "acceptance_unknown", errorCode };
}

export function hasNonTextPayload(part: Record<string, unknown>): boolean {
  return NON_TEXT_PART_KEYS.some((key) => part[key] !== undefined);
}

export function createGeminiGenerateContent(
  connection: GeminiConnection,
  limits: { readonly maxInputBytes: number; readonly maxResponseBytes: number },
): GeminiGenerateContent | undefined {
  const { apiKey, modelId, fetch, timeoutMs } = connection;
  if (
    typeof fetch !== "function" ||
    !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000
  ) return undefined;
  const transport: GeminiTransport = { apiKey, modelId, fetch, timeoutMs, ...limits };
  return {
    modelId,
    async generate(request, output, decode, signal) {
      if (!isValidRequest(request, transport.maxInputBytes)) return { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" };
      return generateContent(transport, {
        store: false,
        contents: [{ role: "user", parts: [{ text: request.input }] }],
        generationConfig: { candidateCount: 1, maxOutputTokens: request.maxOutputTokens, ...output },
      }, decode, signal);
    },
  };
}

function isValidRequest(request: ProviderRequest, maxInputBytes: number): boolean {
  return (
    typeof request.input === "string" && request.input.trim().length > 0 &&
    new TextEncoder().encode(request.input).byteLength <= maxInputBytes &&
    Number.isSafeInteger(request.maxOutputTokens) && request.maxOutputTokens >= 1 &&
    request.maxOutputTokens <= 2_147_483_647
  );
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

async function readGoogleError(response: Response): Promise<Readonly<Record<string, unknown>>> {
  try {
    const body = await readBoundedResponseJson(response, ERROR_RESPONSE_LIMITS);
    return isRecord(body) && isRecord(body.error) ? body.error : {};
  } catch {
    return {};
  }
}

function rejectedRequest(errorCode: ProviderPermanentErrorCode, keyFailure?: AiKeyFailureKind): ProviderResult {
  return { kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request", ...(keyFailure === undefined ? {} : { keyFailure }) };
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

function withoutBody(response: Response, result: ProviderResult): ProviderResult {
  void response.body?.cancel().catch(() => {});
  return result;
}

async function httpFailure(response: Response): Promise<ProviderResult> {
  const { status } = response;
  switch (status) {
    case 400:
    case 401:
    case 402:
    case 403:
    case 404: return classifyRejection(status, await readGoogleError(response));
    case 429: return withoutBody(response, { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" });
    case 408:
    case 504: return withoutBody(response, unknownResult("provider_timeout"));
    default: return withoutBody(response, unknownResult("provider_execution_state_unknown"));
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
  if (response.redirected) return withoutBody(response, unknownResult("provider_execution_state_unknown"));
  if (response.status !== 200) return httpFailure(response);
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
  const declaredLength = response.headers.get("content-length");
  if (
    contentType !== "application/json" || response.body === null ||
    (declaredLength !== null && (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > transport.maxResponseBytes))
  ) return withoutBody(response, unknownResult("provider_result_invalid"));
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
    const { providerRequestId } = optionalProviderRequestId(isRecord(value) ? value.responseId : undefined);
    if (providerRequestId !== undefined) onRequestId(providerRequestId);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    const result = await decodeEnvelope(value, decode);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    return result;
  } catch {
    return unknownResult("provider_result_invalid");
  }
}

async function generateContent(
  transport: GeminiTransport,
  requestBody: GeminiRequestBody,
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
  const send = transport.fetch;
  const operation = async (): Promise<ProviderResult> => {
    try {
      const response = await send(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": transport.apiKey.revealForProviderRequest() },
        redirect: "manual",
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
