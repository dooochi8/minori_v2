#!/usr/bin/env node
import { spawn } from "node:child_process";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { constants } from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseJsonText } from "./cli-input.mjs";

const DEFAULT_FLOOR_PATH = fileURLToPath(new URL("../test-floor.json", import.meta.url));
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");
const COUNTERS = ["tests", "pass", "fail", "cancelled", "skipped", "todo"];
const SHARD_SPEC = /^([1-9]\d*)\/([1-9]\d*)$/u;
const SUITE_NAME = /^[a-z][a-z0-9-]*$/u;
const FORWARDED_SIGNALS = ["SIGINT", "SIGTERM"];

export function parseSummary(output) {
  let summary = null;
  for (const rawLine of output.replace(ANSI_PATTERN, "").split(/\r?\n/u)) {
    const counter = /^(?:ℹ|#) (\w+) (\d+)$/u.exec(rawLine.trim());
    if (!counter || !COUNTERS.includes(counter[1])) continue;
    if (counter[1] === "tests") summary = {};
    if (summary) summary[counter[1]] = Number(counter[2]);
  }
  if (summary === null || COUNTERS.some((name) => !Number.isInteger(summary[name]))) return null;
  return summary;
}

const VERDICTS = {
  "no-floor": { failing: true, reason: ({ suite }) => `${suite} の下限が test-floor.json にない。` },
  unreadable: { failing: true, reason: ({ suite }) => `${suite} のテスト件数を出力から読めなかった。node --test の集計行（tests・pass・fail・cancelled・skipped・todo）が出ているか確かめる。` },
  weakened: { failing: true, reason: ({ suite, summary }) => `${suite} で skip ${summary.skipped} 件・todo ${summary.todo} 件が実行されなかった。テストを外して通さない。` },
  below: { failing: true, reason: ({ suite, limit, summary }) => `${suite} の成功 ${summary.pass} 件が下限 ${limit} 件を下回った。テストを消して通さない。減らす正当な理由があるなら docs/verification.md の手順で test-floor.json を下げ、理由を PR に書く。` },
  above: { failing: false, reason: ({ suite, limit, summary }) => `${suite} の成功 ${summary.pass} 件（下限 ${limit} 件）。下限を上げるなら node scripts/test-floor.mjs --raise ${suite} ${summary.pass} を実行し、差分を PR に載せる。` },
  equal: { failing: false, reason: ({ suite, limit, summary }) => `${suite} の成功 ${summary.pass} 件（下限 ${limit} 件）。` },
  recorded: { failing: false, reason: ({ suite, limit, summary, shard }) => `${suite} の shard ${shard.spec} で成功 ${summary.pass} 件。${shard.total} つの shard の合計は CI result で下限 ${limit} 件と比べる。` },
  "shard-unreadable": { failing: true, reason: ({ suite, names }) => `${suite} の shard の件数を job output（${names.join(", ")}）から読めなかった。値が {"shard":"番号/総数","summary":{...}} の JSON で、名前の番号と shard が合っているか確かめる。` },
  "shards-incomplete": { failing: true, reason: ({ suite, specs }) => `${suite} の shard の件数がそろわない（${specs.join(", ") || "なし"}）。各 shard の --shard が GITHUB_OUTPUT に書いたか、ci.yml の outputs が全 shard を並べているか確かめる。一部の shard だけを再実行すると、前の実行の件数が残らないことがあるので、そのときはワークフロー全体を再実行する。` },
};

function inspect(suite, summary, limit) {
  if (summary === null) return { verdict: "unreadable", suite, limit };
  if (summary.skipped + summary.todo > 0) return { verdict: "weakened", suite, limit, summary };
  return null;
}

export function judge(suite, summary, floor) {
  const limit = floor[suite];
  if (!Number.isInteger(limit)) return { verdict: "no-floor", suite };
  const rejected = inspect(suite, summary, limit);
  if (rejected) return rejected;
  if (summary.pass < limit) return { verdict: "below", suite, limit, summary };
  if (summary.pass > limit) return { verdict: "above", suite, limit, summary };
  return { verdict: "equal", suite, limit, summary };
}

function parseShard(spec) {
  const match = SHARD_SPEC.exec(spec ?? "");
  if (!match) return null;
  const [index, total] = [Number(match[1]), Number(match[2])];
  return index <= total ? { spec, index, total } : null;
}

function judgeShard(suite, shard, summary, limit) {
  return inspect(suite, summary, limit) ?? { verdict: "recorded", suite, limit, summary, shard };
}

function shardOutputPrefix(suite) {
  return `${suite}_shard_`;
}

function parseShardRecord(suite, name, value) {
  const json = parseJsonText(value);
  if (json.status === "unreadable") return null;
  const record = json.value;
  const shard = parseShard(record?.shard);
  const summary = record?.summary;
  if (shard === null || `${shardOutputPrefix(suite)}${shard.index}` !== name) return null;
  if (COUNTERS.some((counter) => !Number.isInteger(summary?.[counter]) || summary[counter] < 0)) return null;
  return { shard, summary };
}

export function judgeShardTotal(suite, outputs, floor) {
  const limit = floor[suite];
  if (!Number.isInteger(limit)) return { verdict: "no-floor", suite };
  const parsed = Object.entries(outputs)
    .filter(([name, value]) => name.startsWith(shardOutputPrefix(suite)) && value !== "")
    .map(([name, value]) => ({ name, record: parseShardRecord(suite, name, value) }));
  const names = parsed.filter(({ record }) => record === null).map(({ name }) => name);
  if (names.length > 0) return { verdict: "shard-unreadable", suite, limit, names };
  const records = parsed.map(({ record }) => record);
  if (records.length === 0 || records.some(({ shard }) => shard.total !== records.length)) {
    return { verdict: "shards-incomplete", suite, limit, specs: records.map(({ shard }) => shard.spec).toSorted() };
  }
  const summary = Object.fromEntries(COUNTERS.map((name) => [name, records.reduce((sum, record) => sum + record.summary[name], 0)]));
  return judge(suite, summary, floor);
}

export function isFailing(result) {
  return VERDICTS[result.verdict].failing;
}

export function explain(result) {
  return `${isFailing(result) ? "✖ " : ""}test-floor: ${VERDICTS[result.verdict].reason(result)}`;
}

export function raise(floor, suite, count) {
  const current = floor[suite];
  if (typeof suite !== "string" || !SUITE_NAME.test(suite)) return { refused: `suite 名 ${suite} は英小文字・数字・ハイフンでない。` };
  if (!Number.isInteger(count) || count < 1) return { refused: `件数 ${count} は 1 以上の整数でない。` };
  if (Number.isInteger(current) && count <= current) return { refused: `${suite} の下限は ${current} 件。--raise は下限を上げるだけで、同じ値や低い値には変えない。` };
  return { floor: { ...floor, [suite]: count } };
}

export function readFloor(floorPath = DEFAULT_FLOOR_PATH) {
  return JSON.parse(readFileSync(floorPath, "utf8"));
}

function writeFloor(floorPath, floor) {
  const sorted = Object.fromEntries(Object.keys(floor).toSorted().map((key) => [key, floor[key]]));
  writeFileSync(floorPath, `${JSON.stringify(sorted, null, 2)}\n`);
}

function childEnvironment(echo) {
  const { NODE_TEST_CONTEXT: _parentRunner, ...environment } = process.env;
  if (echo.isTTY === true && environment.FORCE_COLOR === undefined && environment.NO_COLOR === undefined) environment.FORCE_COLOR = "1";
  return environment;
}

export function exitCodeOf(code, signal) {
  if (code !== null) return code;
  return 128 + (constants.signals[signal] ?? 0);
}

function runCommand(command, args, cwd, echo) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: childEnvironment(echo), stdio: ["inherit", "pipe", "inherit"] });
    const forward = (signal) => child.kill(signal);
    for (const signal of FORWARDED_SIGNALS) process.on(signal, forward);
    const release = () => {
      for (const signal of FORWARDED_SIGNALS) process.off(signal, forward);
    };
    const chunks = [];
    child.stdout.on("data", (chunk) => {
      echo.write(chunk);
      chunks.push(chunk);
    });
    child.on("error", (error) => {
      release();
      resolve({ code: 1, output: Buffer.concat(chunks).toString("utf8"), error });
    });
    child.on("close", (code, signal) => {
      release();
      resolve({ code: exitCodeOf(code, signal), output: Buffer.concat(chunks).toString("utf8") });
    });
  });
}

