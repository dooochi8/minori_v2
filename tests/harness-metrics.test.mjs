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
const prsRoute = `repos/${repo}/pulls?direction=desc&sort=updated&state=closed`;
const runsRoute = `repos/${repo}/actions/workflows/ci.yml/runs?created=2026-12-07T15:00:00.000Z..2026-12-14T15:00:00.000Z&event=pull_request`;
const baseCommitsRoute = `repos/${repo}/commits?sha=main&since=2026-12-08T03:00:00.000Z`;

const reviewBody = [
  "## Purpose",
  "",
  "| 前の節 | 数えない |",
  "|---|---|",
  "| x | x |",
  "",
  "## レビューと対応",
  "",
  "### thermos",
  "",
  "| 指摘 | 重大度 | 対応 |",
  "|---|---|---|",
  "| a | High | 採用 |",
  "| b \\| c | Nit | 不採用 |",
  "",
  "### Opus",
  "",
  "| 重大度 | 指摘 |",
  "| :-- | --: |",
  "| Low | d |",
  "",
  "```",
  "| 例 | コードの中 |",
  "|---|---|",
  "| e | e |",
  "```",
  "",
  "## Risks and follow-ups",
  "",
  "| not | counted |",
  "|---|---|",
  "| z | z |",
].join("\n");

function commit(sha, date, parents = 1) {
  return { sha, parents: Array.from({ length: parents }, (_, index) => ({ sha: `${sha}-p${index}` })), commit: { committer: { date }, message: `m ${sha}` } };
}

function job(conclusion, steps) {
  return { name: "j", conclusion, ...(steps === undefined ? {} : { steps: Array.from({ length: steps }, () => ({})) }) };
}

function runs(workflowRuns, totalCount = workflowRuns.length) {
  return { total_count: totalCount, workflow_runs: workflowRuns };
}

function pr(number, fields) {
  return { number, html_url: `u${number}`, body: "", head: { ref: `branch-${number}` }, merge_commit_sha: `m${number}`, ...fields };
}

function fixture() {
  return {
    [prsRoute]: [
      pr(15, { title: "out", created_at: "2026-12-14T00:00:00Z", merged_at: "2026-12-14T15:00:00Z", updated_at: "2026-12-14T15:00:00Z" }),
      pr(12, { title: "feat: b (HIRANO-2)", body: "本文", created_at: "2026-12-09T00:00:00Z", merged_at: "2026-12-09T05:00:00Z", updated_at: "2026-12-09T05:00:00Z" }),
      pr(13, { title: "closed", created_at: "2026-12-09T00:00:00Z", merged_at: null, updated_at: "2026-12-09T04:00:00Z" }),
      pr(11, { title: "feat: a | x (HIRANO-1)", body: reviewBody, created_at: "2026-12-08T00:00:00Z", merged_at: "2026-12-08T03:00:00Z", updated_at: "2026-12-08T03:00:00Z" }),
      pr(10, { title: "old", created_at: "2026-12-01T00:00:00Z", merged_at: "2026-12-07T14:59:59Z", updated_at: "2026-12-07T14:59:59Z" }),
    ],
    [`repos/${repo}/pulls/11/commits`]: [commit("a0", "2026-12-07T23:00:00Z"), commit("a1", "2026-12-08T01:00:00Z"), commit("a2", "2026-12-08T02:00:00Z", 2), commit("a3", "2026-12-08T02:30:00Z")],
    [`repos/${repo}/pulls/12/commits`]: [commit("b0", "2026-12-08T23:00:00Z")],
    [`repos/${repo}/issues/11/timeline`]: [
      { event: "ready_for_review", created_at: "2026-12-08T01:00:00Z" },
      { event: "convert_to_draft", created_at: "2026-12-08T01:10:00Z" },
      { event: "ready_for_review", created_at: "2026-12-08T02:30:00Z" },
    ],
    [`repos/${repo}/issues/12/timeline`]: [{ event: "labeled", created_at: "2026-12-09T00:01:00Z" }],
    [`repos/${repo}/pulls/11/comments`]: [{ id: 1 }, { id: 2, in_reply_to_id: 1 }, { id: 3 }],
    [`repos/${repo}/pulls/12/comments`]: [],
    [runsRoute]: runs([
      { id: 100, head_sha: "a1", head_branch: "branch-11", run_attempt: 2, conclusion: "success" },
      { id: 101, head_sha: "a3", head_branch: "branch-11", run_attempt: 1, conclusion: "failure" },
      { id: 102, head_sha: "a3", head_branch: "branch-11", run_attempt: 1, conclusion: "cancelled" },
      { id: 103, head_sha: "zz", head_branch: "branch-11", run_attempt: 1, conclusion: "failure" },
      { id: 104, head_sha: "b0", head_branch: "branch-12", run_attempt: 1, conclusion: "success" },
      { id: 105, head_sha: "b0", head_branch: "branch-11", run_attempt: 1, conclusion: "failure" },
    ]),
    [`repos/${repo}/actions/runs/100/attempts/1`]: { conclusion: "failure" },
    [`repos/${repo}/actions/runs/100/attempts/1/jobs`]: { jobs: [job("failure", 0), job("skipped", 0)] },
    [`repos/${repo}/actions/runs/101/attempts/1/jobs`]: { jobs: [job("success", 5), job("failure", 7)] },
    [`repos/${repo}/actions/runs/105/attempts/1/jobs`]: { jobs: [job("failure", 3)] },
    [baseCommitsRoute]: [
      { commit: { committer: { date: "2026-12-10T00:00:00Z" }, message: 'Revert "feat: b (HIRANO-2) (#12)" (#14)\n\nThis reverts commit m12.' } },
      { commit: { committer: { date: "2026-12-08T03:00:00Z" }, message: "feat: a | x (HIRANO-1) (#11)" } },
    ],
  };
}

