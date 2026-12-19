import assert from "node:assert/strict";
import test from "node:test";

import { SETTLE_ROUNDS, settleMotion } from "../.agents/skills/verify/scenarios/support/motion.mjs";

function animation({ endTime = 200, playState = "running", finished }) {
  return { playState, effect: { getComputedTiming: () => ({ endTime }) }, finished };
}

function abortError() {
  return new DOMException("The user aborted a request.", "AbortError");
}

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

async function settleWith(getAnimations) {
  const page = { evaluate: (pageFunction, argument) => pageFunction(argument) };
  const previous = globalThis.document;
  globalThis.document = { getAnimations };
  try {
    return await settleMotion(page);
  } finally {
    globalThis.document = previous;
  }
}

async function nextTurn() {
  await new Promise((resolve) => { setImmediate(resolve); });
}

test("落ち着きの待ちは、途中で取り消されたアニメーションの AbortError で落ちず、ほかの終わりを待つ", async () => {
  const cancelled = Promise.reject(abortError());
  cancelled.catch(() => undefined);
  const last = deferred();
  let settled = false;
  const animations = [animation({ finished: cancelled }), animation({ endTime: 300, finished: last.promise })];
  const waiting = settleWith(() => animations.filter((item) => item.playState === "running")).then(() => { settled = true; });
  animations[0].playState = "idle";
  await nextTurn();
  assert.equal(settled, false, "取り消されていないアニメーションが終わる前に進んでいる");
  animations[1].playState = "finished";
  last.resolve();
  await waiting;
  assert.equal(settled, true);
});

test("落ち着きの待ちは、待っている間に始まったアニメーションも数え直して待つ", async () => {
  const first = deferred();
  const second = deferred();
  const animations = [animation({ finished: first.promise })];
  let settled = false;
  const waiting = settleWith(() => animations.filter((item) => item.playState === "running")).then(() => { settled = true; });
  animations[0].playState = "finished";
  animations.push(animation({ finished: second.promise }));
  first.resolve();
  await nextTurn();
  assert.equal(settled, false, "取り消しの後に始まったアニメーションを待たずに進んでいる");
  animations[1].playState = "finished";
  second.resolve();
  await waiting;
  assert.equal(settled, true);
});

test("落ち着きの待ちは、終わりのない繰り返しと止まっているアニメーションを待たない", async () => {
  const never = new Promise(() => undefined);
  await settleWith(() => [
    animation({ endTime: Number.POSITIVE_INFINITY, finished: never }),
    animation({ playState: "paused", finished: never }),
    animation({ playState: "idle", finished: never }),
  ]);
});

test("落ち着きの待ちは、有限のアニメーションが動き続けるなら決まった回数で失敗する", async () => {
  let started = 0;
  await assert.rejects(
    settleWith(() => {
      started += 1;
      const moving = animation({ finished: Promise.resolve() });
      moving.transitionProperty = "color";
      moving.effect.target = { tagName: "SPAN", id: "x", className: { baseVal: "a b" } };
      moving.effect.pseudoElement = "::before";
      return [moving];
    }),
    (error) => {
      assert.match(error.message, /動き続けている/u);
      const rounds = error.message.split("\n").slice(1);
      assert.equal(rounds.length, SETTLE_ROUNDS, "落ちたときに各回の動いていたアニメーションを出していない");
      assert.match(rounds[0], /^1 回目 1 本: Object color @ span#x\.a\.b::before 200ms ×1$/u);
      return true;
    },
  );
  assert.equal(started, SETTLE_ROUNDS);
});
