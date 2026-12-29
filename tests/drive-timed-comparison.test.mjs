import assert from "node:assert/strict";
import test from "node:test";

import { checkScenarios } from "../scripts/drive-scenario-check.mjs";
import { describeTimedComparison, timedComparisonCheck, timedComparisons } from "../scripts/drive-timed-comparison.mjs";

const lines = (...rows) => rows.join("\n");
const measured = lines(
  "async function open(page, name) {",
  "  const started = Date.now();",
  "  await page.getByRole(\"link\", { name }).click();",
  "  return Date.now() - started;",
  "}",
);
const flagged = (...rows) => timedComparisons(lines(measured, ...rows)).map(({ expression }) => expression);

test("drive シナリオは、測った経過時間どうしを比べない", async () => {
  const { files, problems } = await checkScenarios(timedComparisonCheck);
  assert.ok(files > 0, "シナリオが1件も見つからない");
  assert.deepEqual(problems, []);
});

test("1回ずつ測った時間を余裕つきで比べる書き方を、行番号・理由・代わりの確かめ方つきで止める", () => {
  const found = timedComparisons(lines(
    "const enter = performance.now();",
    "await page.keyboard.type(\"あ\");",
    "const moving = performance.now() - enter;",
    "const again = performance.now();",
    "await page.keyboard.type(\"い\");",
    "const still = performance.now() - again;",
    "expect(moving <= still + 50, \"遅れた\");",
  ));
  assert.deepEqual(found, [{ line: 7, expression: "moving <= still + 50" }]);
  const message = describeTimedComparison("scenarios/bad.mjs", found[0]);
  assert.match(message, /^scenarios\/bad\.mjs:7 が、測った経過時間どうしを比べている（moving <= still \+ 50）/u);
  assert.match(message, /回数を増やして最短や中央値で比べても同じ/u);
  assert.match(message, /whileMotionHeld/u);
});

test("ページの中で測り、くり返しの最短どうしを比べる書き方（HIRANO-913 で落ちた形）を止める", () => {
  const found = timedComparisons(lines(
    "async function typeOnce(page) {",
    "  await page.evaluate(() => {",
    "    const times = { enter: null, ready: null };",
    "    window.__typing = times;",
    "    new MutationObserver(() => { times.ready = performance.now(); }).observe(document.body, {});",
    "    document.addEventListener(\"keydown\", () => { times.enter = performance.now(); });",
    "  });",
    "  const times = await page.evaluate(() => window.__typing);",
    "  return { value: \"あした\", elapsed: times.ready - times.enter };",
    "}",
    "export default async function scenario({ page, expect }) {",
    "  const animated = [];",
    "  const still = [];",
    "  for (let round = 0; round < 5; round += 1) {",
    "    animated.push(await typeOnce(page));",
    "    still.push(await typeOnce(page));",
    "  }",
    "  const fastest = (runs) => Math.min(...runs.map((typed) => typed.elapsed));",
    "  const withMotion = fastest(animated);",
    "  const withoutMotion = fastest(still);",
    "  expect(withMotion <= withoutMotion + 50, \"遅れた\");",
    "}",
  ));
  assert.deepEqual(found, [{ line: 21, expression: "withMotion <= withoutMotion + 50" }]);
});

const TWO = ["const a = await open(page, \"A\");", "const b = await open(page, \"B\");"];
const MANY = ["const a = [];", "const b = [];", "for (const name of [\"A\", \"B\"]) { a.push(await open(page, name)); b.unshift(await open(page, name)); }"];

