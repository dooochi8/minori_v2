import assert from "node:assert/strict";
import test from "node:test";

import { SETTLE_ROUNDS, SHOWN_KINDS, settleMotion } from "../.agents/skills/verify/scenarios/support/motion.mjs";

function animation({ endTime = 200, playState = "running", finished, transitionProperty, target, pseudoElement = null }) {
  return { playState, transitionProperty, effect: { target, pseudoElement, getComputedTiming: () => ({ endTime }) }, finished };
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
      const moving = (tagName) => animation({
        finished: Promise.resolve(),
        transitionProperty: "color",
        target: { tagName, id: "", className: { baseVal: "a b" } },
        pseudoElement: "::before",
      });
      return [moving("SPAN"), moving("SPAN"), ...["P", "DIV", "LI", "DT", "DD", "H2"].map(moving)];
    }),
    (error) => {
      assert.match(error.message, /動き続けている/u);
      const rounds = error.message.split("\n").slice(1);
      assert.equal(rounds.length, SETTLE_ROUNDS, "落ちたときに各回の動いていたアニメーションを出していない");
      assert.match(rounds[0], /^1 回目 8 本: /u);
      assert.ok(rounds[0].includes("color @ span.a.b::before 200ms ×2"), `同じ種類をまとめて対象を出していない: ${rounds[0]}`);
      assert.equal(rounds[0].split(" / ").length, SHOWN_KINDS + 1);
      assert.ok(rounds[0].endsWith(" / 他 1 種"), `出しきれない種類の数を出していない: ${rounds[0]}`);
      return true;
    },
  );
  assert.equal(started, SETTLE_ROUNDS);
});
