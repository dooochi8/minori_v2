import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

import { MOTION_RESIZE_BLOCK_MS, recordResizesForFrameWatch, watchFramesAround, watchFramesIdle } from "../.agents/skills/verify/scenarios/support/frame-watch.mjs";

const FRAME_MS = 16;
const MAX_FRAMES = 1000;
const OPTIONS = { selector: ".cell", limitMs: 1500, quietMs: 300, restFrames: 3 };

function fakeBrowser() {
  let now = 0;
  let queue = [];
  const moves = [];
  const disposed = [];
  let resizeListeners = [];
  const initScripts = [];
  const moving = () => moves.some(({ from, until }) => now >= from && now < until);
  const newDocument = () => {
    const created = vm.createContext({
      document: { querySelectorAll: () => [{}] },
      getComputedStyle: () => ({ transform: moving() ? "matrix(1, 0, 0, 1, 0, 12)" : "none" }),
      requestAnimationFrame: (callback) => { queue.push(callback); },
      performance: { now: () => now },
      addEventListener: (type, listener) => { if (type === "resize") resizeListeners.push(listener); },
    });
    created.window = vm.runInContext("this", created);
    return created;
  };
  let context = newDocument();
  const inPage = (pageFunction, value) => {
    context.pageArgument = value;
    return vm.runInContext(`(${pageFunction})(pageArgument)`, context);
  };
  const step = () => {
    now += FRAME_MS;
    const callbacks = queue;
    queue = [];
    for (const callback of callbacks) callback(now);
  };
  const handles = new WeakSet();
  const handleFor = (value) => {
    const owner = context;
    const handle = {
      value,
      evaluate: async (pageFunction) => {
        if (owner !== context) throw new Error("Execution context was destroyed");
        return inPage(pageFunction, value);
      },
      dispose: async () => { disposed.push(handle); },
    };
    handles.add(handle);
    return handle;
  };
  const page = {
    addInitScript: async (script) => { initScripts.push(script); },
    evaluate: async (pageFunction, argument) => inPage(pageFunction, argument),
    evaluateHandle: async (pageFunction, argument) => handleFor(inPage(pageFunction, argument)),
    waitForFunction: async (predicate, argument) => {
      const value = handles.has(argument) ? argument.value : argument;
      for (let frame = 0; frame < MAX_FRAMES; frame += 1) {
        if (inPage(predicate, value)) return;
        step();
      }
      throw new Error(`${MAX_FRAMES} フレームたっても見張りが終わらない`);
    },
  };
  return {
    page,
    now: () => now,
    initScripts: () => initScripts.length,
    resize: () => { for (const listener of resizeListeners) listener(); },
    reload: () => {
      queue = [];
      resizeListeners = [];
      context = newDocument();
      for (const script of initScripts) inPage(script);
    },
    pendingFrames: () => queue.length,
    disposedCount: () => disposed.length,
    advance: (ms) => { for (let spent = 0; spent < ms; spent += FRAME_MS) step(); },
    moveFor: (delayMs, durationMs) => { moves.push({ from: now + delayMs, until: now + delayMs + durationMs }); },
  };
}

const movedCount = (frames) => frames.filter((frame) => frame.moved).length;

async function recordingBrowser() {
  const browser = fakeBrowser();
  await recordResizesForFrameWatch(browser.page);
  return browser;
}

test("操作の反映に見張りの静けさの幅より長くかかっても、反映の後の動きを数える", async () => {
  const browser = await recordingBrowser();
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(400);
    browser.moveFor(50, 200);
  });
  assert.ok(movedCount(frames) >= 3, `動いたフレーム ${movedCount(frames)}`);
  assert.equal(frames.at(-1).moved, false);
});

test("操作の反映に見張りの上限より長くかかっても、上限は反映の後から数える", async () => {
  const browser = await recordingBrowser();
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(1600);
    browser.moveFor(50, 200);
  });
  assert.ok(movedCount(frames) >= 3, `動いたフレーム ${movedCount(frames)}`);
});

test("反映の後に動かなければ、反映から静けさの幅がたったところで動かなかったとして終わる", async () => {
  const browser = await recordingBrowser();
  let armedAt = null;
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(400);
    armedAt = browser.now();
  });
  assert.equal(movedCount(frames), 0);
  assert.ok(browser.now() - armedAt >= OPTIONS.quietMs);
  assert.ok(browser.now() - armedAt < OPTIONS.quietMs + 2 * FRAME_MS, `${browser.now() - armedAt}ms`);
});

test("操作を待たない見張りは、静けさの幅だけ見て動かなかったとして終わる", async () => {
  const browser = await recordingBrowser();
  const frames = await watchFramesIdle(browser.page, OPTIONS);
  assert.equal(movedCount(frames), 0);
  assert.ok(browser.now() >= OPTIONS.quietMs);
  assert.ok(browser.now() < OPTIONS.quietMs + 2 * FRAME_MS, `${browser.now()}ms`);
});

