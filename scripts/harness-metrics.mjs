#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const PAGE_SIZE = 100;
const JST_OFFSET = "+09:00";
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const CI_WORKFLOW = "ci.yml";
const FAILED_CONCLUSIONS = new Set(["failure", "timed_out"]);
const REVIEW_HEADING = /^## レビュー/u;
const CONFLICT_REASON = "並列運用の競合の記録が機械で読める形で置かれていない（HIRANO-541 の記録の置き場所が未定）";

export const UNAVAILABLE_LABEL = "未取得";

export const available = (value) => ({ ok: true, value });
export const unavailable = (reason) => ({ ok: false, reason });

function jstMidnight(date) {
  const parsed = new Date(`${date}T00:00:00${JST_OFFSET}`);
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date) || Number.isNaN(parsed.getTime())) throw new Error(`日付は YYYY-MM-DD（JST）で指定する: ${date}`);
  return parsed;
}

function jstDate(instant) {
  return new Date(instant.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10);
}

export function parseWindow({ since, until, now = new Date() }) {
  const end = until ? jstMidnight(until) : jstMidnight(jstDate(now));
  const start = since ? jstMidnight(since) : new Date(end.getTime() - 7 * DAY_MS);
  if (start >= end) throw new Error(`--since（${jstDate(start)}）は --until（${jstDate(end)}）より前にする`);
  return { since: start, until: end };
}

function attempt(read) {
  try {
    return available(read());
  } catch (error) {
    return unavailable(error.message);
  }
}

function readAll(fetchJson, path, pick = (body) => body, stop = () => false) {
  const separator = path.includes("?") ? "&" : "?";
  const rows = [];
  for (let page = 1; ; page += 1) {
    const items = pick(fetchJson(`${path}${separator}per_page=${PAGE_SIZE}&page=${page}`));
    rows.push(...items);
    if (items.length < PAGE_SIZE || stop(items)) return rows;
  }
}

function inWindow(timestamp, { since, until }) {
  const instant = new Date(timestamp);
  return instant >= since && instant < until;
}

function readMergedPrs(fetchJson, repo, window) {
  const closed = readAll(fetchJson, `repos/${repo}/pulls?state=closed&sort=updated&direction=desc`, (body) => body, (items) => new Date(items.at(-1).updated_at) < window.since);
  return closed.filter((pr) => pr.merged_at && inWindow(pr.merged_at, window)).sort((a, b) => a.number - b.number);
}

function readCiAttempts(fetchJson, repo, from, headShas) {
  const runs = readAll(fetchJson, `repos/${repo}/actions/workflows/${CI_WORKFLOW}/runs?event=pull_request&created=>=${from.toISOString()}`, (body) => body.workflow_runs);
  return runs
    .filter((run) => headShas.has(run.head_sha))
    .flatMap((run) =>
      Array.from({ length: run.run_attempt }, (_, index) => {
        const number = index + 1;
        const conclusion = number === run.run_attempt ? run.conclusion : fetchJson(`repos/${repo}/actions/runs/${run.id}/attempts/${number}`).conclusion;
        const jobs = FAILED_CONCLUSIONS.has(conclusion) ? attempt(() => readAll(fetchJson, `repos/${repo}/actions/runs/${run.id}/attempts/${number}/jobs`, (body) => body.jobs)) : null;
        return { runId: run.id, headSha: run.head_sha, attempt: number, conclusion, jobs };
      }),
    );
}

export function collect({ fetchJson, repo, base, window }) {
  const prs = readMergedPrs(fetchJson, repo, window).map((pr) => ({
    pr,
    commits: attempt(() => readAll(fetchJson, `repos/${repo}/pulls/${pr.number}/commits`)),
    timeline: attempt(() => readAll(fetchJson, `repos/${repo}/issues/${pr.number}/timeline`)),
    reviewComments: attempt(() => readAll(fetchJson, `repos/${repo}/pulls/${pr.number}/comments`)),
  }));
  const earliestCreated = prs.reduce((earliest, { pr }) => (new Date(pr.created_at) < earliest ? new Date(pr.created_at) : earliest), window.since);
  const headShas = new Set(prs.flatMap(({ commits }) => (commits.ok ? commits.value.map((commit) => commit.sha) : [])));
  const ciAttempts = prs.length === 0 ? available([]) : attempt(() => readCiAttempts(fetchJson, repo, earliestCreated, headShas));
  const earliestMerged = prs.reduce((earliest, { pr }) => (new Date(pr.merged_at) < earliest ? new Date(pr.merged_at) : earliest), window.until);
  const baseCommits = attempt(() => readAll(fetchJson, `repos/${repo}/commits?sha=${base}&since=${earliestMerged.toISOString()}`));
  return { repo, base, window, prs, ciAttempts, baseCommits };
}

function mapAvailable(result, compute) {
  return result.ok ? available(compute(result.value)) : result;
}

function ciCounts(commits, ciAttempts) {
  const shas = new Set(commits.map((commit) => commit.sha));
  const failed = ciAttempts.filter((run) => shas.has(run.headSha) && FAILED_CONCLUSIONS.has(run.conclusion));
  const missingJobs = failed.find((run) => !run.jobs.ok);
  if (missingJobs) return unavailable(`CI の実行 ${missingJobs.runId} の attempt ${missingJobs.attempt} のジョブを読めない: ${missingJobs.jobs.reason}`);
  const notStarted = failed.filter((run) => {
    const failedJobs = run.jobs.value.filter((job) => FAILED_CONCLUSIONS.has(job.conclusion));
    return failedJobs.length > 0 && failedJobs.every((job) => job.steps.length === 0);
  }).length;
  return available({ failures: failed.length - notStarted, notStarted });
}

