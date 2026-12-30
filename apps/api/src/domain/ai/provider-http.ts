import { isRecord, type AiKeyFailureKind } from "@minori/contracts";

import { readBoundedResponseJson } from "../../platform/bounded-bytes.js";
import { scheduleAfter, type CancelScheduled } from "../../platform/scheduler.js";
import type { ProviderFetch } from "../ai-keys/provider-confirmation.js";
import {
  optionalProviderRequestId, type ProviderAcceptanceUnknownCode, type ProviderPermanentErrorCode, type ProviderRequest, type ProviderResult,
} from "./provider.js";

export interface ProviderConnection {
  readonly fetch: ProviderFetch;
  readonly timeoutMs: number;
}

export interface ProviderExchange<Unfinished extends object = never> {
  readonly url: string;
  readonly headers: () => Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly maxResponseBytes: number;
  readonly requestId: { readonly header: string } | { readonly bodyField: string };
  readonly decode: (body: unknown) => ProviderResult | Unfinished | Promise<ProviderResult | Unfinished>;
  readonly classifyFailure: (response: Response) => ProviderResult | Promise<ProviderResult>;
}

const ERROR_RESPONSE_LIMITS = { maxBytes: 64 * 1024, timeoutMs: 5_000 };
const MAX_TIMEOUT_MS = 300_000;
const MAX_OUTPUT_TOKENS = 2_147_483_647;

export function unknownResult(errorCode: ProviderAcceptanceUnknownCode): ProviderResult {
  return { kind: "acceptance_unknown", errorCode };
}

export function rejectedRequest(errorCode: ProviderPermanentErrorCode, keyFailure?: AiKeyFailureKind): ProviderResult {
  return { kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request", ...(keyFailure === undefined ? {} : { keyFailure }) };
}

export const BUSY_PROVIDER: ProviderResult = { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" };

export const REQUEST_NOT_SENT: ProviderResult = { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" };

export function isProviderConnection({ fetch, timeoutMs }: ProviderConnection): boolean {
  return typeof fetch === "function" && Number.isSafeInteger(timeoutMs) && timeoutMs >= 1 && timeoutMs <= MAX_TIMEOUT_MS;
}

export function isSendableRequest(request: ProviderRequest, maxInputBytes: number): boolean {
  return (
    typeof request.input === "string" && request.input.trim().length > 0 &&
    new TextEncoder().encode(request.input).byteLength <= maxInputBytes &&
    Number.isSafeInteger(request.maxOutputTokens) && request.maxOutputTokens >= 1 &&
    request.maxOutputTokens <= MAX_OUTPUT_TOKENS
  );
}

export async function readProviderError(response: Response): Promise<Readonly<Record<string, unknown>>> {
  try {
    const body = await readBoundedResponseJson(response, ERROR_RESPONSE_LIMITS);
    return isRecord(body) && isRecord(body.error) ? body.error : {};
  } catch {
    return {};
  }
}

export function withoutBody(response: Response, result: ProviderResult): ProviderResult {
  void response.body?.cancel().catch(() => {});
  return result;
}

export function unreadFailure(response: Response): ProviderResult {
  const timedOut = response.status === 408 || response.status === 504;
  return withoutBody(response, unknownResult(timedOut ? "provider_timeout" : "provider_execution_state_unknown"));
}

async function readResponse<Unfinished extends object>(
  response: Response,
  exchange: ProviderExchange<Unfinished>,
  signal: AbortSignal,
  deadline: number,
  onRequestId: (id: unknown) => void,
): Promise<ProviderResult | Unfinished> {
  if ("header" in exchange.requestId) onRequestId(response.headers.get(exchange.requestId.header));
  if (response.redirected) return withoutBody(response, unknownResult("provider_execution_state_unknown"));
  if (response.status !== 200) return exchange.classifyFailure(response);
  const contentType = response.headers.get("content-type")?.split(";", 1)[0]?.trim();
  const declaredLength = response.headers.get("content-length");
  if (
    contentType !== "application/json" || response.body === null ||
    (declaredLength !== null && (!/^\d+$/u.test(declaredLength) || Number(declaredLength) > exchange.maxResponseBytes))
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
      if (length > exchange.maxResponseBytes) return unknownResult("provider_result_invalid");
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
    if ("bodyField" in exchange.requestId && isRecord(value)) onRequestId(value[exchange.requestId.bodyField]);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    const result = await exchange.decode(value);
    if (signal.aborted || performance.now() >= deadline) return unknownResult("provider_timeout");
    return result;
  } catch {
    return unknownResult("provider_result_invalid");
  }
}

export async function exchangeWithProvider<Unfinished extends object = never>(connection: ProviderConnection, exchange: ProviderExchange<Unfinished>, signal?: AbortSignal): Promise<ProviderResult | Unfinished> {
  if (signal?.aborted) return unknownResult("provider_execution_state_unknown");
  const deadline = performance.now() + connection.timeoutMs;
  const controller = new AbortController();
  let requestId: { readonly providerRequestId?: string } = {};
  let cancelTimeout: CancelScheduled | undefined;
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<ProviderResult>((resolve) => {
    onAbort = () => {
      resolve(unknownResult("provider_execution_state_unknown"));
      controller.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    cancelTimeout = scheduleAfter(connection.timeoutMs, () => {
      resolve(unknownResult("provider_timeout"));
      controller.abort();
    });
  });
  const send = connection.fetch;
  const operation = async (): Promise<ProviderResult | Unfinished> => {
    try {
      const response = await send(exchange.url, {
        method: "POST",
        headers: { "content-type": "application/json", ...exchange.headers() },
        redirect: "manual",
        signal: controller.signal,
        body: JSON.stringify(exchange.body),
      });
      if (controller.signal.aborted) {
        void response.body?.cancel().catch(() => {});
        return unknownResult("provider_execution_state_unknown");
      }
      return await readResponse(response, exchange, controller.signal, deadline, (id) => { requestId = optionalProviderRequestId(id); });
    } catch {
      return unknownResult("provider_execution_state_unknown");
    }
  };
  try {
    const result = await Promise.race([operation(), cancelled]);
    return { ...(performance.now() >= deadline ? unknownResult("provider_timeout") : result), ...requestId };
  } finally {
    cancelTimeout?.();
    if (onAbort !== undefined) signal?.removeEventListener("abort", onAbort);
    controller.abort();
  }
}
