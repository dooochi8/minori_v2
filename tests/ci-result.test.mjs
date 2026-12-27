import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { judgeCi, judgeResult, parseCounts, pullRequestMessages, resolveBaseline } from "../scripts/ci-result.mjs";

const script = fileURLToPath(new URL("../scripts/ci-result.mjs", import.meta.url));
const success = { result: "success" };
const baseline = { state: "found", runId: 7, counts: { root: 30, api: 30, db: 3 } };

function record(suite, shard, pass) {
  return JSON.stringify({ shard, summary: { tests: pass, pass, fail: 0, cancelled: 0, skipped: 0, todo: 0 } });
}

function apiShards(passes) {
  return { result: "success", outputs: Object.fromEntries(passes.map((pass, index) => [`api_shard_${index + 1}`, record("api", `${index + 1}/${passes.length}`, pass)])) };
}

function needsWith({ root = 30, api = [10, 10, 10], db = 3 } = {}) {
  return {
    check: { result: "success", outputs: { root_shard_1: record("root", "1/1", root) } },
    "test-api": apiShards(api),
    "test-db": { result: "success", outputs: { db_shard_1: record("db", "1/1", db) } },
    drive: success,
  };
}

function fakeApi(responses) {
  const calls = [];
  return {
    calls,
    api: (endpoint) => {
      calls.push(endpoint);
      const key = Object.keys(responses).find((prefix) => endpoint.startsWith(prefix));
      assert.ok(key, endpoint);
      return responses[key];
    },
  };
}

const RUNS = "repos/o/r/actions/workflows/ci.yml/runs?branch=main&event=push&status=success";
const counts = JSON.stringify({ sha: "abc", counts: { api: 30, db: 3, root: 30 } });

test("needs の全部のジョブが成功したときだけ CI result が成功する", () => {
  const all = { check: success, "test-api": success, "test-db": success, drive: success };
  assert.deepEqual(judgeResult(all), []);
  for (const result of ["failure", "cancelled", "skipped", "neutral", ""]) {
    assert.deepEqual(judgeResult({ ...all, drive: { result } }), [`drive: ${result}`]);
  }
  assert.deepEqual(judgeResult({ ...all, drive: {} }), ["drive: missing"]);
  assert.deepEqual(judgeResult({ ...all, drive: null }), ["drive: missing"]);
  assert.equal(judgeResult({}).length, 1);
});

test("root・api・db の件数を main で最後に通った CI の件数と比べ、下回ったら失敗し、同じか上回れば記録する", () => {
  const kept = judgeCi(needsWith({ root: 31 }), { baseline });
  assert.deepEqual(kept.problems, []);
  assert.deepEqual(kept.counts, { root: 31, api: 30, db: 3 });
  assert.equal(kept.notes.length, 3);
  assert.match(kept.notes[0], /^test-floor: root の成功 31 件（main で最後に通った CI（run 7）は 30 件）。$/u);
  for (const [suite, needs] of [["root", needsWith({ root: 29 })], ["api", needsWith({ api: [10, 10, 9] })], ["db", needsWith({ db: 2 })]]) {
    const below = judgeCi(needs, { baseline });
    assert.equal(below.problems.length, 1, suite);
    assert.match(below.problems[0], new RegExp(`^✖ test-floor: ${suite} の成功 \\d+ 件が、main で最後に通った CI（run 7）の \\d+ 件を下回った`, "u"));
    assert.equal(below.counts, null, "下回った実行は記録しない");
  }
});

test("PR のコミットで宣言した範囲だけ減らせ、読めない宣言と知らない suite は失敗にする", () => {
  const needs = needsWith({ root: 28 });
  assert.deepEqual(judgeCi(needs, { baseline, decreases: { allowances: { root: 2 }, invalid: [] } }).problems, []);
  assert.equal(judgeCi(needs, { baseline, decreases: { allowances: { root: 1 }, invalid: [] } }).problems.length, 1);
  const invalid = judgeCi(needsWith(), { baseline, decreases: { allowances: { web: 1 }, invalid: ["Test-Count-Decrease: root"] } });
  assert.equal(invalid.problems.length, 2);
  assert.match(invalid.problems[0], /Test-Count-Decrease の行を読めなかった（Test-Count-Decrease: root）/u);
  assert.match(invalid.problems[1], /suite web は root・api・db のどれでもない/u);
});

test("main への push は比べずに記録し、記録のない main は比べずに通し、消えた・読めない記録は失敗にする", () => {
  const push = judgeCi(needsWith({ root: 1 }), { baseline: { state: "push" } });
  assert.deepEqual(push.problems, []);
  assert.deepEqual(push.counts, { root: 1, api: 30, db: 3 });
  const none = judgeCi(needsWith(), { baseline: { state: "none", runId: 5 } });
  assert.deepEqual(none.problems, []);
  assert.match(none.notes[0], /run 5）に件数の記録（artifact test-counts）がない/u);
  const expired = judgeCi(needsWith(), { baseline: { state: "expired", runId: 5 } });
  assert.match(expired.problems[0], /保存期間を過ぎて消えた。main の CI を再実行して/u);
  assert.equal(expired.counts, null);
  assert.match(judgeCi(needsWith(), { baseline: { state: "unreadable", runId: 5, reason: "x" } }).problems[0], /読めなかった（x）/u);
});

