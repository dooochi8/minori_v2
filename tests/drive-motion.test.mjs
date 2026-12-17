import assert from "node:assert/strict";
import test from "node:test";

import { settleMotion } from "../.agents/skills/verify/scenarios/support/motion.mjs";

function animation({ endTime, finished }) {
  return { effect: { getComputedTiming: () => ({ endTime }) }, finished };
}

function abortError() {
  return new DOMException("The user aborted a request.", "AbortError");
}

async function settleWith(animations) {
  const page = { evaluate: (pageFunction) => pageFunction() };
  const previous = globalThis.document;
  globalThis.document = { getAnimations: () => animations };
  try {
    return await settleMotion(page);
  } finally {
    globalThis.document = previous;
  }
}

test("落ち着きの待ちは、途中で取り消されたアニメーションの AbortError で落ちず、ほかの終わりを待つ", async () => {
  const cancelled = Promise.reject(abortError());
  cancelled.catch(() => undefined);
  let finishLast;
  const last = new Promise((resolve) => { finishLast = resolve; });
  let settled = false;
  const waiting = settleWith([
    animation({ endTime: 200, finished: cancelled }),
    animation({ endTime: 300, finished: last }),
  ]).then(() => { settled = true; });
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.equal(settled, false, "取り消されていないアニメーションが終わる前に進んでいる");
  finishLast();
  await waiting;
  assert.equal(settled, true);
});

test("落ち着きの待ちは、終わりのない繰り返しのアニメーションを待たない", async () => {
  const never = new Promise(() => undefined);
  await settleWith([animation({ endTime: Number.POSITIVE_INFINITY, finished: never }), animation({ endTime: 100, finished: Promise.resolve() })]);
});
