import { isAiRunHistoryTitle, isRunIdentifier, isRunInputSummary, type RunInputRecord } from "@minori/contracts";
import { Hono } from "hono";
import type { OrganizationAccessInput } from "../../session-state.js";

import { observeRunEvents, type RunEvent } from "../../domain/ai/events.js";
import {
  isRunOutcome,
  outcomeMatchesRunStatus,
} from "../../domain/ai/outcome.js";
import { RUN_STATUSES, type AiRun } from "../../domain/ai/run.js";
import type {
  RunCancellation,
  RunCancellationResult,
} from "../../domain/ai/run-cancellation.js";
import { isCanonicalUtc } from "./canonical-utc.js";
import { decodeAiRunHistoryCursor } from "./history-cursor.js";
import {
  matchesAiRunHistoryFilter,
  parseAiRunHistoryFilter,
  type AiRunHistoryFilter,
} from "./history-filter.js";
import { systemClock } from "../../platform/clock.js";

const MAX_RUN_ID_LENGTH = 128;
const DEFAULT_HISTORY_LIMIT = 20;
const MAX_HISTORY_CURSOR_LENGTH = 512;
const MAX_RESULT_REFERENCE_LENGTH = 256;
const MAX_RESULT_RESPONSE_BYTES = 512 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 256 * 1024;
const MAX_SSE_EVENT_BYTES = 4 * 1024;
const MAX_SSE_REPLAY_EVENTS = 1_000;
const RUN_EVENT_TYPES = [
  "accepted",
  "status",
  "delta",
  "artifact",
  "completed",
  "failed",
  "cancelled",
] as const;
const SETTLEMENT_STATUSES = [
  "not_started",
  "settled",
  "reconciliation_pending",
] as const;
const RUN_ERROR_MESSAGES = {
  INVALID_RUN_ID: "Run IDを確認してください。",
  INVALID_CURSOR: "cursorを確認してください。",
  RUN_NOT_FOUND: "実行結果が見つかりません。",
  RUN_ACCESS_DENIED: "この実行結果にはアクセスできません。",
  CURSOR_OUT_OF_RANGE: "cursorが範囲外です。",
  CURSOR_TOO_OLD: "cursorが古すぎます。",
  RUN_REPOSITORY_UNAVAILABLE: "実行結果を現在取得できません。",
  RUN_RECORD_INVALID: "実行結果を現在取得できません。",
  RUN_EVENTS_INVALID: "実行結果を現在取得できません。",
  RUN_EVENT_TOO_LARGE: "実行結果を現在取得できません。",
  RUN_PAYLOAD_TOO_LARGE: "実行結果を現在取得できません。",
  UNTRUSTED_ORIGIN: "この送信元からは取り消せません。",
  VERIFIED_SESSION_REQUIRED: "ログインが必要です。",
  INVALID_IDEMPOTENCY_KEY: "Idempotency-Keyを確認してください。",
  IDEMPOTENCY_CONFLICT: "同じキーで別の実行は取り消せません。",
  RUN_SETTLEMENT_IN_PROGRESS: "結果を確認中のため、いまは取り消せません。",
  RUN_CANCEL_UNAVAILABLE: "取り消しを現在受け付けられません。",
} as const;

type RunErrorCode = keyof typeof RUN_ERROR_MESSAGES;

const HISTORY_ERROR_MESSAGES = {
  INVALID_ORGANIZATION_ID: "園IDを確認してください。",
  INVALID_HISTORY_QUERY: "履歴の条件を確認してください。",
  VERIFIED_SESSION_REQUIRED: "ログインが必要です。",
  HISTORY_ACCESS_DENIED: "この園の履歴にはアクセスできません。",
  HISTORY_UNAVAILABLE: "履歴を現在取得できません。",
} as const;

type HistoryErrorCode = keyof typeof HISTORY_ERROR_MESSAGES;

type AppEnvironment = { Bindings: CloudflareBindings };

export interface PublicImageResult {
  readonly reference: string;
  readonly kind: "image";
  readonly file_id: string;
  readonly content_type: "image/png";
  readonly width: number;
  readonly height: number;
  readonly byte_length: number;
}

