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

test("引き算・割り算・逆向き・??・条件式・添字・分割代入・配列・for-of・補助関数の引数・timeStamp を経ても止める", () => {
  for (const [rows, expression] of [
    [["const a = await open(page, \"A\");", "const b = await open(page, \"B\");", "expect(Math.abs(a - b) < 50, \"差\");"], "a - b"],
    [["const a = await open(page, \"A\");", "const b = await open(page, \"B\");", "expect(a / b < 1.5, \"比\");"], "a / b"],
    [["const a = await open(page, \"A\");", "const b = await open(page, \"B\");", "if (b * 2 < a) throw new Error(\"遅い\");"], "b * 2 < a"],
    [["const a = (await open(page, \"A\")) ?? 0;", "const b = ready ? await open(page, \"B\") : 0;", "expect(a >= b, \"遅い\");"], "a >= b"],
    [["const spent = {};", "spent[\"moving\"] = await open(page, \"A\");", "spent.still = await open(page, \"B\");", "expect(spent.moving < spent[\"still\"], \"遅い\");"], "spent.moving < spent[\"still\"]"],
    [["const [a, b] = [await open(page, \"A\"), await open(page, \"B\")];", "expect(a < b, \"遅い\");"], "a < b"],
    [["const { moving: a, still: b } = { moving: await open(page, \"A\"), still: await open(page, \"B\") };", "expect(a < b, \"遅い\");"], "a < b"],
    [["const runs = [await open(page, \"A\"), await open(page, \"B\")];", "expect(runs[0] < runs[1], \"遅い\");"], "runs[0] < runs[1]"],
    [["const runs = [await open(page, \"A\")];", "const other = await open(page, \"B\");", "for (const run of runs) expect(run < other, \"遅い\");"], "run < other"],
    [["const close = (left, right) => left - right < 50;", "expect(close(await open(page, \"A\"), await open(page, \"B\")), \"差\");"], "left - right"],
    [["let first = null;", "let last = null;", "button.addEventListener(\"click\", (event) => { first ??= event.timeStamp; last = event.timeStamp; });", "const gap = last - first;", "expect(gap < await open(page, \"A\"), \"遅い\");"], "gap < await open(page, \"A\")"],
    [["const start = globalThis.performance.now();", "const spent = window.performance.now() - start;", "expect(spent < await open(page, \"A\"), \"遅い\");"], "spent < await open(page, \"A\")"],
  ]) assert.deepEqual(flagged(...rows), [expression], rows.join("\n"));
});

test("決めた上限・下限との比較、締め切りまでの残り、時刻どうしの前後、時間でない値の比較は止めない", () => {
  assert.deepEqual(flagged(
    "const spent = await open(page, \"A\");",
    "expect(spent < LIMIT_MS && spent >= HOLD_MS - SLACK_MS, `上限を超えた: ${spent}ms`);",
    "const deadline = Date.now() + 10_000;",
    "while (Date.now() < deadline) await page.waitForTimeout(Math.max(0, deadline - Date.now()));",
    "const sentAt = Date.now();",
    "const seenAt = Date.now();",
    "expect(sentAt <= seenAt, \"順番\");",
    "const runs = [await open(page, \"A\")];",
    "const others = [await open(page, \"B\")];",
    "expect(runs.length <= others.length, \"件数\");",
    "const first = { spent, top: 1 };",
    "const second = { spent, top: 2 };",
    "expect(first.top < second.top, \"位置\");",
  ), []);
});