function respond(routes, url) {
  const [pathname, query = ""] = url.split("?");
  const params = new URLSearchParams(query);
  const page = Number(params.get("page") ?? "1");
  params.delete("page");
  params.delete("per_page");
  params.sort();
  const rest = decodeURIComponent(params.toString());
  const route = rest === "" ? pathname : `${pathname}?${rest}`;
  if (!(route in routes)) return { error: `想定外の取得: ${route}` };
  const body = routes[route];
  if (page === 1) return { route, body };
  if (Array.isArray(body)) return { route, body: [] };
  return { route, body: { ...body, workflow_runs: [], jobs: [] } };
}

function fakeFetcher(routes, failing = []) {
  const calls = [];
  const fetchJson = (url) => {
    calls.push(url);
    const { route, body, error } = respond(routes, url);
    if (error) throw new Error(error);
    if (failing.some((prefix) => route === prefix || route.startsWith(`${prefix}/`) || route.startsWith(`${prefix}?`))) throw new Error(`gh api ${route} が失敗した: HTTP 502`);
    return body;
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
  assert.throws(() => parseWindow({ since: "2026-02-30", until: "2026-03-05" }), /実在する/u);
});

test("期間内にマージされた PR だけを番号順に数え、--until の 0 時ちょうどのマージは含めない", () => {
  assert.deepEqual(report().rows.map((entry) => entry.number), [11, 12]);
});

test("PR の一覧は更新の新しい順に読み、期間より古い PR が出た頁で読むのをやめる", () => {
  const routes = fixture();
  const filler = Array.from({ length: 96 }, (_, index) => pr(500 + index, { title: "f", created_at: "2026-12-09T00:00:00Z", merged_at: null, updated_at: "2026-12-09T00:00:00Z" }));
  routes[prsRoute] = [...routes[prsRoute].slice(0, 4), ...filler, routes[prsRoute][4]];
  const { fetchJson, calls } = fakeFetcher(routes);
  collect({ fetchJson, repo, base: "main", window });
  assert.equal(calls.filter((call) => call.startsWith(`repos/${repo}/pulls?`)).length, 1);
});

test("CI の失敗は PR のブランチとコミットが合う実行だけを数え、再実行前の失敗も含め、ジョブが始まらなかった失敗は未起動に分ける", () => {
  const built = report();
  assert.deepEqual(row(built, 11).ciFailures, { ok: true, value: 1 });
  assert.deepEqual(row(built, 11).ciNotStarted, { ok: true, value: 1 });
  assert.deepEqual(row(built, 12).ciFailures, { ok: true, value: 0 });
});

test("ジョブにステップの記録がない失敗は未起動にしない", () => {
  const routes = fixture();
  routes[`repos/${repo}/actions/runs/100/attempts/1/jobs`] = { jobs: [job("failure")] };
  const built = report(routes);
  assert.deepEqual(row(built, 11).ciFailures, { ok: true, value: 2 });
  assert.deepEqual(row(built, 11).ciNotStarted, { ok: true, value: 0 });
});

