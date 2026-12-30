import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CliInputError } from "../scripts/cli-input.mjs";
import { ANCESTOR_LIMIT, contextOf, downloadedCounts, judgeCi, judgeResult, main, mergedPullRequestDecreases, parseCounts, parseRecord, pullRequestDecreases, resolveBaseline } from "../scripts/ci-result.mjs";

const script = fileURLToPath(new URL("../scripts/ci-result.mjs", import.meta.url));
const success = { result: "success" };
const skipped = { result: "skipped" };
const TREE = "a".repeat(40);
const commitOn = (...parents) => ({ commit: { tree: { sha: TREE } }, parents: parents.map((sha) => ({ sha })) });
const baseline = { state: "found", runId: 7, counts: { root: 30, api: 30, db: 3 } };

function record(suite, shard, pass) {
  return JSON.stringify({ shard, summary: { tests: pass, pass, fail: 0, cancelled: 0, skipped: 0, todo: 0 } });
}

function apiShards(passes) {
  return { result: "success", outputs: Object.fromEntries(passes.map((pass, index) => [`api_shard_${index + 1}`, record("api", `${index + 1}/${passes.length}`, pass)])) };
}

function needsWith({ root = 30, api = [10, 10, 10], db = 3 } = {}) {
  return {
    reuse: skipped,
    check: { result: "success", outputs: { root_shard_1: record("root", "1/1", root) } },
    "test-api": apiShards(api),
    "test-db": { result: "success", outputs: { db_shard_1: record("db", "1/1", db) } },
    drive: success,
    "changed-branches": success,
  };
}

function fakeApi(responses) {
  const calls = [];
  return {
    calls,
    api: (endpoint) => {
      calls.push(endpoint);
      assert.ok(endpoint in responses, endpoint);
      const response = responses[endpoint];
      if (response instanceof Error) throw response;
      return response;
    },
  };
}

const counts = JSON.stringify({ sha: "abc", counts: { api: 30, db: 3, root: 30 } });
const ancestorsOf = (sha) => `repos/o/r/commits?sha=${sha}&per_page=${ANCESTOR_LIMIT}`;
const runsAt = (sha) => `repos/o/r/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&status=success&per_page=1`;
const artifactsOf = (id) => `repos/o/r/actions/runs/${id}/artifacts?name=test-counts`;

function history(commits) {
  const responses = { [ancestorsOf(commits[0].sha)]: commits.map(({ sha }) => ({ sha })) };
  for (const { sha, run, artifacts } of commits) {
    responses[runsAt(sha)] = { workflow_runs: run === undefined ? [] : [{ id: run }] };
    if (run !== undefined) responses[artifactsOf(run)] = { artifacts: artifacts ?? [] };
  }
  return responses;
}

const recorded = [{ name: "test-counts", expired: false }];

const TESTED_JOBS = ["check", "test-api", "test-db", "drive", "browser-matrix", "changed-branches"];
const reusedNeeds = (outputs) => ({ reuse: { result: "success", outputs: { hit: "true", run_id: "9", ...outputs } }, ...Object.fromEntries(TESTED_JOBS.map((job) => [job, skipped])) });
const JOB_RESULTS = ["success", "failure", "cancelled", "skipped"];

test("PR では使い回しのジョブだけが skip で、ほかの全部のジョブが成功したときだけ通る", () => {
  const all = { reuse: skipped, ...Object.fromEntries(TESTED_JOBS.map((job) => [job, success])) };
  assert.deepEqual(judgeResult(all, "pull_request"), []);
  for (const result of ["failure", "cancelled", "skipped", "neutral", ""]) {
    assert.deepEqual(judgeResult({ ...all, drive: { result } }, "pull_request"), [`drive: ${result}`]);
  }
  assert.deepEqual(judgeResult({ ...all, drive: {} }, "pull_request"), ["drive: missing"]);
  assert.deepEqual(judgeResult({ ...all, drive: null }, "pull_request"), ["drive: missing"]);
  assert.deepEqual(judgeResult({ ...all, reuse: { result: "success", outputs: { hit: "true" } } }, "pull_request"), ["reuse: success（skipped のはず）"]);
  assert.equal(judgeResult({}, "pull_request").length, 1);
  assert.equal(judgeResult({ reuse: skipped }, "pull_request").length, 1);
});

