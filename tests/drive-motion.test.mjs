import assert from "node:assert/strict";
import test from "node:test";

import {
  MOVING_PROPERTY,
  SETTLE_ROUNDS,
  SHOWN_KINDS,
  STILL_AFTER_LOADED_MS,
  STILL_SHOWN_MOVES,
  STILL_STORAGE_KEY,
  STILL_TAIL_FRAMES,
  TRANSFORM_TOLERANCE_PX,
  assertStillOnLoad,
  finishStillWatch,
  settleMotion,
  stillProblems,
  stopStillWatch,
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

class DOMMatrixReadOnly {
  constructor(text) {
    const [a, b, c, d, e, f] = text === undefined ? [1, 0, 0, 1, 0, 0] : text.slice("matrix(".length, -1).split(",").map(Number);
    this.values = [a, b, 0, 0, c, d, 0, 0, 0, 0, 1, 0, e, f, 0, 1];
  }

  toFloat64Array() {
    return Float64Array.from(this.values);
  }
}

const WATCH_OPTIONS = { storageKey: STILL_STORAGE_KEY, moving: MOVING_PROPERTY.source, tolerance: TRANSFORM_TOLERANCE_PX };
const GLOBAL_NAMES = ["window", "sessionStorage", "CSS", "document", "getComputedStyle", "requestAnimationFrame", "performance", "DOMMatrixReadOnly"];

function stillPage({ armed = { name: "rows", token: "t1" }, elements, top = true }) {
  const frames = [];
  const page = { now: 1000, frames, stored: armed === null ? null : JSON.stringify(armed) };
  const window = { innerWidth: 1280 };
  window.top = top ? window : {};
  Object.assign(globalThis, {
    window,
    DOMMatrixReadOnly,
    sessionStorage: {
      getItem: (key) => (key === STILL_STORAGE_KEY ? page.stored : null),
      removeItem: (key) => { if (key === STILL_STORAGE_KEY) page.stored = null; },
    },
    CSS: { escape: (value) => value },
    document: { readyState: "interactive", querySelectorAll: (selector) => (selector === `[data-still-on-load="${armed?.name}"]` ? elements() : []) },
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
  const previous = GLOBAL_NAMES.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  try {
    return await run();
  } finally {
    GLOBAL_NAMES.forEach((name, index) => {
      if (previous[index] === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, previous[index]);
    });
  }
}

const row = (overrides = {}) => ({ tagName: "LI", transform: "none", animations: [], getAnimations(options) { assert.deepEqual(options, { subtree: true }); return this.animations; }, ...overrides });

test("読み込みの見張りは、印が付いていない文書と内側の frame では始めない", () => withGlobals(() => {
  const unarmed = stillPage({ armed: null, elements: () => [row()] });
  watchStillOnLoad(WATCH_OPTIONS);
  assert.equal(window.__driveStillWatch, undefined);
  assert.equal(unarmed.tick(), 0);
  const framed = stillPage({ elements: () => [row()], top: false });
  watchStillOnLoad(WATCH_OPTIONS);
  assert.equal(window.__driveStillWatch, undefined);
  assert.equal(framed.tick(), 0);
}));

test("読み込みの見張りは、最初の位置から変わった transform を要素と種類ごとにまとめて数え、時刻は最初のフレームから測る", () => withGlobals(() => {
  const element = row({ transform: "none" });
  const page = stillPage({ elements: () => [element] });
  watchStillOnLoad(WATCH_OPTIONS);
  page.tick();
  element.transform = "matrix(1, 0, 0, 1, 0, 0)";
  page.tick();
  element.transform = `matrix(1, 0, 0, 1, 0, ${TRANSFORM_TOLERANCE_PX / 2})`;
  page.tick();
  assert.deepEqual([...window.__driveStillWatch.moves.values()], [], "見た目の変わらない単位行列と許容差の中の変化を動きに数えた");
  element.transform = "matrix(1, 0, 0, 1, 0, -24)";
  page.tick();
  element.transform = "matrix(1, 0, 0, 1, 0, -12)";
  page.tick();
  assert.deepEqual([...window.__driveStillWatch.moves.values()], [{ at: 48, detail: "#0 transform none → matrix(1, 0, 0, 1, 0, -24)", count: 2 }]);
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
  watchStillOnLoad(WATCH_OPTIONS);
  page.tick();
  assert.deepEqual([...window.__driveStillWatch.moves.values()].map(({ detail }) => detail), [
    "#0 CSSAnimation motion-rise @ li",
    "#0 CSSAnimation motion-glow @ li::after",
    "#0 CSSTransition transform @ article",
    "#0 Animation script @ span",
  ]);
}));

test("読み込みの見張りは、現れた要素の数の最大を残し、同じ呼び出しの印のときだけ、決まった時間と最後のフレームの後に結果を返す", () => withGlobals(async () => {
  let count = 2;
  const page = stillPage({ elements: () => Array.from({ length: count }, () => row()) });
  watchStillOnLoad(WATCH_OPTIONS);
  page.tick();
  count = 1;
  page.tick();
  assert.equal(finishStillWatch({ token: "other", afterMs: 50, tailFrames: 2 }), null, "別の呼び出しの見張りの結果を返した");
  let result = null;
  void finishStillWatch({ token: "t1", afterMs: 50, tailFrames: 2 }).then((value) => { result = value; });
  const framesBeforeFinish = 2;
  const framesUntilAfter = 3;
  for (let frame = 0; frame < framesUntilAfter; frame += 1) page.tick(16);
  await nextTurn();
  assert.equal(result, null, "決まった時間と最後のフレームを待たずに終えている");
  page.tick(16);
  page.tick(16);
  await nextTurn();
  assert.deepEqual(result, { frames: framesBeforeFinish + framesUntilAfter + 2, seen: 2, moves: [], widths: [1280] });
  assert.equal(page.tick(), 0, "終えた後も見張り続けている");
}));

test("読み込みの見張りは、止めたら印を消して数えるのをやめ、結果も返さない", () => withGlobals(() => {
  const page = stillPage({ elements: () => [row()] });
  watchStillOnLoad(WATCH_OPTIONS);
  page.tick();
  stopStillWatch(STILL_STORAGE_KEY);
  assert.equal(page.stored, null);
  page.tick();
  assert.equal(window.__driveStillWatch.frames, 1);
  assert.equal(finishStillWatch({ token: "t1", afterMs: 0, tailFrames: 1 }), null);
}));

test("読み込みの見張りは、文書を読み込み終えてからの画面の幅を残し、途中で変わったら動かなかったと言わず失敗にする", () => withGlobals(async () => {
  const page = stillPage({ elements: () => [row()] });
  watchStillOnLoad(WATCH_OPTIONS);
  document.readyState = "loading";
  window.innerWidth = 980;
  page.tick();
  document.readyState = "interactive";
  window.innerWidth = 390;
  page.tick();
  window.innerWidth = 700;
  page.tick();
  window.innerWidth = 390;
  let result = null;
  void finishStillWatch({ token: "t1", afterMs: 0, tailFrames: 1 }).then((value) => { result = value; });
  page.tick();
  await nextTurn();
  assert.deepEqual(result.widths, [390, 700], "viewport の meta を読む前の幅を数えたか、戻った幅の変化を見落とした");
  const [problem, ...rest] = stillProblems("rows", result);
  assert.match(problem, /^"rows" の見張りの間に画面の幅が変わった（390 → 700px）/u);
  assert.deepEqual(rest, []);
}));

test("読み込みの見張りの結果は、要素が現れない・見張りがない・動いたを失敗にする", () => {
  assert.deepEqual(stillProblems("rows", { frames: 20, seen: 3, moves: [], widths: [1280] }), []);
  assert.deepEqual(stillProblems("rows", { frames: 20, seen: 0, moves: [], widths: [1280] }), ['data-still-on-load="rows" の要素が 20 フレームの間に1つも現れなかった']);
  assert.match(stillProblems("rows", null)[0], /新しい文書を開く/u);
  const moves = Array.from({ length: STILL_SHOWN_MOVES + 2 }, (_, index) => ({ at: index, detail: `#${index} transform`, count: 3 }));
  const [problem] = stillProblems("rows", { frames: 20, seen: 3, moves, widths: [1280] });
  assert.match(problem, /^"rows" が本人の操作なしに動いた（20 フレーム中）: 0ms #0 transform（3 フレーム）/u);
  assert.ok(problem.endsWith(" / 他 2 件"), problem);
});

function fakePage({ reduced = false, result = { frames: 30, seen: 2, moves: [], widths: [1280] }, stopFails = false } = {}) {
  const calls = [];
  const page = {
    calls,
    addInitScript: async (script, options) => { calls.push(["init", script, options]); },
    evaluate: async (script, argument) => {
      if (script === finishStillWatch) {
        calls.push(["finish", argument]);
        return result;
      }
      if (script === stopStillWatch) {
        calls.push(["stop", argument]);
        if (stopFails) throw new Error("Execution context was destroyed");
        return undefined;
      }
      if (Array.isArray(argument)) {
        calls.push(["arm", argument]);
        return undefined;
      }
      calls.push(["reduced"]);
      return reduced;
    },
  };
  return page;
}

const steps = (page) => page.calls.map(([kind]) => kind);

test("再読み込みの確認は、見張りを文書の始まりに1度だけ登録し、印を付けてから読み込み、最後に必ず止める", async () => {
  const page = fakePage();
  const order = [];
  const load = async () => { order.push(steps(page).at(-1)); };
  const loaded = async () => { order.push("loaded"); };
  assert.deepEqual(await assertStillOnLoad(page, "rows", { load, loaded }), { frames: 30, seen: 2, moves: [], widths: [1280] });
  await assertStillOnLoad(page, "rows", { load, loaded });
  assert.deepEqual(steps(page), ["reduced", "init", "arm", "finish", "stop", "reduced", "arm", "finish", "stop"]);
  assert.equal(page.calls[1][1], watchStillOnLoad);
  assert.deepEqual(page.calls[1][2], WATCH_OPTIONS);
  assert.deepEqual(order, ["arm", "loaded", "arm", "loaded"]);
  const [first, second] = page.calls.filter(([kind]) => kind === "arm").map(([, [key, value]]) => [key, JSON.parse(value)]);
  assert.equal(first[0], STILL_STORAGE_KEY);
  assert.equal(first[1].name, "rows");
  assert.notEqual(first[1].token, second[1].token, "呼び出しごとに印を変えていない");
  const finish = page.calls.find(([kind]) => kind === "finish")[1];
  assert.deepEqual(finish, { token: first[1].token, afterMs: STILL_AFTER_LOADED_MS, tailFrames: STILL_TAIL_FRAMES });
});

test("再読み込みの確認は、reduced-motion のままでは読み込まずに失敗する", async () => {
  const page = fakePage({ reduced: true });
  let loaded = false;
  await assert.rejects(assertStillOnLoad(page, "rows", { load: async () => { loaded = true; }, loaded: async () => undefined }), /reduced-motion を no-preference にしてから呼ぶ/u);
  assert.equal(loaded, false);
});

test("再読み込みの確認は、読み込みの失敗を後片付けの失敗で隠さず、動きや見張りの欠けを失敗にする", async () => {
  const original = new Error("timeout waiting for rows");
  const broken = fakePage({ stopFails: true });
  await assert.rejects(assertStillOnLoad(broken, "rows", { load: async () => { throw original; }, loaded: async () => undefined }), (error) => error === original);
  assert.deepEqual(steps(broken).slice(-1), ["stop"]);
  await assert.rejects(assertStillOnLoad(fakePage({ stopFails: true }), "rows", { load: async () => undefined, loaded: async () => undefined }), /Execution context was destroyed/u);
  await assert.rejects(assertStillOnLoad(fakePage({ result: null }), "rows", { load: async () => undefined, loaded: async () => undefined }), /新しい文書を開く/u);
  const moved = fakePage({ result: { frames: 30, seen: 2, moves: [{ at: 16, detail: "transform none → matrix(1, 0, 0, 1, 0, 8)", count: 5 }], widths: [1280] } });
  await assert.rejects(assertStillOnLoad(moved, "rows", { load: async () => undefined, loaded: async () => undefined }), /本人の操作なしに動いた/u);
});
