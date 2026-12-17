import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { exitCodeOf, explain, isFailing, judge, judgeShardTotal, parseSummary, raise, run } from "../scripts/test-floor.mjs";

const fixtures = fileURLToPath(new URL("./fixtures/test-floor/", import.meta.url));
const repositoryFloor = JSON.parse(readFileSync(new URL("../test-floor.json", import.meta.url), "utf8"));

const SPEC_SUMMARY = ["✔ 足し算 (0.4ms)", "ℹ tests 3", "ℹ suites 0", "ℹ pass 2", "ℹ fail 0", "ℹ cancelled 0", "ℹ skipped 1", "ℹ todo 0", "ℹ duration_ms 12.5"].join("\n");

function floorFile(floor) {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "test-floor-")), "test-floor.json");
  writeFileSync(file, `${JSON.stringify(floor)}\n`);
  return file;
}

function discard() {
  return new Writable({ write: (_chunk, _encoding, done) => done() });
}

function outputFile() {
  return path.join(mkdtempSync(path.join(tmpdir(), "test-floor-output-")), "github-output");
}

function shardRecord(shard, pass, extra = {}) {
  return JSON.stringify({ shard, summary: { tests: pass, pass, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...extra } });
}

async function runShardFixture(fixture, floor, shard, outputPath) {
  const lines = [];
  const code = await run(["demo", "--shard", shard, "--", process.execPath, "--test", path.join(fixtures, fixture)], { log: (line) => lines.push(line), floorPath: floorFile(floor), echo: discard(), outputPath });
  return { code, output: lines.join("\n") };
}

async function runFixture(fixture, floor) {
  const floorPath = floorFile(floor);
  const lines = [];
  const code = await run(["demo", "--", process.execPath, "--test", path.join(fixtures, fixture)], { log: (line) => lines.push(line), floorPath, echo: discard() });
  return { code, output: lines.join("\n"), floorPath };
}

