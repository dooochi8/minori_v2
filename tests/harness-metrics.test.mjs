import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { buildReport, collect, countReviewTableRows, parseWindow, toJson, toMarkdown, UNAVAILABLE_LABEL } from "../scripts/harness-metrics.mjs";

const script = fileURLToPath(new URL("../scripts/harness-metrics.mjs", import.meta.url));
const repo = "o/r";
const window = parseWindow({ since: "2026-12-08", until: "2026-12-15" });

const reviewBody = ["## Purpose", "", "x", "", "## レビューと対応", "", "| 指摘 | 重大度 | 対応 |", "|---|---|---|", "| a | High | 採用 |", "| b \\| c | Nit | 不採用 |", "", "## Risks and follow-ups", "", "| not | counted |", "|---|---|", "| z | z |"].join("\n");

function commit(sha, date, parents = 1) {
  return { sha, parents: Array.from({ length: parents }, (_, index) => ({ sha: `${sha}-p${index}` })), commit: { committer: { date }, message: `m ${sha}` } };
}

function job(conclusion, steps) {
  return { name: "j", conclusion, steps: Array.from({ length: steps }, () => ({})) };
}

function fixture() {
  return {
    [`repos/${repo}/pulls?state=closed&sort=updated&direction=desc`]: [
      { number: 12, title: "feat: b (HIRANO-2)", html_url: "u12", body: "本文", created_at: "2026-12-09T00:00:00Z", merged_at: "2026-12-09T05:00:00Z", updated_at: "2026-12-09T05:00:00Z", merge_commit_sha: "m12" },
      { number: 13, title: "closed", body: "", created_at: "2026-12-09T00:00:00Z", merged_at: null, updated_at: "2026-12-09T04:00:00Z" },
      { number: 11, title: "feat: a | x (HIRANO-1)", html_url: "u11", body: reviewBody, created_at: "2026-12-08T00:00:00Z", merged_at: "2026-12-08T03:00:00Z", updated_at: "2026-12-08T03:00:00Z", merge_commit_sha: "m11" },
      { number: 10, title: "old", body: "", created_at: "2026-12-01T00:00:00Z", merged_at: "2026-12-07T14:59:59Z", updated_at: "2026-12-07T14:59:59Z" },
    ],
    [`repos/${repo}/pulls/11/commits`]: [commit("a0", "2026-12-07T23:00:00Z"), commit("a1", "2026-12-08T01:00:00Z"), commit("a2", "2026-12-08T02:00:00Z", 2), commit("a3", "2026-12-08T02:30:00Z")],
    [`repos/${repo}/pulls/12/commits`]: [commit("b0", "2026-12-08T23:00:00Z")],
    [`repos/${repo}/issues/11/timeline`]: [{ event: "ready_for_review", created_at: "2026-12-08T01:00:00Z" }, { event: "convert_to_draft", created_at: "2026-12-08T01:10:00Z" }, { event: "ready_for_review", created_at: "2026-12-08T02:30:00Z" }],
    [`repos/${repo}/issues/12/timeline`]: [{ event: "labeled", created_at: "2026-12-09T00:01:00Z" }],
    [`repos/${repo}/pulls/11/comments`]: [{ id: 1 }, { id: 2, in_reply_to_id: 1 }, { id: 3 }],
    [`repos/${repo}/pulls/12/comments`]: [],
    [`repos/${repo}/actions/workflows/ci.yml/runs?event=pull_request&created=>=2026-12-07T15:00:00.000Z`]: {
      workflow_runs: [
        { id: 100, head_sha: "a1", run_attempt: 2, conclusion: "success" },
        { id: 101, head_sha: "a3", run_attempt: 1, conclusion: "failure" },
        { id: 102, head_sha: "a3", run_attempt: 1, conclusion: "cancelled" },
        { id: 103, head_sha: "zz", run_attempt: 1, conclusion: "failure" },
        { id: 104, head_sha: "b0", run_attempt: 1, conclusion: "success" },
      ],
    },
    [`repos/${repo}/actions/runs/100/attempts/1`]: { conclusion: "failure" },
    [`repos/${repo}/actions/runs/100/attempts/1/jobs`]: { jobs: [job("failure", 0), job("skipped", 0)] },
    [`repos/${repo}/actions/runs/101/attempts/1/jobs`]: { jobs: [job("success", 5), job("failure", 7)] },
    [`repos/${repo}/commits?sha=main&since=2026-12-08T03:00:00.000Z`]: [
      { commit: { committer: { date: "2026-12-10T00:00:00Z" }, message: 'Revert "feat: b (HIRANO-2) (#12)" (#14)\n\nThis reverts commit m12.' } },
      { commit: { committer: { date: "2026-12-08T03:00:00Z" }, message: "feat: a | x (HIRANO-1) (#11)" } },
    ],
  };
}

