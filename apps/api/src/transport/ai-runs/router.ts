import { Hono } from "hono";

import { observeRunEvents, type RunEvent } from "../../domain/ai/events.js";
import {
  isRunOutcome,
  outcomeMatchesRunStatus,
} from "../../domain/ai/outcome.js";
import { RUN_STATUSES, type AiRun } from "../../domain/ai/run.js";

const MAX_RUN_ID_LENGTH = 128;
const MAX_RESULT_REFERENCE_LENGTH = 256;
const MAX_RESULT_RESPONSE_BYTES = 64 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 8 * 1024;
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

type AppEnvironment = { Bindings: CloudflareBindings };

export interface StoredAiRun {
  readonly run: AiRun;
  readonly events: readonly RunEvent[];
  readonly latestSequence: number;
  readonly result: {
    readonly reference: string;
    readonly content: string;
  } | null;
  /** Only the repository may attest that an existing scoped result expired. */
  readonly resultExpired?: true;
}

export interface AiRunReadOptions {
  readonly afterSequence: number;
  readonly eventLimit: number;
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
  readonly repository: AiRunRepository;
  readonly authorizeRunAccess: (input: RunAccessInput) => Promise<boolean>;
}

function isValidRunId(runId: string): boolean {
  return (
    runId.length > 0 &&
    runId.length <= MAX_RUN_ID_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(runId)
  );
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
      typeof result.content === "string");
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
    Number.isSafeInteger(record.latestSequence) &&
    typeof record.latestSequence === "number" &&
    record.latestSequence >= 0
  );
}

function jsonResponse(value: unknown, status = 200): Response {
  const body = JSON.stringify(value);
  if (new TextEncoder().encode(body).byteLength > MAX_RESULT_RESPONSE_BYTES) {
    return Response.json({ code: "run_payload_too_large" }, { status: 500 });
  }
  return new Response(body, {
    status,
    headers: {
      "cache-control": "no-store",
      "content-type": "application/json; charset=UTF-8",
    },
  });
}

type RunReadResult =
  | { readonly kind: "found"; readonly record: StoredAiRun }
  | { readonly kind: "not_found" }
  | { readonly kind: "unavailable" };

async function readRun(
  dependencies: AiRunRouterDependencies,
  runId: string,
  options: AiRunReadOptions,
): Promise<RunReadResult> {
  try {
    const record = await dependencies.repository.getRun(runId, options);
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

function projectResult(record: StoredAiRun):
  | { readonly kind: "ready"; readonly result: { reference: string; content: string } }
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
    typeof record.result.content !== "string" ||
    record.result.reference.length === 0 ||
    record.result.reference.length > MAX_RESULT_REFERENCE_LENGTH ||
    record.result.reference !== record.run.resultReference
  ) {
    return { kind: "invalid" };
  }
  if (record.result.content.length > MAX_RESULT_CONTENT_CODE_UNITS) {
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
    const runId = context.req.param("runId");
    if (!isValidRunId(runId)) {
      return jsonResponse({ code: "invalid_run_id" }, 400);
    }
    const cursor = parseCursor(context.req.raw);
    if (cursor === null) {
      return jsonResponse({ code: "invalid_cursor" }, 400);
    }

    const read = await readRun(dependencies, runId, {
      afterSequence: cursor,
      eventLimit: MAX_SSE_REPLAY_EVENTS + 1,
    });
    if (read.kind === "unavailable") {
      return jsonResponse({ code: "run_repository_unavailable" }, 503);
    }
    if (read.kind === "not_found") {
      return jsonResponse({ code: "run_not_found" }, 404);
    }
    const record = read.record;
    if (!isStoredAiRun(record, runId)) {
      return jsonResponse({ code: "run_record_invalid" }, 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run, context.env))) {
      return jsonResponse({ code: "run_access_denied" }, 403);
    }

    if (cursor > record.latestSequence) {
      return jsonResponse(
        { code: "cursor_out_of_range", maxCursor: record.latestSequence },
        409,
      );
    }
    const events = canonicalEvents(record, cursor);
    if (events === null) {
      return jsonResponse({ code: "run_events_invalid" }, 500);
    }
    const observed = observeRunEvents(record.run, events, cursor);
    if (observed.events.length > MAX_SSE_REPLAY_EVENTS) {
      return jsonResponse(
        { code: "cursor_too_old", latestCursor: record.latestSequence },
        409,
      );
    }
    if (
      (observed.events.at(-1)?.sequence ?? cursor) !== record.latestSequence
    ) {
      return jsonResponse({ code: "run_events_invalid" }, 500);
    }
    const frames = observed.events.map(sseFrame);
    if (frames.some((frame) => frame === null)) {
      return jsonResponse({ code: "run_event_too_large" }, 500);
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

          const currentRead = await readRun(dependencies, runId, {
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
    const runId = context.req.param("runId");
    if (!isValidRunId(runId)) {
      return jsonResponse({ code: "invalid_run_id" }, 400);
    }

    const read = await readRun(dependencies, runId, {
      afterSequence: 0,
      eventLimit: 0,
    });
    if (read.kind === "unavailable") {
      return jsonResponse({ code: "run_repository_unavailable" }, 503);
    }
    if (read.kind === "not_found") {
      return jsonResponse({ code: "run_not_found" }, 404);
    }
    const record = read.record;
    if (!isStoredAiRun(record, runId)) {
      return jsonResponse({ code: "run_record_invalid" }, 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run, context.env))) {
      return jsonResponse({ code: "run_access_denied" }, 403);
    }

    const projected = projectResult(record);
    if (projected.kind === "too_large") {
      return jsonResponse({ code: "run_payload_too_large" }, 500);
    }
    if (projected.kind === "invalid") {
      return jsonResponse({ code: "run_record_invalid" }, 500);
    }
    const result = projected.kind === "ready" ? projected.result : null;

    return jsonResponse({
      runId: record.run.id,
      status: record.run.status,
      settlementStatus: record.run.settlementStatus,
      outcome: record.run.outcome,
      result,
    });
  });

  return app;
}
