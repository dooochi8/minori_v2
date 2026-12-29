import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { AI_RUN_SSE_MAX_IDLE_RECONNECTS, observeAiRunEvents } from "../apps/client/dist/types/app/ai-results/model.js";

const RUN_ID = "run-1";
const SSE_HEADERS = { "content-type": "text/event-stream" };
const TERMINALS = [["completed", "succeeded"], ["failed", "failed"], ["cancelled", "cancelled"]];
const encoder = new TextEncoder();

function eventLog(statusEvents, [type, status]) {
  return [
    { type: "accepted", status: "queued" },
    ...Array.from({ length: statusEvents }, () => ({ type: "status", status: "running" })),
    { type, status },
  ].map((event, index) => ({ runId: RUN_ID, sequence: index + 1, ...event }));
}

function frame(event) {
  return `id: ${event.sequence}\nevent: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

function streamOf(bytes, chunkSize, breaks) {
  let offset = 0;
  return new Response(new ReadableStream({
    pull(controller) {
      if (offset < bytes.length) {
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
        offset += chunkSize;
      } else if (breaks) controller.error(new TypeError("network error"));
      else controller.close();
    },
  }, { highWaterMark: 0 }), { status: 200, headers: SSE_HEADERS });
}

function answer(step, pending) {
  if (step.kind === "refuse") throw new TypeError("Failed to fetch");
  if (step.kind === "status") return new Response("", { status: step.status });
  const bytes = encoder.encode(pending.map(frame).join(""));
  const kept = step.kind === "deliver" ? bytes : bytes.slice(0, Math.floor(bytes.length * step.ratio));
  return streamOf(kept, step.chunkSize, step.kind === "break");
}

async function observe({ log, steps, after, maxIdleReconnects }) {
  const cursors = [];
  const resumePoints = [];
  const delivered = [];
  let lastDelivery = 0;
  let offline = false;
  const observed = await observeAiRunEvents({
    runId: RUN_ID,
    ...(maxIdleReconnects === undefined ? {} : { maxIdleReconnects }),
    connectivity: { isOffline: () => offline, waitForRetry: async () => undefined },
    request: async (input) => {
      const cursor = Number(new URL(String(input), "http://minori.invalid").searchParams.get("cursor"));
      const step = steps[cursors.length] ?? after;
      cursors.push(cursor);
      resumePoints.push(delivered.at(-1) ?? 0);
      offline = step.offline === true;
      const published = log.slice(0, Math.max(step.published ?? log.length, cursor));
      return answer(step, published.slice(cursor));
    },
    onEvent: (event) => {
      delivered.push(event.sequence);
      lastDelivery = cursors.length;
    },
  });
  assert.deepEqual(cursors, resumePoints, "最後に受け取ったイベントの続きから再接続する");
  return { observed, delivered, requests: cursors.length, idleRequests: cursors.length - lastDelivery };
}

const chunkSize = fc.integer({ min: 1, max: 200 });
const published = fc.integer({ min: 0, max: 8 });
const ratio = fc.double({ min: 0, max: 1, noNaN: true, maxExcluded: true });
const transientStep = fc.oneof(
  fc.record({ kind: fc.constant("refuse"), offline: fc.boolean() }),
  fc.record({ kind: fc.constant("status"), status: fc.constantFrom(502, 503, 504) }),
  fc.record({ kind: fc.constantFrom("break", "truncate"), ratio, chunkSize, published }),
  fc.record({ kind: fc.constant("deliver"), chunkSize, published }),
);
const HEALTHY = { kind: "deliver", chunkSize: 64 };

test("どんな順の切断・拒否・途中終了のあとでも、通信が戻れば全イベントを1度ずつ順に受け取り、終端で止まる", async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 0, max: 6 }),
    fc.constantFrom(...TERMINALS),
    fc.array(transientStep, { maxLength: 40 }),
    async (statusEvents, terminal, steps) => {
      const log = eventLog(statusEvents, terminal);
      const { observed, delivered, requests } = await observe({ log, steps, after: HEALTHY });
      assert.deepEqual(observed, { kind: "terminal", lastSequence: log.length });
      assert.deepEqual(delivered, log.map((event) => event.sequence));
      assert.ok(requests <= steps.length + 1, `${requests} 回`);
    },
  ), fuzzOptions({ numRuns: 300 }));
});

test("オンラインのまま終わらない実行は、どんな切断が続いても新しいイベントのない再接続の上限ちょうどで止まる", async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: 0, max: 6 }),
    fc.integer({ min: 0, max: 5 }),
    fc.array(transientStep.map((step) => ({ ...step, offline: false })), { maxLength: 60 }),
    async (statusEvents, maxIdleReconnects, steps) => {
      const log = eventLog(statusEvents, TERMINALS[0]).slice(0, -1);
      const { observed, delivered, idleRequests } = await observe({ log, steps, after: HEALTHY, maxIdleReconnects });
      assert.deepEqual(observed, { kind: "exhausted", lastSequence: delivered.length });
      assert.deepEqual(delivered, log.slice(0, delivered.length).map((event) => event.sequence));
      assert.equal(idleRequests, maxIdleReconnects + 1);
    },
  ), fuzzOptions({ numRuns: 300 }));
});

test("オフラインの間は何回失敗しても諦めず、オンラインに戻れば終端を受け取る", async () => {
  await fc.assert(fc.asyncProperty(
    fc.integer({ min: AI_RUN_SSE_MAX_IDLE_RECONNECTS + 1, max: AI_RUN_SSE_MAX_IDLE_RECONNECTS * 4 }),
    async (failures) => {
      const log = eventLog(1, TERMINALS[0]);
      const steps = Array.from({ length: failures }, () => ({ kind: "refuse", offline: true }));
      const { observed, requests } = await observe({ log, steps, after: HEALTHY });
      assert.deepEqual(observed, { kind: "terminal", lastSequence: log.length });
      assert.equal(requests, failures + 1);
    },
  ), fuzzOptions({ numRuns: 20 }));
});

test("どんな切断のあとでも 401・403・404 と恒久的な失敗を受けたら、その1回で止める", async () => {
  const stops = [[401, "unauthorized"], [403, "forbidden"], [404, "not_found"], [500, "invalid"]];
  await fc.assert(fc.asyncProperty(
    fc.array(transientStep, { maxLength: 20 }),
    fc.constantFrom(...stops),
    async (steps, [status, kind]) => {
      const log = eventLog(6, TERMINALS[0]).slice(0, -1);
      const { observed, delivered, requests } = await observe({ log, steps, after: { kind: "status", status } });
      assert.deepEqual(observed, { kind, lastSequence: delivered.length });
      assert.equal(requests, steps.length + 1);
    },
  ), fuzzOptions({ numRuns: 200 }));
});