export interface AiRunDetail {
  readonly updatedAt: string;
  readonly input: RunInputRecord | null;
}

export interface StoredAiRun {
  readonly run: AiRun;
  readonly events: readonly RunEvent[];
  readonly latestSequence: number;
  readonly result: {
    readonly reference: string;
    readonly kind?: never;
    readonly content: string;
  } | PublicImageResult | null;
  /** Only the repository may attest that an existing scoped result expired. */
  readonly resultExpired?: true;
  readonly detail?: AiRunDetail;
}

export interface AiRunReadOptions {
  readonly afterSequence: number;
  readonly eventLimit: number;
  readonly detail?: true;
}

export interface AiRunRepository {
  getRun(runId: string, options: AiRunReadOptions): Promise<StoredAiRun | null>;
}

export interface RunAccessInput {
  readonly request: Request;
  readonly run: AiRun;
  readonly bindings: CloudflareBindings;
}

export interface AiRunRouterDependencies {
  readonly repository:
    | AiRunRepository
    | ((bindings: CloudflareBindings) => AiRunRepository);
  readonly authorizeRunAccess: (input: RunAccessInput) => Promise<boolean>;
}

interface AiRunHistoryItemFields {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiRun["status"];
  readonly settlementStatus: AiRun["settlementStatus"];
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

export interface AiRunHistoryListInput {
  readonly organizationId: string;
  readonly userId: string;
  readonly limit: number;
  readonly cursor: string | null;
  readonly filter: AiRunHistoryFilter;
}

export interface AiRunHistoryPage {
  readonly items: readonly AiRunHistoryItem[];
  readonly nextCursor: string | null;
}

export interface AiRunHistoryRepository {
  listRuns(input: AiRunHistoryListInput): Promise<AiRunHistoryPage>;
}

export type AiRunHistoryAuthorizationInput = OrganizationAccessInput;

export interface AiRunHistoryRouterDependencies {
  readonly repository:
    | AiRunHistoryRepository
    | ((bindings: CloudflareBindings) => AiRunHistoryRepository);
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<{ sessionId: string; userId: string } | null>;
  /** Must re-read the current Session and membership snapshot server-side. */
  readonly authorizeOrganizationAccess: (
    input: AiRunHistoryAuthorizationInput,
  ) => Promise<boolean>;
}


interface HistoryQuery {
  readonly limit: number;
  readonly cursor: string | null;
  readonly filter: AiRunHistoryFilter;
}

function singleParam(url: URL, name: string): string | null | undefined {
  const values = url.searchParams.getAll(name);
  if (values.length > 1) return undefined;
  return values[0] ?? null;
}

function parseHistoryQuery(request: Request): HistoryQuery | null {
  const url = new URL(request.url);
  const rawLimit = singleParam(url, "limit");
  const cursor = singleParam(url, "cursor");
  const feature = singleParam(url, "feature");
  const from = singleParam(url, "from");
  const to = singleParam(url, "to");
  const archived = singleParam(url, "archived");
  if (
    rawLimit === undefined || cursor === undefined || feature === undefined ||
    from === undefined || to === undefined || archived === undefined
  ) {
    return null;
  }
  const limitText = rawLimit ?? String(DEFAULT_HISTORY_LIMIT);
  if (!/^(?:[1-9]|1[0-9]|20)$/u.test(limitText)) return null;
  const filter = parseAiRunHistoryFilter({ feature, from, to, archived });
  if (filter === null) return null;
  if (
    cursor !== null &&
    (cursor.length === 0 || cursor.length > MAX_HISTORY_CURSOR_LENGTH ||
      decodeAiRunHistoryCursor(cursor, filter) === null)
  ) {
    return null;
  }
  return { limit: Number(limitText), cursor, filter };
}

export function isHistoryItem(value: unknown): value is AiRunHistoryItem {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const item = value as Partial<AiRunHistoryItem>;
  return (
    typeof item.runId === "string" && isRunIdentifier(item.runId) &&
    typeof item.organizationId === "string" && isRunIdentifier(item.organizationId) &&
    typeof item.userId === "string" && isRunIdentifier(item.userId) &&
    typeof item.featureId === "string" && isRunIdentifier(item.featureId) &&
    typeof item.status === "string" && RUN_STATUSES.includes(item.status) &&
    typeof item.settlementStatus === "string" && SETTLEMENT_STATUSES.includes(item.settlementStatus) &&
    (item.resultReference === null || (
      typeof item.resultReference === "string" &&
      item.resultReference.length > 0 &&
      item.resultReference.length <= MAX_RESULT_REFERENCE_LENGTH
    )) &&
    (item.summary === null || isRunInputSummary(item.summary)) &&
    isCanonicalUtc(item.updatedAt) &&
    typeof item.resultAvailable === "boolean" &&
    (item.title === null || (item.resultAvailable && typeof item.title === "string" && isAiRunHistoryTitle(item.title))) &&
    typeof item.pinned === "boolean" &&
    typeof item.archived === "boolean"
  );
}

function isHistoryPage(
  value: unknown,
  organizationId: string,
  userId: string,
  query: HistoryQuery,
): value is AiRunHistoryPage {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const page = value as Partial<AiRunHistoryPage>;
  if (
    !Array.isArray(page.items) ||
    page.items.length > query.limit ||
    !page.items.every((item) => isHistoryItem(item)) ||
    (page.nextCursor !== null &&
      (typeof page.nextCursor !== "string" ||
        page.nextCursor.length === 0 ||
        page.nextCursor.length > MAX_HISTORY_CURSOR_LENGTH ||
        decodeAiRunHistoryCursor(page.nextCursor, query.filter) === null))
  ) {
    return false;
  }
  const seenRunIds = new Set<string>();
  return page.items.every((item) => {
    if (
      item.organizationId !== organizationId ||
      item.userId !== userId ||
      seenRunIds.has(item.runId) ||
      !matchesAiRunHistoryFilter(item, query.filter)
    ) {
      return false;
    }
    seenRunIds.add(item.runId);
    return true;
  });
}

function isStoredAiRun(value: unknown, runId: string): value is StoredAiRun {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Partial<StoredAiRun>;
  if (typeof record.run !== "object" || record.run === null) return false;
  const run = record.run;
  const result = record.result;
  const hasValidResultShape =
    result === null ||
    (typeof result === "object" &&
      !Array.isArray(result) &&
      typeof result.reference === "string" &&
      (("kind" in result && result.kind === "image" && isPublicImageResult(result)) || ("content" in result && typeof result.content === "string")));
  const resultSettlement =
    run.settlementStatus === "settled" || run.settlementStatus === "reconciliation_pending";
  const hasValidExpiry = record.resultExpired === undefined || (
    record.resultExpired === true && result === null &&
    run.status === "succeeded" && resultSettlement &&
    typeof run.resultReference === "string"
  );
  const hasValidOutcome = isRunOutcome(run.outcome)
    ? outcomeMatchesRunStatus(run.status, run.outcome)
    : run.outcome === null;
  const detail = record.detail;
  const hasValidDetail = detail === undefined || (
    typeof detail === "object" && detail !== null &&
    isCanonicalUtc(detail.updatedAt) &&
    (detail.input === null || (typeof detail.input === "object" && !Array.isArray(detail.input)))
  );
  return (
    run.id === runId &&
    typeof run.organizationId === "string" &&
    typeof run.userId === "string" &&
    RUN_STATUSES.includes(run.status) &&
    SETTLEMENT_STATUSES.includes(run.settlementStatus) &&
    (run.resultReference === null ||
      (typeof run.resultReference === "string" &&
        run.resultReference.length > 0 &&
        run.resultReference.length <= MAX_RESULT_REFERENCE_LENGTH)) &&
    Array.isArray(record.events) &&
    hasValidResultShape &&
    hasValidExpiry &&
    hasValidOutcome &&
    hasValidDetail &&
    Number.isSafeInteger(record.latestSequence) &&
    typeof record.latestSequence === "number" &&
    record.latestSequence >= 0
  );
}

function contractError<Code extends string>(
  messages: Readonly<Record<Code, string>>,
  code: Code,
): {
  readonly code: Code;
  readonly message: string;
  readonly request_id: string;
} {
  return {
    code,
    message: messages[code],
    request_id: crypto.randomUUID(),
  };
}

function jsonHeaders(): HeadersInit {
  return {
    "cache-control": "no-store",
    "content-type": "application/json; charset=UTF-8",
  };
}

function errorResponse(code: RunErrorCode, status: number): Response {
  return new Response(JSON.stringify(contractError(RUN_ERROR_MESSAGES, code)), {
    status,
    headers: jsonHeaders(),
  });
}

function historyErrorResponse(code: HistoryErrorCode, status: number): Response {
  return new Response(JSON.stringify(contractError(HISTORY_ERROR_MESSAGES, code)), {
    status,
    headers: jsonHeaders(),
  });
}

function jsonResponse(value: unknown, status = 200): Response {
  const body = JSON.stringify(value);
  if (new TextEncoder().encode(body).byteLength > MAX_RESULT_RESPONSE_BYTES) {
    return errorResponse("RUN_PAYLOAD_TOO_LARGE", 500);
  }
  return new Response(body, {
    status,
    headers: jsonHeaders(),
  });
}

interface PublicRun {
  readonly run_id: string;
  readonly status: AiRun["status"];
  readonly organization_id: string;
  readonly user_id: string;
  readonly feature_id: string;
  readonly settlement_status: AiRun["settlementStatus"];
  readonly outcome: AiRun["outcome"];
  readonly result: StoredAiRun["result"];
  readonly artifact_ids: readonly string[];
  readonly updated_at?: string;
  readonly input?: AiRunDetail["input"];
}

function publicRun(record: StoredAiRun, result: StoredAiRun["result"]): PublicRun {
  return {
    run_id: record.run.id,
    status: record.run.status,
    organization_id: record.run.organizationId,
    user_id: record.run.userId,
    feature_id: record.run.featureId,
    settlement_status: record.run.settlementStatus,
    outcome: record.run.outcome,
    result,
    artifact_ids: result !== null && "kind" in result && result.kind === "image" ? [result.reference] : [],
    ...(record.detail === undefined ? {} : { updated_at: record.detail.updatedAt, input: record.detail.input }),
  };
}

type RunReadResult =
  | { readonly kind: "found"; readonly record: StoredAiRun }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable" };

function openAiRunRepository(
  dependencies: Pick<AiRunRouterDependencies, "repository">,
  bindings: CloudflareBindings,
): AiRunRepository {
  const { repository } = dependencies;
  return typeof repository === "function" ? repository(bindings) : repository;
}

async function readRun(
  repository: AiRunRepository,
  runId: string,
  options: AiRunReadOptions,
): Promise<RunReadResult> {
  try {
    const record = await repository.getRun(runId, options);
    return record === null ? { kind: "not_found" } : { kind: "found", record };
  } catch {
    return { kind: "unavailable" };
  }
}

async function isAuthorized(
  dependencies: AiRunRouterDependencies,
  request: Request,
  run: AiRun,
  bindings: CloudflareBindings,
): Promise<boolean> {
  try {
    return (await dependencies.authorizeRunAccess({ request, run, bindings })) === true;
  } catch {
    return false;
  }
}

function canonicalEvents(
  record: StoredAiRun,
  afterSequence: number,
): readonly RunEvent[] | null {
  if (
    !Number.isSafeInteger(record.latestSequence) ||
    record.latestSequence < 0 ||
    record.events.length > MAX_SSE_REPLAY_EVENTS + 1
  ) {
    return null;
  }
  const bySequence = new Map<number, RunEvent>();
  for (const event of record.events) {
    if (
      typeof event !== "object" ||
      event === null ||
      event.runId !== record.run.id ||
      !Number.isSafeInteger(event.sequence) ||
      event.sequence <= afterSequence ||
      event.sequence > record.latestSequence ||
      !RUN_EVENT_TYPES.includes(event.type) ||
      !RUN_STATUSES.includes(event.status)
    ) {
      return null;
    }
    const existing = bySequence.get(event.sequence);
    if (existing !== undefined) {
      if (existing.type !== event.type || existing.status !== event.status) {
        return null;
      }
      continue;
    }
    bySequence.set(event.sequence, event);
  }
  const events = [...bySequence.values()].sort(
    (left, right) => left.sequence - right.sequence,
  );
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]?.sequence !== afterSequence + index + 1) {
      return null;
    }
  }
  return events;
}

