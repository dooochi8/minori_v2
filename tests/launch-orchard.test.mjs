import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { findAll, installMinDom, MinEvent } from "./helpers/min-dom.mjs";
import { attachRecordingContext } from "./helpers/recording-canvas.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const intro = "../apps/client/dist/types/app/launch-intro";
const { FRUITS_BACK_TO_FRONT } = await import(`${intro}/orchard/fruits.js`);
const { lensBetween } = await import(`${intro}/orchard/geometry.js`);
const { layOutOrchard, orchardPixelRatio, planOrchard } = await import(`${intro}/orchard/layout.js`);
const { renderOrchard } = await import(`${intro}/orchard/renderer.js`);
const { flightAt, fruitCircleAt, MARK_FADE_START, ORCHARD_DURATION_MS, sceneAt } = await import(`${intro}/orchard/timeline.js`);
const { ORCHARD_MARK_SRC } = await import(`${intro}/orchard/player.js`);
const { OrchardLaunchIntro, ORCHARD_STALL_GRACE_MS } = await import(`${intro}/orchard-launch-intro.js`);

const PHONE = Object.freeze({ width: 390, height: 844 });
const MAX_CANVAS_PIXELS = 4_000_000;
const anyViewport = fc.record({ width: fc.integer({ min: 200, max: 3840 }), height: fc.integer({ min: 200, max: 2400 }) });

const createPlainElement = document.createElement.bind(document);
let canvasSize = PHONE;
let canvasAvailable = true;
document.createElement = (tag) => {
  const element = createPlainElement(tag);
  if (tag !== "canvas") return element;
  if (!canvasAvailable) return Object.assign(element, { getContext: () => null });
  return attachRecordingContext(element, { clientWidth: canvasSize.width, clientHeight: canvasSize.height });
};

function planFor(viewport) {
  return planOrchard(viewport).plan;
}

function distanceToTarget(flight, time, viewport) {
  const { position } = flightAt(flight, time, viewport);
  return Math.hypot(position.x - flight.target.x, position.y - flight.target.y);
}

function arrivalTime(flight, viewport) {
  for (let step = 1000; step > 0; step -= 1) {
    if (distanceToTarget(flight, step / 1000, viewport) > 0.5) return (step + 1) / 1000;
  }
  return 0;
}

function lowerCircles({ lensPair }, time, viewport) {
  return lensPair.map((flight) => fruitCircleAt(flight, time, viewport));
}

test("5つの実は 右下 → 左下 → 右 → 左 → 上 の順に着き、4.4秒で終わる", () => {
  const { flights } = planFor(PHONE);
  const arrivals = flights
    .map((flight) => ({ name: flight.fruit.name, at: arrivalTime(flight, PHONE) }))
    .sort((first, second) => first.at - second.at);
  assert.deepEqual(arrivals.map(({ name }) => name), ["lowerRight", "lowerLeft", "right", "left", "top"]);
  assert.ok(arrivals.at(-1).at < MARK_FADE_START, "全部着いてから本物のマークへ切り替える");
  assert.equal(ORCHARD_DURATION_MS, 4400);
});

test("真ん中の実は、右下に左下が重なってはじめて見え、右の実が着く前に元のマークの幅へ育つ", () => {
  const plan = planFor(PHONE);
  const lensWidthAt = (time) => (lensBetween(...lowerCircles(plan, time, PHONE))?.halfWidth ?? 0) * 2;
  assert.equal(lensWidthAt(0.3), 0);
  const [left, right] = lowerCircles(plan, 1, PHONE);
  const settled = left.radius + right.radius - Math.hypot(right.x - left.x, right.y - left.y);
  assert.ok(Math.abs(lensWidthAt(0.62) - settled) < 0.5, `${lensWidthAt(0.62)} / ${settled}`);
});