function wholeSuite(suite, floor) {
  return { judge: (summary) => judge(suite, summary, floor), record: () => {} };
}

function oneShard(suite, shard, limit, outputPath) {
  if (!outputPath) return { refused: "--shard は件数を GITHUB_OUTPUT に書くが、GITHUB_OUTPUT がない。CI の外では --shard なしで全件を回す。" };
  return {
    judge: (summary) => judgeShard(suite, shard, summary, limit),
    record: (summary) => appendFileSync(outputPath, `${shardOutputPrefix(suite)}${shard.index}=${JSON.stringify({ shard: shard.spec, summary })}\n`),
  };
}

export async function run(argv, { log = console.log, floorPath = DEFAULT_FLOOR_PATH, cwd = process.cwd(), echo = process.stdout, outputPath } = {}) {
  if (argv[0] === "--raise") {
    const [, suite, rawCount] = argv;
    const count = Number(rawCount);
    const outcome = raise(readFloor(floorPath), suite, count);
    if (outcome.refused) {
      log(`✖ test-floor: ${outcome.refused}`);
      return 1;
    }
    writeFloor(floorPath, outcome.floor);
    log(`test-floor: ${suite} の下限を ${count} 件にした。test-floor.json の差分を PR に載せる。`);
    return 0;
  }
  const separator = argv.indexOf("--");
  const suite = argv[0];
  const options = separator === -1 ? [] : argv.slice(1, separator);
  const command = separator === -1 ? [] : argv.slice(separator + 1);
  const shard = options.length === 2 && options[0] === "--shard" ? parseShard(options[1]) : null;
  if (!suite || !SUITE_NAME.test(suite) || (options.length > 0 && shard === null) || command.length === 0) {
    log("使い方: node scripts/test-floor.mjs <suite> [--shard <番号>/<総数>] -- <テストのコマンド>... | node scripts/test-floor.mjs --raise <suite> <件数>");
    return 2;
  }
  const floor = readFloor(floorPath);
  if (!Number.isInteger(floor[suite])) {
    log(explain({ verdict: "no-floor", suite }));
    return 1;
  }
  const mode = shard === null ? wholeSuite(suite, floor) : oneShard(suite, shard, floor[suite], outputPath);
  if (mode.refused) {
    log(`✖ test-floor: ${mode.refused}`);
    return 1;
  }
  const { code, output, error } = await runCommand(command[0], command.slice(1), cwd, echo);
  if (error) log(`✖ test-floor: ${command[0]} を起動できなかった（${error.message}）。`);
  if (code !== 0) return code;
  const summary = parseSummary(output);
  const result = mode.judge(summary);
  log(explain(result));
  if (isFailing(result)) return 1;
  mode.record(summary);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2), { outputPath: process.env.GITHUB_OUTPUT });
}