test("node --test の spec と TAP の集計行から件数を読み、最後の集計を使う", () => {
  assert.deepEqual(parseSummary(SPEC_SUMMARY), { tests: 3, pass: 2, fail: 0, cancelled: 0, skipped: 1, todo: 0 });
  const tap = ["# tests 1", "# pass 1", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0", "# tests 16", "# suites 0", "# pass 16", "# fail 0", "# cancelled 0", "# skipped 0", "# todo 0"].join("\n");
  assert.equal(parseSummary(tap).pass, 16);
  assert.equal(parseSummary(`\u001b[34mℹ tests 1\u001b[39m\nℹ pass 1\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0`).pass, 1);
});

test("集計行が欠けた出力は読めないものとして扱う", () => {
  assert.equal(parseSummary("ok 1 - 足し算\n"), null);
  assert.equal(parseSummary("ℹ tests 2\nℹ pass 2\n"), null);
  assert.equal(judge("demo", null, { demo: 1 }).verdict, "unreadable");
});

test("成功の件数が下限と等しいときだけ通し、上回っても下回っても skip と todo があっても失敗にする", () => {
  const summary = { tests: 3, pass: 3, fail: 0, cancelled: 0, skipped: 0, todo: 0 };
  assert.equal(judge("demo", summary, { demo: 3 }).verdict, "equal");
  assert.equal(judge("demo", summary, { demo: 2 }).verdict, "above");
  assert.equal(judge("demo", summary, { demo: 4 }).verdict, "below");
  assert.equal(judge("demo", { ...summary, todo: 1 }, { demo: 3 }).verdict, "weakened");
  assert.equal(judge("other", summary, { demo: 3 }).verdict, "no-floor");
  assert.equal(isFailing(judge("demo", summary, { demo: 3 })), false);
  for (const limit of [2, 4]) assert.equal(isFailing(judge("demo", summary, { demo: limit })), true, `下限 ${limit}`);
});

test("--raise は下限を上げるだけで、同じ値や低い値には変えない", () => {
  assert.deepEqual(raise({ demo: 3, other: 1 }, "demo", 5).floor, { demo: 5, other: 1 });
  assert.match(raise({ demo: 3 }, "demo", 3).refused, /上げるだけ/u);
  assert.match(raise({ demo: 3 }, "demo", 2).refused, /上げるだけ/u);
  assert.match(raise({ demo: 3 }, "demo", Number.NaN).refused, /整数でない/u);
  assert.match(raise({ demo: 3 }, "demo", 0).refused, /1 以上の整数でない/u);
  assert.match(raise({ demo: 3 }, "", 5).refused, /suite 名/u);
});

test("テストを1件消すと、テストが全部通っても下限の検査で失敗する", async () => {
  const before = await runFixture("two-passing.fixture.mjs", { demo: 2 });
  assert.equal(before.code, 0, before.output);
  assert.match(before.output, /成功 2 件（下限 2 件）/u);
  const after = await runFixture("one-removed.fixture.mjs", { demo: 2 });
  assert.equal(after.code, 1);
  assert.match(after.output, /成功 1 件が下限 2 件を下回った/u);
});

test("テストを足して下限を上回ると、--raise の実行と test-floor.json のコミットを求めて失敗し、上げると通る", async () => {
  const { code, output, floorPath } = await runFixture("two-passing.fixture.mjs", { demo: 1 });
  assert.equal(code, 1);
  assert.equal(output, "✖ test-floor: demo の成功 2 件が下限 1 件を上回った。node scripts/test-floor.mjs --raise demo 2 を流して test-floor.json をコミットしてください。足したテストを次の PR で消しても気づけるように、PR ごとに下限を上げる。");
  const lines = [];
  assert.equal(await run(["--raise", "demo", "2"], { log: (line) => lines.push(line), floorPath }), 0);
  assert.deepEqual(JSON.parse(readFileSync(floorPath, "utf8")), { demo: 2 });
  const raised = await run(["demo", "--", process.execPath, "--test", path.join(fixtures, "two-passing.fixture.mjs")], { log: (line) => lines.push(line), floorPath, echo: discard() });
  assert.equal(raised, 0, lines.join("\n"));
  assert.match(lines.at(-1), /^test-floor: demo の成功 2 件（下限 2 件）。$/u);
});

test("skip したテストは、残りの成功が下限を満たしても失敗にする", async () => {
  const { code, output } = await runFixture("one-skipped.fixture.mjs", { demo: 2 });
  assert.equal(code, 1);
  assert.match(output, /skip 1 件・todo 0 件が実行されなかった/u);
});

test("テストが落ちたときはその終了コードを返し、下限の判定はしない", async () => {
  const { code, output } = await runFixture("failing.fixture.mjs", { demo: 1 });
  assert.equal(code, 1);
  assert.equal(output, "");
});

test("下限のない suite はテストを走らせる前に止まる", async () => {
  const { code, output } = await runFixture("two-passing.fixture.mjs", { other: 2 });
  assert.equal(code, 1);
  assert.match(output, /demo の下限が test-floor.json にない/u);
});

test("集計行の文字がパイプの読み取りの境目をまたいでも件数を読む", async () => {
  const summary = ["ℹ tests 2", "ℹ pass 2", "ℹ fail 0", "ℹ cancelled 0", "ℹ skipped 0", "ℹ todo 0"].join("\n");
  const script = `process.stdout.write("a".repeat(65534) + "\\n" + ${JSON.stringify(summary)} + "\\n");`;
  const lines = [];
  const code = await run(["demo", "--", process.execPath, "-e", script], { log: (line) => lines.push(line), floorPath: floorFile({ demo: 2 }), echo: discard() });
  assert.equal(code, 0, lines.join("\n"));
  assert.match(lines.join("\n"), /成功 2 件（下限 2 件）/u);
});

test("失敗の判定だけに ✖ を付け、シグナルで終わった子は 128 + シグナル番号を返す", () => {
  assert.match(explain({ verdict: "below", suite: "demo", limit: 2, summary: { pass: 1 } }), /^✖ test-floor: /u);
  assert.match(explain({ verdict: "above", suite: "demo", limit: 1, summary: { pass: 2 } }), /^✖ test-floor: /u);
  assert.match(explain({ verdict: "equal", suite: "demo", limit: 2, summary: { pass: 2 } }), /^test-floor: /u);
  assert.equal(exitCodeOf(3, null), 3);
  assert.equal(exitCodeOf(null, "SIGTERM"), 143);
  assert.equal(exitCodeOf(null, "SIGINT"), 130);
});

test("--raise は下限のファイルを上げた値で書き換え、使い方を誤ると止まる", async () => {
  const floorPath = floorFile({ demo: 2 });
  const lines = [];
  assert.equal(await run(["--raise", "demo", "4"], { log: (line) => lines.push(line), floorPath }), 0);
  assert.deepEqual(JSON.parse(readFileSync(floorPath, "utf8")), { demo: 4 });
  assert.equal(await run(["--raise", "demo", "3"], { log: (line) => lines.push(line), floorPath }), 1);
  assert.equal(await run(["demo", "node", "--test"], { log: (line) => lines.push(line), floorPath }), 2);
});

test("リポジトリの下限は root・api・db の3つで、どれも正の整数", () => {
  assert.deepEqual(Object.keys(repositoryFloor).toSorted(), ["api", "db", "root"]);
  for (const [suite, limit] of Object.entries(repositoryFloor)) assert.ok(Number.isInteger(limit) && limit > 0, suite);
});

test("--shard は shard の件数を GITHUB_OUTPUT に suite_shard_番号 の名前で書き、下限とは比べない", async () => {
  const outputPath = outputFile();
  writeFileSync(outputPath, "earlier=1\n");
  const { code, output } = await runShardFixture("two-passing.fixture.mjs", { demo: 100 }, "2/3", outputPath);
  assert.equal(code, 0, output);
  assert.match(output, /demo の shard 2\/3 で成功 2 件。3 つの shard の合計は CI result で下限 100 件と比べる/u);
  const [earlier, written] = readFileSync(outputPath, "utf8").trimEnd().split("\n");
  assert.equal(earlier, "earlier=1");
  const [name, value] = [written.slice(0, written.indexOf("=")), written.slice(written.indexOf("=") + 1)];
  assert.equal(name, "demo_shard_2");
  assert.deepEqual(JSON.parse(value), { shard: "2/3", summary: { tests: 2, pass: 2, fail: 0, cancelled: 0, skipped: 0, todo: 0 } });
});

test("--shard でも skip は失敗にし、件数を書かない", async () => {
  const outputPath = outputFile();
  writeFileSync(outputPath, "");
  const { code, output } = await runShardFixture("one-skipped.fixture.mjs", { demo: 1 }, "1/3", outputPath);
  assert.equal(code, 1);
  assert.match(output, /skip 1 件・todo 0 件が実行されなかった/u);
  assert.equal(readFileSync(outputPath, "utf8"), "");
});

test("--shard は書き先がないとき、shard や suite の指定が正しくないときに失敗する", async () => {
  const missing = await runShardFixture("two-passing.fixture.mjs", { demo: 1 }, "1/3", undefined);
  assert.equal(missing.code, 1);
  assert.match(missing.output, /GITHUB_OUTPUT/u);
  for (const shard of ["0/3", "4/3", "1", "a/3", "1/0"]) {
    const invalid = await runShardFixture("two-passing.fixture.mjs", { demo: 1 }, shard, outputFile());
    assert.equal(invalid.code, 2, shard);
  }
  const lines = [];
  assert.equal(await run(["Demo=x", "--shard", "1/3", "--", process.execPath, "--version"], { log: (line) => lines.push(line), floorPath: floorFile({ "Demo=x": 1 }), echo: discard(), outputPath: outputFile() }), 2);
});

test("shard の合計を下限と比べ、上回っても下回っても失敗にする", () => {
  const outputs = { demo_shard_1: shardRecord("1/3", 3), demo_shard_2: shardRecord("2/3", 4), demo_shard_3: shardRecord("3/3", 5), other_shard_1: shardRecord("1/1", 99) };
  const equal = judgeShardTotal("demo", outputs, { demo: 12 });
  assert.equal(equal.verdict, "equal");
  assert.equal(isFailing(equal), false);
  const above = judgeShardTotal("demo", outputs, { demo: 10 });
  assert.equal(above.verdict, "above");
  assert.equal(isFailing(above), true);
  assert.match(explain(above), /^✖ test-floor: demo の成功 12 件が下限 10 件を上回った。node scripts\/test-floor\.mjs --raise demo 12 を流して/u);
  const below = judgeShardTotal("demo", outputs, { demo: 13 });
  assert.equal(below.verdict, "below");
  assert.match(explain(below), /成功 12 件が下限 13 件を下回った/u);
  assert.equal(judgeShardTotal("demo", { ...outputs, demo_shard_2: shardRecord("2/3", 4, { skipped: 1 }) }, { demo: 1 }).verdict, "weakened");
  assert.equal(judgeShardTotal("demo", outputs, {}).verdict, "no-floor");
  const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`demo_shard_${index + 1}`, shardRecord(`${index + 1}/12`, 1)]));
  assert.equal(judgeShardTotal("demo", twelve, { demo: 12 }).verdict, "equal");
});

