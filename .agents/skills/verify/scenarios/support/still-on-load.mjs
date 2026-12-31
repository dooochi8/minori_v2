import { MOVING_PROPERTY } from "./motion.mjs";
import { recordFramesFromLoad, startFrameRecorder } from "./frame-watch.mjs";

export const TRANSFORM_TOLERANCE_PX = 0.01;

export const STILL_STORAGE_KEY = "__driveStillOnLoad";
export const STILL_AFTER_LOADED_MS = 300;
export const STILL_TAIL_FRAMES = 3;
export const STILL_SHOWN_MOVES = 8;

export function createStillRecorder({ storageKey, moving, tolerance }) {
  const readConfig = () => {
    try {
      return JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    } catch {
      return null;
    }
  };
  const config = readConfig();
  if (config === null || window.top !== window) return null;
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
  return {
    record: watch,
    readUntilEnded: (now) => {
      if (watch.cancelled) return true;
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
      if (watch.finish !== null) {
        watch.finish.startedAt ??= now;
        if (now >= watch.finish.startedAt + watch.finish.afterMs) {
          watch.finish.frames -= 1;
          if (watch.finish.frames <= 0) {
            watch.finish.resolve({ frames: watch.frames, seen: watch.seen, moves: [...watch.moves.values()], widths: [...watch.widths] });
            return true;
          }
        }
      }
      return false;
    },
  };
}

export function watchStillOnLoad(options) {
  startFrameRecorder(createStillRecorder(options));
}

export function finishStillWatch({ token, afterMs, tailFrames }) {
  const watch = window.__driveStillWatch;
  if (watch === undefined || watch.cancelled || watch.token !== token) return null;
  return new Promise((resolve) => {
    watch.finish = { afterMs, frames: tailFrames, startedAt: null, resolve };
  });
}

export function stopStillWatch(storageKey) {
  sessionStorage.removeItem(storageKey);
  if (window.__driveStillWatch) window.__driveStillWatch.cancelled = true;
}

export function stillProblems(name, result) {
  if (result === null) return [`"${name}" の見張りが読み込みの後の文書で始まっていない。load は page.reload() か page.goto() で新しい文書を開く`];
  const problems = [];
  if (result.seen === 0) problems.push(`data-still-on-load="${name}" の見える要素が ${result.frames} フレームの間に1つも現れなかった`);
  if (result.widths.length > 1) problems.push(`"${name}" の見張りの間に画面の幅が変わった（${result.widths.join(" → ")}px）。motion は幅の変化の後しばらく並べ替えの動きを止めるので、動かなかったと言えない。load と loaded の中で画面の大きさを変えない`);
  if (result.moves.length > 0) {
    const shown = result.moves.slice(0, STILL_SHOWN_MOVES).map(({ at, detail, count }) => `${at}ms ${detail}（${count} フレーム）`);
    const hidden = result.moves.length > shown.length ? ` / 他 ${result.moves.length - shown.length} 件` : "";
    problems.push(`"${name}" が本人の操作なしに動いた（${result.frames} フレーム中）: ${shown.join(" / ")}${hidden}`);
  }
  return problems;
}

const stillWatchedPages = new WeakSet();
let stillTokens = 0;

export async function assertStillOnLoad(page, name, { load, loaded }) {
  const reduced = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  if (reduced) throw new Error(`"${name}" の見張りは reduced-motion を no-preference にしてから呼ぶ（reduce では動きが消えて必ず通る）`);
  if (!stillWatchedPages.has(page)) {
    await recordFramesFromLoad(page, createStillRecorder, { storageKey: STILL_STORAGE_KEY, moving: MOVING_PROPERTY.source, tolerance: TRANSFORM_TOLERANCE_PX });
    stillWatchedPages.add(page);
  }
  stillTokens += 1;
  const token = `${name}-${stillTokens}`;
  await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [STILL_STORAGE_KEY, JSON.stringify({ name, token })]);
  let result;
  try {
    await load();
    await loaded();
    result = await page.evaluate(finishStillWatch, { token, afterMs: STILL_AFTER_LOADED_MS, tailFrames: STILL_TAIL_FRAMES });
  } catch (error) {
    await page.evaluate(stopStillWatch, STILL_STORAGE_KEY).catch(() => undefined);
    throw error;
  }
  await page.evaluate(stopStillWatch, STILL_STORAGE_KEY);
  const problems = stillProblems(name, result);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return result;
}
