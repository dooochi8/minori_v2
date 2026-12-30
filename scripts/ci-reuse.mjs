#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { COUNTS_ARTIFACT, WORKFLOW_FILE, ghApi, ghDownload, parseRecord, testedState } from "./ci-result.mjs";

export const MAX_AGE_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
export const COMMIT_FILES_LIMIT = 300;
export const ALWAYS_TESTED = {
  "pnpm-lock.yaml": "依存の cache を main に残す",
  "docs/verification/phase0/evidence-matrix.json": "squash で消えたコミットを指していないかを main で確かめる",
};
const PULL_NUMBER = / \(#(\d+)\)$/u;

const miss = (reason) => ({ hit: false, reason });

function matchingRun({ runs, download, state, now }) {
  const reasons = [];
  for (const run of runs) {
    const recent = now - Date.parse(run.updated_at) <= MAX_AGE_HOURS * HOUR_MS;
    if (!recent) {
      reasons.push(`run ${run.id} が ${MAX_AGE_HOURS} 時間以内に終わったと確かめられない`);
      continue;
    }
    const text = download(run.id);
    const record = text === null ? null : parseRecord(text);
    if (record === null) reasons.push(`run ${run.id} に読める記録（artifact ${COUNTS_ARTIFACT}）がない`);
    else if (record.parent !== state.parent) reasons.push(`run ${run.id} は別の main（${record.parent}）の上で試した`);
    else if (record.tree !== state.tree) reasons.push(`run ${run.id} が試した内容と違う`);
    else return { hit: true, runId: run.id, counts: record.counts };
  }
  return miss(reasons.join("、"));
}

export function decideReuse({ api, download, repository, sha, attempt, cachesReady, now }) {
  if (attempt !== "1") return miss(`人が再実行した（${attempt} 回目）`);
  if (!cachesReady) return miss("ブラウザ用の OS パッケージの cache が main にないので、全部動かして残す");
  const commit = api(`repos/${repository}/commits/${sha}`);
  if (commit.files.length >= COMMIT_FILES_LIMIT) return miss(`変わったファイルが ${COMMIT_FILES_LIMIT} 件以上あり、一覧を全部は読めない`);
  const changed = commit.files.find((file) => Object.hasOwn(ALWAYS_TESTED, file.filename))?.filename;
  if (changed !== undefined) return miss(`${changed} が変わったので、全部動かして${ALWAYS_TESTED[changed]}`);
  const number = PULL_NUMBER.exec(commit.commit.message.split("\n", 1)[0])?.[1];
  if (number === undefined) return miss("コミットの題名に PR の番号がない");
  const pull = api(`repos/${repository}/pulls/${number}`);
  if (pull.merged_at === null || pull.merge_commit_sha !== sha) return miss(`PR #${number} のマージで作られたコミットではない`);
  const runs = api(`repos/${repository}/actions/workflows/${WORKFLOW_FILE}/runs?head_sha=${pull.head.sha}&event=pull_request&status=success&per_page=10`).workflow_runs ?? [];
  if (runs.length === 0) return miss(`PR #${number} の最後のコミットに成功した CI がない`);
  return matchingRun({ runs, download, state: testedState(commit), now });
}

export function main(environment, { api = ghApi, download = ghDownload(environment.GITHUB_REPOSITORY), log = console.log, now = Date.now() } = {}) {
  let decision;
  try {
    decision = decideReuse({
      api,
      download,
      repository: environment.GITHUB_REPOSITORY,
      sha: environment.GITHUB_SHA,
      attempt: environment.GITHUB_RUN_ATTEMPT,
      cachesReady: environment.CHROMIUM_PACKAGES_CACHED === "true" && environment.WEBKIT_PACKAGES_CACHED === "true",
      now,
    });
  } catch (failure) {
    decision = miss(`GitHub の情報を読めなかった（${failure.message}）`);
  }
  if (!decision.hit) {
    log(`ci-reuse: 全部のジョブを動かす。${decision.reason}。`);
    appendFileSync(environment.GITHUB_OUTPUT, "hit=false\n");
    return 0;
  }
  log(`ci-reuse: PR の CI（run ${decision.runId}）が同じ親と内容で通っているので、結果を使い回す。`);
  appendFileSync(environment.GITHUB_OUTPUT, `hit=true\nrun_id=${decision.runId}\ncounts=${JSON.stringify(decision.counts)}\n`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
