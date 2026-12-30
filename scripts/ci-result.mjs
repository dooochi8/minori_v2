#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SUITE_NAME } from "./shard-spec.mjs";
import { optionalInput } from "./cli-input.mjs";
import { DECREASE_LABEL, DECREASE_TRAILER, compareWithBaseline, explain, isFailing, parseDecreases, totalOf } from "./test-floor.mjs";

export { DECREASE_LABEL };
export const SUITE_JOBS = { root: "check", api: "test-api", db: "test-db" };
export const REUSE_JOB = "reuse";
export const COUNTS_ARTIFACT = "test-counts";
export const COUNTS_FILE = "test-counts.json";
export const ANCESTOR_LIMIT = 20;
const COUNTS_DIRECTORY = ".artifacts/test-counts";
export const WORKFLOW_FILE = "ci.yml";
const OBJECT_ID = /^[0-9a-f]{40}$/u;
const NO_DECREASES = Object.freeze({ allowances: {}, invalid: [], approved: false });

export function isReused(needs, kind) {
  return kind === "push" && needs[REUSE_JOB]?.outputs?.hit === "true";
}

export function judgeResult(needs, kind) {
  const { [REUSE_JOB]: reuse, ...tested } = needs;
  if (Object.keys(tested).length === 0) return ["needs が空で、判定するジョブがない"];
  const reused = isReused(needs, kind);
  const reuseResults = kind !== "push" ? ["skipped"] : reused ? ["success"] : ["success", "failure", "cancelled"];
  const testedResults = [reused ? "skipped" : "success"];
  return [[REUSE_JOB, reuse, reuseResults], ...Object.entries(tested).map(([job, need]) => [job, need, testedResults])]
    .map(([job, need, accepted]) => ({ job, accepted, result: need?.result ?? "missing" }))
    .filter(({ accepted, result }) => !accepted.includes(result))
    .map(({ job, accepted, result }) => `${job}: ${result}${accepted.includes("success") ? "" : "（skipped のはず）"}`);
}

function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function validCounts(counts) {
  if (counts === null || typeof counts !== "object" || Array.isArray(counts)) return null;
  const entries = Object.entries(counts);
  if (entries.length === 0 || entries.some(([suite, count]) => !SUITE_NAME.test(suite) || !Number.isInteger(count) || count < 1)) return null;
  return counts;
}

export function parseCounts(text) {
  return validCounts(parseJson(text)?.counts);
}

export function parseRecord(text) {
  const record = parseJson(text);
  const counts = validCounts(record?.counts);
  if (counts === null || !OBJECT_ID.test(record.tree) || !OBJECT_ID.test(record.parent)) return null;
  return { tree: record.tree, parent: record.parent, counts };
}

export function testedState(commit) {
  return { tree: commit.commit.tree.sha, parent: commit.parents[0].sha };
}

function reusedTotals(needs) {
  const counts = validCounts(parseJson(needs[REUSE_JOB].outputs.counts));
  if (counts === null) return { problems: [`✖ test-floor: 使い回す CI（run ${needs[REUSE_JOB].outputs.run_id}）の件数を job output から読めなかった。`], counts: {} };
  return { problems: [], counts: Object.fromEntries(Object.keys(SUITE_JOBS).filter((suite) => suite in counts).map((suite) => [suite, { pass: counts[suite] }])) };
}

function testedTotals(needs) {
  const problems = [];
  const counts = {};
  for (const [suite, job] of Object.entries(SUITE_JOBS)) {
    if (needs[job]?.result !== "success") continue;
    const total = totalOf(suite, needs[job].outputs ?? {});
    if (isFailing(total)) problems.push(explain(total));
    else counts[suite] = total.summary;
  }
  return { problems, counts };
}

const BASELINE_STATES = {
  found: { failing: false, message: () => null },
  none: { failing: false, message: () => `test-floor: main の取り込み元から ${ANCESTOR_LIMIT} コミットさかのぼっても、件数の記録（artifact ${COUNTS_ARTIFACT}）を残した CI がない。記録を始める前の main なので比べずに通す。` },
  expired: { failing: false, message: ({ runId }) => `test-floor: 下限にする CI（run ${runId}）の件数の記録が保存期間を過ぎて消えた。比べずに通す。main の CI が次に通ると記録が戻る。` },
  missing: { failing: true, message: ({ runId, recordedRunId }) => `✖ test-floor: 下限にする CI（run ${runId}）に件数の記録（artifact ${COUNTS_ARTIFACT}）がない。それより前の CI（run ${recordedRunId}）には記録があるので、記録が途切れた。ci.yml の CI result が記録を上げているか確かめる。` },
  unreadable: { failing: true, message: ({ runId, reason }) => `✖ test-floor: 下限にする CI（run ${runId}）の件数の記録を読めなかった（${reason}）。` },
};