test("止まらない動きは、反映から上限がたったところで終わり、最後のフレームが動いたままになる", async () => {
  const browser = await recordingBrowser();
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

test("操作の反映を待つ間に動いて止まった動きも数え、反映の直後に終わる", async () => {
  const browser = await recordingBrowser();
  let armedAt = null;
  const frames = await watchFramesAround(browser.page, OPTIONS, async () => {
    browser.moveFor(32, 200);
    browser.advance(500);
    armedAt = browser.now();
  });
  assert.ok(movedCount(frames) >= 3, `動いたフレーム ${movedCount(frames)}`);
  assert.equal(frames.at(-1).moved, false);
  assert.ok(browser.now() - armedAt <= FRAME_MS, `${browser.now() - armedAt}ms`);
});

test("操作が投げたら、その例外を返し、見張りは反映の扱いで上限までに止まる", async () => {
  const browser = await recordingBrowser();
  browser.moveFor(0, Number.POSITIVE_INFINITY);
  await assert.rejects(watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(100);
    throw new Error("押せなかった");
  }), /押せなかった/u);
  assert.equal(browser.disposedCount(), 1);
  browser.advance(OPTIONS.limitMs + 2 * FRAME_MS);
  assert.equal(browser.pendingFrames(), 0);
});

test("幅の resize の直後は、motion が並べ替えの動きを止める間を待ってから操作する", async () => {
  const browser = await recordingBrowser();
  assert.equal(browser.initScripts(), 1);
  browser.advance(100);
  browser.resize();
  const resizedAt = browser.now();
  let actedAt = null;
  await watchFramesAround(browser.page, OPTIONS, async () => {
    actedAt = browser.now();
  });
  assert.ok(actedAt - resizedAt > MOTION_RESIZE_BLOCK_MS + 2 * FRAME_MS, `${actedAt - resizedAt}ms`);
  assert.ok(actedAt - resizedAt <= MOTION_RESIZE_BLOCK_MS + 3 * FRAME_MS, `${actedAt - resizedAt}ms`);
});

test("再読み込みの後も、新しい文書で resize を記録して待つ", async () => {
  const browser = await recordingBrowser();
  browser.reload();
  browser.resize();
  const resizedAt = browser.now();
  let actedAt = null;
  await watchFramesAround(browser.page, OPTIONS, async () => {
    actedAt = browser.now();
  });
  assert.ok(actedAt - resizedAt > MOTION_RESIZE_BLOCK_MS, `${actedAt - resizedAt}ms`);
});

test("見張りの間に resize があったら、動かなかったと決めずに理由を添えて止まる", async () => {
  const browser = await recordingBrowser();
  await assert.rejects(watchFramesAround(browser.page, OPTIONS, async () => {
    browser.advance(50);
    browser.resize();
  }), /見張りの間に幅の resize があった/u);
  assert.equal(browser.disposedCount(), 1);
});

test("操作の中で文書が替わって反映の印を付けられなくても、操作の例外を返す", async () => {
  const browser = await recordingBrowser();
  await assert.rejects(watchFramesAround(browser.page, OPTIONS, async () => {
    browser.reload();
    throw new Error("移動して押せなかった");
  }), /移動して押せなかった/u);
});

test("待つ時間は、入っている motion が resize の後に並べ替えを止める時間と同じ", async () => {
  const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
  const motionRequire = createRequire(clientRequire.resolve("motion"));
  const motionDomEntry = motionRequire.resolve("motion-dom");
  const motionDomRoot = motionDomEntry.slice(0, motionDomEntry.lastIndexOf(`${path.sep}dist${path.sep}`));
  const source = await readFile(path.join(motionDomRoot, "dist/es/projection/node/create-projection-node.mjs"), "utf8");
  const blocks = [...source.matchAll(/delay\(resizeUnblockUpdate, (\d+)\)/gu)].map((match) => Number(match[1]));
  assert.deepEqual(blocks, [MOTION_RESIZE_BLOCK_MS], "motion-dom の resize で並べ替えを止める作りが変わった。support/frame-watch.mjs の待ちを見直す");
  assert.match(source, /this\.root\.updateBlockedByResize = true;/u);
});

test("resize がなければ、待たずに操作する", async () => {
  const browser = await recordingBrowser();
  let actedAt = null;
  await watchFramesAround(browser.page, OPTIONS, async () => {
    actedAt = browser.now();
  });
  assert.equal(actedAt, 0);
});

test("resize を記録していない見張りは、操作の前に理由を添えて止まる", async () => {
  const browser = fakeBrowser();
  let acted = false;
  await assert.rejects(watchFramesAround(browser.page, OPTIONS, async () => { acted = true; }), /recordResizesForFrameWatch/u);
  assert.equal(acted, false);
});
