export async function startFrameWatch(page, { selector, limitMs, quietMs, restFrames }) {
  await page.evaluate(({ selector, limitMs, quietMs, restFrames }) => {
    const watch = { frames: [], done: false, armedAt: null };
    window.driveFrameWatch = watch;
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
      const quietWithoutMove = firstMove === null && sinceArmed !== null && sinceArmed >= quietMs;
      const overLimit = sinceArmed !== null && sinceArmed >= limitMs;
      if (settledAfterMove || quietWithoutMove || overLimit) watch.done = true;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, { selector, limitMs, quietMs, restFrames });
}

export async function armFrameWatch(page) {
  await page.evaluate(() => { window.driveFrameWatch.armedAt = performance.now(); });
}

export async function finishFrameWatch(page) {
  await page.waitForFunction(() => window.driveFrameWatch.done);
  return page.evaluate(() => window.driveFrameWatch.frames);
}

export async function watchFramesAround(page, options, act) {
  await startFrameWatch(page, options);
  await act();
  await armFrameWatch(page);
  return finishFrameWatch(page);
}

export function watchFramesIdle(page, options) {
  return watchFramesAround(page, options, async () => {});
}