function decreaseProblems(decreases) {
  const problems = decreases.invalid.map((line) => `✖ test-floor: ${DECREASE_TRAILER} の行を読めなかった（${line}）。${DECREASE_TRAILER}: <suite> <減らす件数> <理由> の形で書く。`);
  for (const suite of Object.keys(decreases.allowances).filter((name) => !(name in SUITE_JOBS))) {
    problems.push(`✖ test-floor: ${DECREASE_TRAILER} の suite ${suite} は ${Object.keys(SUITE_JOBS).join("・")} のどれでもない。`);
  }
  return problems;
}

export function judgeCi(needs, { kind, baseline, decreases = NO_DECREASES }) {
  const totals = isReused(needs, kind) ? reusedTotals(needs) : testedTotals(needs);
  const { counts } = totals;
  const problems = [...judgeResult(needs, kind), ...totals.problems, ...decreaseProblems(decreases)];
  const notes = [];
  const state = BASELINE_STATES[baseline.state];
  const message = state.message(baseline);
  if (message) (state.failing ? problems : notes).push(message);
  if (baseline.state === "found") {
    for (const [suite, summary] of Object.entries(counts)) {
      if (!(suite in baseline.counts)) {
        notes.push(`test-floor: ${suite} は下限にする CI（run ${baseline.runId}）の記録にない新しい suite なので比べない。`);
        continue;
      }
      const result = compareWithBaseline(suite, summary, baseline, decreases.allowances[suite] ?? 0, decreases.approved);
      (isFailing(result) ? problems : notes).push(explain(result));
    }
  }
  const complete = Object.keys(SUITE_JOBS).every((suite) => suite in counts);
  if (problems.length === 0 && !complete) problems.push(`✖ test-floor: ${Object.keys(SUITE_JOBS).filter((suite) => !(suite in counts)).join("・")} の件数がない。ci.yml の needs に ${Object.values(SUITE_JOBS).join("・")} があるか確かめる。`);
  return { problems, notes, counts: problems.length === 0 ? Object.fromEntries(Object.entries(counts).map(([suite, summary]) => [suite, summary.pass])) : null };
}

function successfulRun(api, repository, sha) {
  const runs = api(`repos/${repository}/actions/workflows/${WORKFLOW_FILE}/runs?head_sha=${sha}&event=push&status=success&per_page=1`).workflow_runs ?? [];
  return runs[0] ?? null;
}

function countsArtifacts(api, repository, runId) {
  return (api(`repos/${repository}/actions/runs/${runId}/artifacts?name=${COUNTS_ARTIFACT}`).artifacts ?? []).filter((artifact) => artifact.name === COUNTS_ARTIFACT);
}

export function resolveBaseline({ api, download, repository, baseSha }) {
  const ancestors = api(`repos/${repository}/commits?sha=${baseSha}&per_page=${ANCESTOR_LIMIT}`).map((commit) => commit.sha);
  const runs = ancestors.map((sha) => successfulRun(api, repository, sha)).filter((run) => run !== null);
  if (runs.length === 0) return { state: "none", runId: null };
  const [nearest, ...older] = runs;
  const artifacts = countsArtifacts(api, repository, nearest.id);
  if (artifacts.length === 0) {
    const recorded = older.find((run) => countsArtifacts(api, repository, run.id).length > 0);
    return recorded ? { state: "missing", runId: nearest.id, recordedRunId: recorded.id } : { state: "none", runId: nearest.id };
  }
  if (artifacts.every((artifact) => artifact.expired)) return { state: "expired", runId: nearest.id };
  const text = download(nearest.id);
  if (text === null) return { state: "unreadable", runId: nearest.id, reason: `artifact ${COUNTS_ARTIFACT} を取得できなかった` };
  const counts = parseCounts(text);
  if (counts === null) return { state: "unreadable", runId: nearest.id, reason: `${COUNTS_FILE} が {"counts":{"<suite>":件数,...}} の形でない` };
  return { state: "found", runId: nearest.id, counts };
}