test("同じ意味の別の書き方でも止める", () => {
  for (const [rows, expression] of [
    [[...TWO, "expect(Math.abs(a - b) < 50, \"差\");"], "a - b"],
    [[...TWO, "expect(a / b < 1.5, \"比\");"], "a / b"],
    [[...TWO, "let gap = a;", "gap -= b;", "expect(gap < 50, \"差\");"], "gap -= b"],
    [[...TWO, "if (b * 2 < a) throw new Error(\"遅い\");"], "b * 2 < a"],
    [["const a = (await open(page, \"A\")) ?? 0;", "const b = ready ? await open(page, \"B\") : 0;", "expect(a >= b, \"遅い\");"], "a >= b"],
    [["const spent = {};", "spent[\"moving\"] = await open(page, \"A\");", "spent.still = await open(page, \"B\");", "expect(spent.moving < spent[\"still\"], \"遅い\");"], "spent.moving < spent[\"still\"]"],
    [["const spent = {};", "for (const mode of MODES) spent[mode] = await open(page, mode);", "expect(spent.moving < spent.still, \"遅い\");"], "spent.moving < spent.still"],
    [["const [a, b] = [await open(page, \"A\"), await open(page, \"B\")];", "expect(a < b, \"遅い\");"], "a < b"],
    [["const { moving: a, still: b } = { moving: await open(page, \"A\"), still: await open(page, \"B\") };", "expect(a < b, \"遅い\");"], "a < b"],
    [["const runs = [await open(page, \"A\"), await open(page, \"B\")];", "expect(runs[0] < runs[1], \"遅い\");"], "runs[0] < runs[1]"],
    [[...MANY, "expect(Math.min(...a) < Math.min(...b), \"遅い\");"], "Math.min(...a) < Math.min(...b)"],
    [[...MANY, "expect(a.every((ms, index) => ms < b[index]), \"遅い\");"], "ms < b[index]"],
    [[...MANY, "expect(a.toSorted((x, y) => x - y)[0] < b.toSorted((x, y) => x - y)[0], \"遅い\");"], "a.toSorted((x, y) => x - y)[0] < b.toSorted((x, y) => x - y)[0]"],
    [[...MANY, "const min = (runs) => Math.min(...runs);", "expect(min(a) < min(b), \"遅い\");"], "min(a) < min(b)"],
    [[...MANY, "const least = (runs) => runs.reduce((best, run) => (run < best ? run : best));", "expect(least(a) < least(b), \"遅い\");"], "least(a) < least(b)"],
    [["const spent = { \"moving\": await open(page, \"A\"), still: await open(page, \"B\") };", "expect(spent.moving < spent.still, \"遅い\");"], "spent.moving < spent.still"],
    [["const clock = { start: Date.now(), spent() { return Date.now() - this.start; } };", "expect(clock.spent() < await open(page, \"A\"), \"遅い\");"], "clock.spent() < await open(page, \"A\")"],
    [[...MANY, "for (const run of a) expect(run < b[0], \"遅い\");"], "run < b[0]"],
    [["const close = (left, right) => left - right < 50;", "expect(close(await open(page, \"A\"), await open(page, \"B\")), \"差\");"], "left - right"],
    [["const watch = () => { const start = Date.now(); return { elapsed: () => Date.now() - start }; };", "const first = watch();", "const second = watch();", "expect(first.elapsed() < second.elapsed(), \"遅い\");"], "first.elapsed() < second.elapsed()"],
    [["const start = new Date();", "const spent = new Date() - start;", "expect(spent < await open(page, \"A\"), \"遅い\");"], "spent < await open(page, \"A\")"],
    [["const start = globalThis.performance.now();", "const spent = window.performance.now() - start;", "expect(spent < await open(page, \"A\"), \"遅い\");"], "spent < await open(page, \"A\")"],
    [["let first = null;", "let last = null;", "button.addEventListener(\"click\", (event) => { first ??= event.timeStamp; last = event.timeStamp; });", "const gap = last - first;", "expect(gap < await open(page, \"A\"), \"遅い\");"], "gap < await open(page, \"A\")"],
  ]) assert.deepEqual(flagged(...rows), [expression], rows.join("\n"));
});