function* resultsOf(count) {
  if (count === 0) {
    yield [];
    return;
  }
  for (const rest of resultsOf(count - 1)) for (const result of JOB_RESULTS) yield [...rest, result];
}

test("ジョブの結果のどの組み合わせでも、通るのは「ほかが全部成功」か「main で使い回しが成立し、ほかが全部 skip」だけ", () => {
  const passing = [];
  let judged = 0;
  for (const kind of ["pull_request", "push"]) {
    for (const reuse of JOB_RESULTS) {
      for (const hit of [undefined, "", "false", "true"]) {
        for (const results of resultsOf(TESTED_JOBS.length)) {
          judged += 1;
          const needs = { reuse: { result: reuse, outputs: hit === undefined ? {} : { hit } }, ...Object.fromEntries(TESTED_JOBS.map((job, index) => [job, { result: results[index] }])) };
          if (judgeResult(needs, kind).length === 0) passing.push(`${kind} reuse=${reuse} hit=${hit} ${[...new Set(results)].join("+")}`);
        }
      }
    }
  }
  assert.equal(judged, 2 * 4 * 4 * 4 ** TESTED_JOBS.length);
  assert.deepEqual(passing.toSorted(), [
    "pull_request reuse=skipped hit= success",
    "pull_request reuse=skipped hit=false success",
    "pull_request reuse=skipped hit=true success",
    "pull_request reuse=skipped hit=undefined success",
    "push reuse=cancelled hit= success",
    "push reuse=cancelled hit=false success",
    "push reuse=cancelled hit=undefined success",
    "push reuse=failure hit= success",
    "push reuse=failure hit=false success",
    "push reuse=failure hit=undefined success",
    "push reuse=success hit= success",
    "push reuse=success hit=false success",
    "push reuse=success hit=true skipped",
    "push reuse=success hit=undefined success",
  ]);
});

test("root・api・db の件数を main で最後に通った CI の件数と比べ、下回ったら失敗し、同じか上回れば記録する", () => {
  const kept = judgeCi(needsWith({ root: 31 }), { kind: "pull_request", baseline });
  assert.deepEqual(kept.problems, []);
  assert.deepEqual(kept.counts, { root: 31, api: 30, db: 3 });
  assert.equal(kept.notes.length, 3);
  assert.match(kept.notes[0], /^test-floor: root の成功 31 件（下限にする CI（run 7）は 30 件）。$/u);
  for (const [suite, needs] of [["root", needsWith({ root: 29 })], ["api", needsWith({ api: [10, 10, 9] })], ["db", needsWith({ db: 2 })]]) {
    const below = judgeCi(needs, { kind: "pull_request", baseline });
    assert.equal(below.problems.length, 1, suite);
    assert.match(below.problems[0], new RegExp(`^✖ test-floor: ${suite} の成功 \\d+ 件が、下限にする CI（run 7）の \\d+ 件を下回った`, "u"));
    assert.equal(below.counts, null, "下回った実行は記録しない");
  }
});

test("PR のコミットで宣言した範囲の減少はラベルがあるときだけ通り、読めない宣言と知らない suite は失敗にする", () => {
  const needs = needsWith({ root: 28 });
  assert.deepEqual(judgeCi(needs, { kind: "pull_request", baseline, decreases: { allowances: { root: 2 }, invalid: [], approved: true } }).problems, []);
  assert.match(judgeCi(needs, { kind: "pull_request", baseline, decreases: { allowances: { root: 2 }, invalid: [], approved: false } }).problems[0], /PR にラベル test-count-decrease がない/u);
  assert.equal(judgeCi(needs, { kind: "pull_request", baseline, decreases: { allowances: { root: 1 }, invalid: [], approved: true } }).problems.length, 1);
  const invalid = judgeCi(needsWith(), { kind: "pull_request", baseline, decreases: { allowances: { web: 1 }, invalid: ["Test-Count-Decrease: root"], approved: true } });
  assert.equal(invalid.problems.length, 2);
  assert.match(invalid.problems[0], /Test-Count-Decrease の行を読めなかった（Test-Count-Decrease: root）/u);
  assert.match(invalid.problems[1], /suite web は root・api・db のどれでもない/u);
});