test("ほかのジョブの失敗と件数の欠けは、両方を CI result の失敗に並べ、成功していないジョブの件数は比べない", () => {
  const missing = judgeCi({ ...needsWith(), check: success, drive: { result: "failure" } }, { baseline });
  assert.equal(missing.problems[0], "drive: failure");
  assert.match(missing.problems[1], /root の件数がそろわない（なし）/u);
  const failed = judgeCi({ ...needsWith(), "test-api": { result: "failure", outputs: {} } }, { baseline });
  assert.deepEqual(failed.problems, ["test-api: failure"]);
  assert.equal(failed.counts, null);
});

test("main で最後に通った push の CI の artifact から件数を読む", () => {
  const { api, calls } = fakeApi({ [RUNS]: { workflow_runs: [{ id: 99 }, { id: 7 }] }, "repos/o/r/actions/runs/7/artifacts": { artifacts: [{ name: "test-counts", expired: false }] } });
  const downloads = [];
  const found = resolveBaseline({ api, download: (runId) => (downloads.push(runId), counts), repository: "o/r", currentRunId: 99 });
  assert.deepEqual(found, { state: "found", runId: 7, counts: { api: 30, db: 3, root: 30 } });
  assert.deepEqual(downloads, [7], "今の実行は下限にしない");
  assert.match(calls[0], /^repos\/o\/r\/actions\/workflows\/ci\.yml\/runs\?branch=main&event=push&status=success&/u);
});

test("記録がない・消えた・読めない・取得できない artifact をそれぞれ区別する", () => {
  const withArtifacts = (artifacts, text = counts) => resolveBaseline({ api: fakeApi({ [RUNS]: { workflow_runs: [{ id: 7 }] }, "repos/o/r/actions/runs/7/artifacts": { artifacts } }).api, download: () => text, repository: "o/r", currentRunId: 1 });
  assert.deepEqual(resolveBaseline({ api: fakeApi({ [RUNS]: { workflow_runs: [] } }).api, download: () => counts, repository: "o/r", currentRunId: 1 }), { state: "none", runId: null });
  assert.deepEqual(withArtifacts([]), { state: "none", runId: 7 });
  assert.deepEqual(withArtifacts([{ name: "test-counts-old", expired: false }]), { state: "none", runId: 7 });
  assert.deepEqual(withArtifacts([{ name: "test-counts", expired: true }]), { state: "expired", runId: 7 });
  assert.equal(withArtifacts([{ name: "test-counts", expired: false }], null).state, "unreadable");
  assert.equal(withArtifacts([{ name: "test-counts", expired: false }], "{").state, "unreadable");
});

test("件数の記録は root・api・db の3つがそろった正の整数だけを読む", () => {
  assert.deepEqual(parseCounts(counts), { api: 30, db: 3, root: 30 });
  for (const broken of ["{", "null", "{}", JSON.stringify({ counts: { api: 1, db: 1 } }), JSON.stringify({ counts: { api: 1, db: 1, root: 0 } }), JSON.stringify({ counts: { api: 1, db: 1, root: 1.5 } }), JSON.stringify({ counts: { api: 1, db: 1, root: 1, web: 1 } })]) {
    assert.equal(parseCounts(broken), null, broken);
  }
});

test("PR のコミットのメッセージを 100 件ずつ全部読む", () => {
  const page = (count, offset) => Array.from({ length: count }, (_, index) => ({ commit: { message: `m${offset + index}` } }));
  const calls = [];
  const api = (endpoint) => {
    calls.push(endpoint);
    return endpoint.endsWith("page=1") ? page(100, 0) : page(1, 100);
  };
  const messages = pullRequestMessages({ api, repository: "o/r", number: 5 });
  assert.equal(messages.length, 101);
  assert.deepEqual(calls, ["repos/o/r/pulls/5/commits?per_page=100&page=1", "repos/o/r/pulls/5/commits?per_page=100&page=2"]);
});

test("コマンドは main への push で件数を test-counts.json に書き、失敗では書かない", () => {
  const cwd = mkdtempSync(path.join(tmpdir(), "ci-result-"));
  const run = (needs, directory = cwd) => spawnSync(process.execPath, [script], { cwd: directory, env: { ...process.env, CI_NEEDS: JSON.stringify(needs), CI_EVENT: "push", GITHUB_SHA: "abc" }, encoding: "utf8" });
  const passed = run(needsWith({ root: 12 }));
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /CI result: 成功（root 12・api 30・db 3 件を test-counts に記録する）/u);
  assert.deepEqual(JSON.parse(readFileSync(path.join(cwd, ".artifacts/test-counts/test-counts.json"), "utf8")), { sha: "abc", counts: { root: 12, api: 30, db: 3 } });
  const failedDirectory = mkdtempSync(path.join(tmpdir(), "ci-result-"));
  const failed = run({ ...needsWith(), drive: { result: "skipped" } }, failedDirectory);
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr, "drive: skipped\n");
  assert.throws(() => readFileSync(path.join(failedDirectory, ".artifacts/test-counts/test-counts.json")));
});

test("コマンドは CI_NEEDS が読めないときに成功で終わらない", () => {
  const { CI_NEEDS: _unset, ...withoutNeeds } = process.env;
  assert.notEqual(spawnSync(process.execPath, [script], { env: { ...withoutNeeds, CI_EVENT: "push" } }).status, 0);
  for (const value of ["", "{", "null"]) {
    assert.notEqual(spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS: value, CI_EVENT: "push" } }).status, 0, value);
  }
});