test("決めた上限との比較、締め切りまでの残り、時刻どうしの前後、時間でない値の比較は止めない", () => {
  for (const rows of [
    ["const spent = await open(page, \"A\");", "expect(spent < LIMIT_MS && spent >= HOLD_MS - SLACK_MS, `上限を超えた: ${spent}ms`);"],
    [...TWO, "for (const [label, spent, limit] of [[\"A\", a, LOAD_MS], [\"B\", b, SAVE_MS]]) expect(spent <= limit, label);"],
    [...TWO, "expect([[a, LOAD_MS], [b, SAVE_MS]].every(([spent, limit]) => spent < limit), \"上限\");"],
    [...TWO, "const limit = a > 1_000 ? SLOW_LIMIT_MS : LIMIT_MS;", "expect(b < limit, \"遅い\");"],
    [...MANY, "const best = a.reduce((least, run) => (run < least ? run : least));", "expect(best < LIMIT_MS, \"遅い\");"],
    ["export default async function ({ page }) { rows.map(); rows.filter(); }"],
    [...TWO, "expect(LIMIT_MS - a - b > 0 && a < LIMIT_MS - b, \"合計\");"],
    ["const deadline = Date.now() + 10_000;", "while (Date.now() < deadline) await page.waitForTimeout(Math.max(0, deadline - Date.now()));"],
    ["const sentAt = Date.now();", "const seenAt = Date.now();", "expect(sentAt <= seenAt, \"順番\");"],
    [...MANY, "expect(a.length <= b.length && a.indexOf(0) < b.findIndex((ms) => ms === 0), \"件数\");"],
    ["const a = [];", "const b = [];", "for (const index of ROUNDS) { a[index] = await open(page, \"A\"); b[index] = await open(page, \"B\"); }", "expect(a.length <= b.length, \"件数\");"],
    [...TWO, "const label = `${a}ms`;", "const other = `${b}ms`;", "expect(label < other, \"文字の順\");"],
    [...MANY, "const count = (runs) => runs.length;", "expect(count(a) <= count(b), \"件数\");"],
    [...TWO, "const middle = [a, b].toSorted((a, b) => a - b)[1];", "expect(middle < LIMIT_MS, \"遅い\");"],
    ["const [first, spent] = await Promise.all([page.locator(\"a\").boundingBox(), open(page, \"A\")]);", "const [second] = await Promise.all([page.locator(\"b\").boundingBox(), open(page, \"B\")]);", "expect(first.y < second.y, `${spent}`);"],
    ["const spent = await open(page, \"A\");", "const first = { spent, top: 1 };", "const second = { spent, top: 2 };", "expect(first.top < second.top, \"位置\");"],
  ]) assert.deepEqual(flagged(...rows), [], rows.join("\n"));
});

test("名前で追うので、別のファイルの補助関数・Map の set・Object.values・別名で受けた時計・描画の時刻・Performance の計測・既定値の引数・残り時間どうしは見逃す", () => {
  for (const rows of [
    ["import { timeToOpen } from \"./support/timing.mjs\";", "expect(await timeToOpen(\"A\") < await timeToOpen(\"B\"), \"遅い\");"],
    [...TWO, "const spent = new Map();", "spent.set(\"a\", a);", "spent.set(\"b\", b);", "expect(spent.get(\"a\") < spent.get(\"b\"), \"遅い\");"],
    ["const spent = { x: await open(page, \"A\"), y: await open(page, \"B\") };", "const [first, second] = Object.values(spent);", "expect(first < second, \"遅い\");"],
    ["const { now } = Date;", "const start = now();", "const spent = now() - start;", "expect(spent < await open(page, \"A\"), \"遅い\");"],
    ["let start = 0;", "let spent = 0;", "requestAnimationFrame((frame) => { spent = frame - start; });", "expect(spent < await open(page, \"A\"), \"遅い\");"],
    ["expect(performance.measure(\"a\").duration < performance.measure(\"b\").duration, \"遅い\");"],
    ["const since = (start = Date.now()) => Date.now() - start;", "expect(since() < since(), \"遅い\");"],
    [...TWO, "expect(LIMIT_MS - a < LIMIT_MS - b, \"遅い\");"],
  ]) assert.deepEqual(flagged(...rows), [], rows.join("\n"));
});

test("名前で追うので、時間と同じ名前の別の値の比較と、時間の中から最短を選ぶ繰り返しは誤って止める", () => {
  assert.deepEqual(flagged("const first = await open(page, \"A\");", "const box = { first: 1 };", "const other = { first: 2 };", "expect(box.first < other.first, \"位置\");"), ["box.first < other.first"]);
  assert.deepEqual(flagged(...MANY, "let best = a[0];", "for (const run of a) if (run < best) best = run;"), ["run < best"]);
});
