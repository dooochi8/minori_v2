#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const DEFAULT_FLOOR_PATH = fileURLToPath(new URL("../test-floor.json", import.meta.url));
const ANSI_PATTERN = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "gu");
const COUNTERS = ["tests", "pass", "fail", "cancelled", "skipped", "todo"];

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

export function judge(suite, summary, floor) {
  const limit = floor[suite];
  if (!Number.isInteger(limit)) return { verdict: "no-floor", suite };
  if (summary === null) return { verdict: "unreadable", suite, limit };
  const weakened = summary.skipped + summary.todo;
  if (weakened > 0) return { verdict: "weakened", suite, limit, summary };
  if (summary.pass < limit) return { verdict: "below", suite, limit, summary };
  if (summary.pass > limit) return { verdict: "above", suite, limit, summary };
  return { verdict: "equal", suite, limit, summary };
}

export function explain(result) {
  const { verdict, suite, limit, summary } = result;
  if (verdict === "no-floor") return `test-floor: ${suite} の下限が test-floor.json にない。`;
  if (verdict === "unreadable") return `test-floor: ${suite} のテスト件数を出力から読めなかった。node --test の集計行（tests・pass・fail・cancelled・skipped・todo）が出ているか確かめる。`;
  if (verdict === "weakened") return `test-floor: ${suite} で skip ${summary.skipped} 件・todo ${summary.todo} 件が実行されなかった。テストを外して通さない。`;
  if (verdict === "below") return `test-floor: ${suite} の成功 ${summary.pass} 件が下限 ${limit} 件を下回った。テストを消して通さない。減らす正当な理由があるなら docs/verification.md の手順で test-floor.json を下げ、理由を PR に書く。`;
  if (verdict === "above") return `test-floor: ${suite} の成功 ${summary.pass} 件（下限 ${limit} 件）。下限を上げるなら node scripts/test-floor.mjs --raise ${suite} ${summary.pass} を実行し、差分を PR に載せる。`;
  return `test-floor: ${suite} の成功 ${summary.pass} 件（下限 ${limit} 件）。`;
}

export function raise(floor, suite, count) {
  const current = floor[suite];
  if (!Number.isInteger(count) || count < 0) return { refused: `件数 ${count} は 0 以上の整数でない。` };
  if (Number.isInteger(current) && count <= current) return { refused: `${suite} の下限は ${current} 件。--raise は下限を上げるだけで、同じ値や低い値には変えない。` };
  return { floor: { ...floor, [suite]: count } };
}

function readFloor(floorPath) {
  return JSON.parse(readFileSync(floorPath, "utf8"));
}

function writeFloor(floorPath, floor) {
  const sorted = Object.fromEntries(Object.keys(floor).toSorted().map((key) => [key, floor[key]]));
  writeFileSync(floorPath, `${JSON.stringify(sorted, null, 2)}\n`);
}

function topLevelEnvironment() {
  const { NODE_TEST_CONTEXT: _parentRunner, ...environment } = process.env;
  return environment;
}

function runCommand(command, args, cwd, echo) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env: topLevelEnvironment(), stdio: ["inherit", "pipe", "inherit"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      echo.write(chunk);
      output += chunk.toString("utf8");
    });
    child.on("error", (error) => resolve({ code: 1, output, error }));
    child.on("close", (code, signal) => resolve({ code: code ?? (signal ? 1 : 0), output }));
  });
}

export async function run(argv, { log = console.log, floorPath = DEFAULT_FLOOR_PATH, cwd = process.cwd(), echo = process.stdout } = {}) {
  if (argv[0] === "--raise") {
    const [, suite, rawCount] = argv;
    const outcome = raise(readFloor(floorPath), suite, Number(rawCount));
    if (outcome.refused) {
      log(`test-floor: ${outcome.refused}`);
      return 1;
    }
    writeFloor(floorPath, outcome.floor);
    log(`test-floor: ${suite} の下限を ${rawCount} 件にした。test-floor.json の差分を PR に載せる。`);
    return 0;
  }
  const separator = argv.indexOf("--");
  const suite = argv[0];
  const command = separator === -1 ? [] : argv.slice(separator + 1);
  if (!suite || suite.startsWith("-") || separator !== 1 || command.length === 0) {
    log("使い方: node scripts/test-floor.mjs <suite> -- <テストのコマンド>... | node scripts/test-floor.mjs --raise <suite> <件数>");
    return 2;
  }
  const floor = readFloor(floorPath);
  if (!Number.isInteger(floor[suite])) {
    log(explain({ verdict: "no-floor", suite }));
    return 1;
  }
  const { code, output, error } = await runCommand(command[0], command.slice(1), cwd, echo);
  if (error) log(`test-floor: ${command[0]} を起動できなかった（${error.message}）。`);
  if (code !== 0) return code;
  const result = judge(suite, parseSummary(output), floor);
  log(explain(result));
  return ["unreadable", "weakened", "below", "no-floor"].includes(result.verdict) ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await run(process.argv.slice(2));
}