test("重なりの形は、離れていれば無し、片方が中に入れば小さい方の円になる", () => {
  const unit = { x: 0, y: 0, radius: 10 };
  assert.equal(lensBetween(unit, { x: 20, y: 0, radius: 10 }), null);
  assert.deepEqual(lensBetween(unit, { x: 2, y: 0, radius: 3 }), { center: { x: 2, y: 0 }, halfLength: 3, halfWidth: 3 });
  assert.deepEqual(lensBetween(unit, unit), { center: { x: 0, y: 0 }, halfLength: 10, halfWidth: 10 });
  const lens = lensBetween(unit, { x: 12, y: 0, radius: 10 });
  assert.deepEqual(lens, { center: { x: 6, y: 0 }, halfLength: 8, halfWidth: 4 });
});

test("夜の景色は浮かび上がってから中心より外へ消え、終わりには残らない", () => {
  assert.equal(sceneAt(0).nightAlpha, 0);
  assert.equal(sceneAt(0.1).nightAlpha, 1);
  assert.equal(sceneAt(0.58).clearing, 0);
  assert.equal(sceneAt(0.86).clearing, 1);
  assert.equal(sceneAt(MARK_FADE_START).markAlpha, 0);
  assert.equal(sceneAt(1).markAlpha, 1);
});

test("どの画面の大きさでも、5つの実が画面の中の木から飛び立ち、元の大きさでマークの位置に着く", () => {
  fc.assert(fc.property(anyViewport, (viewport) => {
    const { flights } = planFor(viewport);
    assert.deepEqual(flights.map(({ fruit }) => fruit.name), FRUITS_BACK_TO_FRONT.map(({ name }) => name));
    assert.equal(new Set(flights.map(({ home }) => home)).size, flights.length);
    for (const flight of flights) {
      const start = flightAt(flight, 0, viewport);
      assert.ok(start.position.x > 0 && start.position.x < viewport.width && start.position.y > 0 && start.position.y < viewport.height);
      assert.ok(start.scale > 0 && start.scale < 0.2);
      const end = flightAt(flight, 1, viewport);
      assert.ok(distanceToTarget(flight, 1, viewport) < 1e-6);
      assert.ok(Math.abs(end.scale - 1) < 1e-9);
    }
  }), fuzzOptions({ numRuns: 60 }));
});

test("どの画面の大きさ・時刻でも、canvas が受け付けない値を渡さず、使う画素数に上限がある", () => {
  fc.assert(fc.property(anyViewport, fc.constantFrom(1, 1.5, 2, 3), fc.constantFrom("light", "dark"), fc.array(fc.double({ min: 0, max: 1, noNaN: true }), { minLength: 1, maxLength: 6 }), (viewport, devicePixelRatio, tone, times) => {
    const layout = layOutOrchard(viewport, devicePixelRatio);
    const context = document.createElement("canvas").getContext("2d");
    for (const time of [0, ...times, 1]) renderOrchard(context, layout, { width: 640, height: 569 }, tone, time);
    assert.ok(layout.night.width * layout.night.height <= MAX_CANVAS_PIXELS * 1.01);
  }), fuzzOptions({ numRuns: 12 }));
});

test("画素の倍率は2倍までで、広い画面では画素数の上限まで下げる", () => {
  assert.equal(orchardPixelRatio(PHONE, 3), 2);
  assert.equal(orchardPixelRatio(PHONE, 1), 1);
  assert.equal(orchardPixelRatio({ width: 2000, height: 2000 }, 2), 1);
});

function drawAt(time, mark = null) {
  const layout = layOutOrchard(PHONE, 1);
  const context = document.createElement("canvas").getContext("2d");
  renderOrchard(context, layout, mark, "light", time);
  return { layout, context };
}

function middleFruitDrawn(time) {
  const { layout, context } = drawAt(time);
  const lastClip = context.calls.findLastIndex(({ name }) => name === "clip");
  const glow = context.calls.slice(lastClip + 1).find(({ name, args }) => name === "drawImage" && args[0] === layout.glowOnNight);
  return { clips: context.calls.filter(({ name }) => name === "clip").length, glow: lastClip < 0 ? 0 : (glow?.globalAlpha ?? 0) };
}

