#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const PAGE_SIZE = 100;
const RUNS_SEARCH_LIMIT = 1000;
const JST_OFFSET = "+09:00";
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CI_WORKFLOW = "ci.yml";
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out"]);
const REVIEW_HEADING = /^## レビュー/u;
const TABLE_DELIMITER = /^\|[\s:|-]+\|?$/u;
const CONFLICT_REASON = "並列運用の競合の記録が機械で読める形で置かれていない（HIRANO-541 の記録の置き場所が未定）";
const USAGE = "使い方: node scripts/harness-metrics.mjs [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--format md|json] [--repo owner/name] [--base main]";

export const UNAVAILABLE_LABEL = "未取得";

const available = (value) => ({ ok: true, value });
const unavailable = (reason) => ({ ok: false, label: UNAVAILABLE_LABEL, reason });

function jstDate(instant) {
  return new Date(instant.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

function jstMidnight(date) {
  const parsed = /^\d{4}-\d{2}-\d{2}$/u.test(date) ? new Date(`${date}T00:00:00${JST_OFFSET}`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || jstDate(parsed) !== date) throw new Error(`日付は実在する YYYY-MM-DD（JST）で指定する: ${date}`);
  return parsed;
}

export function parseWindow({ since, until, now = new Date() }) {
  const end = until ? jstMidnight(until) : jstMidnight(jstDate(now));
  const start = since ? jstMidnight(since) : new Date(end.getTime() - 7 * DAY_MS);
  if (start >= end) throw new Error(`--since（${jstDate(start)}）は --until（${jstDate(end)}）より前にする`);
  return { since: start, until: end };
}

function tryRead(read) {
  try {
    return available(read());
  } catch (error) {
    return unavailable(error.message);
  }
}

function pageUrl(path, page) {
  return `${path}${path.includes("?") ? "&" : "?"}per_page=${PAGE_SIZE}&page=${page}`;
}

function readAll(fetchJson, path, { pick = (body) => body, stop = () => false } = {}) {
  const rows = [];
  for (let page = 1; ; page += 1) {
    const items = pick(fetchJson(pageUrl(path, page)));
    rows.push(...items);
    if (items.length < PAGE_SIZE || stop(items)) return rows;
  }
}

function inWindow(timestamp, { since, until }) {
  const instant = new Date(timestamp);
  return instant >= since && instant < until;
}

function readMergedPrs(fetchJson, repo, window) {
  const closed = readAll(fetchJson, `repos/${repo}/pulls?state=closed&sort=updated&direction=desc`, {
    stop: (items) => new Date(items.at(-1).updated_at) < window.since,
  });
  return closed.filter((pr) => pr.merged_at && inWindow(pr.merged_at, window)).sort((a, b) => a.number - b.number);
}

function readCiRuns(fetchJson, repo, from, to) {
  const path = `repos/${repo}/actions/workflows/${CI_WORKFLOW}/runs?event=pull_request&created=${from.toISOString()}..${to.toISOString()}`;
  let totalCount = 0;
  const runs = readAll(fetchJson, path, {
    pick: (body) => {
      totalCount = body.total_count;
      if (totalCount >= RUNS_SEARCH_LIMIT) {
        throw new Error(`CI の実行が ${totalCount} 件あり、GitHub の一覧の上限 ${RUNS_SEARCH_LIMIT} 件に届くので読み切れたか確かめられない。期間を短くする`);
      }
      return body.workflow_runs;
    },
  });
  if (runs.length < totalCount) throw new Error(`CI の実行が ${totalCount} 件あるのに ${runs.length} 件しか読めなかった`);
  return runs;
}

function classifyAttempt(conclusion, readJobs) {
  if (!FAILED_CONCLUSIONS.has(conclusion)) return { failed: false };
  const failedJobs = readJobs().filter((job) => FAILED_CONCLUSIONS.has(job.conclusion));
  const notStarted = failedJobs.length > 0 && failedJobs.every((job) => Array.isArray(job.steps) && job.steps.length === 0);
  return { failed: true, notStarted };
}

function readAttempt(fetchJson, repo, run, number) {
  const base = `repos/${repo}/actions/runs/${run.id}/attempts/${number}`;
  const outcome = tryRead(() => {
    const conclusion = number === run.run_attempt ? run.conclusion : fetchJson(base).conclusion;
    return classifyAttempt(conclusion, () => readAll(fetchJson, `${base}/jobs`, { pick: (body) => body.jobs }));
  });
  return { runId: run.id, headSha: run.head_sha, headBranch: run.head_branch, attempt: number, outcome };
}

function readCiAttempts(fetchJson, repo, window, prs) {
  const from = prs.reduce((earliest, { pr }) => (new Date(pr.created_at) < earliest ? new Date(pr.created_at) : earliest), window.since);
  const shas = new Set(prs.flatMap(({ commits }) => (commits.ok ? commits.value.map((commit) => commit.sha) : [])));
  return readCiRuns(fetchJson, repo, from, window.until)
    .filter((run) => shas.has(run.head_sha))
    .flatMap((run) => Array.from({ length: run.run_attempt }, (_, index) => readAttempt(fetchJson, repo, run, index + 1)));
}

export function collect({ fetchJson, repo, base, window }) {
  const prs = readMergedPrs(fetchJson, repo, window).map((pr) => ({
    pr,
    commits: tryRead(() => readAll(fetchJson, `repos/${repo}/pulls/${pr.number}/commits`)),
    timeline: tryRead(() => readAll(fetchJson, `repos/${repo}/issues/${pr.number}/timeline`)),
    reviewComments: tryRead(() => readAll(fetchJson, `repos/${repo}/pulls/${pr.number}/comments`)),
  }));
  const ciAttempts = prs.length === 0 ? available([]) : tryRead(() => readCiAttempts(fetchJson, repo, window, prs));
  const earliestMerged = prs.reduce((earliest, { pr }) => (new Date(pr.merged_at) < earliest ? new Date(pr.merged_at) : earliest), window.until);
  const baseCommits = tryRead(() => readAll(fetchJson, `repos/${repo}/commits?sha=${base}&since=${earliestMerged.toISOString()}`));
  return { repo, base, window, prs, ciAttempts, baseCommits };
}

function mapAvailable(result, compute) {
  return result.ok ? available(compute(result.value)) : result;
}

function ciCounts(pr, commits, ciAttempts) {
  const shas = new Set(commits.map((commit) => commit.sha));
  const own = ciAttempts.filter((run) => run.headBranch === pr.head.ref && shas.has(run.headSha));
  const missing = own.find((run) => !run.outcome.ok);
  if (missing) return unavailable(`CI の実行 ${missing.runId} の attempt ${missing.attempt} を読めない: ${missing.outcome.reason}`);
  const failed = own.map((run) => run.outcome.value).filter((outcome) => outcome.failed);
  const notStarted = failed.filter((outcome) => outcome.notStarted).length;
  return available({ failures: failed.length - notStarted, notStarted });
}

function outsideFences(lines) {
  let fence = null;
  return lines.map((line) => {
    const marker = /^\s*(`{3,}|~{3,})/u.exec(line)?.[1];
    if (marker && fence === null) {
      fence = marker[0];
      return null;
    }
    if (marker && marker[0] === fence) {
      fence = null;
      return null;
    }
    return fence === null ? line.trim() : null;
  });
}

function tableRowCounts(lines) {
  const isRow = (line) => line?.startsWith("|") ?? false;
  const counts = [];
  for (const [index, line] of lines.entries()) {
    if (line === null || !TABLE_DELIMITER.test(line) || !isRow(lines[index - 1])) continue;
    const end = lines.slice(index + 1).findIndex((row) => !isRow(row));
    counts.push(end === -1 ? lines.length - index - 1 : end);
  }
  return counts;
}

export function countReviewTableRows(body) {
  const lines = outsideFences((body ?? "").split(/\r?\n/u));
  const start = lines.findIndex((line) => line !== null && REVIEW_HEADING.test(line));
  if (start === -1) return unavailable("本文に「## レビュー」で始まる節がない");
  const end = lines.findIndex((line, index) => index > start && line !== null && /^#{1,2} /u.test(line));
  const counts = tableRowCounts(lines.slice(start + 1, end === -1 ? undefined : end));
  if (counts.length === 0) return unavailable("レビューの節に指摘の表がない（箇条書きや文章の記録は数えない）");
  return available(counts.reduce((sum, rows) => sum + rows, 0));
}

function commitOwners(prs) {
  const owners = new Map();
  const byCreation = [...prs].sort((a, b) => new Date(a.pr.created_at) - new Date(b.pr.created_at) || a.pr.number - b.pr.number);
  for (const { pr, commits } of byCreation) {
    for (const commit of commits.ok ? commits.value : []) if (!owners.has(commit.sha)) owners.set(commit.sha, pr.number);
  }
  return owners;
}

function extraCommitCount(pr, commits, owners) {
  const created = new Date(pr.created_at);
  return commits.filter((commit) => commit.parents.length < 2 && owners.get(commit.sha) === pr.number && new Date(commit.commit.committer.date) > created).length;
}

function readyMinutes(pr, timeline) {
  const readies = timeline.filter((event) => event.event === "ready_for_review");
  if (readies.length === 0) return 0;
  return (new Date(readies.at(-1).created_at) - new Date(pr.created_at)) / 60000;
}

function revertsPr(message, pr, repo) {
  const subject = message.split("\n")[0];
  const revertSubjects = [`Revert "${pr.title}"`, `Revert "${pr.title} (#${pr.number})"`];
  const bySubject = revertSubjects.some((revert) => subject === revert || subject.startsWith(`${revert} `));
  const byCommit = Boolean(pr.merge_commit_sha) && message.includes(`This reverts commit ${pr.merge_commit_sha}`);
  const byPrLink = message.split("\n").some((line) => line.trim() === `Reverts ${repo}#${pr.number}`);
  return bySubject || byCommit || byPrLink;
}

function isReverted(pr, baseCommits, repo) {
  const merged = new Date(pr.merged_at);
  return baseCommits.some(({ commit }) => new Date(commit.committer.date) > merged && revertsPr(commit.message, pr, repo));
}

export function measure({ repo, prs, ciAttempts, baseCommits }) {
  const owners = commitOwners(prs);
  return prs.map(({ pr, commits, timeline, reviewComments }) => {
    const ci = [commits, ciAttempts].find((result) => !result.ok) ?? ciCounts(pr, commits.value, ciAttempts.value);
    return {
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      mergedAt: pr.merged_at,
      ciFailures: mapAvailable(ci, (counts) => counts.failures),
      ciNotStarted: mapAvailable(ci, (counts) => counts.notStarted),
      reviewFindings: countReviewTableRows(pr.body),
      reviewComments: mapAvailable(reviewComments, (comments) => comments.filter((comment) => !comment.in_reply_to_id).length),
      extraCommits: mapAvailable(commits, (commitList) => extraCommitCount(pr, commitList, owners)),
      reverted: mapAvailable(baseCommits, (list) => isReverted(pr, list, repo)),
      readyMinutes: mapAvailable(timeline, (events) => readyMinutes(pr, events)),
      conflicts: unavailable(CONFLICT_REASON),
    };
  });
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

const METRICS = [
  { key: "ciFailures", label: "CI 失敗", kind: "count" },
  { key: "ciNotStarted", label: "CI 未起動", kind: "count" },
  { key: "reviewFindings", label: "指摘（本文の表）", kind: "count" },
  { key: "reviewComments", label: "行コメント", kind: "count" },
  { key: "extraCommits", label: "作成後の追加コミット", kind: "count" },
  { key: "reverted", label: "revert", kind: "flag" },
  { key: "readyMinutes", label: "ready まで（分）", kind: "minutes" },
  { key: "conflicts", label: "並列の競合", kind: "count" },
];

export function summarize(rows) {
  return Object.fromEntries(
    METRICS.map(({ key, kind }) => {
      const values = rows.map((row) => row[key]).filter((metric) => metric.ok).map((metric) => metric.value);
      if (values.length === 0) return [key, unavailable(rows.length === 0 ? "対象の PR がない" : "どの PR でも取得できなかった")];
      const measured = { measured: values.length, total: rows.length };
      if (kind === "flag") return [key, available({ ...measured, count: values.filter(Boolean).length })];
      if (kind === "minutes") return [key, available({ ...measured, median: median(values) })];
      const sum = values.reduce((total, value) => total + value, 0);
      return [key, available({ ...measured, sum, prsWithAny: values.filter((value) => value > 0).length, median: median(values) })];
    }),
  );
}

function formatValue(metric, kind) {
  if (!metric.ok) return UNAVAILABLE_LABEL;
  if (kind === "flag") return metric.value ? "あり" : "なし";
  if (kind === "minutes") return Math.round(metric.value).toString();
  return metric.value.toString();
}

function formatSummary(metric, kind) {
  if (!metric.ok) return UNAVAILABLE_LABEL;
  const { measured, total } = metric.value;
  const coverage = measured === total ? "" : `（${measured}/${total} 本で取得）`;
  if (kind === "flag") return `${metric.value.count} 本${coverage}`;
  if (kind === "minutes") return `中央値 ${Math.round(metric.value.median)} 分${coverage}`;
  return `合計 ${metric.value.sum}、1以上の PR ${metric.value.prsWithAny} 本、中央値 ${metric.value.median}${coverage}`;
}

function escapeCell(text) {
  return text.replaceAll("|", "\\|").replaceAll(/\r?\n/gu, " ");
}

function unavailableReasons(rows) {
  if (rows.length === 0) return ["すべての指標: 対象の PR がない"];
  const byReason = new Map();
  for (const row of rows) {
    for (const { key, label } of METRICS) {
      if (row[key].ok) continue;
      const reason = `${label}: ${row[key].reason}`;
      byReason.set(reason, [...(byReason.get(reason) ?? []), `#${row.number}`]);
    }
  }
  return [...byReason].map(([reason, numbers]) => `${reason}（${numbers.length === rows.length ? "全 PR" : numbers.join("、")}）`);
}

export function toMarkdown(report) {
  const { repo, window, rows, summary } = report;
  const lastDay = jstDate(new Date(window.until.getTime() - DAY_MS));
  const lines = [`# PR の品質指標 ${jstDate(window.since)} 〜 ${lastDay}（JST）`, "", `対象: ${repo} で期間内にマージされた PR ${rows.length} 本。`, ""];
  lines.push("## 週の集計", "", "| 指標 | 値 |", "|---|---|");
  for (const { key, label, kind } of METRICS) lines.push(`| ${label} | ${formatSummary(summary[key], kind)} |`);
  lines.push("", "## PR ごと", "", `| PR | タイトル | ${METRICS.map(({ label }) => label).join(" | ")} |`, `|---|---|${METRICS.map(() => "---").join("|")}|`);
  for (const row of rows) {
    const cells = METRICS.map(({ key, kind }) => formatValue(row[key], kind)).join(" | ");
    lines.push(`| #${row.number} | ${escapeCell(row.title)} | ${cells} |`);
  }
  lines.push("", "## 未取得の理由", "", ...unavailableReasons(rows).map((reason) => `- ${reason}`));
  return `${lines.join("\n")}\n`;
}

export function toJson(report) {
  const { repo, base, window, rows, summary } = report;
  return `${JSON.stringify({ repo, base, since: window.since.toISOString(), until: window.until.toISOString(), summary, rows }, null, 2)}\n`;
}

export function buildReport(raw) {
  const rows = measure(raw);
  return { repo: raw.repo, base: raw.base, window: raw.window, rows, summary: summarize(rows) };
}

function ghFetchJson(path) {
  try {
    const output = execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
    return JSON.parse(output);
  } catch (error) {
    const detail = (error.stderr ?? error.message).toString().trim().split("\n")[0];
    throw new Error(`gh api ${path} が失敗した: ${detail}`);
  }
}

const OPTION_NAMES = ["--since", "--until", "--repo", "--base", "--format"];

function parseArgs(argv) {
  const options = { repo: "dooochi8/minori_v2", base: "main", format: "md" };
  for (let index = 0; index < argv.length; index += 2) {
    const [name, value] = [argv[index], argv[index + 1]];
    if (!OPTION_NAMES.includes(name)) throw new Error(`不明な引数: ${name}。${USAGE}`);
    if (value === undefined || value.startsWith("--")) throw new Error(`${name} に値がない。${USAGE}`);
    options[name.slice(2)] = value;
  }
  if (!["md", "json"].includes(options.format)) throw new Error(`--format は md か json: ${options.format}`);
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    const window = parseWindow(options);
    const report = buildReport(collect({ fetchJson: ghFetchJson, repo: options.repo, base: options.base, window }));
    process.stdout.write(options.format === "json" ? toJson(report) : toMarkdown(report));
  } catch (error) {
    console.error(`harness-metrics: ${error.message}`);
    process.exitCode = 1;
  }
}
