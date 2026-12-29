import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, copyFile, mkdir, readFile, readdir, stat, symlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

import { sampleTrial, temporaryDirectory } from "./helpers/manual-trial.mjs";

const cli = fileURLToPath(new URL("../scripts/core6-eval/manual-trial/cli.mjs", import.meta.url));
const mockedFetch = new URL("./helpers/manual-trial-fetch.mjs", import.meta.url).href;
const API_KEY = "synthetic-manual-trial-secret";

const YEN_RATE = ["--jpy-per-usd", "160"];

function run(argv, environment = {}) {
  return new Promise((resolve, reject) => {
    const { CI: _, ANTHROPIC_API_KEY: __, ...inherited } = process.env;
    const child = spawn(process.execPath, ["--import", mockedFetch, cli, ...argv], { env: { ...inherited, ...environment }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (chunk) => { output += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, output }));
  });
}

async function realRun(t, directory) {
  const callsFile = path.join(await temporaryDirectory(t), "calls.jsonl");
  const calls = async () => (await readFile(callsFile, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
  const start = (extra = [], environment = {}) => run(["run", directory, "--real", ...YEN_RATE, ...extra], { ANTHROPIC_API_KEY: API_KEY, MANUAL_TRIAL_CALLS: callsFile, ...environment });
  return { calls, start };
}

async function manualTexts(directory) {
  const documents = path.join(directory, "documents");
  const texts = await Promise.all((await readdir(documents)).map((file) => readFile(path.join(documents, file), "utf8")));
  const questions = JSON.parse(await readFile(path.join(directory, "questions.json"), "utf8"));
  return [...texts.flatMap((text) => text.split(/[\n\f。]/u)).filter((line) => line.length > 8), ...questions.map(({ question }) => question)];
}

function assertNoText(output, texts) {
  assert.deepEqual(texts.filter((text) => output.includes(text)), []);
}

test("見本を作り、調べ、偽の AI で最後まで通し、もう一度動かしても呼び直さない", async (t) => {
  const directory = path.join(await temporaryDirectory(t), "trial");
  assert.equal((await run(["sample", directory])).status, 0);
  const check = await run(["check", directory]);
  assert.equal(check.status, 0, check.output);
  assert.match(check.output, /文書3つ・36ページ、質問40問、スキャン4ページ/u);
  const first = await run(["run", directory, "--fake"]);
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /\| \*\*合計\*\* \| 30 \| 30 \| 30 \| 30 \| 30 \| 21 \| 0 \|/u);
  assert.match(first.output, /\| 文書に無い \| 0 \| 10 \| 0 \| 0 \| 0 \|/u);
  assert.match(first.output, /読み間違い: 2文字／51文字/u);
  assert.match(first.output, /「〓」にした文字: 1\n/u);
  assert.match(first.output, /全部渡す量に収まる/u);
  assert.doesNotMatch(first.output, /当たりやすく出る/u);
  assertNoText(first.output, await manualTexts(directory));

  const results = path.join(directory, "results-fake");
  const ledger = await readFile(path.join(results, "ledger.jsonl"), "utf8");
  assert.equal((await run(["run", directory, "--fake"])).status, 0);
  assert.equal((await run(["report", directory, "--fake"])).status, 0);
  assert.equal(await readFile(path.join(results, "ledger.jsonl"), "utf8"), ledger);
  assert.equal((await stat(results)).mode & 0o077, 0);
  const [draft] = await readdir(path.join(results, "scan-check"));
  assert.match(draft, /^p04-/u);
  for (const file of ["ledger.jsonl", "summary.md", "review.html", `scan-check/${draft}`]) assert.equal((await stat(path.join(results, file))).mode & 0o077, 0, file);
});

test("本物の AI の道は、全部を1回ずつ送り、キーと園の本文を画面に出さず、キーをファイルに残さない", async (t) => {
  const directory = await sampleTrial(t);
  const { calls, start } = await realRun(t, directory);
  const { status, output } = await start();
  assert.equal(status, 0, output);
  const sent = await calls();
  assert.equal(sent.length, 82);
  assert.ok(sent.every(({ url, key }) => url === "https://api.anthropic.com/v1/messages" && key === API_KEY));
  assertNoText(output, [...await manualTexts(directory), API_KEY, "読み取った文字"]);
  const results = path.join(directory, "results-real");
  for (const file of ["ledger.jsonl", "summary.md", "review.html"]) assert.equal((await readFile(path.join(results, file), "utf8")).includes(API_KEY), false, file);
});

test("途中で結果が分からなくなったら止まり、本人が選ぶまで呼び直さず、済んだ分を続きに使う", async (t) => {
  const directory = await sampleTrial(t);
  const { calls, start } = await realRun(t, directory);
  const lost = await start([], { MANUAL_TRIAL_LOSE_CALL: "5" });
  assert.equal(lost.status, 3, lost.output);
  assert.match(lost.output, /rewrite:q05 の結果が分からない/u);
  assert.match(lost.output, /途中の結果/u);
  const waiting = await start();
  assert.equal(waiting.status, 3);
  assert.match(waiting.output, /--unknown retry/u);
  assert.equal((await calls()).length, 5);
  const resumed = await start(["--unknown", "retry"]);
  assert.equal(resumed.status, 0, resumed.output);
  assert.equal((await calls()).length, 5 + 78);
});

test("--unknown skip は、その1回を失敗として飛ばし、呼び直さない", async (t) => {
  const directory = await sampleTrial(t);
  const { calls, start } = await realRun(t, directory);
  await start([], { MANUAL_TRIAL_LOSE_CALL: "5" });
  const skipped = await start(["--unknown", "skip"]);
  assert.equal(skipped.status, 0, skipped.output);
  assert.equal((await calls()).length, 5 + 77);
  assert.match(skipped.output, /言い換えに失敗した質問: q05/u);
  assert.match(skipped.output, /失敗した呼び出しの理由: skipped 1回/u);
});

test("使った額に残りの見積もりを足して30円を超えるなら始めない", async (t) => {
  const directory = await sampleTrial(t);
  const results = path.join(directory, "results-fake");
  await mkdir(results);
  await writeFile(path.join(results, "ledger.jsonl"), [
    { type: "started", key: "answer:q99#0", boundMicros: 25_000_000 }, { type: "settled", key: "answer:q99#0", outcome: "failed", costMicros: 25_000_000 },
  ].map((record) => `${JSON.stringify(record)}\n`).join(""));
  const { status, output } = await run(["run", directory, "--fake"]);
  assert.equal(status, 1);
  assert.match(output, /使った額 25\.00円.*\n使った額と見積もりの合計が上限を超える/u);
});

test("動いている間は、2つ目の run も report も断る", async (t) => {
  const directory = await sampleTrial(t);
  const { calls, start } = await realRun(t, directory);
  const release = path.join(await temporaryDirectory(t), "release");
  const first = start([], { MANUAL_TRIAL_HOLD_UNTIL: release });
  while ((await readdir(directory)).includes("results-real") === false || await calls().then(({ length }) => length, () => 0) === 0) await delay(20);
  const others = await Promise.all([start(), run(["report", directory, "--real"])]);
  await writeFile(release, "");
  for (const { status, output } of others) {
    assert.equal(status, 1, output);
    assert.match(output, /別の実行が動いている/u);
  }
  assert.equal((await first).status, 0);
  assert.equal((await calls()).length, 82);
});

test("始められないときは、--unknown の選択も書かない", async (t) => {
  const directory = await sampleTrial(t);
  const results = path.join(directory, "results-fake");
  await mkdir(results);
  const ledger = `${JSON.stringify({ type: "started", key: "answer:q99#0", boundMicros: 25_000_000 })}\n`;
  await writeFile(path.join(results, "ledger.jsonl"), ledger);
  assert.equal((await run(["run", directory, "--fake", "--unknown", "retry"])).status, 1);
  assert.equal(await readFile(path.join(results, "ledger.jsonl"), "utf8"), ledger);
});

test("動いている実行があれば二重に始めず、終わっていれば始める", async (t) => {
  const directory = await sampleTrial(t);
  assert.equal((await run(["run", directory, "--fake"])).status, 0);
  const other = new DatabaseSync(path.join(directory, "results-fake/running.lock"));
  other.exec("BEGIN EXCLUSIVE");
  const blocked = await run(["run", directory, "--fake"]);
  other.close();
  assert.equal(blocked.status, 1);
  assert.match(blocked.output, /別の実行が動いている/u);
  assert.equal((await run(["run", directory, "--fake"])).status, 0);
});

test("結果の場所が Git の作業場所へのリンクなら断り、広い権限なら本人だけに絞る", async (t) => {
  const directory = await sampleTrial(t);
  const repository = path.join(await temporaryDirectory(t), "repository");
  await mkdir(path.join(repository, ".git"), { recursive: true });
  await symlink(repository, path.join(directory, "results-fake"));
  const linked = await run(["run", directory, "--fake"]);
  assert.equal(linked.status, 1);
  assert.match(linked.output, /Git の作業場所/u);
  assert.deepEqual(await readdir(repository), [".git"]);

  const nested = await sampleTrial(t);
  await mkdir(path.join(nested, "results-fake"));
  await symlink(repository, path.join(nested, "results-fake/scan-check"));
  assert.match((await run(["run", nested, "--fake"])).output, /Git の作業場所/u);
  assert.deepEqual(await readdir(repository), [".git"]);

  const open = await sampleTrial(t);
  await mkdir(path.join(open, "results-fake"));
  await chmod(path.join(open, "results-fake"), 0o755);
  assert.equal((await run(["run", open, "--fake"])).status, 0);
  assert.equal((await stat(path.join(open, "results-fake"))).mode & 0o777, 0o700);
});

test("見積もりが30円を超えるなら、呼ばずに止める", async (t) => {
  const directory = await sampleTrial(t);
  await writeFile(path.join(directory, "documents/長い園.txt"), "長い文書。".repeat(40_000));
  const scans = path.join(directory, "scans");
  await Promise.all(Array.from({ length: 16 }, (_, index) => copyFile(path.join(scans, "p04.png"), path.join(scans, `s${index + 10}.png`))));
  for (const argv of [["check", directory], ["run", directory, "--fake"]]) {
    const { status, output } = await run([...argv, "--jpy-per-usd", "250"]);
    assert.equal(status, 1, output);
    assert.match(output, /見積もりの合計が上限を超える/u);
  }
  assert.equal((await run(["check", directory])).status, 0);
});

test("予期しない失敗では、エラーの文を出さず、場所だけを出す", async (t) => {
  const directory = await sampleTrial(t);
  await writeFile(path.join(directory, "results-fake"), "x");
  const { status, output } = await run(["run", directory, "--fake"]);
  assert.equal(status, 1);
  assert.match(output, /予期しない失敗（Error (?:EEXIST|ENOTDIR)）[^\n]*\n\s+at /u);
  assert.equal(output.includes(directory), false);
});

const REFUSED = {
  "本物をキーなしで動かす": [["run", "{trial}", "--real", ...YEN_RATE], {}, /ANTHROPIC_API_KEY が無い/u],
  "本物を CI で動かす": [["run", "{trial}", "--real", ...YEN_RATE], { CI: "true", ANTHROPIC_API_KEY: API_KEY }, /CI では/u],
  "本物か偽かを言わない": [["run", "{trial}"], {}, /--fake か --real/u],
  "両方を付ける": [["run", "{trial}", "--fake", "--real"], {}, /--fake か --real/u],
  "使えない引数": [["check", "{trial}", "--real"], {}, /check に --real/u],
  "本物なのに為替を言わない": [["run", "{trial}", "--real"], { ANTHROPIC_API_KEY: API_KEY }, /--jpy-per-usd に今日の/u],
  "キーに全角が混ざる": [["run", "{trial}", "--real", ...YEN_RATE], { ANTHROPIC_API_KEY: `${API_KEY}ａ` }, /使えない文字/u],
  "動かす前に表を作る": [["report", "{trial}", "--fake"], {}, /まだ run を動かしていない/u],
  "知らない引数": [["run", "{trial}", "--fake", "--budget", "100"], {}, /使い方/u],
  "範囲の外の為替": [["check", "{trial}", "--jpy-per-usd", "15"], {}, /100〜250/u],
  "知らない扱い": [["run", "{trial}", "--fake", "--unknown", "ignore"], {}, /retry か skip/u],
  "知らない命令": [["toString", "{trial}"], {}, /使い方/u],
  "ある場所に見本を作る": [["sample", "{trial}"], {}, /まだ無い/u],
};
test("危ない始め方と打ち間違いを断り、結果の場所も作らない", async (t) => {
  const directory = await sampleTrial(t);
  await Promise.all(Object.entries(REFUSED).map(async ([title, [argv, environment, message]]) => {
    const { status, output } = await run(argv.map((argument) => argument.replace("{trial}", directory)), environment);
    assert.equal(status, 1, title);
    assert.match(output, message, title);
    assert.equal(output.includes(API_KEY), false, title);
  }));
  assert.deepEqual((await readdir(directory)).filter((name) => name.startsWith("results")), []);
});
