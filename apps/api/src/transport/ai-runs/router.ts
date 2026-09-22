import { Hono } from "hono";

import { observeRunEvents, type RunEvent } from "../../domain/ai/events.js";
import { RUN_STATUSES, type AiRun } from "../../domain/ai/run.js";

const MAX_RUN_ID_LENGTH = 128;
const MAX_RESULT_RESPONSE_BYTES = 64 * 1024;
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

export interface StoredAiRun {
  readonly run: AiRun;
  readonly events: readonly RunEvent[];
  readonly result: {
    readonly reference: string;
    readonly content: string;
  } | null;
}

export interface AiRunRepository {
  getRun(runId: string): Promise<StoredAiRun | null>;
}

export interface RunAccessInput {
  readonly request: Request;
  readonly run: AiRun;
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

async function isAuthorized(
  dependencies: AiRunRouterDependencies,
  request: Request,
  run: AiRun,
): Promise<boolean> {
  try {
    return (await dependencies.authorizeRunAccess({ request, run })) === true;
  } catch {
    return false;
  }
}

function canonicalEvents(record: StoredAiRun): readonly RunEvent[] | null {
  const bySequence = new Map<number, RunEvent>();
  for (const event of record.events) {
    if (
      typeof event !== "object" ||
      event === null ||
      event.runId !== record.run.id ||
      !Number.isSafeInteger(event.sequence) ||
      event.sequence <= 0 ||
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
  return [...bySequence.values()].sort((left, right) => left.sequence - right.sequence);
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

export function createAiRunRouter(dependencies: AiRunRouterDependencies): Hono {
  const app = new Hono();

  app.get("/:runId/events", async (context) => {
    const runId = context.req.param("runId");
    if (!isValidRunId(runId)) {
      return jsonResponse({ code: "invalid_run_id" }, 400);
    }
    const cursor = parseCursor(context.req.raw);
    if (cursor === null) {
      return jsonResponse({ code: "invalid_cursor" }, 400);
    }

    const record = await dependencies.repository.getRun(runId);
    if (record === null) {
      return jsonResponse({ code: "run_not_found" }, 404);
    }
    if (record.run.id !== runId) {
      return jsonResponse({ code: "run_record_invalid" }, 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run))) {
      return jsonResponse({ code: "run_access_denied" }, 403);
    }

    const events = canonicalEvents(record);
    if (events === null) {
      return jsonResponse({ code: "run_events_invalid" }, 500);
    }
    const maxSequence = events.at(-1)?.sequence ?? 0;
    if (cursor > maxSequence) {
      return jsonResponse({ code: "cursor_out_of_range", maxCursor: maxSequence }, 409);
    }
    const observed = observeRunEvents(record.run, events, cursor);
    if (observed.events.length > MAX_SSE_REPLAY_EVENTS) {
      return jsonResponse(
        { code: "cursor_too_old", latestCursor: maxSequence },
        409,
      );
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

          let current: StoredAiRun | null = null;
          try {
            current = await dependencies.repository.getRun(runId);
          } catch {
            // A read failure cannot preserve authorization, so stop the stream.
          }
          if (closed) return;
          if (
            current === null ||
            current.run.id !== runId ||
            !(await isAuthorized(dependencies, request, current.run))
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

    const record = await dependencies.repository.getRun(runId);
    if (record === null) {
      return jsonResponse({ code: "run_not_found" }, 404);
    }
    if (record.run.id !== runId) {
      return jsonResponse({ code: "run_record_invalid" }, 500);
    }
    if (!(await isAuthorized(dependencies, context.req.raw, record.run))) {
      return jsonResponse({ code: "run_access_denied" }, 403);
    }

    const result =
      record.run.status === "succeeded" &&
      record.result !== null &&
      typeof record.result.reference === "string" &&
      typeof record.result.content === "string" &&
      record.result.reference === record.run.resultReference
        ? record.result
        : null;

    return jsonResponse({
      runId: record.run.id,
      status: record.run.status,
      settlementStatus: record.run.settlementStatus,
      result,
    });
  });

  return app;
}