test("shard が欠けた・重なった・読めないときは合計せずに失敗にする", () => {
  const complete = { demo_shard_1: shardRecord("1/3", 3), demo_shard_2: shardRecord("2/3", 4), demo_shard_3: shardRecord("3/3", 5) };
  const missing = judgeShardTotal("demo", { ...complete, demo_shard_3: "" }, { demo: 1 });
  assert.equal(missing.verdict, "shards-incomplete");
  assert.ok(isFailing(missing));
  assert.match(explain(missing), /^✖ test-floor: demo の shard の件数がそろわない（1\/3, 2\/3）/u);
  assert.equal(judgeShardTotal("demo", {}, { demo: 1 }).verdict, "shards-incomplete");
  assert.equal(judgeShardTotal("demo", { ...complete, demo_shard_3: shardRecord("3/4", 5) }, { demo: 1 }).verdict, "shards-incomplete");
  for (const broken of ["{", "null", JSON.stringify({ shard: "3/3" }), JSON.stringify({ shard: "3/3", summary: { pass: 5 } }), shardRecord("2/3", 5), shardRecord("3/3", 5, { fail: -1 })]) {
    const result = judgeShardTotal("demo", { ...complete, demo_shard_3: broken }, { demo: 1 });
    assert.equal(result.verdict, "shard-unreadable", broken);
    assert.ok(isFailing(result));
    assert.match(explain(result), /^✖ test-floor: demo の shard の件数を job output（demo_shard_3）から読めなかった/u);
  }
});