function isPublicImageResult(result: PublicImageResult): boolean {
  return isRunIdentifier(result.file_id) && result.content_type === "image/png" && result.width === 1024 && result.height === 1024 && Number.isSafeInteger(result.byte_length) && result.byte_length > 0 && result.byte_length <= 5242880;
}

function projectResult(record: StoredAiRun):
  | { readonly kind: "ready"; readonly result: NonNullable<StoredAiRun["result"]> }
  | { readonly kind: "absent" }
  | { readonly kind: "too_large" }
  | { readonly kind: "invalid" } {
  if (record.run.status !== "succeeded") {
    return { kind: "absent" };
  }
  const resultVisible =
    record.run.settlementStatus === "settled" ||
    record.run.settlementStatus === "reconciliation_pending";
  if (record.resultExpired === true && record.result === null &&
      resultVisible && record.run.resultReference !== null) {
    return { kind: "absent" };
  }
  if (
    !resultVisible ||
    record.result === null ||
    typeof record.result.reference !== "string" ||
    record.result.reference.length === 0 ||
    record.result.reference.length > MAX_RESULT_REFERENCE_LENGTH ||
    record.result.reference !== record.run.resultReference
  ) {
    return { kind: "invalid" };
  }
  if ("kind" in record.result && record.result.kind === "image") {
    if (!isPublicImageResult(record.result)) return { kind: "invalid" };
    const { reference, kind, file_id, content_type, width, height, byte_length } = record.result;
    return { kind: "ready", result: { reference, kind, file_id, content_type, width, height, byte_length } };
  }
  if (record.result.content.length > MAX_RESULT_CONTENT_CODE_UNITS || new TextEncoder().encode(record.result.content).byteLength > 256 * 1024) {
    return { kind: "too_large" };
  }
  return {
    kind: "ready",
    result: {
      reference: record.result.reference,
      content: record.result.content,
    },
  };
}