export function countReviewTableRows(body) {
  const lines = (body ?? "").split(/\r?\n/u);
  const start = lines.findIndex((line) => REVIEW_HEADING.test(line.trim()));
  if (start === -1) return unavailable("本文に「## レビュー」で始まる節がない");
  const end = lines.findIndex((line, index) => index > start && /^#{1,2} /u.test(line));
  const rows = lines.slice(start + 1, end === -1 ? undefined : end).filter((line) => line.trim().startsWith("|"));
  if (rows.length < 2 || !/^\|[\s:|-]+\|?$/u.test(rows[1].trim())) return unavailable("レビューの節に指摘の表がない（箇条書きや文章の記録は数えない）");
  return available(rows.length - 2);
}

function extraCommitCount(pr, commits) {
  const created = new Date(pr.created_at);
  return commits.filter((commit) => commit.parents.length < 2 && new Date(commit.commit.committer.date) > created).length;
}

function readyMinutes(pr, timeline) {
  const readies = timeline.filter((event) => event.event === "ready_for_review");
  if (readies.length === 0) return 0;
  return (new Date(readies.at(-1).created_at) - new Date(pr.created_at)) / 60000;
}

function isReverted(pr, baseCommits) {
  const merged = new Date(pr.merged_at);
  return baseCommits.some(({ commit }) => {
    const message = commit.message;
    return new Date(commit.committer.date) > merged && ((pr.merge_commit_sha && message.includes(`This reverts commit ${pr.merge_commit_sha}`)) || message.startsWith(`Revert "${pr.title}`));
  });
}

export function measure({ prs, ciAttempts, baseCommits }) {
  return prs.map(({ pr, commits, timeline, reviewComments }) => {
    const ci = [commits, ciAttempts].find((result) => !result.ok) ?? ciCounts(commits.value, ciAttempts.value);
    return {
      number: pr.number,
      title: pr.title,
      url: pr.html_url,
      mergedAt: pr.merged_at,
      ciFailures: ci.ok ? available(ci.value.failures) : ci,
      ciNotStarted: ci.ok ? available(ci.value.notStarted) : ci,
      reviewFindings: countReviewTableRows(pr.body),
      reviewComments: mapAvailable(reviewComments, (comments) => comments.filter((comment) => !comment.in_reply_to_id).length),
      extraCommits: mapAvailable(commits, (commitList) => extraCommitCount(pr, commitList)),
      reverted: mapAvailable(baseCommits, (list) => isReverted(pr, list)),
      readyMinutes: mapAvailable(timeline, (events) => readyMinutes(pr, events)),
      conflicts: unavailable(CONFLICT_REASON),
    };
  });
}

function median(values) {
  if (values.length === 0) return null;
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
      if (values.length === 0) return [key, unavailable(rows.length === 0 ? "対象の PR がない" : rows[0][key].reason)];
      const measured = { measured: values.length, total: rows.length };
      if (kind === "flag") return [key, available({ ...measured, count: values.filter(Boolean).length })];
      if (kind === "minutes") return [key, available({ ...measured, median: median(values) })];
      return [key, available({ ...measured, sum: values.reduce((sum, value) => sum + value, 0), prsWithAny: values.filter((value) => value > 0).length, median: median(values) })];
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
  return text.replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function toMarkdown(report) {
  const { repo, window, rows, summary } = report;
  const lines = [`# PR の品質指標 ${jstDate(window.since)} 〜 ${jstDate(new Date(window.until.getTime() - DAY_MS))}（JST）`, "", `対象: ${repo} で期間内にマージされた PR ${rows.length} 本。`, ""];
  lines.push("## 週の集計", "", "| 指標 | 値 |", "|---|---|");
  for (const { key, label, kind } of METRICS) lines.push(`| ${label} | ${formatSummary(summary[key], kind)} |`);
  lines.push("", "## PR ごと", "", `| PR | タイトル | ${METRICS.map(({ label }) => label).join(" | ")} |`, `|---|---|${METRICS.map(() => "---").join("|")}|`);
  for (const row of rows) lines.push(`| #${row.number} | ${escapeCell(row.title)} | ${METRICS.map(({ key, kind }) => formatValue(row[key], kind)).join(" | ")} |`);
  const reasons = [...new Set(rows.flatMap((row) => METRICS.map(({ key, label }) => (row[key].ok ? null : `${label}: ${row[key].reason}`)).filter(Boolean)))];
  if (reasons.length > 0) lines.push("", "## 未取得の理由", "", ...reasons.map((reason) => `- ${reason}`));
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
    return JSON.parse(execFileSync("gh", ["api", path], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 }));
  } catch (error) {
    const detail = (error.stderr ?? error.message).toString().trim().split("\n")[0];
    throw new Error(`gh api ${path} が失敗した: ${detail}`);
  }
}

function parseArgs(argv) {
  const options = { repo: "dooochi8/minori_v2", base: "main", format: "md" };
  for (let index = 0; index < argv.length; index += 2) {
    const [name, value] = [argv[index], argv[index + 1]];
    if (!["--since", "--until", "--repo", "--base", "--format"].includes(name) || value === undefined) throw new Error(`使い方: node scripts/harness-metrics.mjs [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--format md|json] [--repo owner/name] [--base main]（不明な引数: ${name}）`);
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
