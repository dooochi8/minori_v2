import { readFile } from "node:fs/promises";

import { withCleanup } from "./cleanup.mjs";

const MOTION_CSS = await readFile(new URL("../../../../../apps/client/app/motion.css", import.meta.url), "utf8");

export const SETTLE_ROUNDS = 10;
export const SHOWN_KINDS = 6;

export function settleMotion(page) {
  return page.evaluate(async ({ rounds, shownKinds }) => {
    const drawn = (animation) => animation.effect?.target?.checkVisibility() !== false;
    const running = () => document.getAnimations()
      .filter((animation) => animation.playState === "running" && drawn(animation) && Number.isFinite(animation.effect?.getComputedTiming().endTime));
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

function listAnimations(element, { subtree }) {
  const bookkeeping = ["offset", "computedOffset", "easing", "composite"];
  return element.getAnimations({ subtree }).map((animation) => {
    const transition = animation.transitionProperty ?? null;
    const name = animation.animationName ?? null;
    return {
      kind: transition !== null ? "transition" : name !== null ? "css" : "script",
      name,
      transition,
      pseudo: animation.effect.pseudoElement ?? null,
      properties: [...new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !bookkeeping.includes(key))))].sort(),
      duration: animation.effect.getComputedTiming().duration,
    };
  });
}

async function pauseMidway(locator, ratio) {
  const paused = await locator.evaluateHandle((element, share) => {
    const finite = element.getAnimations({ subtree: true }).filter((animation) => Number.isFinite(animation.effect.getComputedTiming().endTime));
    for (const animation of finite) {
      animation.pause();
      const { delay, duration } = animation.effect.getTiming();
      animation.currentTime = delay + duration * share;
    }
    return finite;
  }, ratio);
  return async function resumePaused() {
    await paused.evaluate((animations) => {
      for (const animation of animations) animation.play();
    });
    await paused.dispose();
  };
}

function holdMotion() {
  let holding = true;
  const whileHolding = (read) => async (...input) => {
    if (!holding) throw new Error("held は whileMotionHeld に渡した処理の中でだけ使う。外では動きが進み、終わった動きを読み落とす");
    return read(...input);
  };
  return {
    held: {
      animationsOf: whileHolding((locator, { subtree = false } = {}) => locator.evaluate(listAnimations, { subtree })),
      pauseMidway: whileHolding(pauseMidway),
    },
    release: () => { holding = false; },
  };
}

export async function whileMotionHeld(page, work) {
  const cdp = await page.context().newCDPSession(page);
  const { held, release } = holdMotion();
  const setPlaybackRate = (playbackRate) => cdp.send("Animation.setPlaybackRate", { playbackRate });
  return withCleanup(async () => {
    await cdp.send("Animation.enable");
    await setPlaybackRate(0);
    return work(held);
  }, async () => {
    release();
    await setPlaybackRate(1);
    await cdp.detach();
  });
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

export function motionToken(name) {
  const value = MOTION_CSS.match(new RegExp(`${name}:\\s*([^;]+);`, "u"))?.[1]?.trim();
  if (value === undefined) throw new Error(`motion.css に ${name} がない`);
  return value;
}

export function motionMilliseconds(name) {
  return seconds(motionToken(name)) * 1000;
}