test("左下と右下が重なるまで真ん中の実は描かず、重なっていく途中で真ん中の実が描かれて光る", () => {
  assert.deepEqual(middleFruitDrawn(0.3), { clips: 0, glow: 0 });
  const overlapping = Array.from({ length: 20 }, (_, index) => middleFruitDrawn(0.42 + index / 100));
  assert.ok(overlapping.some(({ clips, glow }) => clips === 2 && glow > 0.3), JSON.stringify(overlapping));
});

function drawnAfterFade(mark, time) {
  const { layout, context } = drawAt(time, mark);
  const sprites = new Set(layout.fruits.map(({ sprite }) => sprite.image));
  const drawn = context.calls.filter(({ name }) => name === "drawImage").map(({ args }) => args[0]);
  return { fruits: drawn.filter((image) => sprites.has(image)).length, mark: drawn.includes(mark) };
}

test("最後の1コマは本物のマークだけを描き、マークの画像が読めなければ5つの実を残す", () => {
  const mark = { width: 640, height: 569 };
  assert.deepEqual(drawnAfterFade(mark, 0.8), { fruits: 5, mark: false });
  assert.deepEqual(drawnAfterFade(mark, 0.94), { fruits: 5, mark: true });
  assert.deepEqual(drawnAfterFade(mark, 1), { fruits: 0, mark: true });
  assert.deepEqual(drawnAfterFade(null, 1), { fruits: 5, mark: false });
});

test("演出で使う大きいマークの画像は配信物にあり、縦横比が元のマークと同じ", async () => {
  const file = await readFile(new URL(`../apps/client/public${ORCHARD_MARK_SRC}`, import.meta.url));
  assert.equal(file.subarray(0, 4).toString("latin1"), "RIFF");
  const extended = file.indexOf("VP8X");
  assert.ok(extended > 0, "透過を持つ WebP である");
  const width = file.readUIntLE(extended + 12, 3) + 1;
  const height = file.readUIntLE(extended + 15, 3) + 1;
  assert.ok(Math.abs(width / height - 1024 / 911) < 0.005, `${width}×${height}`);
});

function installFrames(t) {
  let pending = [];
  window.requestAnimationFrame = (onFrame) => pending.push(onFrame);
  window.cancelAnimationFrame = () => { pending = []; };
  window.devicePixelRatio = 1;
  const previous = { getComputedStyle: globalThis.getComputedStyle, Image: globalThis.Image };
  globalThis.getComputedStyle = () => ({ colorScheme: "light" });
  globalThis.Image = class { width = 640; height = 569; decode() { return Promise.resolve(); } };
  t.after(() => {
    Object.assign(globalThis, previous);
    canvasSize = PHONE;
    canvasAvailable = true;
  });
  return {
    waiting: () => pending.length,
    async advanceTo(now) {
      await act(async () => {
        const frames = pending;
        pending = [];
        for (const onFrame of frames) onFrame(now);
      });
    },
  };
}

async function mountIntro(t) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let finished = 0;
  await act(async () => { root.render(createElement(OrchardLaunchIntro, { onFinish: () => { finished += 1; } })); });
  let mounted = true;
  const unmount = async () => {
    if (mounted) await act(async () => { root.unmount(); });
    mounted = false;
    container.remove();
  };
  t.after(unmount);
  const overlay = () => findAll(container, (node) => node.getAttribute("role") === "dialog")[0];
  return {
    overlay,
    canvas: () => findAll(container, (node) => node.tagName === "CANVAS")[0],
    phase: () => overlay().getAttribute("data-phase"),
    finished: () => finished,
    unmount,
    async send(node, event) { await act(async () => { node.dispatchEvent(event); }); },
  };
}

function bubbling(type, fields = {}) {
  return Object.assign(new MinEvent(type, { bubbles: true }), fields);
}

test("演出は最後まで流れると 250ms で退場し、退場が終わったら一度だけ終わりを知らせる", async (t) => {
  const frames = installFrames(t);
  const intro = await mountIntro(t);
  assert.equal(document.activeElement, intro.overlay(), "読み上げと Escape のため枠へフォーカスを移す");
  await frames.advanceTo(100);
  await frames.advanceTo(100 + ORCHARD_DURATION_MS - 1);
  assert.equal(intro.phase(), "playing");
  await frames.advanceTo(100 + ORCHARD_DURATION_MS);
  assert.equal(intro.phase(), "leaving");
  assert.equal(frames.waiting(), 0, "終わったあとに描き続けない");
  assert.equal(intro.finished(), 0);
  await intro.send(intro.overlay(), bubbling("animationend"));
  assert.equal(intro.finished(), 1);
});

