import { MOVING_PROPERTY } from "./motion.mjs";
import { finishStillWatch, watchStillOnLoad } from "./frame-watch.mjs";

export { finishStillWatch, watchStillOnLoad };

export const TRANSFORM_TOLERANCE_PX = 0.01;

export const STILL_STORAGE_KEY = "__driveStillOnLoad";
export const STILL_AFTER_LOADED_MS = 300;
export const STILL_TAIL_FRAMES = 3;
export const STILL_SHOWN_MOVES = 8;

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
    await page.addInitScript(watchStillOnLoad, { storageKey: STILL_STORAGE_KEY, moving: MOVING_PROPERTY.source, tolerance: TRANSFORM_TOLERANCE_PX });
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
