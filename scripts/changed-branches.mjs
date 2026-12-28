#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CoverageFailure, RECORD_VERSION, digest, isMeasured, parseShard, repositoryRoot } from "./branch-coverage.mjs";
import { changedArms, listDecisions } from "./branch-decisions.mjs";

export const MINIMUM_PERCENT = 90;
const HUNK = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/u;
const NEW_FILE = "+++ b/";

function git(root, args) {
  try {
    return execFileSync("git", ["-c", "core.quotePath=false", ...args], { cwd: root, encoding: "utf8", maxBuffer: 1024 ** 3, stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    throw new CoverageFailure(`git ${args[0]} が失敗した。${String(error.stderr ?? error.message).trim()}`);
  }
}

export function parseChangedLines(diff) {
  const files = new Map();
  let lines = null;
  let remaining = 0;
  for (const line of diff.split("\n")) {
    if (remaining > 0 && line.startsWith("+")) remaining -= 1;
    else if (line.startsWith(NEW_FILE)) {
      lines = new Set();
      files.set(line.slice(NEW_FILE.length).replace(/\t$/u, ""), lines);
    } else {
      const hunk = HUNK.exec(line);
      if (hunk === null) continue;
      remaining = Number(hunk[2] ?? 1);
      for (let offset = 0; offset < remaining; offset += 1) lines.add(Number(hunk[1]) + offset);
    }
  }
  return files;
}

export function changedLines({ root = repositoryRoot, base }) {
  const from = git(root, ["merge-base", base, "HEAD"]).trim();
  const files = parseChangedLines(git(root, ["diff", "--no-color", "--no-ext-diff", "--diff-filter=d", "--src-prefix=a/", "--dst-prefix=b/", "-U0", "-w", "-M", from, "--"]));
  for (const file of git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean)) {
    if (isMeasured(file)) files.set(file, new Set(Array.from({ length: readFileSync(path.join(root, file), "utf8").split("\n").length }, (_, index) => index + 1)));
  }
  return new Map([...files].filter(([file, lines]) => isMeasured(file) && lines.size > 0).toSorted(([first], [second]) => (first < second ? -1 : 1)));
}

function readRecord(file) {
  let record;
  try {
    record = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new CoverageFailure(`${file} を JSON として読めない。${error.message}`);
  }
  const shard = typeof record?.shard === "string" ? parseShard(record.shard) : null;
  if (record?.version !== RECORD_VERSION || typeof record.suite !== "string" || shard === null || typeof record.files !== "object" || record.files === null) {
    throw new CoverageFailure(`${file} は scripts/branch-coverage.mjs が書いた記録（version ${RECORD_VERSION}）ではない。`);
  }
  return { ...record, shard };
}

export function readRecords(directory, required = []) {
  const names = existsSync(directory) ? readdirSync(directory).filter((name) => name.endsWith(".json")).toSorted() : [];
  if (names.length === 0) throw new CoverageFailure(`${directory} に網羅率の記録がない。`);
  const records = names.map((name) => readRecord(path.join(directory, name)));
  const suites = Map.groupBy(records, ({ suite }) => suite);
  const missing = required.filter((suite) => !suites.has(suite));
  if (missing.length > 0) throw new CoverageFailure(`${missing.join("・")} の網羅率の記録がない。`);
  for (const [suite, shards] of suites) {
    const specs = shards.map(({ shard }) => `${shard.index}/${shard.total}`).toSorted();
    const expected = Array.from({ length: shards[0].shard.total }, (_, index) => `${index + 1}/${shards[0].shard.total}`).toSorted();
    if (specs.join() !== expected.join()) throw new CoverageFailure(`${suite} の shard の記録がそろわない（あるのは ${specs.join(", ")}）。`);
  }
  return records;
}

function reachedIn(records, file, text) {
  const current = digest(text);
  const entries = records.flatMap((record) => (record.files[file] === undefined ? [] : [{ suite: record.suite, ...record.files[file] }]));
  const stale = entries.find((entry) => entry.digest !== current);
  if (stale !== undefined) throw new CoverageFailure(`${file} が ${stale.suite} の記録を取ったあとに変わっている。試験を回し直して記録を取り直す。`);
  return (index) => entries.some(({ reached }) => reached[index] === "1");
}

export function judgeChanges({ root = repositoryRoot, changes, records }) {
  let total = 0;
  const missed = [];
  for (const [file, lines] of changes) {
    const text = readFileSync(path.join(root, file), "utf8");
    const decisions = listDecisions(text, file);
    const firstArm = [];
    decisions.reduce((sum, { arms }) => {
      firstArm.push(sum);
      return sum + arms.length;
    }, 0);
    const reached = reachedIn(records, file, text);
    for (const { decisionIndex, armIndex, arm } of changedArms(decisions, (line) => lines.has(line))) {
      total += 1;
      if (!reached(firstArm[decisionIndex] + armIndex)) missed.push({ file, line: arm.line, label: arm.label.replace(/\s+/gu, " ") });
    }
  }
  return { total, missed };
}

export function verdict({ total, missed }, minimum = MINIMUM_PERCENT) {
  const reached = total - missed.length;
  return { reached, total, percent: total === 0 ? null : Math.floor((reached * 1000) / total) / 10, passed: reached * 100 >= total * minimum };
}

const escapeMessage = (text) => text.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
const escapeProperty = (text) => escapeMessage(text).replaceAll(":", "%3A").replaceAll(",", "%2C");

export function renderMissed({ file, line, label }, { annotate, passed }) {
  if (!annotate) return `  ${file}:${line} ${label}`;
  return `::${passed ? "warning" : "error"} file=${escapeProperty(file)},line=${line},title=試験が届いていない分岐::${escapeMessage(`${file}:${line} ${label}`)}`;
}

const USAGE = "使い方: node scripts/changed-branches.mjs --records <記録のディレクトリ> [--require <suite,...>] [--base <比べる元。既定 origin/main>]";

export function run(argv, { root = repositoryRoot, log = console.log, annotate = process.env.GITHUB_ACTIONS === "true" } = {}) {
  let values;
  try {
    ({ values } = parseArgs({ args: argv, options: { records: { type: "string" }, require: { type: "string", default: "" }, base: { type: "string", default: "origin/main" } } }));
  } catch (error) {
    log(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (values.records === undefined) {
    log(USAGE);
    return 2;
  }
  let judged;
  try {
    const records = readRecords(values.records, values.require.split(",").filter(Boolean));
    judged = judgeChanges({ root, records, changes: changedLines({ root, base: values.base }) });
  } catch (error) {
    if (!(error instanceof CoverageFailure)) throw error;
    log(`✖ changed-branches: ${error.message}`);
    return 1;
  }
  const { reached, total, percent, passed } = verdict(judged);
  if (total === 0) {
    log("changed-branches: 測る対象の分岐は変わっていない。");
    return 0;
  }
  log(`${passed ? "" : "✖ "}changed-branches: 変更した分岐 ${total} 件のうち ${reached} 件に試験が届いた（${percent}%、基準 ${MINIMUM_PERCENT}%）。`);
  if (judged.missed.length > 0) log(`試験が届いていない分岐 ${judged.missed.length} 件。試験を足すか、いらない分岐なら消す。`);
  for (const miss of judged.missed) log(renderMissed(miss, { annotate, passed }));
  return passed ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