for (const [name, skipBy] of [
  ["スキップのボタン", (intro) => [findAll(intro.overlay(), (node) => node.tagName === "BUTTON")[0], bubbling("click", { button: 0 })]],
  ["Escape", (intro) => [intro.overlay(), bubbling("keydown", { key: "Escape" })]],
  ["画面のタップ", (intro) => [intro.canvas(), bubbling("click", { button: 0 })]],
]) {
  test(`${name}で途中でも退場し、そのあと演出が終わっても退場をやり直さない`, async (t) => {
    const frames = installFrames(t);
    const intro = await mountIntro(t);
    await frames.advanceTo(0);
    await frames.advanceTo(800);
    await intro.send(...skipBy(intro));
    assert.equal(intro.phase(), "fading");
    await frames.advanceTo(ORCHARD_DURATION_MS);
    assert.equal(intro.phase(), "fading");
  });
}

test("指を置いただけでは閉じ始めず、離したときの click で閉じる", async (t) => {
  installFrames(t);
  const intro = await mountIntro(t);
  await intro.send(intro.canvas(), bubbling("pointerdown", { isPrimary: true, button: 0 }));
  assert.equal(intro.phase(), "playing");
});

test("画面の大きさが動いている間は描き直さず、落ち着いたコマで新しい大きさに描き直す", async (t) => {
  const frames = installFrames(t);
  const intro = await mountIntro(t);
  await frames.advanceTo(0);
  assert.deepEqual([intro.canvas().width, intro.canvas().height], [390, 844]);
  Object.assign(intro.canvas(), { clientWidth: 844, clientHeight: 390 });
  await frames.advanceTo(1000);
  assert.deepEqual([intro.canvas().width, intro.canvas().height], [390, 844]);
  await frames.advanceTo(1016);
  assert.deepEqual([intro.canvas().width, intro.canvas().height], [844, 390]);
  assert.equal(intro.phase(), "playing");
});

test("canvas が使えない端末ではすぐ退場し、コマが来ない端末でも決まった時間で退場する", async (t) => {
  const frames = installFrames(t);
  canvasAvailable = false;
  const blocked = await mountIntro(t);
  assert.equal(blocked.phase(), "leaving");
  assert.equal(frames.waiting(), 0);
  await blocked.unmount();

  canvasAvailable = true;
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stalled = await mountIntro(t);
  await act(async () => { t.mock.timers.tick(ORCHARD_DURATION_MS + ORCHARD_STALL_GRACE_MS - 1); });
  assert.equal(stalled.phase(), "playing");
  await act(async () => { t.mock.timers.tick(1); });
  assert.equal(stalled.phase(), "leaving");
});

test("描く準備で例外が出ても、アプリのエラー画面にせず退場する", async (t) => {
  const frames = installFrames(t);
  globalThis.getComputedStyle = () => { throw new Error("unavailable"); };
  const intro = await mountIntro(t);
  assert.equal(intro.phase(), "leaving");
  assert.equal(frames.waiting(), 0);
});

test("マークの画像が読めなくても、最後まで流れて退場する", async (t) => {
  const frames = installFrames(t);
  globalThis.Image = class { decode() { return Promise.reject(new Error("EncodingError")); } };
  const intro = await mountIntro(t);
  await frames.advanceTo(0);
  await frames.advanceTo(ORCHARD_DURATION_MS);
  assert.equal(intro.phase(), "leaving");
});

test("演出の途中で画面が外れたら、次のコマを取り消す", async (t) => {
  const frames = installFrames(t);
  const intro = await mountIntro(t);
  await frames.advanceTo(0);
  assert.equal(frames.waiting(), 1);
  await intro.unmount();
  assert.equal(frames.waiting(), 0);
});
