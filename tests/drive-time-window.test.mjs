import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { checkScenarios } from "../scripts/drive-scenario-check.mjs";
import { TIME_WINDOW_OWNERS, describeTimeWindow, timeWindowCheck, timeWindows } from "../scripts/drive-time-window.mjs";
import { repositoryRoot } from "../scripts/verify-app.mjs";
import { globalFunctionForms, memberForms } from "./helpers/equivalent-forms.mjs";

const lines = (...rows) => rows.join("\n");
const flagged = (...rows) => timeWindows(lines(...rows)).map(({ line }) => line);

test("drive シナリオは、決めた長さの時間を自前で数えない", async () => {
  const { files, problems } = await checkScenarios(timeWindowCheck);
  assert.ok(files > 0, "シナリオが1件も見つからない");
  assert.deepEqual(problems, []);
});

test("自前で数えてよいファイルは、実際に数えているものだけを一覧に置く", async () => {
  for (const file of TIME_WINDOW_OWNERS.keys()) {
    const text = await readFile(path.join(repositoryRoot, file), "utf8");
    assert.deepEqual(timeWindows(text, file), []);
    assert.ok(timeWindows(text).length > 0, `${file} はもう時間を数えていない。一覧から外す`);
  }
});

test("見張りの開始から 300ms と 1500ms を数えた形（HIRANO-789 で落ちた home-bento）を、行番号と直し方つきで止める", () => {
  const found = timeWindows(lines(
    "async function startTracking(page, selector) {",
    "  await page.evaluate(({ selector, limitMs, quietMs }) => {",
    "    const track = { frames: [], done: false };",
    "    window.homeBentoTrack = track;",
    "    let start = null;",
    "    const sample = (now) => {",
    "      if (start === null) start = now;",
    "      if (now - start >= quietMs || now - start >= limitMs) track.done = true;",
    "      else requestAnimationFrame(sample);",
    "    };",
    "    requestAnimationFrame(sample);",
    "  }, { selector, limitMs: 1500, quietMs: 300 });",
    "}",
  ));
  assert.deepEqual(found, [{ line: 9, expression: "else requestAnimationFrame(sample);" }, { line: 11, expression: "requestAnimationFrame(sample);" }]);
  const message = describeTimeWindow("scenarios/bad.mjs", found[0]);
  assert.match(message, /^scenarios\/bad\.mjs:9 が、決めた長さの時間を自前で数えている（else requestAnimationFrame\(sample\);）/u);
  assert.match(message, /support\/frame-watch\.mjs の runAndArm で、操作の反映の後から数える/u);
});

test("1800ms の窓を操作の前から数えた形（HIRANO-855 のレビュー前の jelly）を止める", () => {
  assert.deepEqual(flagged(
    "const watch = await handle.evaluateHandle((element, limitMs) => {",
    "  const state = { done: false };",
    "  const startedAt = performance.now();",
    "  const sample = (now) => {",
    "    if (now - startedAt < limitMs) requestAnimationFrame(sample);",
    "    else state.done = true;",
    "  };",
    "  requestAnimationFrame(sample);",
    "  return state;",
    "}, 1800);",
  ), [3, 5, 8]);
});

test("時計とフレームの予約は、別名・取り出し・文字列のスクリプトでも止める", () => {
  for (const row of [
    ...Object.values(globalFunctionForms("requestAnimationFrame", { args: "sample" })),
    ...Object.values(memberForms("performance", "now", { args: "" })),
    'await page.evaluate("new Promise((resolve) => requestAnimationFrame(resolve))");',
    "await page.evaluate(`requestAnimationFrame(${sample})`);",
    "await page.evaluate(`${setup}; ${name} = performance.now(); ${rest}`);",
    "const at = window.performance.now();",
    "const { performance: clock } = window;",
    "const clock = window.performance;",
    "read(performance);",
  ]) assert.deepEqual(flagged(row), [1], row);
});

