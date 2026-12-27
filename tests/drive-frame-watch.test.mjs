import assert from "node:assert/strict";
import test from "node:test";

import { watchFramesAround, watchFramesIdle } from "../.agents/skills/verify/scenarios/support/frame-watch.mjs";

const FRAME_MS = 16;
const MAX_FRAMES = 1000;
const OPTIONS = { selector: ".cell", limitMs: 1500, quietMs: 300, restFrames: 3 };

function fakeBrowser() {
  let now = 0;
  let queue = [];
  let movingFrom = Number.POSITIVE_INFINITY;
  let movingUntil = Number.NEGATIVE_INFINITY;
  const element = {};
  const globals = {
    window: {},
    document: { querySelectorAll: () => [element] },
    getComputedStyle: () => ({ transform: now >= movingFrom && now < movingUntil ? "matrix(1, 0, 0, 1, 0, 12)" : "none" }),
    requestAnimationFrame: (callback) => { queue.push(callback); },
    performance: { now: () => now },
  };
  const step = () => {
    now += FRAME_MS;
    const callbacks = queue;
    queue = [];
    for (const callback of callbacks) callback(now);
  };
  const withGlobals = (run) => {
    const saved = Object.fromEntries(Object.keys(globals).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
    for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    try {
      return run();
    } finally {
      for (const [name, descriptor] of Object.entries(saved)) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else delete globalThis[name];
      }
    }
  };
  const page = {
    evaluate: async (pageFunction, argument) => withGlobals(() => pageFunction(argument)),
    waitForFunction: async (predicate) => {
      for (let frame = 0; frame < MAX_FRAMES; frame += 1) {
        if (withGlobals(predicate)) return;
        withGlobals(step);
      }
      throw new Error(`${MAX_FRAMES} フレームたっても見張りが終わらない`);
    },
  };
  return {
    page,
    now: () => now,
    advance: (ms) => withGlobals(() => { for (let spent = 0; spent < ms; spent += FRAME_MS) step(); }),
    moveFor: (delayMs, durationMs) => { movingFrom = now + delayMs; movingUntil = movingFrom + durationMs; },
  };
}

test("操作の反映に見張りの静けさの幅より長くかかっても、反映の後の動きを数える", async () => {
  const browser = fakeBrowser();
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(400);
    browser.moveFor(50, 200);
  });
  assert.ok(frames.filter((frame) => frame.moved).length >= 3, JSON.stringify(frames.at(-1)));
  assert.equal(frames.at(-1).moved, false);
});

test("操作の反映に見張りの上限より長くかかっても、上限は反映の後から数える", async () => {
  const browser = fakeBrowser();
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(1600);
    browser.moveFor(50, 200);
  });
  assert.ok(frames.filter((frame) => frame.moved).length >= 3, JSON.stringify(frames.at(-1)));
});

test("反映の後に動かなければ、反映から静けさの幅がたったところで動かなかったとして終わる", async () => {
  const browser = fakeBrowser();
  let armedAt = null;
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(400);
    armedAt = browser.now();
  });
  assert.equal(frames.filter((frame) => frame.moved).length, 0);
  assert.ok(browser.now() - armedAt >= OPTIONS.quietMs);
  assert.ok(browser.now() - armedAt < OPTIONS.quietMs + 2 * FRAME_MS, `${browser.now() - armedAt}ms`);
});

test("操作のない見張りは、始めてから静けさの幅で終わる", async () => {
  const browser = fakeBrowser();
  const frames = await watchFramesIdle(browser.page, OPTIONS);
  assert.equal(frames.filter((frame) => frame.moved).length, 0);
  assert.ok(browser.now() < OPTIONS.quietMs + 2 * FRAME_MS, `${browser.now()}ms`);
});

test("止まらない動きは、反映から上限がたったところで終わり、最後のフレームが動いたままになる", async () => {
  const browser = fakeBrowser();
  let armedAt = null;
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(400);
    browser.moveFor(0, Number.POSITIVE_INFINITY);
    armedAt = browser.now();
  });
  assert.equal(frames.at(-1).moved, true);
  assert.ok(browser.now() - armedAt >= OPTIONS.limitMs);
  assert.ok(browser.now() - armedAt < OPTIONS.limitMs + 2 * FRAME_MS, `${browser.now() - armedAt}ms`);
});
