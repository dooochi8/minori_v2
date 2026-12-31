export const MOTION_RESIZE_BLOCK_MS = 250;
const MOTION_UNBLOCK_FRAMES_MS = 2 * (1000 / 60);

function recordResizes() {
  window.driveLastResizeAt ??= Number.NEGATIVE_INFINITY;
  addEventListener("resize", () => { window.driveLastResizeAt = performance.now(); });
}

export async function recordResizesForTransformWatch(page) {
  await page.addInitScript(recordResizes);
  await page.evaluate(recordResizes);
}

async function waitPastResizeBlock(page) {
  const recording = await page.evaluate(() => typeof window.driveLastResizeAt === "number");
  if (!recording) throw new Error("見張りの前に recordResizesForTransformWatch(page) を呼ぶ。motion は幅の resize の後しばらく並べ替えの動きを止める");
  await page.waitForFunction((blockMs) => performance.now() - window.driveLastResizeAt > blockMs, MOTION_RESIZE_BLOCK_MS + MOTION_UNBLOCK_FRAMES_MS);
}

async function startWatch(page, probe, { watchMs, restFrames, limitMs }) {
  return page.evaluateHandle(({ probe, watchMs, restFrames, limitMs }) => {
    const watch = { record: probe.record, settled: false, done: false, armedAt: null };
    let seenAt = null;
    let still = 0;
    const sample = (now) => {
      const { present, moved } = probe.read(now);
      if (present) {
        seenAt ??= now;
        still = moved ? 0 : still + 1;
      }
      if (watch.armedAt !== null) {
        const watchedLongEnough = seenAt !== null && now - Math.max(watch.armedAt, seenAt) >= watchMs;
        watch.settled = watchedLongEnough && still >= restFrames;
        watch.done = watch.settled || now - watch.armedAt >= limitMs;
      }
      if (!watch.done) requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
    return watch;
  }, { probe, watchMs, restFrames, limitMs });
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

export async function watchEachFrame(page, { createProbe, input, ...windows }, act) {
  const probe = await page.evaluateHandle(createProbe, input);
  const watch = await startWatch(page, probe, windows);
  try {
    await runAndArm(watch, act);
    await page.waitForFunction((state) => state.done, watch);
    return await watch.evaluate(({ record, settled }) => ({ record, settled }));
  } finally {
    await Promise.all([watch, probe].map((handle) => handle.dispose().catch(() => undefined)));
  }
}

function createTransformProbe(selector) {
  const record = { frames: [], startedAt: performance.now(), resized: false };
  let start = null;
  return {
    record,
    read: (now) => {
      start ??= now;
      const moved = [...document.querySelectorAll(selector)].some((element) => {
        const transform = getComputedStyle(element).transform;
        return transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)";
      });
      record.frames.push({ t: Math.round(now - start), moved });
      record.resized = window.driveLastResizeAt >= record.startedAt;
      return { present: true, moved };
    },
  };
}

export async function watchTransforms(page, { selector, ...windows }, act) {
  await waitPastResizeBlock(page);
  const { record } = await watchEachFrame(page, { createProbe: createTransformProbe, input: selector, ...windows }, act);
  if (record.resized) throw new Error("見張りの間に幅の resize があった。motion が並べ替えの動きを止めるので、操作の中で画面の大きさを変えない（全画面の step も撮らない）");
  return record.frames;
}

export async function letTimePass(page, elapsedMs) {
  await page.waitForTimeout(elapsedMs);
}

export async function letTimePassAfter(page, elapsedMs, act) {
  await act();
  await letTimePass(page, elapsedMs);
}

function recordEveryFrame(recorder) {
  if (recorder === null || recorder === undefined) return;
  window.driveFrameRecord = recorder.record;
  const sample = (now) => {
    if (!recorder.readUntilEnded(now)) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

export function startFrameRecorder(recorder) {
  recordEveryFrame(recorder);
}

export async function recordFramesFromLoad(page, createRecorder, input) {
  const serialized = input === undefined ? "" : JSON.stringify(input);
  await page.addInitScript({ content: `(${recordEveryFrame})((${createRecorder})(${serialized}));` });
}

export function frameRecord(page) {
  return page.evaluateHandle(() => window.driveFrameRecord);
}

export function nextFrames(page) {
  return page.evaluate(() => new Promise((resolve) => { requestAnimationFrame(() => requestAnimationFrame(resolve)); }));
}

export function withTimeLimit(milliseconds, promise, message) {
  let timer;
  const deadline = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), milliseconds); });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}