export function pullRequestDecreases({ api, repository, number }) {
  const messages = [];
  for (let page = 1; ; page += 1) {
    const commits = api(`repos/${repository}/pulls/${number}/commits?per_page=100&page=${page}`);
    messages.push(...commits.map((commit) => commit.commit.message));
    if (commits.length < 100) break;
  }
  const labels = api(`repos/${repository}/pulls/${number}`).labels ?? [];
  return { ...parseDecreases(messages), approved: labels.some((label) => label.name === DECREASE_LABEL) };
}

export function mergedPullRequestDecreases({ api, repository, sha }) {
  const merged = api(`repos/${repository}/commits/${sha}/pulls`).filter((pull) => pull.merged_at !== null);
  if (merged.length === 0) return NO_DECREASES;
  const decreases = merged.map((pull) => pullRequestDecreases({ api, repository, number: pull.number }));
  const allowances = {};
  for (const decrease of decreases.filter((entry) => entry.approved)) {
    for (const [suite, count] of Object.entries(decrease.allowances)) allowances[suite] = (allowances[suite] ?? 0) + count;
  }
  return { allowances, invalid: decreases.flatMap((entry) => entry.invalid), approved: decreases.some((entry) => entry.approved) };
}

export function contextOf(environment) {
  if (environment.CI_EVENT === "pull_request") return { kind: "pull_request", number: environment.PR_NUMBER };
  if (environment.CI_EVENT === "push" && environment.GITHUB_REF === "refs/heads/main") return { kind: "push" };
  return null;
}

export function ghApi(endpoint) {
  const result = spawnSync("gh", ["api", endpoint], { encoding: "utf8" });
  if (result.error) throw new Error(`gh を起動できなかった（${result.error.message}）`);
  if (result.status !== 0) throw new Error(`gh api ${endpoint} が失敗した（${(result.stderr ?? "").trim()}）`);
  return JSON.parse(result.stdout);
}

export const downloadedCounts = (directory) => optionalInput(COUNTS_ARTIFACT, path.join(directory, COUNTS_FILE));

export function ghDownload(repository) {
  return (runId) => {
    const directory = mkdtempSync(path.join(tmpdir(), "test-counts-"));
    const result = spawnSync("gh", ["run", "download", String(runId), "--repo", repository, "--name", COUNTS_ARTIFACT, "--dir", directory], { encoding: "utf8" });
    if (result.status !== 0) return null;
    return downloadedCounts(directory);
  };
}

export function main(environment, { api = ghApi, download = ghDownload(environment.GITHUB_REPOSITORY), log = console.log, error = console.error } = {}) {
  const needs = JSON.parse(environment.CI_NEEDS);
  const context = contextOf(environment);
  if (context === null) {
    error(`✖ test-floor: CI result が扱うのは PR と main への push だけ（event ${environment.CI_EVENT}、ref ${environment.GITHUB_REF}）。`);
    return 1;
  }
  const repository = environment.GITHUB_REPOSITORY;
  let state;
  let baseline;
  let decreases;
  try {
    state = testedState(api(`repos/${repository}/commits/${environment.GITHUB_SHA}`));
    baseline = resolveBaseline({ api, download, repository, baseSha: state.parent });
    decreases = context.kind === "pull_request" ? pullRequestDecreases({ api, repository, number: context.number }) : mergedPullRequestDecreases({ api, repository, sha: environment.GITHUB_SHA });
  } catch (failure) {
    for (const problem of judgeResult(needs, context.kind)) error(problem);
    error(`✖ test-floor: 下限を決める GitHub の情報を読めなかった（${failure.message}）。CI result のジョブを再実行する。`);
    return 1;
  }
  const { problems, notes, counts } = judgeCi(needs, { kind: context.kind, baseline, decreases });
  for (const note of notes) log(note);
  if (problems.length > 0) {
    for (const problem of problems) error(problem);
    return 1;
  }
  mkdirSync(COUNTS_DIRECTORY, { recursive: true });
  writeFileSync(path.join(COUNTS_DIRECTORY, COUNTS_FILE), `${JSON.stringify({ sha: environment.GITHUB_SHA, ...state, counts }, null, 2)}\n`);
  if (isReused(needs, context.kind)) log(`CI result: 同じ親と内容を試した PR の CI（run ${needs[REUSE_JOB].outputs.run_id}）の結果を使い回した。`);
  log(`CI result: 成功（root ${counts.root}・api ${counts.api}・db ${counts.db} 件を ${COUNTS_ARTIFACT} に記録する）`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