test("決めた長さの待ちは、定数・計算・引数・取り込んだ値を経ても止める", () => {
  for (const rows of [
    ...Object.values(memberForms("page", "waitForTimeout", { args: "300", global: false })).map((form) => [form]),
    ["await tab.waitForTimeout(Math.max(100, 2 * 150));", "const WAIT = 300;"],
    ["await page.waitForTimeout(WAIT.short);", "const WAIT = { short: 300 };"],
    ["await page.waitForTimeout(wait);", "let wait = 300;", "wait += 100;"],
    ["await page.waitForTimeout(waitOf());", "const waitOf = () => 300;"],
    ["await page.waitForTimeout(SLOW_MS);", 'import { SLOW_MS } from "./support/motion.mjs";'],
    ["await page.waitForTimeout(motion.SLOW_MS);", 'import * as motion from "./support/motion.mjs";'],
    ["async function hold(page, holdMs) { await page.waitForTimeout(holdMs); }", "await hold(page, 350);"],
    ["const hold = async (page, holdMs) => { await page.waitForTimeout(holdMs); };", "await hold(page, 350);"],
    ["async function hold(page, holdMs = 350) { await page.waitForTimeout(holdMs); }"],
    ["async function hold({ page, holdMs }) { await page.waitForTimeout(holdMs); }", "await hold({ page, holdMs: 350 });"],
    ["for (const wait of [100, 300]) await page.waitForTimeout(wait);"],
    ['await page.evaluate("page.waitForTimeout(300)");'],
  ]) assert.deepEqual(flagged(...rows), [1], rows.join(" / "));
});

test("Promise を決めた時間の後に解決して眠る形も止める", () => {
  for (const rows of [
    ["await new Promise((resolve) => setTimeout(resolve, 300));"],
    ["await new Promise((resolve) => window.setTimeout(() => resolve(), 300));"],
    ["await new Promise((resolve) => { setTimeout(resolve, WAIT); });", "const WAIT = 300;"],
    ["await sleep(300);", 'import { setTimeout as sleep } from "node:timers/promises";'],
    ["await timers.setTimeout(300);", 'import timers from "node:timers/promises";'],
  ]) assert.deepEqual(flagged(...rows), [1], rows.join(" / "));
});

test("画面から読んだ待ち時間・残り時間・上限・状態を待つ形は止めない", () => {
  for (const rows of [
    ["const signInWait = await waitSeconds(alert);", "await page.waitForTimeout(signInWait * 1_000);"],
    ["await page.waitForTimeout(Math.max(0, INTERVAL_MS - (Date.now() - sentAt)));", "const INTERVAL_MS = 60_000;"],
    ["let wait = 0;", "wait = await waitSeconds(alert);", "await page.waitForTimeout(wait);"],
    ["async function rest(page, ms) { await page.waitForTimeout(ms); }", "await rest(page, await waitSeconds(alert));"],
    ["async function rest(page, ms) { if (ms > 0) await rest(page, ms); await page.waitForTimeout(ms); }"],
    ["async function rest({ page, ms }) { await page.waitForTimeout(ms); }", "const options = await read(); await rest(options);"],
    ["await page.waitForFunction(() => window.ready, null, { timeout: 2_000 });"],
    ["await locator.waitFor({ timeout: 900 });"],
    ["const startedAt = Date.now();", "expect(Date.now() - startedAt < 900, \"遅い\");"],
    ['const entries = performance.getEntriesByType("resource");'],
    ["const origin = window.performance.timeOrigin;"],
    ["const report = { performance: score };"],
    ["setTimeout(() => { throw new TypeError(text); }, 0);"],
    ["const deadline = new Promise((_, reject) => { setTimeout(() => reject(new Error(message)), 10_000); });"],
    ["await new Promise((resolve) => setTimeout(resolve, remaining));", "const remaining = await read();"],
    ["await new Promise((resolve) => { page.once(\"load\", resolve); });"],
    ["await new Promise(run);"],
  ]) assert.deepEqual(flagged(...rows), [], rows.join(" / "));
});

test("見逃すと分かっている書き方：ほかのファイルから渡した長さ、Date.now で数えたループ、組み立てた名前", () => {
  for (const rows of [
    ["export async function hold(page, holdMs) { await page.waitForTimeout(holdMs); }"],
    ["const startedAt = Date.now();", "while (Date.now() - startedAt < 300) await look();"],
    ['await page["waitFor" + "Timeout"](300);'],
    ["await page.clock.runFor(300);"],
  ]) assert.deepEqual(flagged(...rows), [], rows.join(" / "));
});