function parseCursor(request: Request): number | null {
  const url = new URL(request.url);
  const queryCursors = url.searchParams.getAll("cursor");
  if (queryCursors.length > 1) {
    return null;
  }
  const queryCursor = queryCursors[0] ?? null;
  const headerCursor = request.headers.get("last-event-id");
  if (queryCursor !== null && headerCursor !== null && queryCursor !== headerCursor) {
    return null;
  }
  const rawCursor = queryCursor ?? headerCursor ?? "0";
  if (!/^(0|[1-9][0-9]*)$/u.test(rawCursor)) {
    return null;
  }
  const cursor = Number(rawCursor);
  return Number.isSafeInteger(cursor) ? cursor : null;
}

function sseFrame(event: RunEvent): Uint8Array | null {
  const data = JSON.stringify({
    runId: event.runId,
    sequence: event.sequence,
    type: event.type,
    status: event.status,
  });
  const frame = new TextEncoder().encode(
    `id: ${event.sequence}\nevent: ${event.type}\ndata: ${data}\n\n`,
  );
  return frame.byteLength <= MAX_SSE_EVENT_BYTES ? frame : null;
}

export function createAiRunRouter(dependencies: AiRunRouterDependencies): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();

  app.get("/:runId/events", async (context) => {
    const repository = openAiRunRepository(dependencies, context.env);
    const runId = context.req.param("runId");
    if (!isRunIdentifier(runId)) {
      return errorResponse("INVALID_RUN_ID", 400);
    }
    const cursor = parseCursor(context.req.raw);
    if (cursor === null) {
      return errorResponse("INVALID_CURSOR", 400);
    }

    const read = await readRun(repository, runId, {
      afterSequence: cursor,
      eventLimit: MAX_SSE_REPLAY_EVENTS + 1,
    });
    if (read.kind === "unavailable") {
      return errorResponse("RUN_REPOSITORY_UNAVAILABLE", 503);
    }
    if (read.kind === "not_found") {
      return errorResponse("RUN_NOT_FOUND", 404);
    }
    const record = read.record;
    if (!isStoredAiRun(record, runId)) {
      return errorResponse("RUN_RECORD_INVALID", 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run, context.env))) {
      return errorResponse("RUN_ACCESS_DENIED", 403);
    }

    if (cursor > record.latestSequence) {
      return errorResponse("CURSOR_OUT_OF_RANGE", 409);
    }
    const events = canonicalEvents(record, cursor);
    if (events === null) {
      return errorResponse("RUN_EVENTS_INVALID", 500);
    }
    const observed = observeRunEvents(record.run, events, cursor);
    if (observed.events.length > MAX_SSE_REPLAY_EVENTS) {
      return errorResponse("CURSOR_TOO_OLD", 409);
    }
    if (
      (observed.events.at(-1)?.sequence ?? cursor) !== record.latestSequence
    ) {
      return errorResponse("RUN_EVENTS_INVALID", 500);
    }
    const frames = observed.events.map(sseFrame);
    if (frames.some((frame) => frame === null)) {
      return errorResponse("RUN_EVENT_TOO_LARGE", 500);
    }

    const request = context.req.raw;
    let index = 0;
    let closed = false;
    let abortHandler: (() => void) | undefined;
    const stream = new ReadableStream<Uint8Array>(
      {
        start(controller) {
          const finish = () => {
            if (closed) return;
            closed = true;
            controller.close();
          };
          abortHandler = finish;
          request.signal.addEventListener("abort", finish, { once: true });
          if (request.signal.aborted) finish();
        },
        async pull(controller) {
          if (closed) return;
          if (index >= frames.length) {
            closed = true;
            if (abortHandler !== undefined) {
              request.signal.removeEventListener("abort", abortHandler);
            }
            controller.close();
            return;
          }

          const currentRead = await readRun(repository, runId, {
            afterSequence: 0,
            eventLimit: 0,
          });
          if (closed) return;
          if (
            currentRead.kind !== "found" ||
            !isStoredAiRun(currentRead.record, runId) ||
            !(await isAuthorized(dependencies, request, currentRead.record.run, context.env))
          ) {
            closed = true;
            if (abortHandler !== undefined) {
              request.signal.removeEventListener("abort", abortHandler);
            }
            controller.close();
            return;
          }
          if (closed) return;

          const frame = frames[index];
          if (frame === null || frame === undefined) {
            controller.error(new Error("invalid SSE frame"));
            closed = true;
            return;
          }
          index += 1;
          controller.enqueue(frame);
        },
        cancel() {
          closed = true;
          if (abortHandler !== undefined) {
            request.signal.removeEventListener("abort", abortHandler);
          }
        },
      },
      { highWaterMark: 0 },
    );

    return new Response(stream, {
      headers: {
        "cache-control": "no-store",
        "content-type": "text/event-stream; charset=UTF-8",
      },
    });
  });

  app.get("/:runId", async (context) => {
    const repository = openAiRunRepository(dependencies, context.env);
    const runId = context.req.param("runId");
    if (!isRunIdentifier(runId)) {
      return errorResponse("INVALID_RUN_ID", 400);
    }

    const detailRequested = singleParam(new URL(context.req.url), "include") === "detail";
    const read = await readRun(repository, runId, {
      afterSequence: 0,
      eventLimit: 0,
      ...(detailRequested ? { detail: true } : {}),
    });
    if (read.kind === "unavailable") {
      return errorResponse("RUN_REPOSITORY_UNAVAILABLE", 503);
    }
    if (read.kind === "not_found") {
      return errorResponse("RUN_NOT_FOUND", 404);
    }
    const record = read.record;
    if (!isStoredAiRun(record, runId) || (detailRequested && record.detail === undefined)) {
      return errorResponse("RUN_RECORD_INVALID", 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run, context.env))) {
      return errorResponse("RUN_ACCESS_DENIED", 403);
    }

    return runResponse(record, 200);
  });

  return app;
}