test("記録にない新しい suite は比べずに記録し、記録にだけある suite は無視する", () => {
  const result = judgeCi(needsWith(), { kind: "pull_request", baseline: { state: "found", runId: 7, counts: { root: 30, api: 30, old: 5 } } });
  assert.deepEqual(result.problems, []);
  assert.match(result.notes.at(-1), /db は下限にする CI（run 7）の記録にない新しい suite なので比べない/u);
  assert.deepEqual(result.counts, { root: 30, api: 30, db: 3 });
});

test("記録のない main は比べずに通し、記録が途切れた・読めないときは失敗、期限切れは比べずに通す", () => {
  const none = judgeCi(needsWith(), { kind: "pull_request", baseline: { state: "none", runId: 5 } });
  assert.deepEqual(none.problems, []);
  assert.match(none.notes[0], /件数の記録（artifact test-counts）を残した CI がない。記録を始める前の main なので比べずに通す/u);
  const expired = judgeCi(needsWith(), { kind: "pull_request", baseline: { state: "expired", runId: 5 } });
  assert.deepEqual(expired.problems, []);
  assert.match(expired.notes[0], /保存期間を過ぎて消えた。比べずに通す/u);
  const missing = judgeCi(needsWith(), { kind: "pull_request", baseline: { state: "missing", runId: 5, recordedRunId: 4 } });
  assert.match(missing.problems[0], /run 5）に件数の記録（artifact test-counts）がない。それより前の CI（run 4）には記録があるので、記録が途切れた/u);
  assert.equal(missing.counts, null);
  assert.match(judgeCi(needsWith(), { kind: "pull_request", baseline: { state: "unreadable", runId: 5, reason: "x" } }).problems[0], /読めなかった（x）/u);
});

test("ほかのジョブの失敗と件数の欠けは、両方を CI result の失敗に並べ、成功していないジョブの件数は比べない", () => {
  const missing = judgeCi({ ...needsWith(), check: success, drive: { result: "failure" } }, { kind: "pull_request", baseline });
  assert.equal(missing.problems[0], "drive: failure");
  assert.match(missing.problems[1], /root の件数がそろわない（なし）/u);
  const failed = judgeCi({ ...needsWith(), "test-api": { result: "failure", outputs: {} } }, { kind: "pull_request", baseline });
  assert.deepEqual(failed.problems, ["test-api: failure"]);
  assert.equal(failed.counts, null);
});

test("取り込み元の main から祖先をたどり、最も近い成功した push の CI の記録を読む", () => {
  const { api, calls } = fakeApi(history([{ sha: "base" }, { sha: "p1", run: 7, artifacts: recorded }, { sha: "p2", run: 6, artifacts: recorded }]));
  const downloads = [];
  const found = resolveBaseline({ api, download: (runId) => (downloads.push(runId), counts), repository: "o/r", baseSha: "base" });
  assert.deepEqual(found, { state: "found", runId: 7, counts: { api: 30, db: 3, root: 30 } });
  assert.deepEqual(downloads, [7], "CI がまだ通っていない取り込み元は飛ばし、最も近い成功を使う");
  assert.equal(calls[0], ancestorsOf("base"), "最新の main ではなく取り込み元から数える");
});

test("記録のない成功だけなら導入前として通し、前に記録があるのに最も近い成功にないなら途切れとして区別する", () => {
  const resolve = (commits, text = counts) => resolveBaseline({ api: fakeApi(history(commits)).api, download: () => text, repository: "o/r", baseSha: commits[0].sha });
  assert.deepEqual(resolve([{ sha: "a" }, { sha: "b" }]), { state: "none", runId: null });
  assert.deepEqual(resolve([{ sha: "a", run: 7 }, { sha: "b", run: 6 }]), { state: "none", runId: 7 });
  assert.deepEqual(resolve([{ sha: "a", run: 7, artifacts: [{ name: "test-counts-old", expired: false }] }]), { state: "none", runId: 7 });
  assert.deepEqual(resolve([{ sha: "a", run: 7 }, { sha: "b", run: 6, artifacts: recorded }]), { state: "missing", runId: 7, recordedRunId: 6 });
  assert.deepEqual(resolve([{ sha: "a", run: 7, artifacts: [{ name: "test-counts", expired: true }] }]), { state: "expired", runId: 7 });
  assert.equal(resolve([{ sha: "a", run: 7, artifacts: recorded }], null).state, "unreadable");
  assert.equal(resolve([{ sha: "a", run: 7, artifacts: recorded }], "{").state, "unreadable");
});

