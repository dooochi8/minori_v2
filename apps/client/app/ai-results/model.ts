export const AI_RUN_HISTORY_LIMIT = 20;
export const AI_RUN_RESPONSE_MAX_BYTES = 64 * 1024;
export const AI_RUN_RESULT_MAX_CODE_UNITS = 8 * 1024;
export const AI_RUN_RESULT_MAX_BYTES = 64 * 1024;
export const AI_RUN_SSE_MAX_RECONNECTS = 3;
export const AI_RUN_SSE_BACKOFF_MS = [200, 400, 800] as const;

export function formatAiRunUpdatedAt(value: string): string {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "更新日時を確認できません";
  return new Intl.DateTimeFormat("ja-JP", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  }).format(date);
}

export const AI_RUN_FEATURE_IDS = [
  "mail",
  "seisaku",
  "nurie",
  "illust",
  "youroku",
] as const;
export type AiRunFeatureId = (typeof AI_RUN_FEATURE_IDS)[number];

export const AI_RUN_STATUSES = [
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

export const AI_RUN_SETTLEMENT_STATUSES = [
  "not_started",
  "settled",
  "reconciliation_pending",
] as const;
export type AiRunSettlementStatus = (typeof AI_RUN_SETTLEMENT_STATUSES)[number];

export const AI_RUN_HISTORY_ERROR_MESSAGE =
  "AI結果の履歴を取得できませんでした。時間をおいて再度お試しください。";
export const AI_RUN_DETAIL_ERROR_MESSAGE =
  "AI結果を取得できませんでした。時間をおいて再度お試しください。";

export interface AiRunHistoryItem {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiRunStatus;
  readonly settlementStatus: AiRunSettlementStatus;
  readonly resultReference: string | null;
  readonly updatedAt: string;
}

export interface AiRunHistoryPage {
  readonly organizationId: string;
  readonly userId: string;
  readonly items: readonly AiRunHistoryItem[];
  readonly nextCursor: string | null;
}

export interface AiRunResult {
  readonly reference: string;
  readonly content: string;
}

export interface AiRunRecord {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiRunStatus;
  readonly settlementStatus: AiRunSettlementStatus;
  readonly result: AiRunResult | null;
}

export type AiRunIdentityMismatch = Readonly<{ kind: "identity_mismatch" }>;

export type AiRunRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type AiRunHistoryFetchResult =
  | Readonly<{ kind: "ready"; page: AiRunHistoryPage }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "identity_unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "invalid" }>;

export type AiRunDetailFetchResult =
  | Readonly<{ kind: "ready"; run: AiRunRecord }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "identity_unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "invalid" }>;

export type AiRunEventType =
  | "accepted"
  | "status"
  | "delta"
  | "artifact"
  | "completed"
  | "failed"
  | "cancelled";

export interface AiRunEvent {
  readonly runId: string;
  readonly sequence: number;
  readonly type: AiRunEventType;
  readonly status: AiRunStatus;
}

export type AiRunObservationResult =
  | Readonly<{ kind: "terminal"; lastSequence: number }>
  | Readonly<{ kind: "exhausted"; lastSequence: number }>
  | Readonly<{ kind: "aborted"; lastSequence: number }>
  | Readonly<{ kind: "unauthorized"; lastSequence: number }>
  | Readonly<{ kind: "forbidden"; lastSequence: number }>
  | Readonly<{ kind: "not_found"; lastSequence: number }>
  | Readonly<{ kind: "unavailable"; lastSequence: number }>
  | Readonly<{ kind: "identity_mismatch"; lastSequence: number }>
  | Readonly<{ kind: "invalid"; lastSequence: number }>;

export type AiRunCursorResetResult =
  | true
  | false
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "unavailable"
  | "identity_mismatch"
  | "invalid";

export interface ObserveAiRunEventsOptions {
  readonly request?: AiRunRequest;
  readonly runId: string;
  readonly initialCursor?: number;
  readonly signal?: AbortSignal;
  readonly maxReconnects?: number;
  readonly onEvent?: (event: AiRunEvent) => void;
  /** Re-fetch current GET state before resetting a stale cursor. */
  readonly onCursorReset?: () => Promise<AiRunCursorResetResult>;
}

function isIdentifier(value: unknown, maxLength = 128): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function isAiRunIdentityMismatch(value: unknown): value is AiRunIdentityMismatch {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    (value as { kind?: unknown }).kind === "identity_mismatch"
  );
}

function isCanonicalUtc(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(Date.parse(value)).toISOString() === value
  );
}

function isFeatureId(value: unknown): value is AiRunFeatureId {
  return typeof value === "string" && AI_RUN_FEATURE_IDS.includes(value as AiRunFeatureId);
}