function fakeFetcher(routes, failing = []) {
  const calls = [];
  const fetchJson = (url) => {
    calls.push(url);
    const match = /^(.*?)[?&]per_page=100&page=(\d+)$/u.exec(url);
    const [route, page] = match ? [match[1], Number(match[2])] : [url, 1];
    if (failing.some((prefix) => route.startsWith(prefix))) throw new Error(`gh api ${route} が失敗した: HTTP 502`);
    if (!(route in routes)) throw new Error(`想定外の取得: ${route}`);
    const body = routes[route];
    if (page === 1) return body;
    return Array.isArray(body) ? [] : { workflow_runs: [], jobs: [] };
  };
  return { fetchJson, calls };
}

function report(routes = fixture(), failing = []) {
  return buildReport(collect({ fetchJson: fakeFetcher(routes, failing).fetchJson, repo, base: "main", window }));
}

function row(built, number) {
  return built.rows.find((entry) => entry.number === number);
}

test("期間は JST の日付で、--until の日の 0 時を含まない", () => {
  assert.equal(window.since.toISOString(), "2026-12-07T15:00:00.000Z");
  assert.equal(window.until.toISOString(), "2026-12-14T15:00:00.000Z");
  const defaults = parseWindow({ now: new Date("2026-12-15T00:30:00Z") });
  assert.deepEqual([defaults.since.toISOString(), defaults.until.toISOString()], ["2026-12-07T15:00:00.000Z", "2026-12-14T15:00:00.000Z"]);
  assert.throws(() => parseWindow({ since: "2026-12-15", until: "2026-12-15" }), /より前にする/u);
  assert.throws(() => parseWindow({ since: "12/08" }), /YYYY-MM-DD/u);
});

test("期間内にマージされた PR だけを番号順に数える", () => {
  assert.deepEqual(report().rows.map((entry) => entry.number), [11, 12]);
});

test("CI の失敗は PR のコミットの実行だけを数え、再実行前の失敗も含め、ジョブが始まらなかった失敗は未起動に分ける", () => {
  const built = report();
  assert.deepEqual(row(built, 11).ciFailures, { ok: true, value: 1 });
  assert.deepEqual(row(built, 11).ciNotStarted, { ok: true, value: 1 });
  assert.deepEqual(row(built, 12).ciFailures, { ok: true, value: 0 });
});

test("指摘は本文の「## レビュー」で始まる節の表の行を数え、次の節の表は数えない", () => {
  assert.deepEqual(countReviewTableRows(reviewBody), { ok: true, value: 2 });
  assert.deepEqual(countReviewTableRows("## レビュー記録\n\n| 指摘 | 対応 |\n| :-- | --: |\n| a | 採用 |\n"), { ok: true, value: 1 });
  assert.match(countReviewTableRows("## レビュー\n\n- Opus: Medium 2・Low 1 → 修正\n").reason, /指摘の表がない/u);
  assert.equal(countReviewTableRows("## Purpose\n\n## 自己レビュー\n\n| a | b |\n|---|---|\n| x | y |\n").ok, false);
  assert.deepEqual(countReviewTableRows("## レビューと対応\n\n| 指摘 | 対応 |\n|---|---|\n"), { ok: true, value: 0 });
  assert.equal(countReviewTableRows("## Purpose\n").ok, false);
  assert.equal(countReviewTableRows(null).ok, false);
});

test("行コメントは返信を除き、追加コミットは PR 作成後のマージ以外のコミットを数える", () => {
  const built = report();
  assert.deepEqual(row(built, 11).reviewComments, { ok: true, value: 2 });
  assert.deepEqual(row(built, 11).extraCommits, { ok: true, value: 2 });
  assert.deepEqual(row(built, 12).extraCommits, { ok: true, value: 0 });
});

test("ready までの時間は最後の ready_for_review まで、draft を経ていなければ 0", () => {
  const built = report();
  assert.deepEqual(row(built, 11).readyMinutes, { ok: true, value: 150 });
  assert.deepEqual(row(built, 12).readyMinutes, { ok: true, value: 0 });
});

test("マージ後の main に revert のコミットがあれば revert ありにする", () => {
  const built = report();
  assert.deepEqual(row(built, 12).reverted, { ok: true, value: true });
  assert.deepEqual(row(built, 11).reverted, { ok: true, value: false });
  assert.deepEqual(built.summary.reverted, { ok: true, value: { measured: 2, total: 2, count: 1 } });
});