test("件数の記録は suite 名と正の整数の組だけを読む", () => {
  assert.deepEqual(parseCounts(counts), { api: 30, db: 3, root: 30 });
  assert.deepEqual(parseCounts(JSON.stringify({ counts: { root: 1, web: 2 } })), { root: 1, web: 2 });
  for (const broken of ["{", "null", "{}", JSON.stringify({ counts: {} }), JSON.stringify({ counts: [1] }), JSON.stringify({ counts: { api: 1, db: 1, root: 0 } }), JSON.stringify({ counts: { api: 1, db: 1, root: 1.5 } }), JSON.stringify({ counts: { "Root=x": 1 } })]) {
    assert.equal(parseCounts(broken), null, broken);
  }
});

test("PR のコミットのメッセージを 100 件ずつ全部読み、ラベル test-count-decrease を承認として読む", () => {
  const page = (count, offset, extra = "") => Array.from({ length: count }, (_, index) => ({ commit: { message: `m${offset + index}${extra}` } }));
  const { api, calls } = fakeApi({
    "repos/o/r/pulls/5/commits?per_page=100&page=1": page(100, 0),
    "repos/o/r/pulls/5/commits?per_page=100&page=2": page(1, 100, "\n\nTest-Count-Decrease: root 2 まとめた"),
    "repos/o/r/pulls/5": { labels: [{ name: "test-count-decrease" }] },
  });
  assert.deepEqual(pullRequestDecreases({ api, repository: "o/r", number: 5 }), { allowances: { root: 2 }, invalid: [], approved: true });
  assert.equal(calls.length, 3);
  const unlabeled = fakeApi({ "repos/o/r/pulls/6/commits?per_page=100&page=1": page(1, 0, "\n\nTest-Count-Decrease: root 2 まとめた"), "repos/o/r/pulls/6": { labels: [{ name: "other" }] } });
  assert.equal(pullRequestDecreases({ api: unlabeled.api, repository: "o/r", number: 6 }).approved, false);
});

test("main への push は、マージした PR にラベルがあるときだけ、その PR の宣言を許す", () => {
  const responses = (labels) => ({
    "repos/o/r/commits/abc/pulls": [{ number: 5, merged_at: "2026-12-28T00:00:00Z" }, { number: 9, merged_at: null }],
    "repos/o/r/pulls/5/commits?per_page=100&page=1": [{ commit: { message: "x\n\nTest-Count-Decrease: api 3 消した" } }],
    "repos/o/r/pulls/5": { labels },
  });
  assert.deepEqual(mergedPullRequestDecreases({ api: fakeApi(responses([{ name: "test-count-decrease" }])).api, repository: "o/r", sha: "abc" }), { allowances: { api: 3 }, invalid: [], approved: true });
  assert.deepEqual(mergedPullRequestDecreases({ api: fakeApi(responses([])).api, repository: "o/r", sha: "abc" }), { allowances: {}, invalid: [], approved: false });
  assert.deepEqual(mergedPullRequestDecreases({ api: fakeApi({ "repos/o/r/commits/abc/pulls": [] }).api, repository: "o/r", sha: "abc" }), { allowances: {}, invalid: [], approved: false });
});

test("CI result が扱うのは PR と main への push だけ", () => {
  assert.deepEqual(contextOf({ CI_EVENT: "pull_request", PR_NUMBER: "5" }), { kind: "pull_request", number: "5" });
  assert.deepEqual(contextOf({ CI_EVENT: "push", GITHUB_REF: "refs/heads/main" }), { kind: "push" });
  assert.equal(contextOf({ CI_EVENT: "push", GITHUB_REF: "refs/heads/other" }), null);
  assert.equal(contextOf({ CI_EVENT: "workflow_dispatch", GITHUB_REF: "refs/heads/main" }), null);
});