function isRunStatus(value: unknown): value is AiRunStatus {
  return typeof value === "string" && AI_RUN_STATUSES.includes(value as AiRunStatus);
}

function isSettlementStatus(value: unknown): value is AiRunSettlementStatus {
  return (
    typeof value === "string" &&
    AI_RUN_SETTLEMENT_STATUSES.includes(value as AiRunSettlementStatus)
  );
}

async function readBoundedJson(response: Response): Promise<unknown> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > AI_RUN_RESPONSE_MAX_BYTES) {
    throw new Error("AI_RUN_RESPONSE_TOO_LARGE");
  }
  if (!response.body) throw new Error("AI_RUN_RESPONSE_BODY_MISSING");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let receivedBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      receivedBytes += value.byteLength;
      if (receivedBytes > AI_RUN_RESPONSE_MAX_BYTES) {
        await reader.cancel("AI_RUN_RESPONSE_TOO_LARGE").catch(() => undefined);
        throw new Error("AI_RUN_RESPONSE_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(receivedBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  return JSON.parse(text) as unknown;
}

function responseResult(response: Response): Exclude<
  AiRunHistoryFetchResult,
  { readonly kind: "ready" }
> | null {
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) return { kind: "forbidden" };
  if (response.status === 404) return { kind: "not_found" };
  if (response.status === 503) return { kind: "unavailable" };
  return response.ok ? null : { kind: "invalid" };
}

function parseHistoryItem(value: unknown): AiRunHistoryItem | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const item = value as Partial<AiRunHistoryItem>;
  if (
    !isIdentifier(item.runId) ||
    !isIdentifier(item.organizationId) ||
    !isIdentifier(item.userId) ||
    !isIdentifier(item.featureId) ||
    !isRunStatus(item.status) ||
    !isSettlementStatus(item.settlementStatus) ||
    (item.resultReference !== null && !isIdentifier(item.resultReference, 256)) ||
    !isCanonicalUtc(item.updatedAt)
  ) {
    return null;
  }
  return {
    runId: item.runId,
    organizationId: item.organizationId,
    userId: item.userId,
    featureId: item.featureId,
    status: item.status,
    settlementStatus: item.settlementStatus,
    resultReference: item.resultReference,
    updatedAt: item.updatedAt,
  };
}

export function parseAiRunHistoryResponse(
  value: unknown,
  expectedOrganizationId: string,
  expectedUserId: string,
): AiRunHistoryPage | AiRunIdentityMismatch | null {
  if (
    !isIdentifier(expectedOrganizationId) ||
    !isIdentifier(expectedUserId) ||
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return null;
  }
  const body = value as {
    organizationId?: unknown;
    userId?: unknown;
    items?: unknown;
    nextCursor?: unknown;
  };
  if (
    !isIdentifier(body.organizationId) ||
    !isIdentifier(body.userId) ||
    !Array.isArray(body.items) ||
    body.items.length > AI_RUN_HISTORY_LIMIT ||
    (body.nextCursor !== null &&
      (typeof body.nextCursor !== "string" || body.nextCursor.length === 0 || body.nextCursor.length > 512))
  ) {
    return null;
  }
  const items = body.items.map(parseHistoryItem);
  if (items.some((item) => item === null)) return null;
  const parsedItems = items as AiRunHistoryItem[];
  const runIds = new Set<string>();
  if (parsedItems.some((item) => {
    if (
      item.organizationId !== body.organizationId ||
      item.userId !== body.userId ||
      runIds.has(item.runId)
    ) return true;
    runIds.add(item.runId);
    return false;
  })) {
    return null;
  }
  if (
    body.organizationId !== expectedOrganizationId ||
    body.userId !== expectedUserId
  ) {
    return { kind: "identity_mismatch" };
  }
  return {
    organizationId: expectedOrganizationId,
    userId: expectedUserId,
    items: parsedItems,
    nextCursor: body.nextCursor as string | null,
  };
}

