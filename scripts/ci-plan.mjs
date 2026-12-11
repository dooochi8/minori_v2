#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const FULL_CI_LABEL = "full-ci";
export const HEAVY_JOBS = ["test-api", "test-db", "drive"];
export const LIGHT_JOBS = ["plan", "check"];
const HEAVY_READ_PREFIXES = ["docs/harness/", ".agents/", ".claude/"];

function isProse(file) {
  if (HEAVY_READ_PREFIXES.some((prefix) => file.startsWith(prefix))) return false;
  return file.startsWith("docs/") || file.toLowerCase().endsWith(".md");
}

export function requiresHeavy(changedFiles) {
  return changedFiles.length === 0 || !changedFiles.every(isProse);
}

export function planRun({ changedFiles, action, labels }) {
  const heavyRequired = requiresHeavy(changedFiles);
  const heavyRequested = action === "ready_for_review" || labels.includes(FULL_CI_LABEL);
  return { heavyRequired, runHeavy: heavyRequired && heavyRequested };
}

export function judgeResult({ needs, heavyRequired }) {
  const problems = [];
  const resultOf = (job) => needs[job]?.result ?? "missing";
  const otherJobs = Object.keys(needs).filter((job) => !HEAVY_JOBS.includes(job));
  for (const job of new Set([...LIGHT_JOBS, ...otherJobs])) {
    if (resultOf(job) !== "success") problems.push(`${job}: ${resultOf(job)}`);
  }
  const heavyResults = HEAVY_JOBS.map((job) => [job, resultOf(job)]);
  if (!heavyRequired) {
    for (const [job, result] of heavyResults) {
      if (result !== "skipped") problems.push(`${job}: ${result}`);
    }
    return problems;
  }
  if (heavyResults.every(([, result]) => result === "skipped")) {
    problems.push(`重いジョブ（${HEAVY_JOBS.join(", ")}）がこのコミットで動いていない。マージの前に PR へ ${FULL_CI_LABEL} ラベルを付けて回す`);
    return problems;
  }
  for (const [job, result] of heavyResults) {
    if (result !== "success") problems.push(`${job}: ${result}`);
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
  const { heavyRequired, runHeavy } = planRun({
    changedFiles,
    action: event.action,
    labels: event.pull_request.labels.map((label) => label.name),
  });
  console.log(`変更ファイル ${changedFiles.length} 件、重いジョブ: ${heavyRequired ? "要る" : "要らない（文書だけ）"}、このコミットで動かす: ${runHeavy}`);
  appendFileSync(process.env.GITHUB_OUTPUT, `heavy-required=${heavyRequired}\nrun-heavy=${runHeavy}\n`);
}

function result() {
  const problems = judgeResult({
    needs: JSON.parse(process.env.CI_NEEDS),
    heavyRequired: process.env.CI_HEAVY_REQUIRED !== "false",
  });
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
