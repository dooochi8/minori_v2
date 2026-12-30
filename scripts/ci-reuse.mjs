#!/usr/bin/env node
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { COUNTS_ARTIFACT, ghApi, ghDownload, parseRecord, successfulRun, testedState } from "./ci-result.mjs";

export const MAX_AGE_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
export const COMMIT_FILES_LIMIT = 300;
export const FULL_RUN_FILES = {
  "pnpm-lock.yaml": "依存の cache を main に残すため",
  ".github/workflows/ci.yml": "main でだけ通る経路を試すため",
  "scripts/ci-result.mjs": "main でだけ通る経路を試すため",
  "scripts/ci-reuse.mjs": "main でだけ通る経路を試すため",
};
const PULL_NUMBER = / \(#(\d+)\)$/u;

const miss = (reason) => ({ reused: null, reason });

export function decideReuse({ api, download, repository, sha, attempt, cachesReady, now }) {
  if (attempt !== "1") return miss(`人が再実行した（${attempt} 回目）`);
  if (!cachesReady) return miss("ブラウザ用の OS パッケージの cache が main にない");
  const commit = api(`repos/${repository}/commits/${sha}`);
  if (commit.files.length >= COMMIT_FILES_LIMIT) return miss(`変わったファイルが ${COMMIT_FILES_LIMIT} 件以上あり、一覧を全部は読めない`);
  const changed = commit.files.find((file) => Object.hasOwn(FULL_RUN_FILES, file.filename))?.filename;
  if (changed !== undefined) return miss(`${changed} が変わった（${FULL_RUN_FILES[changed]}）`);
  const number = PULL_NUMBER.exec(commit.commit.message.split("\n", 1)[0])?.[1];
  if (number === undefined) return miss("コミットの題名に PR の番号がない");
  const pull = api(`repos/${repository}/pulls/${number}`);
  if (pull.merged_at === null || pull.merge_commit_sha !== sha) return miss(`PR #${number} のマージで作られたコミットではない`);
  const run = successfulRun(api, repository, { sha: pull.head.sha, event: "pull_request" });
  if (run === null) return miss(`PR #${number} の最後のコミットに成功した CI がない`);
  const recent = now - Date.parse(run.created_at) <= MAX_AGE_HOURS * HOUR_MS;
  if (!recent) return miss(`run ${run.id} が ${MAX_AGE_HOURS} 時間以内に始まったと確かめられない`);
  const record = parseRecord(download(run.id));
  if (record === null) return miss(`run ${run.id} に読める記録（artifact ${COUNTS_ARTIFACT}）がない`);
  const { parent, tree } = testedState(commit);
  if (record.parent !== parent) return miss(`run ${run.id} は別の main（${record.parent}）の上で試した`);
  if (record.tree !== tree) return miss(`run ${run.id} が試した内容と違う`);
  return { reused: { runId: run.id, number, counts: record.counts } };
}

export function main(environment, { api = ghApi, download = ghDownload(environment.GITHUB_REPOSITORY), log = console.log, now = Date.now() } = {}) {
  try {
    const { reused, reason } = decideReuse({
      api,
      download,
      repository: environment.GITHUB_REPOSITORY,
      sha: environment.GITHUB_SHA,
      attempt: environment.GITHUB_RUN_ATTEMPT,
      cachesReady: environment.CHROMIUM_PACKAGES_CACHED === "true" && environment.WEBKIT_PACKAGES_CACHED === "true",
      now,
    });
    if (reused === null) {
      log(`ci-reuse: 全部のジョブを動かす。${reason}。`);
      return 0;
    }
    appendFileSync(environment.GITHUB_OUTPUT, `reused=${JSON.stringify(reused)}\n`);
    log(`ci-reuse: PR #${reused.number} の CI（run ${reused.runId}）が同じ親と内容で通っているので、結果を使い回す。`);
  } catch (failure) {
    log(`::warning::ci-reuse: 全部のジョブを動かす。使い回せるかを調べられなかった（${failure.message}）。`);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.env);
}