test("積み重ねた PR が同じコミットを持つとき、CI の失敗は実行したブランチの PR だけに、追加コミットは先に作られた PR だけに数える", () => {
  const routes = fixture();
  routes[`repos/${repo}/pulls/12/commits`] = [commit("b0", "2026-12-08T23:00:00Z"), commit("a3", "2026-12-09T01:00:00Z")];
  const built = report(routes);
  assert.deepEqual(row(built, 11).ciFailures, { ok: true, value: 1 });
  assert.deepEqual(row(built, 12).ciFailures, { ok: true, value: 0 });
  assert.deepEqual(row(built, 11).extraCommits, { ok: true, value: 2 });
  assert.deepEqual(row(built, 12).extraCommits, { ok: true, value: 0 });
});

test("指摘は本文の「## レビュー」で始まる節にある表の行を合計し、コードの中と次の節の表は数えない", () => {
  assert.deepEqual(countReviewTableRows(reviewBody), { ok: true, value: 3 });
  assert.deepEqual(countReviewTableRows("## レビュー記録\n\n| 指摘 | 対応 |\n|---|---|\n"), { ok: true, value: 0 });
  assert.match(countReviewTableRows("## レビュー\n\n- Opus: Medium 2・Low 1 → 修正\n").reason, /指摘の表がない/u);
  assert.equal(countReviewTableRows("## Purpose\n\n## 自己レビュー\n\n| a | b |\n|---|---|\n| x | y |\n").ok, false);
  assert.equal(countReviewTableRows(null).ok, false);
  const fenced = ["## レビュー", "", "~~~", "## 中の見出し", "| a | b |", "|---|---|", "| x | y |", "~~~", "", "| 指摘 | 対応 |", "|---|---|", "| p | q |"].join("\n");
  assert.deepEqual(countReviewTableRows(fenced), { ok: true, value: 1 });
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

test("revert はタイトルの前方一致では判定せず、Revert ボタンの本文でも判定する", () => {
  const routes = fixture();
  const later = { committer: { date: "2026-12-11T00:00:00Z" } };
  routes[baseCommitsRoute] = [
    { commit: { ...later, message: 'Revert "feat: b (HIRANO-2) extra" (#20)' } },
    { commit: { ...later, message: 'Revert "feat: a | x (HIRANO-1)" (#21)\n\nReverts o/r#110' } },
  ];
  const built = report(routes);
  assert.deepEqual(row(built, 12).reverted, { ok: true, value: false });
  assert.deepEqual(row(built, 11).reverted, { ok: true, value: true });
  routes[baseCommitsRoute] = [{ commit: { ...later, message: "Revert (#22)\n\nReverts o/r#12" } }];
  const byLink = report(routes);
  assert.deepEqual(row(byLink, 12).reverted, { ok: true, value: true });
  assert.deepEqual(row(byLink, 11).reverted, { ok: true, value: false });
});

test("取得に失敗した指標は 0 にせず未取得と理由を出す", () => {
  const built = report(fixture(), [`repos/${repo}/actions/workflows/ci.yml/runs`, `repos/${repo}/pulls/12/commits`]);
  for (const entry of built.rows) {
    assert.equal(entry.ciFailures.ok, false);
    assert.equal(entry.ciFailures.label, UNAVAILABLE_LABEL);
    assert.match(entry.ciFailures.reason, /HTTP 502/u);
  }
  assert.equal(row(built, 12).extraCommits.ok, false);
  assert.deepEqual(row(built, 11).extraCommits, { ok: true, value: 2 });
  assert.equal(built.summary.ciFailures.ok, false);
  assert.deepEqual(built.summary.extraCommits, { ok: true, value: { measured: 1, total: 2, sum: 2, prsWithAny: 1, median: 2 } });
  const markdown = toMarkdown(built);
  assert.match(markdown, new RegExp(`\\| CI 失敗 \\| ${UNAVAILABLE_LABEL} \\|`, "u"));
  assert.match(markdown, /合計 2、1以上の PR 1 本、中央値 2（1\/2 本で取得）/u);
  assert.match(markdown, /- CI 失敗: gh api repos\/o\/r\/actions\/workflows\/ci\.yml\/runs.*HTTP 502（#11）/u);
  assert.match(markdown, /- 作成後の追加コミット: gh api repos\/o\/r\/pulls\/12\/commits が失敗した: HTTP 502（#12）/u);
});

test("前の attempt やジョブを読めない実行があれば、その PR の CI 指標だけを未取得にする", () => {
  for (const [failing, runId] of [
    [`repos/${repo}/actions/runs/101/attempts/1/jobs`, 101],
    [`repos/${repo}/actions/runs/100/attempts/1`, 100],
  ]) {
    const built = report(fixture(), [failing]);
    assert.match(row(built, 11).ciFailures.reason, new RegExp(`CI の実行 ${runId} の attempt 1 を読めない`, "u"));
    assert.deepEqual(row(built, 12).ciFailures, { ok: true, value: 0 });
  }
});

test("CI の実行が一覧の上限 1000 件に届いたら、少ない数を出さず未取得にする", () => {
  const routes = fixture();
  for (const total of [1000, 1001]) {
    routes[runsRoute] = runs(routes[runsRoute].workflow_runs, total);
    const { fetchJson, calls } = fakeFetcher(routes);
    const built = buildReport(collect({ fetchJson, repo, base: "main", window }));
    assert.equal(built.summary.ciFailures.ok, false);
    assert.match(row(built, 11).ciFailures.reason, new RegExp(`${total} 件あり、GitHub の一覧の上限 1000 件に届く`, "u"));
    assert.equal(calls.filter((call) => call.includes("/runs?")).length, 1);
  }
});

test("並列運用の競合は記録の置き場所がないので常に未取得にする", () => {
  const built = report();
  assert.equal(built.summary.conflicts.ok, false);
  assert.match(toMarkdown(built), /- 並列の競合: 並列運用の競合の記録が.*（全 PR）/u);
});

test("期間にマージされた PR がなければ、どの指標も 0 にせず未取得にする", () => {
  const routes = fixture();
  routes[prsRoute] = [];
  const built = report(routes);
  assert.deepEqual(built.rows, []);
  for (const metric of Object.values(built.summary)) assert.deepEqual(metric, { ok: false, label: UNAVAILABLE_LABEL, reason: "対象の PR がない" });
  assert.match(toMarkdown(built), /対象: o\/r で期間内にマージされた PR 0 本。[\s\S]*- すべての指標: 対象の PR がない/u);
});

test("100件の頁が続く限り次の頁を読む", () => {
  const routes = fixture();
  routes[`repos/${repo}/pulls/11/comments`] = Array.from({ length: 100 }, (_, index) => ({ id: 1000 + index }));
  const { fetchJson, calls } = fakeFetcher(routes);
  const built = buildReport(collect({ fetchJson, repo, base: "main", window }));
  assert.deepEqual(row(built, 11).reviewComments, { ok: true, value: 100 });
  assert.ok(calls.includes(`repos/${repo}/pulls/11/comments?per_page=100&page=2`));
});

test("表と JSON は同じ数字を出し、タイトルの縦棒と改行をエスケープする", () => {
  const routes = fixture();
  routes[prsRoute][1].title = "feat: b\r\n(HIRANO-2)";
  const markdown = toMarkdown(report(routes));
  assert.match(markdown, /^# PR の品質指標 2026-12-08 〜 2026-12-14（JST）/u);
  assert.match(markdown, /\| #11 \| feat: a \\\| x \(HIRANO-1\) \| 1 \| 1 \| 3 \| 2 \| 2 \| なし \| 150 \| 未取得 \|/u);
  assert.match(markdown, /\| #12 \| feat: b \(HIRANO-2\) \|/u);
  const json = JSON.parse(toJson(report()));
  assert.equal(json.since, "2026-12-07T15:00:00.000Z");
  assert.deepEqual(json.rows.find((entry) => entry.number === 11).ciFailures, { ok: true, value: 1 });
  assert.equal(json.rows[0].conflicts.label, UNAVAILABLE_LABEL);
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
const respond = ${respond.toString()};
const result = ${failAll} ? { error: "x" } : respond(require(${JSON.stringify(routesFile)}), process.argv[3]);
if (result.error) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }
process.stdout.write(JSON.stringify(result.body));
`,
  );
  chmodSync(gh, 0o755);
  return { ...process.env, PATH: `${directory}${path.delimiter}${process.env.PATH}` };
}

function run(args, env = process.env) {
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
  for (const [args, message] of [
    [["--weeks", "2"], /不明な引数: --weeks。使い方/u],
    [["--since", "--until", "2026-12-15"], /--since に値がない/u],
    [["--format", "csv"], /md か json/u],
  ]) {
    const result = run(args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
});
