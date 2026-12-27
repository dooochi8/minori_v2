export const MOTION_RESIZE_BLOCK_MS = 250;
const MOTION_UNBLOCK_FRAMES_MS = 2 * (1000 / 60);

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
  await page.waitForFunction((blockMs) => performance.now() - window.driveLastResizeAt > blockMs, MOTION_RESIZE_BLOCK_MS + MOTION_UNBLOCK_FRAMES_MS);
}

async function startFrameWatch(page, { selector, limitMs, quietMs, restFrames }) {
  return page.evaluateHandle(({ selector, limitMs, quietMs, restFrames }) => {
    const watch = { frames: [], done: false, armedAt: null, startedAt: performance.now() };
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

async function runAndArm(watch, act) {
  let failure = null;
  try {
    await act();
  } catch (error) {
    failure = { error };
  }
  await watch.evaluate((state) => { state.armedAt = performance.now(); }).catch((error) => {
    if (failure === null) throw error;
  });
  if (failure !== null) throw failure.error;
}

export async function watchFramesAround(page, options, act) {
  await waitPastResizeBlock(page);
  const watch = await startFrameWatch(page, options);
  try {
    await runAndArm(watch, act);
    await page.waitForFunction((state) => state.done, watch);
    const { frames, resizedDuringWatch } = await watch.evaluate((state) => ({ frames: state.frames, resizedDuringWatch: window.driveLastResizeAt >= state.startedAt }));
    if (resizedDuringWatch) throw new Error("見張りの間に幅の resize があった。motion が並べ替えの動きを止めるので、操作の中で画面の大きさを変えない（全画面の step も撮らない）");
    return frames;
  } finally {
    await watch.dispose().catch(() => undefined);
  }
}

export function watchFramesIdle(page, options) {
  return watchFramesAround(page, options, async () => {});
}
