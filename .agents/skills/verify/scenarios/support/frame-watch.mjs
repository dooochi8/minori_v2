export const MOTION_RESIZE_BLOCK_MS = 250;

function recordResizes() {
  window.driveLastResizeAt ??= Number.NEGATIVE_INFINITY;
  addEventListener("resize", () => { window.driveLastResizeAt = performance.now(); });
}

export async function recordResizesForFrameWatch(page) {
  await page.addInitScript(recordResizes);
  await page.evaluate(recordResizes);
}

async function waitPastResizeBlock(page) {
  const recording = await page.evaluate(() => typeof window.driveLastResizeAt === "number");
  if (!recording) throw new Error("見張りの前に recordResizesForFrameWatch(page) を呼ぶ。motion は幅の resize の後しばらく並べ替えの動きを止める");
  await page.waitForFunction((blockMs) => performance.now() - window.driveLastResizeAt > blockMs, MOTION_RESIZE_BLOCK_MS);
}

async function startFrameWatch(page, { selector, limitMs, quietMs, restFrames }) {
  return page.evaluateHandle(({ selector, limitMs, quietMs, restFrames }) => {
    const watch = { frames: [], done: false, armedAt: null };
    let start = null;
    let firstMove = null;
    let rest = 0;
    const sample = (now) => {
      if (start === null) start = now;
      const moved = [...document.querySelectorAll(selector)].some((element) => {
        const transform = getComputedStyle(element).transform;
        return transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)";
      });
      watch.frames.push({ t: Math.round(now - start), moved });
      if (moved && firstMove === null) firstMove = now;
      rest = moved ? 0 : rest + 1;
      const sinceArmed = watch.armedAt === null ? null : now - watch.armedAt;
      const settledAfterMove = firstMove !== null && rest >= restFrames;
      const quietWithoutMove = sinceArmed !== null && firstMove === null && sinceArmed >= quietMs;
      const overLimit = sinceArmed !== null && sinceArmed >= limitMs;
      if (settledAfterMove || quietWithoutMove || overLimit) watch.done = true;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return watch;
  }, { selector, limitMs, quietMs, restFrames });
}

export async function watchFramesAround(page, options, act) {
  await waitPastResizeBlock(page);
  const watch = await startFrameWatch(page, options);
  try {
    try {
      await act();
    } finally {
      await watch.evaluate((state) => { state.armedAt = performance.now(); });
    }
    await page.waitForFunction((state) => state.done, watch);
    return await watch.evaluate((state) => state.frames);
  } finally {
    await watch.dispose();
  }
}

export function watchFramesIdle(page, options) {
  return watchFramesAround(page, options, async () => {});
}