function runResponse(record: StoredAiRun, status: 200 | 202): Response {
  const projected = projectResult(record);
  if (projected.kind === "too_large") {
    return errorResponse("RUN_PAYLOAD_TOO_LARGE", 500);
  }
  if (projected.kind === "invalid") {
    return errorResponse("RUN_RECORD_INVALID", 500);
  }
  const result = projected.kind === "ready" ? projected.result : null;
  return jsonResponse(publicRun(record, result), status);
}

export interface AiRunCancelRouterDependencies {
  readonly repository:
    | AiRunRepository
    | ((bindings: CloudflareBindings) => AiRunRepository);
  readonly cancellation:
    | RunCancellation
    | ((bindings: CloudflareBindings) => RunCancellation);
  readonly getVerifiedSession: (
    request: Request,
    bindings: CloudflareBindings,
  ) => Promise<{ sessionId: string; userId: string } | null>;
  readonly isTrustedOrigin: (request: Request, bindings: CloudflareBindings) => boolean;
  readonly authorizeOrganizationAccess: (
    input: AiRunHistoryAuthorizationInput,
  ) => Promise<boolean>;
  readonly now?: () => string;
}

function isValidIdempotencyKey(value: string | null): value is string {
  return (
    value !== null &&
    value.length >= 16 &&
    value.length <= MAX_RUN_ID_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value)
  );
}

