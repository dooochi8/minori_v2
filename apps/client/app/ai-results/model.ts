import { holdsUnknownId, isAiRunFeatureId, isAiRunHistoryTitle, isOneOf, isPositiveInteger, isRecord, isRunInputSummary, parseRunInputRecord, savedTextDraft, skipPageRowsWithUnknownIds, type AiRunFeatureId, type RunInputRecord } from "@minori/contracts";

import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";
import { browserConnectivity, type Connectivity } from "../platform/network.js";

export const AI_RUN_HISTORY_LIMIT = 20;
export const AI_RUN_RESPONSE_MAX_BYTES = 512 * 1024;

const aiRunResponseLimits = {
  maxBytes: AI_RUN_RESPONSE_MAX_BYTES,
  tooLargeError: "AI_RUN_RESPONSE_TOO_LARGE",
  missingBodyError: "AI_RUN_RESPONSE_BODY_MISSING",
};

export const AI_RUN_RESULT_MAX_CODE_UNITS = 256 * 1024;
export const AI_RUN_RESULT_MAX_BYTES = 256 * 1024;
export const AI_RUN_SSE_MAX_IDLE_RECONNECTS = 90;
export const AI_RUN_SSE_MAX_CURSOR_RESETS = 2;
export const AI_RUN_RETRY_BACKOFF_MS = [250, 500, 1000, 2000] as const;
const AI_RUN_RETRY_MAX_BACKOFF_MS = 2000;
const AI_RUN_TRANSIENT_STATUSES: ReadonlySet<number> = new Set([502, 503, 504]);

export function aiRunRetryDelayMs(step: number): number {
  return AI_RUN_RETRY_BACKOFF_MS[Math.min(step, AI_RUN_RETRY_BACKOFF_MS.length - 1)] ?? AI_RUN_RETRY_MAX_BACKOFF_MS;
}

function formatJstDateTime(value: string, date: Pick<Intl.DateTimeFormatOptions, "year" | "month">): string {
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return "更新日時を確認できません";
  return new Intl.DateTimeFormat("ja-JP", {
    ...date,
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Asia/Tokyo",
  }).format(instant);
}

export function formatAiRunUpdatedAt(value: string): string {
  return formatJstDateTime(value, { month: "numeric" });
}

export function formatAiRunDetailUpdatedAt(value: string): string {
  return formatJstDateTime(value, { year: "numeric", month: "long" });
}

export interface AiRunHistoryFilter {
  readonly feature: AiRunFeatureId | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly archived: boolean;
}

export const NO_AI_RUN_HISTORY_FILTER: AiRunHistoryFilter = { feature: null, from: null, to: null, archived: false };

export function hasAiRunHistoryFilter(filter: AiRunHistoryFilter): boolean {
  return filter.feature !== null || filter.from !== null || filter.to !== null;
}

export const AI_RUN_HISTORY_EARLIEST_DATE = "2000-01-01";

function isHistoryDate(value: string | null): boolean {
  if (value === null) return true;
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(value) || value < AI_RUN_HISTORY_EARLIEST_DATE) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function jstDayStartUtc(date: string, dayOffset: number): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) + dayOffset * DAY_MS - JST_OFFSET_MS).toISOString();
}

export interface AiRunHistoryQuery {
  readonly feature: AiRunFeatureId | null;
  readonly from: string | null;
  readonly to: string | null;
  readonly archived: "true" | null;
}

export function toAiRunHistoryQuery(filter: AiRunHistoryFilter): AiRunHistoryQuery {
  return {
    feature: filter.feature,
    from: filter.from === null ? null : jstDayStartUtc(filter.from, 0),
    to: filter.to === null ? null : jstDayStartUtc(filter.to, 1),
    archived: filter.archived ? "true" : null,
  };
}

export function isAiRunHistoryPeriodValid(filter: AiRunHistoryFilter): boolean {
  return (
    isHistoryDate(filter.from) &&
    isHistoryDate(filter.to) &&
    (filter.from === null || filter.to === null || filter.from <= filter.to)
  );
}