function prEnvironment(needs = needsWith({ root: 29 })) {
  return { CI_NEEDS: JSON.stringify(needs), CI_EVENT: "pull_request", PR_NUMBER: "5", GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "merge", GITHUB_REF: "refs/pull/5/merge" };
}

function prResponses(labels = []) {
  return {
    "repos/o/r/commits/merge": commitOn("base", "head"),
    ...history([{ sha: "base", run: 7, artifacts: recorded }]),
    "repos/o/r/pulls/5/commits?per_page=100&page=1": [{ commit: { message: "x\n\nTest-Count-Decrease: root 1 まとめた" } }],
    "repos/o/r/pulls/5": { labels },
  };
}

test("PR の経路は、マージコミットの第1親の記録と比べ、PR の宣言とラベルを判定に渡す", () => {
  const lines = [];
  const capture = { log: (line) => lines.push(line), error: (line) => lines.push(line), download: () => counts };
  const unlabeled = main(prEnvironment(), { api: fakeApi(prResponses()).api, ...capture });
  assert.equal(unlabeled, 1);
  assert.match(lines.join("\n"), /root の成功 29 件は、下限にする CI（run 7）の 30 件から Test-Count-Decrease で宣言した 1 件の範囲だが、PR にラベル test-count-decrease がない/u);
  lines.length = 0;
  const cwd = mkdtempSync(path.join(tmpdir(), "ci-result-"));
  const previous = process.cwd();
  process.chdir(cwd);
  try {
    assert.equal(main(prEnvironment(), { api: fakeApi(prResponses([{ name: "test-count-decrease" }])).api, ...capture }), 0, lines.join("\n"));
  } finally {
    process.chdir(previous);
  }
  assert.match(lines.at(-1), /^CI result: 成功（root 29・api 30・db 3 件を test-counts に記録する）$/u);
  assert.deepEqual(JSON.parse(readFileSync(path.join(cwd, ".artifacts/test-counts/test-counts.json"), "utf8")), { sha: "merge", tree: TREE, parent: "base", counts: { root: 29, api: 30, db: 3 } }, "main の CI が照合できるように、試した内容と親を残す");
});

test("GitHub の情報を読めないときは、ほかのジョブの失敗も並べて失敗にする", () => {
  const lines = [];
  const api = fakeApi({ "repos/o/r/commits/merge": new Error("HTTP 502") }).api;
  const code = main(prEnvironment({ ...needsWith(), drive: { result: "failure" } }), { api, download: () => counts, log: (line) => lines.push(line), error: (line) => lines.push(line) });
  assert.equal(code, 1);
  assert.deepEqual(lines, ["drive: failure", "✖ test-floor: 下限を決める GitHub の情報を読めなかった（HTTP 502）。CI result のジョブを再実行する。"]);
  const unknown = [];
  assert.equal(main({ CI_NEEDS: JSON.stringify(needsWith()), CI_EVENT: "workflow_dispatch", GITHUB_REF: "refs/heads/main" }, { api, error: (line) => unknown.push(line) }), 1);
  assert.match(unknown[0], /PR と main への push だけ（event workflow_dispatch/u);
});