test("取得に失敗した指標は 0 にせず未取得と理由を出す", () => {
  const built = report(fixture(), [`repos/${repo}/actions/`, `repos/${repo}/pulls/12/commits`]);
  for (const entry of built.rows) {
    assert.equal(entry.ciFailures.ok, false);
    assert.match(entry.ciFailures.reason, /HTTP 502/u);
  }
  assert.equal(row(built, 12).extraCommits.ok, false);
  assert.deepEqual(row(built, 11).extraCommits, { ok: true, value: 2 });
  assert.equal(built.summary.ciFailures.ok, false);
  assert.deepEqual(built.summary.extraCommits, { ok: true, value: { measured: 1, total: 2, sum: 2, prsWithAny: 1, median: 2 } });
  const markdown = toMarkdown(built);
  assert.match(markdown, new RegExp(`\\| CI 失敗 \\| ${UNAVAILABLE_LABEL} \\|`, "u"));
  assert.match(markdown, /合計 2、1以上の PR 1 本、中央値 2（1\/2 本で取得）/u);
  assert.match(markdown, /## 未取得の理由\n\n- CI 失敗: gh api repos\/o\/r\/actions\/workflows\/ci\.yml\/runs.* HTTP 502/u);
});

test("ジョブを読めない失敗の実行があれば、その PR の CI 指標を未取得にする", () => {
  const built = report(fixture(), [`repos/${repo}/actions/runs/101/attempts/1/jobs`]);
  assert.match(row(built, 11).ciFailures.reason, /実行 101 の attempt 1/u);
  assert.deepEqual(row(built, 12).ciFailures, { ok: true, value: 0 });
});

test("並列運用の競合は記録の置き場所がないので常に未取得にする", () => {
  const built = report();
  assert.equal(built.summary.conflicts.ok, false);
  assert.match(toMarkdown(built), /並列の競合: 並列運用の競合の記録が/u);
});

test("100件の頁が続く限り次の頁を読む", () => {
  const routes = fixture();
  const many = Array.from({ length: 100 }, (_, index) => ({ id: 1000 + index }));
  routes[`repos/${repo}/pulls/11/comments`] = many;
  const { fetchJson, calls } = fakeFetcher(routes);
  const built = buildReport(collect({ fetchJson, repo, base: "main", window }));
  assert.deepEqual(row(built, 11).reviewComments, { ok: true, value: 100 });
  assert.ok(calls.includes(`repos/${repo}/pulls/11/comments?per_page=100&page=2`));
});

test("表と JSON は同じ数字を出し、タイトルの縦棒をエスケープする", () => {
  const built = report();
  const markdown = toMarkdown(built);
  assert.match(markdown, /^# PR の品質指標 2026-12-08 〜 2026-12-14（JST）/u);
  assert.match(markdown, /\| #11 \| feat: a \\\| x \(HIRANO-1\) \| 1 \| 1 \| 2 \| 2 \| 2 \| なし \| 150 \| 未取得 \|/u);
  const json = JSON.parse(toJson(built));
  assert.equal(json.since, "2026-12-07T15:00:00.000Z");
  assert.deepEqual(json.rows.find((entry) => entry.number === 11).ciFailures, { ok: true, value: 1 });
  assert.equal(json.summary.ciFailures.value.sum, 1);
});

function fakeGh(routes, { failAll = false } = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), "harness-metrics-"));
  const routesFile = path.join(directory, "routes.json");
  writeFileSync(routesFile, JSON.stringify(routes));
  const gh = path.join(directory, "gh");
  writeFileSync(
    gh,
    `#!/usr/bin/env node
const routes = require(${JSON.stringify(routesFile)});
const url = process.argv[3];
const match = /^(.*?)[?&]per_page=100&page=(\\d+)$/.exec(url);
const route = match ? match[1] : url;
if (${failAll} || !(route in routes)) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
const body = routes[route];
process.stdout.write(JSON.stringify(Number(match?.[2] ?? 1) === 1 ? body : Array.isArray(body) ? [] : { workflow_runs: [], jobs: [] }));
`,
  );
  chmodSync(gh, 0o755);
  return { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}` };
}

function run(args, env) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8", env });
}

test("CLI は gh api で読み、表か JSON を標準出力に書く", () => {
  const routes = Object.fromEntries(Object.entries(fixture()).map(([key, value]) => [key.replace(`repos/${repo}/`, "repos/dooochi8/minori_v2/"), value]));
  const env = fakeGh(routes);
  const markdown = run(["--since", "2026-12-08", "--until", "2026-12-15"], env);
  assert.equal(markdown.status, 0, markdown.stderr);
  assert.match(markdown.stdout, /対象: dooochi8\/minori_v2 で期間内にマージされた PR 2 本。/u);
  const json = run(["--since", "2026-12-08", "--until", "2026-12-15", "--format", "json"], env);
  assert.equal(json.status, 0, json.stderr);
  assert.equal(JSON.parse(json.stdout).rows.length, 2);
});

test("CLI は PR の一覧を読めないときと引数の誤りで終了コード 1 にする", () => {
  const failed = run(["--since", "2026-12-08"], fakeGh({}, { failAll: true }));
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /harness-metrics: gh api repos\/dooochi8\/minori_v2\/pulls\?state=closed.*HTTP 404/u);
  assert.equal(failed.stdout, "");
  const badArgument = run(["--weeks", "2"], process.env);
  assert.equal(badArgument.status, 1);
  assert.match(badArgument.stderr, /使い方/u);
  const badFormat = run(["--format", "csv"], process.env);
  assert.match(badFormat.stderr, /md か json/u);
});
