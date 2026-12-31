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

export async function letTimePassAfter(page, elapsedMs, act) {
  await act();
  await page.waitForTimeout(elapsedMs);
}

function recordEveryFrame(recorder) {
  window.driveFrameRecord = recorder.record;
  const sample = (now) => {
    if (!recorder.readUntilEnded(now)) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

export async function recordFramesFromLoad(page, createRecorder) {
  await page.addInitScript({ content: `(${recordEveryFrame})((${createRecorder})());` });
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

export function watchStillOnLoad({ storageKey, moving, tolerance }) {
  const readConfig = () => {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    } catch {
      return null;
    }
  };
  const config = readConfig();
  if (config === null || window.top !== window) return;
  const movingProperty = new RegExp(moving, "u");
  const selector = `[data-still-on-load="${CSS.escape(config.name)}"]`;
  const firstTransform = new WeakMap();
  const changed = (before, after) => {
    const from = new DOMMatrixReadOnly(before === "none" ? undefined : before).toFloat64Array();
    const to = new DOMMatrixReadOnly(after === "none" ? undefined : after).toFloat64Array();
    return from.some((value, index) => Math.abs(value - to[index]) > tolerance);
  };
  const watch = { token: config.token, frames: 0, seen: 0, moves: new Map(), widths: new Set(), cancelled: false, finish: null };
  window.__driveStillWatch = watch;
  let started = null;
  const moved = (now, index, kind, detail) => {
    const key = `#${index} ${kind}`;
    const known = watch.moves.get(key);
    if (known) known.count += 1;
    else watch.moves.set(key, { at: Math.round(now - started), detail: `#${index} ${detail}`, count: 1 });
  };
  const sample = (now) => {
    if (watch.cancelled) return;
    if (started === null) started = now;
    const elements = [...document.querySelectorAll(selector)];
    watch.frames += 1;
    if (document.readyState !== "loading") watch.widths.add(window.innerWidth);
    watch.seen = Math.max(watch.seen, elements.filter((element) => element.checkVisibility()).length);
    elements.forEach((element, index) => {
      const transform = getComputedStyle(element).transform;
      if (!firstTransform.has(element)) firstTransform.set(element, transform);
      else if (changed(firstTransform.get(element), transform)) moved(now, index, "transform", `transform ${firstTransform.get(element)} → ${transform}`);
      for (const animation of element.getAnimations({ subtree: true })) {
        if (animation.playState !== "running" || !Number.isFinite(animation.effect?.getComputedTiming().endTime)) continue;
        const transition = animation.transitionProperty;
        if (transition !== undefined && !movingProperty.test(transition)) continue;
        const target = animation.effect?.target;
        const name = `${animation.constructor.name} ${transition ?? animation.animationName ?? "script"} @ ${target?.tagName?.toLowerCase() ?? "?"}${animation.effect?.pseudoElement ?? ""}`;
        moved(now, index, name, name);
      }
    });
    if (watch.finish !== null && now >= watch.finish.until) {
      watch.finish.frames -= 1;
      if (watch.finish.frames <= 0) {
        watch.finish.resolve({ frames: watch.frames, seen: watch.seen, moves: [...watch.moves.values()], widths: [...watch.widths] });
        return;
      }
    }
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

export function finishStillWatch({ token, afterMs, tailFrames }) {
  const watch = window.__driveStillWatch;
  if (watch === undefined || watch.cancelled || watch.token !== token) return null;
  return new Promise((resolve) => {
    watch.finish = { until: performance.now() + afterMs, frames: tailFrames, resolve };
  });
}