export function parseAiRunResponse(
  value: unknown,
  expectedRunId: string,
  expectedOrganizationId: string,
  expectedUserId: string,
): AiRunRecord | AiRunIdentityMismatch | null {
  if (
    !isIdentifier(expectedRunId) ||
    !isIdentifier(expectedOrganizationId) ||
    !isIdentifier(expectedUserId) ||
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) return null;
  const body = value as Record<string, unknown>;
  const featureId = body.feature_id;
  const status = body.status;
  const settlementStatus = body.settlement_status;
  if (
    body.run_id !== expectedRunId ||
    !isIdentifier(body.organization_id) ||
    !isFeatureId(featureId) ||
    !isRunStatus(status) ||
    !isSettlementStatus(settlementStatus) ||
    !Object.prototype.hasOwnProperty.call(body, "result")
  ) return null;
  if (body.organization_id !== expectedOrganizationId) {
    return { kind: "identity_mismatch" };
  }
  let result: AiRunResult | null = null;
  if (body.result !== null) {
    if (typeof body.result !== "object" || body.result === null || Array.isArray(body.result)) return null;
    const candidate = body.result as Partial<AiRunResult>;
    const resultVisible = status === "succeeded" &&
      (settlementStatus === "settled" || settlementStatus === "reconciliation_pending");
    if (
      !isIdentifier(candidate.reference, 256) ||
      typeof candidate.content !== "string" ||
      candidate.content.length > AI_RUN_RESULT_MAX_CODE_UNITS ||
      new TextEncoder().encode(candidate.content).byteLength > AI_RUN_RESULT_MAX_BYTES ||
      !resultVisible
    ) return null;
    result = { reference: candidate.reference, content: candidate.content };
  }
  return {
    runId: expectedRunId,
    organizationId: expectedOrganizationId,
    userId: expectedUserId,
    featureId,
    status,
    settlementStatus,
    result,
  };
}