export const AI_RUN_STATUSES = [
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type AiRunStatus = (typeof AI_RUN_STATUSES)[number];

export type AiRunTerminalStatus = "succeeded" | "failed" | "cancelled";

export function isTerminalAiRunStatus(status: AiRunStatus): status is AiRunTerminalStatus {
  return status === "succeeded" || status === "failed" || status === "cancelled";
}

export type AiRunPhase = "active" | "pending" | "completed" | "failed" | "cancelled";

export function aiRunPhase(run: { readonly status: AiRunStatus; readonly settlementStatus: AiRunSettlementStatus }): AiRunPhase {
  if (run.settlementStatus === "reconciliation_pending") return "pending";
  if (run.status === "succeeded") return run.settlementStatus === "settled" ? "completed" : "pending";
  if (run.status === "failed" || run.status === "cancelled") return run.status;
  return "active";
}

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

interface AiRunHistoryItemFields {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiRunStatus;
  readonly settlementStatus: AiRunSettlementStatus;
  readonly resultReference: string | null;
  readonly summary: string | null;
  readonly updatedAt: string;
  readonly pinned: boolean;
  readonly archived: boolean;
}

export type AiRunHistoryItem = AiRunHistoryItemFields & (
  | { readonly resultAvailable: true; readonly title: string | null }
  | { readonly resultAvailable: false; readonly title: null }
);

export interface AiRunHistoryPage {
  readonly organizationId: string;
  readonly userId: string;
  readonly items: readonly AiRunHistoryItem[];
  readonly skippedIds: readonly string[];
  readonly nextCursor: string | null;
}

export interface AiRunTextResult {
  readonly kind?: "text";
  readonly reference: string;
  readonly content: string;
}

export interface AiRunImageResult {
  readonly kind: "image";
  readonly reference: string;
  readonly fileId: string;
  readonly contentType: "image/png";
  readonly width: 1024;
  readonly height: 1024;
  readonly byteLength: number;
}

export type AiRunResult = AiRunTextResult | AiRunImageResult;

export interface AiRunOutcome {
  readonly kind: "completed" | "refused" | "empty" | "failed" | "cancelled";
  readonly code: string | null;
}

export interface AiRunRecord {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiRunStatus;
  readonly settlementStatus: AiRunSettlementStatus;
  readonly result: AiRunResult | null;
  readonly outcome: AiRunOutcome | null;
  readonly artifactIds: readonly string[];
}

export interface AiRunDetail {
  readonly updatedAt: string;
  readonly input: RunInputRecord | null;
}

export type AiRunIdentityMismatch = Readonly<{ kind: "identity_mismatch" }>;

export type AiRunRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export type AiRunHistoryFetchResult =
  | Readonly<{ kind: "ready"; page: AiRunHistoryPage }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "forbidden" }>
  | Readonly<{ kind: "not_found" }>
  | Readonly<{ kind: "unavailable" }>
  | Readonly<{ kind: "identity_unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "invalid" }>;

export type AiRunDetailFetchResult =
  | Readonly<{ kind: "ready"; run: AiRunRecord; detail: AiRunDetail }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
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
  | Readonly<{ kind: "consent_required"; lastSequence: number }>
  | Readonly<{ kind: "forbidden"; lastSequence: number }>
  | Readonly<{ kind: "not_found"; lastSequence: number }>
  | Readonly<{ kind: "unavailable"; lastSequence: number }>
  | Readonly<{ kind: "identity_mismatch"; lastSequence: number }>
  | Readonly<{ kind: "invalid"; lastSequence: number }>;

export type AiRunCursorResetResult =
  | true
  | false
  | "unauthorized"
  | "consent_required"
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
  readonly maxIdleReconnects?: number;
  readonly connectivity?: Connectivity;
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

export function isRunStatus(value: unknown): value is AiRunStatus {
  return typeof value === "string" && AI_RUN_STATUSES.includes(value as AiRunStatus);
}

function isSettlementStatus(value: unknown): value is AiRunSettlementStatus {
  return (
    typeof value === "string" &&
    AI_RUN_SETTLEMENT_STATUSES.includes(value as AiRunSettlementStatus)
  );
}

async function responseResult(response: Response): Promise<Exclude<
  AiRunHistoryFetchResult,
  { readonly kind: "ready" }
> | null> {
  if (response.status === 401) return { kind: "unauthorized" };
  if (response.status === 403) {
    return isConsentRequiredCode(await readRejectionCode(response, aiRunResponseLimits)) ? { kind: "consent_required" } : { kind: "forbidden" };
  }
  if (response.status === 404) return { kind: "not_found" };
  if (AI_RUN_TRANSIENT_STATUSES.has(response.status)) return { kind: "unavailable" };
  return response.ok ? null : { kind: "invalid" };
}

export function compareAiRunHistoryItems(left: AiRunHistoryItem, right: AiRunHistoryItem): number {
  if (left.pinned !== right.pinned) return left.pinned ? -1 : 1;
  if (left.updatedAt !== right.updatedAt) return left.updatedAt > right.updatedAt ? -1 : 1;
  if (left.runId === right.runId) return 0;
  return left.runId > right.runId ? -1 : 1;
}

export function parseAiRunHistoryItem(value: unknown): AiRunHistoryItem | null {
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
    (item.summary !== null && !isRunInputSummary(item.summary)) ||
    !isCanonicalUtc(item.updatedAt) ||
    typeof item.resultAvailable !== "boolean" ||
    (item.title !== null && (!item.resultAvailable || typeof item.title !== "string" || !isAiRunHistoryTitle(item.title))) ||
    typeof item.pinned !== "boolean" ||
    typeof item.archived !== "boolean"
  ) {
    return null;
  }
  const fields = {
    runId: item.runId,
    organizationId: item.organizationId,
    userId: item.userId,
    featureId: item.featureId,
    status: item.status,
    settlementStatus: item.settlementStatus,
    resultReference: item.resultReference,
    summary: item.summary,
    updatedAt: item.updatedAt,
    pinned: item.pinned,
    archived: item.archived,
  };
  return item.resultAvailable
    ? { ...fields, resultAvailable: true, title: item.title }
    : { ...fields, resultAvailable: false, title: null };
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
  const known = skipPageRowsWithUnknownIds(
    body.items,
    (row) => holdsUnknownId(row, { status: isRunStatus, settlementStatus: isSettlementStatus }),
    (row) => (row.organizationId === body.organizationId && row.userId === body.userId && isIdentifier(row.runId) ? row.runId : null),
  );
  if (known === null) return null;
  const items = known.rows.map(parseAiRunHistoryItem);
  if (items.some((item) => item === null)) return null;
  const parsedItems = items as AiRunHistoryItem[];
  const runIds = new Set(known.skippedIds);
  if (runIds.size !== known.skippedIds.length || parsedItems.some((item) => {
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
    skippedIds: known.skippedIds,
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
  const organizationId = body.organization_id;
  const userId = body.user_id;
  const featureId = body.feature_id;
  const status = body.status;
  const settlementStatus = body.settlement_status;
  if (
    body.run_id !== expectedRunId ||
    !isIdentifier(organizationId) ||
    !isIdentifier(userId) ||
    !isAiRunFeatureId(featureId) ||
    !isRunStatus(status) ||
    !isSettlementStatus(settlementStatus) ||
    !Object.prototype.hasOwnProperty.call(body, "result")
  ) return null;
  if (organizationId !== expectedOrganizationId || userId !== expectedUserId) {
    return { kind: "identity_mismatch" };
  }
  let outcome: AiRunOutcome | null = null;
  if (body.outcome !== null && body.outcome !== undefined) {
    if (typeof body.outcome !== "object" || Array.isArray(body.outcome)) return null;
    const candidate = body.outcome as Record<string, unknown>;
    if (!["completed", "refused", "empty", "failed", "cancelled"].includes(String(candidate.kind))) return null;
    if (candidate.kind === "completed" || candidate.kind === "cancelled") {
      if (candidate.code !== null) return null;
    } else if (!isIdentifier(candidate.code)) return null;
    outcome = { kind: candidate.kind as AiRunOutcome["kind"], code: candidate.code as string | null };
  }
  const artifactIds = body.artifact_ids === undefined ? [] : body.artifact_ids;
  if (!Array.isArray(artifactIds) || artifactIds.length > 20 ||
      !artifactIds.every((id) => isIdentifier(id, 256)) || new Set(artifactIds).size !== artifactIds.length) return null;
  let result: AiRunResult | null = null;
  if (body.result !== null) {
    if (typeof body.result !== "object" || Array.isArray(body.result)) return null;
    const candidate = body.result as Record<string, unknown>;
    const resultVisible = status === "succeeded" &&
      (settlementStatus === "settled" || settlementStatus === "reconciliation_pending");
    if (!isIdentifier(candidate.reference, 256) || !resultVisible) return null;
    if (candidate.kind === "image") {
      const keys = ["reference", "kind", "file_id", "content_type", "width", "height", "byte_length"];
      if ((featureId !== "nurie" && featureId !== "illust") ||
          !Object.keys(candidate).every((key) => keys.includes(key)) ||
          !isIdentifier(candidate.file_id) || candidate.content_type !== "image/png" ||
          candidate.width !== 1024 || candidate.height !== 1024 ||
          typeof candidate.byte_length !== "number" || !Number.isSafeInteger(candidate.byte_length) ||
          candidate.byte_length <= 0 || candidate.byte_length > 5 * 1024 * 1024 ||
          outcome?.kind !== "completed") return null;
      result = {
        kind: "image", reference: candidate.reference, fileId: candidate.file_id,
        contentType: "image/png", width: 1024, height: 1024, byteLength: candidate.byte_length,
      };
    } else {
      if ((candidate.kind !== undefined && candidate.kind !== "text") ||
          typeof candidate.content !== "string" ||
          candidate.content.length > AI_RUN_RESULT_MAX_CODE_UNITS ||
          new TextEncoder().encode(candidate.content).byteLength > AI_RUN_RESULT_MAX_BYTES) return null;
      result = { reference: candidate.reference, content: savedTextDraft(featureId, candidate.content) ?? "" };
    }
  }
  return {
    runId: expectedRunId,
    organizationId,
    userId,
    featureId,
    status,
    settlementStatus,
    result,
    outcome,
    artifactIds,
  };
}

export function parseAiRunDetail(value: unknown): AiRunDetail | null {
  if (typeof value !== "object" || value === null || !("updated_at" in value) || !("input" in value)) return null;
  const { updated_at: updatedAt, input } = value;
  if (!isCanonicalUtc(updatedAt)) return null;
  if (input === null) return { updatedAt, input: null };
  const record = parseRunInputRecord(input);
  return record === null ? null : { updatedAt, input: record };
}

export async function fetchAiRunHistory(
  request: AiRunRequest = apiFetch,
  organizationId: string,
  userId: string,
  query: { readonly filter?: AiRunHistoryFilter; readonly cursor?: string | null } = {},
  signal?: AbortSignal,
): Promise<AiRunHistoryFetchResult> {
  const { filter = NO_AI_RUN_HISTORY_FILTER, cursor = null } = query;
  if (!isIdentifier(organizationId) || !isIdentifier(userId)) {
    return { kind: "identity_unavailable" };
  }
  const url = new URL(
    `/api/v1/organizations/${encodeURIComponent(organizationId)}/ai-runs`,
    "http://minori.invalid",
  );
  url.searchParams.set("limit", String(AI_RUN_HISTORY_LIMIT));
  for (const [name, value] of Object.entries(toAiRunHistoryQuery(filter))) {
    if (value !== null) url.searchParams.set(name, value);
  }
  if (cursor !== null) url.searchParams.set("cursor", cursor);
  try {
    const response = await request(`${url.pathname}${url.search}`, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    const status = await responseResult(response);
    if (status !== null) return status;
    const page = parseAiRunHistoryResponse(
      await readBoundedJson(response, aiRunResponseLimits),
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
  request: AiRunRequest = apiFetch,
  runId: string,
  organizationId: string,
  userId: string,
  signal?: AbortSignal,
): Promise<AiRunDetailFetchResult> {
  if (!isIdentifier(runId) || !isIdentifier(organizationId) || !isIdentifier(userId)) {
    return { kind: "identity_unavailable" };
  }
  let response: Response;
  try {
    response = await request(`/api/v1/ai-runs/${encodeURIComponent(runId)}?include=detail`, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "unavailable" };
  }
  try {
    const status = await responseResult(response);
    if (status !== null) return status;
    const body = await readBoundedJson(response, aiRunResponseLimits);
    const run = parseAiRunResponse(body, runId, organizationId, userId);
    if (run === null) return { kind: "invalid" };
    if (isAiRunIdentityMismatch(run)) return run;
    const detail = parseAiRunDetail(body);
    return detail === null ? { kind: "invalid" } : { kind: "ready", run, detail };
  } catch (error) {
    if (signal?.aborted) throw error;
    return error instanceof TypeError ? { kind: "unavailable" } : { kind: "invalid" };
  }
}

export const AI_RUN_FETCH_MAX_RETRIES = 3;

export interface FetchAiRunRetryOptions {
  readonly signal?: AbortSignal;
  readonly connectivity?: Connectivity;
}

export async function fetchAiRunRetryingUnavailable(
  request: AiRunRequest,
  runId: string,
  organizationId: string,
  userId: string,
  options: FetchAiRunRetryOptions = {},
): Promise<AiRunDetailFetchResult> {
  const connectivity = options.connectivity ?? browserConnectivity;
  let retries = 0;
  let step = 0;
  while (true) {
    const result = await fetchAiRun(request, runId, organizationId, userId, options.signal);
    if (result.kind !== "unavailable" || retries >= AI_RUN_FETCH_MAX_RETRIES) return result;
    if (!connectivity.isOffline()) retries += 1;
    await connectivity.waitForRetry(aiRunRetryDelayMs(step), options.signal);
    step += 1;
    if (options.signal?.aborted) return result;
  }
}

const AI_RUN_EVENT_TYPES = ["accepted", "status", "delta", "artifact", "completed", "failed", "cancelled"] as const satisfies readonly AiRunEventType[];

export function decodeAiRunEvent(value: unknown, expectedRunId: string): AiRunEvent | null {
  if (!isRecord(value)) return null;
  const { runId, sequence, type, status } = value;
  return runId === expectedRunId && isPositiveInteger(sequence) && isOneOf(AI_RUN_EVENT_TYPES, type) && isRunStatus(status)
    ? { runId, sequence, type, status }
    : null;
}

function parseSseBlock(block: string, expectedRunId: string): AiRunEvent | null {
  const lines = block.split("\n");
  const idLine = lines.find((line) => line.startsWith("id: "));
  const eventLine = lines.find((line) => line.startsWith("event: "));
  const dataLine = lines.find((line) => line.startsWith("data: "));
  if (idLine === undefined || eventLine === undefined || dataLine === undefined) return null;
  try {
    const event = decodeAiRunEvent(JSON.parse(dataLine.slice(6)), expectedRunId);
    return event !== null && event.sequence === Number(idLine.slice(4)) && event.type === eventLine.slice(7) ? event : null;
  } catch {
    return null;
  }
}

const AI_RUN_SSE_FRAME_MAX_CODE_UNITS = 16 * 1024;
const AI_RUN_SSE_PARTIAL_MAX_CODE_UNITS = 16 * 1024;

type SseConsumption = Readonly<{ kind: "terminal" | "complete" | "interrupted" | "invalid"; lastSequence: number }>;

async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<ReadableStreamReadResult<Uint8Array> | null> {
  try {
    return await reader.read();
  } catch {
    return null;
  }
}

function flushTail(decoder: TextDecoder): string | null {
  try {
    return decoder.decode();
  } catch {
    return null;
  }
}

async function consumeSse(
  response: Response,
  runId: string,
  cursor: number,
  signal: AbortSignal | undefined,
  onEvent: ((event: AiRunEvent) => void) | undefined,
): Promise<SseConsumption> {
  if (!response.body) return { kind: "invalid", lastSequence: cursor };
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let lastSequence = cursor;
  try {
    while (true) {
      const chunk = await readChunk(reader);
      if (signal?.aborted) return { kind: "complete", lastSequence };
      if (chunk === null) return { kind: "interrupted", lastSequence };
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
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
        if (isTerminalAiRunStatus(event.status)) {
          return { kind: "terminal", lastSequence };
        }
        separator = buffer.indexOf("\n\n");
      }
      if (buffer.length > AI_RUN_SSE_PARTIAL_MAX_CODE_UNITS) {
        return { kind: "invalid", lastSequence };
      }
      if (signal?.aborted) return { kind: "complete", lastSequence };
    }
    const tail = flushTail(decoder);
    if (tail === null) return { kind: "interrupted", lastSequence };
    return (buffer + tail).trim().length === 0
      ? { kind: "complete", lastSequence }
      : { kind: "interrupted", lastSequence };
  } catch {
    return { kind: "invalid", lastSequence };
  } finally {
    reader.releaseLock();
  }
}

type AiRunConnection =
  | Readonly<{ kind: "settled"; result: AiRunObservationResult }>
  | Readonly<{ kind: "reconnect"; cursor: number; transient: boolean }>
  | Readonly<{ kind: "cursor_reset" }>;

function isCursorResetFailure(
  reset: AiRunCursorResetResult | undefined,
): reset is Exclude<AiRunCursorResetResult, boolean> {
  return typeof reset === "string";
}

async function connectAiRunEvents(
  options: ObserveAiRunEventsOptions,
  request: AiRunRequest,
  cursor: number,
): Promise<AiRunConnection> {
  const settled = (kind: AiRunObservationResult["kind"], lastSequence = cursor): AiRunConnection =>
    ({ kind: "settled", result: { kind, lastSequence } });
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
  } catch {
    if (options.signal?.aborted) return settled("aborted");
    return { kind: "reconnect", cursor, transient: true };
  }
  if (response.status === 401) return settled("unauthorized");
  if (response.status === 403) {
    return settled(isConsentRequiredCode(await readRejectionCode(response, aiRunResponseLimits)) ? "consent_required" : "forbidden");
  }
  if (response.status === 404) return settled("not_found");
  if (response.status === 409) {
    let reset: AiRunCursorResetResult | undefined;
    try {
      reset = await options.onCursorReset?.();
    } catch {
      return settled("unavailable");
    }
    if (isCursorResetFailure(reset)) return settled(reset);
    if (reset === false) return settled("unavailable");
    return { kind: "cursor_reset" };
  }
  if (AI_RUN_TRANSIENT_STATUSES.has(response.status)) return { kind: "reconnect", cursor, transient: true };
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    return settled("invalid");
  }
  const consumed = await consumeSse(response, options.runId, cursor, options.signal, options.onEvent);
  if (consumed.kind === "terminal") return settled("terminal", consumed.lastSequence);
  if (consumed.kind === "invalid") return settled("invalid", consumed.lastSequence);
  return { kind: "reconnect", cursor: consumed.lastSequence, transient: consumed.kind === "interrupted" };
}

export async function observeAiRunEvents(
  options: ObserveAiRunEventsOptions,
): Promise<AiRunObservationResult> {
  const request = options.request ?? apiFetch;
  const connectivity = options.connectivity ?? browserConnectivity;
  const initialCursor = options.initialCursor ?? 0;
  if (!isIdentifier(options.runId) || !Number.isSafeInteger(initialCursor) || initialCursor < 0) {
    return { kind: "invalid", lastSequence: initialCursor };
  }
  const maxIdleReconnects = options.maxIdleReconnects ?? AI_RUN_SSE_MAX_IDLE_RECONNECTS;
  if (
    !Number.isSafeInteger(maxIdleReconnects) ||
    maxIdleReconnects < 0 ||
    maxIdleReconnects > AI_RUN_SSE_MAX_IDLE_RECONNECTS
  ) {
    return { kind: "invalid", lastSequence: initialCursor };
  }
  let cursor = initialCursor;
  let idleReconnects = 0;
  let cursorResets = 0;
  let backoffStep = 0;
  while (!options.signal?.aborted) {
    const connection = await connectAiRunEvents(options, request, cursor);
    if (connection.kind === "settled") return connection.result;
    if (connection.kind === "cursor_reset") {
      cursorResets += 1;
      idleReconnects += 1;
      cursor = 0;
      if (cursorResets > AI_RUN_SSE_MAX_CURSOR_RESETS) return { kind: "exhausted", lastSequence: cursor };
    } else if (connection.cursor > cursor) {
      idleReconnects = 0;
      cursorResets = 0;
      backoffStep = 0;
      cursor = connection.cursor;
    } else if (!(connection.transient && connectivity.isOffline())) {
      idleReconnects += 1;
    }
    if (idleReconnects > maxIdleReconnects) return { kind: "exhausted", lastSequence: cursor };
    await connectivity.waitForRetry(aiRunRetryDelayMs(backoffStep), options.signal);
    backoffStep += 1;
  }
  return { kind: "aborted", lastSequence: cursor };
}

export function isRateableRun(run: AiRunRecord): boolean {
  return run.status === "succeeded"
    && (run.settlementStatus === "settled" || run.settlementStatus === "reconciliation_pending")
    && run.result !== null;
}
