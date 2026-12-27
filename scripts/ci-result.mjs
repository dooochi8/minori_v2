#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { DECREASE_TRAILER, compareWithBaseline, explain, isFailing, parseDecreases, totalOf } from "./test-floor.mjs";

export const SUITE_JOBS = { root: "check", api: "test-api", db: "test-db" };
export const COUNTS_ARTIFACT = "test-counts";
export const COUNTS_FILE = "test-counts.json";
const COUNTS_DIRECTORY = ".artifacts/test-counts";
const WORKFLOW_FILE = "ci.yml";

export function judgeResult(needs) {
  const jobs = Object.keys(needs);
  if (jobs.length === 0) return ["needs が空で、判定するジョブがない"];
  return jobs
    .map((job) => [job, needs[job]?.result ?? "missing"])
    .filter(([, result]) => result !== "success")
    .map(([job, result]) => `${job}: ${result}`);
}

export function parseCounts(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const counts = parsed?.counts;
  const suites = Object.keys(SUITE_JOBS);
  if (counts === null || typeof counts !== "object" || Object.keys(counts).toSorted().join() !== suites.toSorted().join()) return null;
  if (suites.some((suite) => !Number.isInteger(counts[suite]) || counts[suite] < 1)) return null;
  return counts;
}

function baselineNote(baseline) {
  if (baseline.state === "push") return "test-floor: main への push なので比べず、通ったら件数を記録する。";
  if (baseline.state === "none") return `test-floor: main で最後に通った CI（run ${baseline.runId ?? "なし"}）に件数の記録（artifact ${COUNTS_ARTIFACT}）がない。記録を始める前の main なので比べずに通す。`;
  return null;
}

function baselineProblem(baseline) {
  if (baseline.state === "expired") return `✖ test-floor: main で最後に通った CI（run ${baseline.runId}）の件数の記録（artifact ${COUNTS_ARTIFACT}）が保存期間を過ぎて消えた。main の CI を再実行して記録を作り直す。`;
  if (baseline.state === "unreadable") return `✖ test-floor: main で最後に通った CI（run ${baseline.runId}）の件数の記録を読めなかった（${baseline.reason}）。`;
  return null;
}

export function judgeCi(needs, { baseline, decreases = { allowances: {}, invalid: [] } }) {
  const problems = judgeResult(needs);
  const notes = [];
  const counts = {};
  for (const [suite, job] of Object.entries(SUITE_JOBS)) {
    if (needs[job]?.result !== "success") continue;
    const total = totalOf(suite, needs[job].outputs ?? {});
    if (isFailing(total)) problems.push(explain(total));
    else counts[suite] = total.summary;
  }
  for (const line of decreases.invalid) problems.push(`✖ test-floor: ${DECREASE_TRAILER} の行を読めなかった（${line}）。${DECREASE_TRAILER}: <suite> <減らす件数> <理由> の形で書く。`);
  const unknown = Object.keys(decreases.allowances).filter((suite) => !(suite in SUITE_JOBS));
  for (const suite of unknown) problems.push(`✖ test-floor: ${DECREASE_TRAILER} の suite ${suite} は ${Object.keys(SUITE_JOBS).join("・")} のどれでもない。`);
  const note = baselineNote(baseline);
  if (note) notes.push(note);
  const problem = baselineProblem(baseline);
  if (problem) problems.push(problem);
  if (baseline.state === "found") {
    for (const [suite, summary] of Object.entries(counts)) {
      const result = compareWithBaseline(suite, summary, baseline, decreases.allowances[suite] ?? 0);
      (isFailing(result) ? problems : notes).push(explain(result));
    }
  }
  const complete = Object.keys(counts).length === Object.keys(SUITE_JOBS).length;
  return { problems, notes, counts: problems.length === 0 && complete ? Object.fromEntries(Object.entries(counts).map(([suite, summary]) => [suite, summary.pass])) : null };
}

export function resolveBaseline({ api, download, repository, currentRunId }) {
  const runs = api(`repos/${repository}/actions/workflows/${WORKFLOW_FILE}/runs?branch=main&event=push&status=success&per_page=5`).workflow_runs ?? [];
  const latest = runs.find((candidate) => String(candidate.id) !== String(currentRunId));
  if (!latest) return { state: "none", runId: null };
  const artifacts = (api(`repos/${repository}/actions/runs/${latest.id}/artifacts?name=${COUNTS_ARTIFACT}`).artifacts ?? []).filter((artifact) => artifact.name === COUNTS_ARTIFACT);
  if (artifacts.length === 0) return { state: "none", runId: latest.id };
  if (artifacts.every((artifact) => artifact.expired)) return { state: "expired", runId: latest.id };
  const text = download(latest.id);
  if (text === null) return { state: "unreadable", runId: latest.id, reason: `artifact ${COUNTS_ARTIFACT} を取得できなかった` };
  const counts = parseCounts(text);
  if (counts === null) return { state: "unreadable", runId: latest.id, reason: `${COUNTS_FILE} が {"counts":{"api":件数,"db":件数,"root":件数}} の形でない` };
  return { state: "found", runId: latest.id, counts };
}

export function pullRequestMessages({ api, repository, number }) {
  const messages = [];
  for (let page = 1; ; page += 1) {
    const commits = api(`repos/${repository}/pulls/${number}/commits?per_page=100&page=${page}`);
    messages.push(...commits.map((commit) => commit.commit.message));
    if (commits.length < 100) return messages;
  }
}

function ghApi(endpoint) {
  const result = spawnSync("gh", ["api", endpoint], { encoding: "utf8" });
  if (result.status !== 0) throw new Error(`gh api ${endpoint} が失敗した: ${result.stderr.trim()}`);
  return JSON.parse(result.stdout);
}

function ghDownload(repository) {
  return (runId) => {
    const directory = mkdtempSync(path.join(tmpdir(), "test-counts-"));
    const result = spawnSync("gh", ["run", "download", String(runId), "--repo", repository, "--name", COUNTS_ARTIFACT, "--dir", directory], { encoding: "utf8" });
    if (result.status !== 0) return null;
    try {
      return readFileSync(path.join(directory, COUNTS_FILE), "utf8");
    } catch {
      return null;
    }
  };
}

function main(environment) {
  const needs = JSON.parse(environment.CI_NEEDS);
  const repository = environment.GITHUB_REPOSITORY;
  const isPullRequest = environment.CI_EVENT === "pull_request";
  const baseline = isPullRequest ? resolveBaseline({ api: ghApi, download: ghDownload(repository), repository, currentRunId: environment.GITHUB_RUN_ID }) : { state: "push" };
  const decreases = isPullRequest ? parseDecreases(pullRequestMessages({ api: ghApi, repository, number: environment.PR_NUMBER })) : { allowances: {}, invalid: [] };
  const { problems, notes, counts } = judgeCi(needs, { baseline, decreases });
  for (const note of notes) console.log(note);
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    return 1;
  }
  mkdirSync(COUNTS_DIRECTORY, { recursive: true });
  writeFileSync(path.join(COUNTS_DIRECTORY, COUNTS_FILE), `${JSON.stringify({ sha: environment.GITHUB_SHA, counts }, null, 2)}\n`);
  console.log(`CI result: 成功（root ${counts.root}・api ${counts.api}・db ${counts.db} 件を ${COUNTS_ARTIFACT} に記録する）`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