export async function fetchAiRunHistory(
  request: AiRunRequest = fetch,
  organizationId: string,
  userId: string,
  cursor?: string | null,
  signal?: AbortSignal,
): Promise<AiRunHistoryFetchResult> {
  if (!isIdentifier(organizationId) || !isIdentifier(userId)) {
    return { kind: "identity_unavailable" };
  }
  const url = new URL(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/ai-runs`,
    "http://minori.invalid",
  );
  url.searchParams.set("limit", String(AI_RUN_HISTORY_LIMIT));
  if (cursor !== undefined && cursor !== null) url.searchParams.set("cursor", cursor);
  try {
    const response = await request(`${url.pathname}${url.search}`, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    const status = responseResult(response);
    if (status !== null) return status;
    const page = parseAiRunHistoryResponse(
      await readBoundedJson(response),
      organizationId,
      userId,
    );
    if (page === null) return { kind: "invalid" };
    if (isAiRunIdentityMismatch(page)) return page;
    return { kind: "ready", page };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "invalid" };
  }
}

export async function fetchAiRun(
  request: AiRunRequest = fetch,
  runId: string,
  organizationId: string,
  userId: string,
  signal?: AbortSignal,
): Promise<AiRunDetailFetchResult> {
  if (!isIdentifier(runId) || !isIdentifier(organizationId) || !isIdentifier(userId)) {
    return { kind: "identity_unavailable" };
  }
  try {
    const response = await request(`/api/v1/ai-runs/${encodeURIComponent(runId)}`, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    const status = responseResult(response);
    if (status !== null) return status;
    const run = parseAiRunResponse(
      await readBoundedJson(response),
      runId,
      organizationId,
      userId,
    );
    if (run === null) return { kind: "invalid" };
    if (isAiRunIdentityMismatch(run)) return run;
    return { kind: "ready", run };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "invalid" };
  }
}

function parseSseBlock(block: string, expectedRunId: string): AiRunEvent | null {
  const lines = block.split("\n");
  const idLine = lines.find((line) => line.startsWith("id: "));
  const eventLine = lines.find((line) => line.startsWith("event: "));
  const dataLine = lines.find((line) => line.startsWith("data: "));
  if (idLine === undefined || eventLine === undefined || dataLine === undefined) return null;
  const sequence = Number(idLine.slice(4));
  const type = eventLine.slice(7);
  try {
    const data: unknown = JSON.parse(dataLine.slice(6));
    if (typeof data !== "object" || data === null || Array.isArray(data)) return null;
    const candidate = data as Partial<AiRunEvent>;
    return (
      candidate.runId === expectedRunId &&
      Number.isSafeInteger(sequence) &&
      sequence >= 1 &&
      candidate.sequence === sequence &&
      typeof type === "string" &&
      ["accepted", "status", "delta", "artifact", "completed", "failed", "cancelled"].includes(type) &&
      candidate.type === type &&
      isRunStatus(candidate.status)
    )
      ? { runId: expectedRunId, sequence, type: type as AiRunEventType, status: candidate.status }
      : null;
  } catch {
    return null;
  }
}

const AI_RUN_SSE_FRAME_MAX_CODE_UNITS = 16 * 1024;
const AI_RUN_SSE_PARTIAL_MAX_CODE_UNITS = 16 * 1024;

async function consumeSse(
  response: Response,
  runId: string,
  cursor: number,
  signal: AbortSignal | undefined,
  onEvent: ((event: AiRunEvent) => void) | undefined,
): Promise<{ readonly kind: "terminal" | "complete" | "invalid"; readonly lastSequence: number }> {
  if (!response.body) return { kind: "invalid", lastSequence: cursor };
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let lastSequence = cursor;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let separator = buffer.indexOf("\n\n");
      while (separator >= 0) {
        if (separator > AI_RUN_SSE_FRAME_MAX_CODE_UNITS) {
          return { kind: "invalid", lastSequence };
        }
        const block = buffer.slice(0, separator).replace(/\r/g, "");
        buffer = buffer.slice(separator + 2);
        const event = parseSseBlock(block, runId);
        if (event === null || event.sequence <= lastSequence) {
          return { kind: "invalid", lastSequence };
        }
        lastSequence = event.sequence;
        onEvent?.(event);
        if (event.status === "succeeded" || event.status === "failed" || event.status === "cancelled") {
          return { kind: "terminal", lastSequence };
        }
        separator = buffer.indexOf("\n\n");
      }
      if (buffer.length > AI_RUN_SSE_PARTIAL_MAX_CODE_UNITS) {
        return { kind: "invalid", lastSequence };
      }
      if (signal?.aborted) return { kind: "complete", lastSequence };
    }
    buffer += decoder.decode();
    return buffer.trim().length === 0
      ? { kind: "complete", lastSequence }
      : { kind: "invalid", lastSequence };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "invalid", lastSequence };
  } finally {
    reader.releaseLock();
  }
}

function waitForRetry(delayMs: number, signal: AbortSignal | undefined): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, delayMs);
    function onAbort() {
      clearTimeout(timer);
      resolve(false);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function observeAiRunEvents(
  options: ObserveAiRunEventsOptions,
): Promise<AiRunObservationResult> {
  const request = options.request ?? fetch;
  const initialCursor = options.initialCursor ?? 0;
  if (!isIdentifier(options.runId) || !Number.isSafeInteger(initialCursor) || initialCursor < 0) {
    return { kind: "invalid", lastSequence: initialCursor };
  }
  const maxReconnects = options.maxReconnects ?? AI_RUN_SSE_MAX_RECONNECTS;
  if (!Number.isSafeInteger(maxReconnects) || maxReconnects < 0 || maxReconnects > 5) {
    return { kind: "invalid", lastSequence: initialCursor };
  }
  let cursor = initialCursor;
  let reconnects = 0;
  while (!options.signal?.aborted) {
    let response: Response;
    try {
      response = await request(
        `/api/v1/ai-runs/${encodeURIComponent(options.runId)}/events?cursor=${cursor}`,
        {
          method: "GET",
          credentials: "same-origin",
          headers: { accept: "text/event-stream" },
          ...(options.signal ? { signal: options.signal } : {}),
        },
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return { kind: "aborted", lastSequence: cursor };
      }
      return { kind: "unavailable", lastSequence: cursor };
    }
    if (response.status === 401) return { kind: "unauthorized", lastSequence: cursor };
    if (response.status === 403) return { kind: "forbidden", lastSequence: cursor };
    if (response.status === 404) return { kind: "not_found", lastSequence: cursor };
    if (response.status === 409) {
      let reset: AiRunCursorResetResult | undefined;
      try {
        reset = await options.onCursorReset?.();
      } catch {
        return { kind: "unavailable", lastSequence: cursor };
      }
      if (
        reset === "unauthorized" ||
        reset === "forbidden" ||
        reset === "not_found" ||
        reset === "unavailable" ||
        reset === "identity_mismatch" ||
        reset === "invalid"
      ) {
        return { kind: reset, lastSequence: cursor };
      }
      if (reset === false) return { kind: "unavailable", lastSequence: cursor };
      cursor = 0;
      reconnects += 1;
    } else if (response.status === 503) {
      return { kind: "unavailable", lastSequence: cursor };
    } else if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
      return { kind: "invalid", lastSequence: cursor };
    } else {
      const consumed = await consumeSse(
        response,
        options.runId,
        cursor,
        options.signal,
        options.onEvent,
      );
      cursor = consumed.lastSequence;
      if (consumed.kind === "terminal") return { kind: "terminal", lastSequence: cursor };
      if (consumed.kind === "invalid") return { kind: "invalid", lastSequence: cursor };
      reconnects += 1;
    }
    if (reconnects > maxReconnects) return { kind: "exhausted", lastSequence: cursor };
    const waited = await waitForRetry(
      AI_RUN_SSE_BACKOFF_MS[Math.min(reconnects - 1, AI_RUN_SSE_BACKOFF_MS.length - 1)] ?? 800,
      options.signal,
    );
    if (!waited) return { kind: "aborted", lastSequence: cursor };
  }
  return { kind: "aborted", lastSequence: cursor };
}
