#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const FULL_CI_LABEL = "full-ci";
export const HEAVY_JOBS = ["test-api", "test-db", "drive"];
export const HEAVY_READ_PREFIXES = ["docs/harness/", ".agents/", ".claude/"];
const REQUIRED_JOBS = ["plan", "check"];
export const HEAVY = { none: "none", deferred: "deferred", run: "run" };

function isProse(file) {
  if (HEAVY_READ_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
  return file.startsWith("docs/") || (!file.includes("/") && file.toLowerCase().endsWith(".md"));
}

export function requiresHeavy(changedFiles) {
  return changedFiles.length === 0 || !changedFiles.every(isProse);
}

export function planHeavy({ changedFiles, action, labels }) {
  if (!requiresHeavy(changedFiles)) return HEAVY.none;
  return action === "ready_for_review" || labels.includes(FULL_CI_LABEL) ? HEAVY.run : HEAVY.deferred;
}

export function judgeResult({ needs, heavy }) {
  const planResult = needs.plan?.result ?? "missing";
  if (planResult !== "success") return [`plan: ${planResult}`];
  if (!Object.values(HEAVY).includes(heavy)) return [`plan の出力 heavy が不正: ${heavy}`];
  const expected = (job) => (HEAVY_JOBS.includes(job) && heavy !== HEAVY.run ? "skipped" : "success");
  const problems = [...new Set([...REQUIRED_JOBS, ...Object.keys(needs), ...HEAVY_JOBS])]
    .map((job) => [job, needs[job]?.result ?? "missing"])
    .filter(([job, result]) => result !== expected(job))
    .map(([job, result]) => `${job}: ${result}`);
  if (heavy === HEAVY.deferred) {
    problems.push(`重いジョブ（${HEAVY_JOBS.join(", ")}）がこのコミットで動いていない。マージの前に PR へ ${FULL_CI_LABEL} ラベルを付けて回す`);
  }
  return problems;
}

function changedFilesOfMergeCommit() {
  return execFileSync("git", ["-c", "core.quotePath=false", "diff", "--name-only", "--no-renames", "HEAD^1", "HEAD"], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line !== "");
}

function plan() {
  const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"));
  const changedFiles = changedFilesOfMergeCommit();
  const heavy = planHeavy({
    changedFiles,
    action: event.action,
    labels: event.pull_request.labels.map((label) => label.name),
  });
  console.log(`変更ファイル ${changedFiles.length} 件、重いジョブ: ${heavy}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `heavy=${heavy}\n`);
}

function result() {
  const problems = judgeResult({ needs: JSON.parse(process.env.CI_NEEDS), heavy: process.env.CI_HEAVY });
  if (problems.length === 0) {
    console.log("CI result: 成功");
    return;
  }
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const commands = { plan, result };
  const command = commands[process.argv[2]];
  if (!command) {
    console.error("使い方: node scripts/ci-plan.mjs plan|result");
    process.exit(2);
  }
  command();
}
