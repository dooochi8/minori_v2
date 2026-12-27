import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Writable } from "node:stream";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { compareWithBaseline, exitCodeOf, explain, isFailing, judgeRun, parseDecreases, parseSummary, run, totalOf } from "../scripts/test-floor.mjs";

const fixtures = fileURLToPath(new URL("./fixtures/test-floor/", import.meta.url));

const SPEC_SUMMARY = ["✔ 足し算 (0.4ms)", "ℹ tests 3", "ℹ suites 0", "ℹ pass 2", "ℹ fail 0", "ℹ cancelled 0", "ℹ skipped 1", "ℹ todo 0", "ℹ duration_ms 12.5"].join("\n");
const baseline = { state: "found", runId: 42, counts: { root: 10, api: 20, db: 3 } };

function discard() {
  return new Writable({ write: (_chunk, _encoding, done) => done() });
}

function outputFile(initial = "") {
  const file = path.join(mkdtempSync(path.join(tmpdir(), "test-floor-output-")), "github-output");
  writeFileSync(file, initial);
  return file;
}

function summaryOf(pass, extra = {}) {
  return { tests: pass, pass, fail: 0, cancelled: 0, skipped: 0, todo: 0, ...extra };
}

function shardRecord(shard, pass, extra = {}) {
  return JSON.stringify({ shard, summary: summaryOf(pass, extra) });
}

async function runFixture(fixture, { shard, outputPath } = {}) {
  const lines = [];
  const options = shard === undefined ? [] : ["--shard", shard];
  const code = await run(["demo", ...options, "--", process.execPath, "--test", path.join(fixtures, fixture)], { log: (line) => lines.push(line), echo: discard(), outputPath });
  return { code, output: lines.join("\n") };
}

function writtenRecords(outputPath) {
  return readFileSync(outputPath, "utf8").trimEnd().split("\n").filter(Boolean).map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]);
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
  assert.equal(judgeRun("demo", null).verdict, "unreadable");
});

test("1回の実行は skip・todo と読めない出力だけを失敗にし、件数の比較は CI result に任せる", () => {
  assert.equal(judgeRun("demo", summaryOf(3)).verdict, "counted");
  assert.equal(isFailing(judgeRun("demo", summaryOf(3))), false);
  assert.match(explain(judgeRun("demo", summaryOf(3))), /^test-floor: demo の成功 3 件。下限との比較は CI の CI result が、取り込み元の main で最後に通った CI の件数と行う。$/u);
  assert.equal(judgeRun("demo", summaryOf(3, { todo: 1 })).verdict, "weakened");
  assert.equal(judgeRun("demo", summaryOf(3, { skipped: 1 }), { spec: "2/3", index: 2, total: 3 }).verdict, "weakened");
  assert.equal(judgeRun("demo", summaryOf(3), { spec: "2/3", index: 2, total: 3 }).verdict, "recorded");
});

test("main で最後に通った CI の件数を下回ると失敗し、同じか上回れば通る", () => {
  assert.equal(compareWithBaseline("root", summaryOf(10), baseline).verdict, "kept");
  assert.equal(compareWithBaseline("root", summaryOf(15), baseline).verdict, "kept");
  const below = compareWithBaseline("root", summaryOf(9), baseline);
  assert.equal(below.verdict, "below");
  assert.ok(isFailing(below));
  assert.match(explain(below), /^✖ test-floor: root の成功 9 件が、下限にする CI（run 42）の 10 件を下回った。テストを消して通さない。.*Test-Count-Decrease: root <減らす件数> <理由>/u);
  assert.equal(isFailing(compareWithBaseline("root", summaryOf(15), baseline)), false);
});

test("Test-Count-Decrease で宣言した範囲の減少は、人間のラベルがあるときだけ通り、範囲を超えると失敗する", () => {
  const decreased = compareWithBaseline("root", summaryOf(8), baseline, 2, true);
  assert.equal(decreased.verdict, "decreased");
  assert.equal(isFailing(decreased), false);
  assert.match(explain(decreased), /宣言した 2 件の範囲で、ラベル test-count-decrease の承認つきで減った/u);
  const unapproved = compareWithBaseline("root", summaryOf(8), baseline, 2);
  assert.equal(unapproved.verdict, "decrease-unapproved");
  assert.ok(isFailing(unapproved));
  assert.match(explain(unapproved), /^✖ test-floor: .*PR にラベル test-count-decrease がない。/u);
  const tooMany = compareWithBaseline("root", summaryOf(7), baseline, 2, true);
  assert.equal(tooMany.verdict, "below");
  assert.match(explain(tooMany), /10 件から宣言した 2 件を引いた 8 件を下回った/u);
  assert.equal(compareWithBaseline("root", summaryOf(10), baseline, 2).verdict, "kept", "宣言しても減らさなければラベルは要らない");
});

