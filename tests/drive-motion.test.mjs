import assert from "node:assert/strict";
import test from "node:test";

import { SETTLE_ROUNDS, SHOWN_KINDS, settleMotion, whileMotionHeld } from "../.agents/skills/verify/scenarios/support/motion.mjs";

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

function heldPage({ failOn = null } = {}) {
  const sent = [];
  const session = {
    send: async (method, params) => {
      sent.push(params === undefined ? method : `${method} ${params.playbackRate}`);
      if (sent.at(-1) === failOn) throw new Error(`失敗: ${failOn}`);
    },
    detach: async () => { sent.push("detach"); },
  };
  return { sent, page: { context: () => ({ newCDPSession: async () => session }) } };
}

const HELD = ["Animation.enable", "Animation.setPlaybackRate 0"];
const RELEASED = ["Animation.setPlaybackRate 1", "detach"];

test("動きを止める補助関数は、止めている間に処理をして結果を渡し、終わったら再生を戻す", async () => {
  const { sent, page } = heldPage();
  assert.equal(await whileMotionHeld(page, async () => { sent.push("処理"); return "結果"; }), "結果");
  assert.deepEqual(sent, [...HELD, "処理", ...RELEASED]);
});

test("動きを止める補助関数は、途中で失敗しても再生を戻し、最初の失敗を渡す", async () => {
  const failed = heldPage({ failOn: "Animation.setPlaybackRate 1" });
  await assert.rejects(whileMotionHeld(failed.page, async () => { throw new Error("途中の失敗"); }), /途中の失敗/u);
  assert.deepEqual(failed.sent, [...HELD, "Animation.setPlaybackRate 1"]);

  const released = heldPage();
  await assert.rejects(whileMotionHeld(released.page, async () => { throw new Error("途中の失敗"); }), /途中の失敗/u);
  assert.deepEqual(released.sent, [...HELD, ...RELEASED]);

  await assert.rejects(whileMotionHeld(heldPage({ failOn: "Animation.setPlaybackRate 1" }).page, async () => "結果"), /失敗: Animation\.setPlaybackRate 1/u);
});
