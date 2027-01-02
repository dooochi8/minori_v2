import assert from "node:assert/strict";
import test from "node:test";

import { SETTLE_ROUNDS, SHOWN_KINDS, settleMotion, whileMotionHeld } from "../.agents/skills/verify/scenarios/support/motion.mjs";

function runningAnimation({ endTime = 200, playState = "running", finished, transitionProperty, target, shown = true, pseudoElement = null }) {
  return { playState, transitionProperty, effect: { target: { ...target, checkVisibility: () => shown }, pseudoElement, getComputedTiming: () => ({ endTime }) }, finished };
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
  const animations = [runningAnimation({ finished: cancelled }), runningAnimation({ endTime: 300, finished: last.promise })];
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
  const animations = [runningAnimation({ finished: first.promise })];
  let settled = false;
  const waiting = settleWith(() => animations.filter((item) => item.playState === "running")).then(() => { settled = true; });
  animations[0].playState = "finished";
  animations.push(runningAnimation({ finished: second.promise }));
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
    runningAnimation({ endTime: Number.POSITIVE_INFINITY, finished: never }),
    runningAnimation({ playState: "paused", finished: never }),
    runningAnimation({ playState: "idle", finished: never }),
  ]);
});

test("落ち着きの待ちは、閉じた details の中のように、描かれず進まないアニメーションを待たない", { timeout: 5_000 }, async () => {
  await settleWith(() => [runningAnimation({ shown: false, finished: new Promise(() => undefined) })]);
});

test("落ち着きの待ちは、有限のアニメーションが動き続けるなら決まった回数で失敗する", async () => {
  let started = 0;
  await assert.rejects(
    settleWith(() => {
      started += 1;
      const moving = (tagName) => runningAnimation({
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

function pageWithMotion({ stuckAt = null } = {}) {
  const motion = { playbackRate: 1 };
  const session = {
    send: async (method, params) => {
      if (method !== "Animation.setPlaybackRate") return;
      if (params.playbackRate === stuckAt) throw new Error("再生の速さを変えられない");
      motion.playbackRate = params.playbackRate;
    },
    detach: async () => undefined,
  };
  return { motion, page: { context: () => ({ newCDPSession: async () => session }) } };
}

test("動きを止める補助関数は、処理の間だけ再生を止め、結果を渡す", async () => {
  const { motion, page } = pageWithMotion();
  assert.equal(await whileMotionHeld(page, async () => motion.playbackRate), 0);
  assert.equal(motion.playbackRate, 1);
});

test("動きを止める補助関数は、途中で失敗しても再生を戻し、最初の失敗を渡す", async () => {
  const fail = async () => { throw new Error("途中の失敗"); };
  const { motion, page } = pageWithMotion();
  await assert.rejects(whileMotionHeld(page, fail), /途中の失敗/u);
  assert.equal(motion.playbackRate, 1);
  await assert.rejects(whileMotionHeld(pageWithMotion({ stuckAt: 1 }).page, fail), /途中の失敗/u);
  await assert.rejects(whileMotionHeld(pageWithMotion({ stuckAt: 1 }).page, async () => "結果"), /再生の速さを変えられない/u);
});

function readableAnimation({ timing, pseudoElement, frames = [], ...names }) {
  const readable = {
    ...names,
    calls: [],
    currentTime: null,
    pause: () => readable.calls.push("pause"),
    play: () => readable.calls.push("play"),
    effect: {
      pseudoElement,
      getKeyframes: () => frames,
      getTiming: () => timing,
      getComputedTiming: () => ({ ...timing, endTime: timing.delay + timing.duration * (timing.iterations ?? 1) }),
    },
  };
  return readable;
}

function locatorOf(own, inside = []) {
  const element = { getAnimations: ({ subtree }) => subtree ? [...own, ...inside] : own };
  return {
    evaluate: async (read, input) => read(element, input),
    evaluateHandle: async (read, input) => {
      const value = read(element, input);
      return { evaluate: async (act) => act(value), dispose: async () => undefined };
    },
  };
}

const TIMING = { delay: 0, duration: 200 };

test("止めた動きの一覧は、CSS の動き・遷移・スクリプトの動きを分け、動かすプロパティを返す", async () => {
  const script = readableAnimation({ timing: TIMING, frames: [{ offset: 0, easing: "ease", composite: "auto", computedOffset: 0, transform: "none", opacity: "0" }, { offset: 1, opacity: "1" }] });
  const css = readableAnimation({ timing: TIMING, animationName: "motion-rise" });
  const transition = readableAnimation({ timing: { delay: 0, duration: 150 }, transitionProperty: "translate", pseudoElement: "::before" });
  const { page } = pageWithMotion();
  const listed = await whileMotionHeld(page, async (held) => ({
    own: await held.animationsOf(locatorOf([script], [css, transition])),
    all: await held.animationsOf(locatorOf([script], [css, transition]), { subtree: true }),
  }));
  assert.deepEqual(listed.own, [{ kind: "script", name: null, transition: null, pseudo: null, properties: ["opacity", "transform"], duration: 200 }]);
  assert.deepEqual(listed.all.map(({ kind, name, transition: property, pseudo, duration }) => [kind, name, property, pseudo, duration]), [
    ["script", null, null, null, 200],
    ["css", "motion-rise", null, null, 200],
    ["transition", null, "translate", "::before", 150],
  ]);
});

test("途中で止める補助関数は、終わりのある動きだけを遅れの後の割合で止め、終わりのない動きには触らず、外で続きから再生する", async () => {
  const delayed = readableAnimation({ timing: { delay: 50, duration: 200 } });
  const endless = readableAnimation({ timing: { delay: 0, duration: 800, iterations: Infinity } });
  const { page } = pageWithMotion();
  const resumePaused = await whileMotionHeld(page, async (held) => held.pauseMidway(locatorOf([delayed], [endless]), 0.1));
  assert.deepEqual([delayed.calls, delayed.currentTime, endless.calls], [["pause"], 70, []]);
  await resumePaused();
  assert.deepEqual([delayed.calls, endless.calls], [["pause", "play"], []]);
});

test("止めた動きの読み取りは、再生を戻した後や途中で失敗した後に使うと失敗する", async () => {
  const { page } = pageWithMotion();
  const row = locatorOf([readableAnimation({ timing: TIMING })]);
  const late = await whileMotionHeld(page, async (held) => held);
  await assert.rejects(late.animationsOf(row), /whileMotionHeld に渡した処理の中でだけ使う/u);
  await assert.rejects(late.pauseMidway(row, 0.1), /whileMotionHeld に渡した処理の中でだけ使う/u);
  let failed;
  await assert.rejects(whileMotionHeld(page, async (held) => { failed = held; throw new Error("途中の失敗"); }), /途中の失敗/u);
  await assert.rejects(failed.animationsOf(row), /whileMotionHeld に渡した処理の中でだけ使う/u);
});