test("main への push はマージ前の main の記録と比べ、通ったら件数を test-counts.json に書き、落ちたら書かない", () => {
  const pushResponses = {
    "repos/o/r/commits/abc": commitOn("before"),
    ...history([{ sha: "before", run: 7, artifacts: recorded }]),
    "repos/o/r/commits/abc/pulls": [],
  };
  const environment = (needs) => ({ CI_NEEDS: JSON.stringify(needs), CI_EVENT: "push", GITHUB_REF: "refs/heads/main", GITHUB_REPOSITORY: "o/r", GITHUB_SHA: "abc" });
  const tested = (counts) => ({ ...needsWith(counts), reuse: { result: "success", outputs: { hit: "false" } } });
  const inDirectory = (callback) => {
    const cwd = mkdtempSync(path.join(tmpdir(), "ci-result-"));
    const previous = process.cwd();
    process.chdir(cwd);
    try {
      return { cwd, value: callback() };
    } finally {
      process.chdir(previous);
    }
  };
  const lines = [];
  const options = { api: fakeApi(pushResponses).api, download: () => counts, log: (line) => lines.push(line), error: (line) => lines.push(line) };
  const passed = inDirectory(() => main(environment(tested({ root: 31 })), options));
  assert.equal(passed.value, 0, lines.join("\n"));
  assert.match(lines.at(-1), /CI result: 成功（root 31・api 30・db 3 件を test-counts に記録する）/u);
  assert.deepEqual(JSON.parse(readFileSync(path.join(passed.cwd, ".artifacts/test-counts/test-counts.json"), "utf8")), { sha: "abc", tree: TREE, parent: "before", counts: { root: 31, api: 30, db: 3 } });
  const below = inDirectory(() => main(environment(tested({ root: 29 })), options));
  assert.equal(below.value, 1, "マージ後の main で減ったら記録せずに落とす");
  assert.throws(() => readFileSync(path.join(below.cwd, ".artifacts/test-counts/test-counts.json")));
  const reused = inDirectory(() => main(environment(reusedNeeds({ counts: JSON.stringify({ root: 32, api: 30, db: 3, other: 1 }) })), options));
  assert.equal(reused.value, 0, lines.join("\n"));
  assert.deepEqual(lines.slice(-2), ["CI result: 同じ親と内容を試した PR の CI（run 9）の結果を使い回した。", "CI result: 成功（root 32・api 30・db 3 件を test-counts に記録する）"]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(reused.cwd, ".artifacts/test-counts/test-counts.json"), "utf8")), { sha: "abc", tree: TREE, parent: "before", counts: { root: 32, api: 30, db: 3 } }, "使い回しても main の記録を残し、次の下限にする");
});

test("使い回した main の CI は PR の CI の件数を下限と比べ、足りない・読めないときは失敗にする", () => {
  const judge = (countsText) => judgeCi(reusedNeeds({ counts: countsText }), { kind: "push", baseline });
  const kept = judge(JSON.stringify({ root: 31, api: 30, db: 3 }));
  assert.deepEqual(kept.problems, []);
  assert.deepEqual(kept.counts, { root: 31, api: 30, db: 3 });
  assert.match(judge(JSON.stringify({ root: 29, api: 30, db: 3 })).problems[0], /root の成功 29 件が、下限にする CI（run 7）の 30 件を下回った/u);
  assert.match(judge(JSON.stringify({ root: 31, api: 30 })).problems[0], /db の件数がない/u);
  for (const broken of [undefined, "", "{", "[]", JSON.stringify({ root: 0 })]) {
    const result = judge(broken);
    assert.match(result.problems[0], /使い回す CI（run 9）の件数を job output から読めなかった/u);
    assert.equal(result.counts, null);
  }
});

test("CI の記録は、内容と親のコミット ID と件数がそろうときだけ使い回しに使える", () => {
  const record = { sha: "x", tree: TREE, parent: "b".repeat(40), counts: { root: 1 } };
  assert.deepEqual(parseRecord(JSON.stringify(record)), { tree: TREE, parent: "b".repeat(40), counts: { root: 1 } });
  for (const broken of ["{", "null", JSON.stringify({ ...record, tree: undefined }), JSON.stringify({ ...record, parent: "b" }), JSON.stringify({ ...record, counts: {} }), counts]) {
    assert.equal(parseRecord(broken), null, broken);
  }
});

test("コマンドは CI_NEEDS が読めないときに成功で終わらない", () => {
  const { CI_NEEDS: _unset, ...withoutNeeds } = process.env;
  assert.notEqual(spawnSync(process.execPath, [script], { env: { ...withoutNeeds, CI_EVENT: "push", GITHUB_REF: "refs/heads/main" } }).status, 0);
  for (const value of ["", "{", "null"]) {
    assert.notEqual(spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS: value, CI_EVENT: "push", GITHUB_REF: "refs/heads/main" } }).status, 0, value);
  }
});

test("取得した件数の記録は、ファイルがなければ null、読めなければ失敗にする", (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), "test-counts-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, "test-counts.json");
  assert.equal(downloadedCounts(directory), null);
  writeFileSync(file, "{}\n");
  assert.equal(downloadedCounts(directory), "{}\n");
  rmSync(file);
  mkdirSync(file);
  assert.throws(() => downloadedCounts(directory), CliInputError);
});