function openRunCancellation(
  dependencies: AiRunCancelRouterDependencies,
  bindings: CloudflareBindings,
): RunCancellation {
  const { cancellation } = dependencies;
  return typeof cancellation === "function" ? cancellation(bindings) : cancellation;
}

function isOwnedBy(record: unknown, userId: string): boolean {
  if (typeof record !== "object" || record === null || !("run" in record)) return false;
  const { run } = record;
  return typeof run === "object" && run !== null && "userId" in run && run.userId === userId;
}

async function readOwnedRun(
  repository: AiRunRepository,
  runId: string,
  userId: string,
): Promise<Response | StoredAiRun> {
  const read = await readRun(repository, runId, { afterSequence: 0, eventLimit: 0 });
  if (read.kind === "unavailable") return errorResponse("RUN_REPOSITORY_UNAVAILABLE", 503);
  if (read.kind === "not_found" || !isOwnedBy(read.record, userId)) {
    return errorResponse("RUN_NOT_FOUND", 404);
  }
  if (!isStoredAiRun(read.record, runId)) return errorResponse("RUN_RECORD_INVALID", 500);
  return read.record;
}

export function createAiRunCancelRouter(
  dependencies: AiRunCancelRouterDependencies,
): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();

  app.post("/:runId/cancel", async (context) => {
    const runId = context.req.param("runId");
    if (!isRunIdentifier(runId)) {
      return errorResponse("INVALID_RUN_ID", 400);
    }
    const request = context.req.raw;
    if (dependencies.isTrustedOrigin(request, context.env) !== true) {
      return errorResponse("UNTRUSTED_ORIGIN", 403);
    }
    let session: { sessionId: string; userId: string } | null;
    try {
      session = await dependencies.getVerifiedSession(request, context.env);
    } catch {
      return errorResponse("RUN_CANCEL_UNAVAILABLE", 503);
    }
    if (session === null) {
      return errorResponse("VERIFIED_SESSION_REQUIRED", 401);
    }
    const idempotencyKey = request.headers.get("idempotency-key");
    if (!isValidIdempotencyKey(idempotencyKey)) {
      return errorResponse("INVALID_IDEMPOTENCY_KEY", 400);
    }

    const repository = openAiRunRepository(dependencies, context.env);
    const owned = await readOwnedRun(repository, runId, session.userId);
    if (owned instanceof Response) return owned;
    let authorized: boolean;
    try {
      authorized = await dependencies.authorizeOrganizationAccess({
        request,
        bindings: context.env,
        sessionId: session.sessionId,
        userId: session.userId,
        organizationId: owned.run.organizationId,
      });
    } catch {
      return errorResponse("RUN_CANCEL_UNAVAILABLE", 503);
    }
    if (authorized !== true) {
      return errorResponse("RUN_NOT_FOUND", 404);
    }

    let cancelled: RunCancellationResult;
    try {
      cancelled = await openRunCancellation(dependencies, context.env).cancel({
        runId,
        organizationId: owned.run.organizationId,
        userId: session.userId,
        idempotencyKey,
        now: dependencies.now?.() ?? systemClock.isoString(),
      });
    } catch {
      return errorResponse("RUN_CANCEL_UNAVAILABLE", 503);
    }
    if (cancelled.kind === "not_found") return errorResponse("RUN_NOT_FOUND", 404);
    if (cancelled.kind === "idempotency_conflict") return errorResponse("IDEMPOTENCY_CONFLICT", 409);
    if (cancelled.kind === "settlement_in_progress") {
      return errorResponse("RUN_SETTLEMENT_IN_PROGRESS", 409);
    }

    const current = await readOwnedRun(repository, runId, session.userId);
    if (current instanceof Response) return current;
    return runResponse(current, 202);
  });

  return app;
}

