import assert from "node:assert/strict";
import test from "node:test";

import {
  SETTLE_ROUNDS,
  SHOWN_KINDS,
  STILL_SHOWN_MOVES,
  STILL_STORAGE_KEY,
  finishStillWatch,
  settleMotion,
  stillProblems,
  watchStillOnLoad,
} from "../.agents/skills/verify/scenarios/support/motion.mjs";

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

class CSSAnimation {
  constructor({ animationName, endTime = 200, playState = "running", target, pseudoElement = null }) {
    Object.assign(this, { animationName, playState, effect: { target, pseudoElement, getComputedTiming: () => ({ endTime }) } });
  }
}

class CSSTransition {
  constructor({ transitionProperty, target }) {
    Object.assign(this, { transitionProperty, playState: "running", effect: { target, pseudoElement: null, getComputedTiming: () => ({ endTime: 150 }) } });
  }
}

class Animation {
  constructor({ target }) {
    Object.assign(this, { playState: "running", effect: { target, pseudoElement: null, getComputedTiming: () => ({ endTime: 200 }) } });
  }
}

function stillPage({ armed = { name: "rows", token: "t1" }, elements }) {
  const frames = [];
  const page = { now: 0, frames };
  const window = {};
  window.top = window;
  Object.assign(globalThis, {
    window,
    sessionStorage: { getItem: (key) => (key === STILL_STORAGE_KEY && armed !== null ? JSON.stringify(armed) : null) },
    CSS: { escape: (value) => value },
    document: { querySelectorAll: (selector) => (selector === `[data-still-on-load="${armed?.name}"]` ? elements() : []) },
    getComputedStyle: (element) => ({ transform: element.transform }),
    requestAnimationFrame: (callback) => frames.push(callback),
  });
  Object.defineProperty(globalThis, "performance", { value: { now: () => page.now }, configurable: true, writable: true });
  page.tick = (ms = 16) => {
    page.now += ms;
    const pending = frames.splice(0);
    for (const callback of pending) callback(page.now);
    return pending.length;
  };
  return page;
}

async function withGlobals(run) {
  const names = ["window", "sessionStorage", "CSS", "document", "getComputedStyle", "requestAnimationFrame", "performance"];
  const previous = names.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  try {
    return await run();
  } finally {
    names.forEach((name, index) => {
      if (previous[index] === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, previous[index]);
    });
  }
}

const row = (overrides = {}) => ({ tagName: "LI", transform: "none", animations: [], getAnimations(options) { assert.deepEqual(options, { subtree: true }); return this.animations; }, ...overrides });

test("読み込みの見張りは、印が付いていなければ何もしない", () => withGlobals(() => {
  const page = stillPage({ armed: null, elements: () => [row()] });
  watchStillOnLoad(STILL_STORAGE_KEY);
  assert.equal(window.__driveStillWatch, undefined);
  assert.equal(page.tick(), 0);
}));

test("読み込みの見張りは、最初の位置から変わった transform を動きとして数え、静かな時間の後に終える", () => withGlobals(async () => {
  const element = row({ transform: "matrix(1, 0, 0, 1, 0, 0)" });
  const page = stillPage({ elements: () => [element] });
  watchStillOnLoad(STILL_STORAGE_KEY);
  watchStillOnLoad(STILL_STORAGE_KEY);
  page.tick();
  element.transform = "matrix(1, 0, 0, 1, 0, -24)";
  page.tick();
  element.transform = "matrix(1, 0, 0, 1, 0, 0)";
  page.tick();
  let result = null;
  void finishStillWatch({ quietMs: 50, tailFrames: 2 }).then((value) => { result = value; });
  for (let frame = 0; frame < 3; frame += 1) page.tick(16);
  await nextTurn();
  assert.equal(result, null, "静かな時間と最後のフレームを待たずに終えている");
  page.tick(16);
  page.tick(16);
  await nextTurn();
  assert.deepEqual(result, { frames: 8, seen: 1, moves: ["32ms #0 transform matrix(1, 0, 0, 1, 0, 0) → matrix(1, 0, 0, 1, 0, -24)"] });
  assert.equal(page.tick(), 0, "終えた後も見張り続けている");
}));

test("読み込みの見張りは、行と中身の有限の動きと位置の遷移を数え、終わりのない動きと色の遷移は数えない", () => withGlobals(() => {
  const element = row();
  element.animations = [
    new CSSAnimation({ animationName: "motion-rise", target: element }),
    new CSSAnimation({ animationName: "motion-glow", target: element, pseudoElement: "::after" }),
    new CSSAnimation({ animationName: "motion-breathe", endTime: Number.POSITIVE_INFINITY, target: element }),
    new CSSAnimation({ animationName: "motion-fade", playState: "finished", target: element }),
    new CSSTransition({ transitionProperty: "background-color", target: element }),
    new CSSTransition({ transitionProperty: "transform", target: { tagName: "ARTICLE" } }),
    new Animation({ target: { tagName: "SPAN" } }),
  ];
  const page = stillPage({ elements: () => [element] });
  watchStillOnLoad(STILL_STORAGE_KEY);
  page.tick();
  assert.deepEqual(window.__driveStillWatch.moves, [
    "16ms #0 CSSAnimation motion-rise @ li",
    "16ms #0 CSSAnimation motion-glow @ li::after",
    "16ms #0 CSSTransition transform @ article",
    "16ms #0 Animation script @ span",
  ]);
}));

test("読み込みの見張りは、取り消された見張りを止め、新しい印で見張り直す", () => withGlobals(() => {
  const page = stillPage({ elements: () => [row()] });
  watchStillOnLoad(STILL_STORAGE_KEY);
  const first = window.__driveStillWatch;
  page.tick();
  globalThis.sessionStorage.getItem = () => JSON.stringify({ name: "rows", token: "t2" });
  watchStillOnLoad(STILL_STORAGE_KEY);
  assert.equal(first.cancelled, true);
  assert.notEqual(window.__driveStillWatch, first);
  page.tick();
  assert.equal(first.frames, 1, "取り消した見張りが動き続けている");
  assert.equal(window.__driveStillWatch.frames, 1);
}));

test("読み込みの見張りの結果は、要素が現れない・見張りがない・動いたを失敗にする", () => {
  assert.deepEqual(stillProblems("rows", { frames: 20, seen: 3, moves: [] }), []);
  assert.deepEqual(stillProblems("rows", { frames: 20, seen: 0, moves: [] }), ['data-still-on-load="rows" の要素が 20 フレームの間に1つも現れなかった']);
  assert.match(stillProblems("rows", null)[0], /見張りが読み込みの後の画面で動いていない/u);
  const moves = Array.from({ length: STILL_SHOWN_MOVES + 2 }, (_, index) => `${index}ms #0 transform`);
  const [problem] = stillProblems("rows", { frames: 20, seen: 3, moves });
  assert.match(problem, /^"rows" が本人の操作なしに動いた（20 フレーム中）: 0ms #0 transform/u);
  assert.ok(problem.endsWith(" / 他 2 件"), problem);
});