test("コミットの Test-Count-Decrease の行を suite ごとに足し、形の崩れた行を拾う", () => {
  const messages = [
    "refactor: 重複した試験をまとめる\n\nTest-Count-Decrease: root 2 同じ入力の試験が2つずつあった\nCo-Authored-By: someone",
    "fix: 機能を消す\n\nTest-Count-Decrease: root 1 機能ごと消した\nTest-Count-Decrease: api 3 API を消した",
    "chore: 宣言の形を誤る\n\nTest-Count-Decrease: root\nTest-Count-Decrease: root 0 理由\nTest-Count-Decrease: root -1 理由\nTest-Count-Decrease: root 2",
    "docs: Test-Count-Decrease: root 5 は本文の途中なので数えない",
  ];
  assert.deepEqual(parseDecreases(messages), {
    allowances: { root: 3, api: 3 },
    invalid: ["Test-Count-Decrease: root", "Test-Count-Decrease: root 0 理由", "Test-Count-Decrease: root -1 理由", "Test-Count-Decrease: root 2"],
  });
  assert.deepEqual(parseDecreases([]), { allowances: {}, invalid: [] });
});

test("CI の外で回すと件数を出すだけで、GITHUB_OUTPUT には何も書かない", async () => {
  const { code, output } = await runFixture("two-passing.fixture.mjs");
  assert.equal(code, 0, output);
  assert.match(output, /demo の成功 2 件。下限との比較は CI の CI result/u);
});

test("テストを1件消しても、1回の実行は件数だけでは落ちない（比べるのは CI result）", async () => {
  const { code, output } = await runFixture("one-removed.fixture.mjs");
  assert.equal(code, 0, output);
  assert.match(output, /demo の成功 1 件/u);
});

test("skip したテストは失敗にし、件数を書かない", async () => {
  const outputPath = outputFile();
  const { code, output } = await runFixture("one-skipped.fixture.mjs", { outputPath });
  assert.equal(code, 1);
  assert.match(output, /skip 1 件・todo 0 件が実行されなかった/u);
  assert.equal(readFileSync(outputPath, "utf8"), "");
});

test("テストが落ちたときはその終了コードを返し、件数の判定はしない", async () => {
  const { code, output } = await runFixture("failing.fixture.mjs");
  assert.equal(code, 1);
  assert.equal(output, "");
});

test("集計行の文字がパイプの読み取りの境目をまたいでも件数を読む", async () => {
  const summary = ["ℹ tests 2", "ℹ pass 2", "ℹ fail 0", "ℹ cancelled 0", "ℹ skipped 0", "ℹ todo 0"].join("\n");
  const script = `process.stdout.write("a".repeat(65534) + "\\n" + ${JSON.stringify(summary)} + "\\n");`;
  const lines = [];
  const code = await run(["demo", "--", process.execPath, "-e", script], { log: (line) => lines.push(line), echo: discard() });
  assert.equal(code, 0, lines.join("\n"));
  assert.match(lines.join("\n"), /demo の成功 2 件/u);
});

test("失敗の判定だけに ✖ を付け、シグナルで終わった子は 128 + シグナル番号を返す", () => {
  assert.match(explain({ verdict: "below", suite: "demo", limit: 2, allowance: 0, runId: 1, summary: { pass: 1 } }), /^✖ test-floor: /u);
  assert.match(explain({ verdict: "kept", suite: "demo", limit: 1, runId: 1, summary: { pass: 2 } }), /^test-floor: /u);
  assert.equal(exitCodeOf(3, null), 3);
  assert.equal(exitCodeOf(null, "SIGTERM"), 143);
  assert.equal(exitCodeOf(null, "SIGINT"), 130);
});

test("使い方を誤ると止まり、test-floor.json も --raise も使わない", async () => {
  const lines = [];
  assert.equal(await run(["demo", "node", "--test"], { log: (line) => lines.push(line) }), 2);
  assert.equal(await run(["--raise", "demo", "4"], { log: (line) => lines.push(line) }), 2);
  assert.doesNotMatch(lines.join("\n"), /--raise/u);
  assert.equal(existsSync(new URL("../test-floor.json", import.meta.url)), false, "下限は main の CI の記録から取り、ファイルに持たない");
});