function openAiRunHistoryRepository(
  dependencies: AiRunHistoryRouterDependencies,
  bindings: CloudflareBindings,
): AiRunHistoryRepository {
  const { repository } = dependencies;
  return typeof repository === "function" ? repository(bindings) : repository;
}

export function createAiRunHistoryRouter(
  dependencies: AiRunHistoryRouterDependencies,
): Hono<AppEnvironment> {
  const app = new Hono<AppEnvironment>();

  app.get("/organizations/:organizationId/ai-runs", async (context) => {
    const organizationId = context.req.param("organizationId");
    if (!isRunIdentifier(organizationId)) {
      return historyErrorResponse("INVALID_ORGANIZATION_ID", 400);
    }
    const query = parseHistoryQuery(context.req.raw);
    if (query === null) {
      return historyErrorResponse("INVALID_HISTORY_QUERY", 400);
    }

    let verified: { sessionId: string; userId: string } | null;
    try {
      verified = await dependencies.getVerifiedSession(context.req.raw, context.env);
    } catch {
      return historyErrorResponse("HISTORY_UNAVAILABLE", 503);
    }
    if (verified === null) {
      return historyErrorResponse("VERIFIED_SESSION_REQUIRED", 401);
    }

    let authorized: boolean;
    try {
      authorized = await dependencies.authorizeOrganizationAccess({
        request: context.req.raw,
        bindings: context.env,
        sessionId: verified.sessionId,
        userId: verified.userId,
        organizationId,
      });
    } catch {
      return historyErrorResponse("HISTORY_UNAVAILABLE", 503);
    }
    if (authorized !== true) {
      return historyErrorResponse("HISTORY_ACCESS_DENIED", 403);
    }

    const history = openAiRunHistoryRepository(dependencies, context.env);
    let page: AiRunHistoryPage;
    try {
      page = await history.listRuns({
        organizationId,
        userId: verified.userId,
        limit: query.limit,
        cursor: query.cursor,
        filter: query.filter,
      });
    } catch {
      return historyErrorResponse("HISTORY_UNAVAILABLE", 503);
    }
    try {
      authorized = await dependencies.authorizeOrganizationAccess({
        request: context.req.raw,
        bindings: context.env,
        sessionId: verified.sessionId,
        userId: verified.userId,
        organizationId,
      });
    } catch {
      return historyErrorResponse("HISTORY_UNAVAILABLE", 503);
    }
    if (authorized !== true) {
      return historyErrorResponse("HISTORY_ACCESS_DENIED", 403);
    }
    if (!isHistoryPage(page, organizationId, verified.userId, query)) {
      return historyErrorResponse("HISTORY_UNAVAILABLE", 503);
    }

    return new Response(JSON.stringify({
      organizationId,
      userId: verified.userId,
      items: page.items,
      nextCursor: page.nextCursor,
    }), { status: 200, headers: jsonHeaders() });
  });

  return app;
}
