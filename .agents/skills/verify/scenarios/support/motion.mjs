export const SETTLE_ROUNDS = 10;
export const SHOWN_KINDS = 6;

export function settleMotion(page) {
  return page.evaluate(async ({ rounds, shownKinds }) => {
    const running = () => document.getAnimations()
      .filter((animation) => animation.playState === "running" && Number.isFinite(animation.effect?.getComputedTiming().endTime));
    const label = (animation) => {
      const target = animation.effect?.target;
      const name = animation.transitionProperty ?? animation.animationName ?? animation.id ?? "";
      const tag = target?.tagName?.toLowerCase() ?? "?";
      const id = target?.id ? `#${target.id}` : "";
      const classes = String(target?.className?.baseVal ?? target?.className ?? "").split(/\s+/u).filter(Boolean).map((item) => `.${item}`).join("");
      const pseudo = animation.effect?.pseudoElement ?? "";
      return `${animation.constructor.name} ${name} @ ${tag}${id}${classes}${pseudo} ${animation.effect?.getComputedTiming().endTime}ms`;
    };
    const trail = [];
    for (let round = 0; round < rounds; round += 1) {
      const animations = running();
      if (animations.length === 0) return;
      const kinds = new Map();
      for (const animation of animations) {
        const key = label(animation);
        kinds.set(key, (kinds.get(key) ?? 0) + 1);
      }
      const shown = [...kinds].slice(0, shownKinds).map(([key, count]) => `${key} ×${count}`);
      const hidden = kinds.size > shown.length ? ` / 他 ${kinds.size - shown.length} 種` : "";
      trail.push(`${round + 1} 回目 ${animations.length} 本: ${shown.join(" / ")}${hidden}`);
      await Promise.all(animations.map((animation) => animation.finished.catch(() => undefined)));
    }
    throw new Error(`${rounds} 回待っても有限のアニメーションが動き続けている\n${trail.join("\n")}`);
  }, { rounds: SETTLE_ROUNDS, shownKinds: SHOWN_KINDS });
}

export function seconds(value) {
  return value.endsWith("ms") ? Number.parseFloat(value) / 1000 : Number.parseFloat(value);
}

export const MOVING_PROPERTY = /^(?:transform|translate|scale|rotate)$/u;

export function recordMotion(page, selector, attribute) {
  return page.evaluate(([watched, marker]) => {
    const seen = [];
    const read = (element, pseudo) => {
      const style = getComputedStyle(element, pseudo);
      return { name: style.animationName, duration: style.animationDuration };
    };
    const describe = (element) => ({
      text: element.textContent ?? "",
      mark: element.getAttribute(marker),
      own: read(element, null),
      after: read(element, "::after"),
      running: document.getAnimations()
        .filter((animation) => animation instanceof CSSAnimation && animation.playState === "running" && animation.effect?.target === element)
        .map((animation) => ({ name: animation.animationName, pseudo: animation.effect.pseudoElement ?? null })),
    });
    new MutationObserver((records) => {
      for (const record of records) {
        const nodes = record.type === "attributes"
          ? [record.target]
          : [...record.addedNodes].flatMap((node) => node instanceof Element ? [node, ...node.querySelectorAll(watched)] : []);
        for (const node of nodes) {
          if (node instanceof Element && node.matches(watched) && node.hasAttribute(marker)) seen.push(describe(node));
        }
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: [marker] });
    window.__motionSeen = seen;
  }, [selector, attribute]);
}

export function motionSeen(page) {
  return page.evaluate(() => window.__motionSeen ?? []);
}

export function keyframeProperties(page, name) {
  return page.evaluate((wanted) => [...document.styleSheets]
    .flatMap((sheet) => [...sheet.cssRules])
    .filter((rule) => rule instanceof CSSKeyframesRule && rule.name === wanted)
    .flatMap((rule) => [...rule.cssRules].flatMap((frame) => [...frame.style])), name);
}

export const TRANSFORM_TOLERANCE_PX = 0.01;
export const TRACK_LIMIT_MS = 1500;
export const TRACK_QUIET_MS = 300;
export const TRACK_REST_FRAMES = 3;

export function trackFrames({ selector, limitMs, quietMs, restFrames, tolerance }) {
  const displaced = (transform) => {
    const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
    const identity = [matrix.a - 1, matrix.b, matrix.c, matrix.d - 1, matrix.e, matrix.f];
    return identity.some((value) => Math.abs(value) > tolerance);
  };
  return new Promise((resolve) => {
    const frames = [];
    let start = null;
    let firstMove = null;
    let rest = 0;
    const sample = (now) => {
      if (start === null) start = now;
      const moved = [...document.querySelectorAll(selector)].some((element) => displaced(getComputedStyle(element).transform));
      frames.push({ t: Math.round(now - start), moved });
      if (moved && firstMove === null) firstMove = now;
      rest = moved ? 0 : rest + 1;
      const settledAfterMove = firstMove !== null && rest >= restFrames;
      const quietWithoutMove = firstMove === null && now - start >= quietMs;
      if (settledAfterMove || quietWithoutMove || now - start >= limitMs) resolve(frames);
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  });
}

export async function trackMotion(page, selector, act) {
  const tracking = page.evaluate(trackFrames, { selector, limitMs: TRACK_LIMIT_MS, quietMs: TRACK_QUIET_MS, restFrames: TRACK_REST_FRAMES, tolerance: TRANSFORM_TOLERANCE_PX });
  await act();
  return tracking;
}

export const STILL_STORAGE_KEY = "__driveStillOnLoad";
export const STILL_AFTER_LOADED_MS = 300;
export const STILL_TAIL_FRAMES = 3;
export const STILL_SHOWN_MOVES = 8;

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
  const watch = { token: config.token, frames: 0, seen: 0, moves: new Map(), cancelled: false, finish: null };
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
    watch.seen = Math.max(watch.seen, elements.length);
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
        watch.finish.resolve({ frames: watch.frames, seen: watch.seen, moves: [...watch.moves.values()] });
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

export function stopStillWatch(storageKey) {
  sessionStorage.removeItem(storageKey);
  if (window.__driveStillWatch) window.__driveStillWatch.cancelled = true;
}

export function stillProblems(name, result) {
  if (result === null) return [`"${name}" の見張りが読み込みの後の文書で始まっていない。load は page.reload() か page.goto() で新しい文書を開く`];
  const problems = [];
  if (result.seen === 0) problems.push(`data-still-on-load="${name}" の要素が ${result.frames} フレームの間に1つも現れなかった`);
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
    await page.addInitScript(watchStillOnLoad, { storageKey: STILL_STORAGE_KEY, moving: MOVING_PROPERTY.source, tolerance: TRANSFORM_TOLERANCE_PX });
    stillWatchedPages.add(page);
  }
  stillTokens += 1;
  const token = `${name}-${stillTokens}`;
  await page.evaluate(([key, value]) => sessionStorage.setItem(key, value), [STILL_STORAGE_KEY, JSON.stringify({ name, token })]);
  let result = null;
  let failure = null;
  try {
    await load();
    await loaded();
    result = await page.evaluate(finishStillWatch, { token, afterMs: STILL_AFTER_LOADED_MS, tailFrames: STILL_TAIL_FRAMES });
  } catch (error) {
    failure = error;
  }
  try {
    await page.evaluate(stopStillWatch, STILL_STORAGE_KEY);
  } catch (error) {
    if (failure === null) throw error;
  }
  if (failure !== null) throw failure;
  const problems = stillProblems(name, result);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  return result;
}