test("CI では全件の実行も shard 1/1 として件数を GITHUB_OUTPUT に suite_shard_1 で書く", async () => {
  const outputPath = outputFile("earlier=1\n");
  const { code, output } = await runFixture("two-passing.fixture.mjs", { outputPath });
  assert.equal(code, 0, output);
  const [earlier, written] = writtenRecords(outputPath);
  assert.deepEqual(earlier, ["earlier", "1"]);
  assert.equal(written[0], "demo_shard_1");
  assert.deepEqual(JSON.parse(written[1]), { shard: "1/1", summary: summaryOf(2) });
  assert.equal(totalOf("demo", { demo_shard_1: written[1] }).summary.pass, 2);
});

test("--shard は shard の件数を GITHUB_OUTPUT に suite_shard_番号 の名前で書く", async () => {
  const outputPath = outputFile();
  const { code, output } = await runFixture("two-passing.fixture.mjs", { shard: "2/3", outputPath });
  assert.equal(code, 0, output);
  assert.match(output, /demo の shard 2\/3 で成功 2 件。CI result が合計を取り込み元の main で最後に通った CI の件数と比べる/u);
  const [[name, value]] = writtenRecords(outputPath);
  assert.equal(name, "demo_shard_2");
  assert.deepEqual(JSON.parse(value), { shard: "2/3", summary: summaryOf(2) });
});

test("--shard は書き先がないとき、shard や suite の指定が正しくないときに失敗する", async () => {
  const missing = await runFixture("two-passing.fixture.mjs", { shard: "1/3" });
  assert.equal(missing.code, 1);
  assert.match(missing.output, /GITHUB_OUTPUT/u);
  for (const shard of ["0/3", "4/3", "1", "a/3", "1/0"]) {
    const invalid = await runFixture("two-passing.fixture.mjs", { shard, outputPath: outputFile() });
    assert.equal(invalid.code, 2, shard);
  }
  const lines = [];
  assert.equal(await run(["Demo=x", "--shard", "1/3", "--", process.execPath, "--version"], { log: (line) => lines.push(line), echo: discard(), outputPath: outputFile() }), 2);
});

test("shard の合計を出し、skip・todo は合計でも失敗にする", () => {
  const outputs = { demo_shard_1: shardRecord("1/3", 3), demo_shard_2: shardRecord("2/3", 4), demo_shard_3: shardRecord("3/3", 5), other_shard_1: shardRecord("1/1", 99) };
  const total = totalOf("demo", outputs);
  assert.equal(total.verdict, "total");
  assert.deepEqual(total.summary, summaryOf(12));
  assert.equal(totalOf("demo", { ...outputs, demo_shard_2: shardRecord("2/3", 4, { skipped: 1 }) }).verdict, "weakened");
  const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`demo_shard_${index + 1}`, shardRecord(`${index + 1}/12`, 1)]));
  assert.equal(totalOf("demo", twelve).summary.pass, 12);
});

test("shard が欠けた・重なった・読めないときは合計せずに失敗にする", () => {
  const complete = { demo_shard_1: shardRecord("1/3", 3), demo_shard_2: shardRecord("2/3", 4), demo_shard_3: shardRecord("3/3", 5) };
  const missing = totalOf("demo", { ...complete, demo_shard_3: "" });
  assert.equal(missing.verdict, "shards-incomplete");
  assert.ok(isFailing(missing));
  assert.match(explain(missing), /^✖ test-floor: demo の件数がそろわない（1\/3, 2\/3）/u);
  assert.equal(totalOf("demo", {}).verdict, "shards-incomplete");
  assert.equal(totalOf("demo", { ...complete, demo_shard_3: shardRecord("3/4", 5) }).verdict, "shards-incomplete");
  for (const broken of ["{", "null", JSON.stringify({ shard: "3/3" }), JSON.stringify({ shard: "3/3", summary: { pass: 5 } }), shardRecord("2/3", 5), shardRecord("3/3", 5, { fail: -1 })]) {
    const result = totalOf("demo", { ...complete, demo_shard_3: broken });
    assert.equal(result.verdict, "shard-unreadable", broken);
    assert.ok(isFailing(result));
    assert.match(explain(result), /^✖ test-floor: demo の件数を job output（demo_shard_3）から読めなかった/u);
  }
});
