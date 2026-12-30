import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { COMMIT_FILES_LIMIT, FULL_RUN_FILES, MAX_AGE_HOURS, decideReuse, main } from "../scripts/ci-reuse.mjs";

const id = (digit) => digit.repeat(40);
const SHA = id("1");
const PARENT = id("2");
const TREE = id("3");
const HEAD = id("4");
const NOW = Date.parse("2026-12-30T06:00:00Z");
const COUNTS = { root: 31, api: 30, db: 3 };
const REUSED = { runId: 9, number: "5", counts: COUNTS };
const hoursAgo = (hours) => new Date(NOW - hours * 60 * 60 * 1000).toISOString();
const record = (overrides = {}) => JSON.stringify({ sha: id("9"), tree: TREE, parent: PARENT, counts: COUNTS, ...overrides });

function merged({ message = "fix: 直す (HIRANO-1) (#5)\n\n本文 (#6)", files = [{ filename: "a.ts" }], pull = {}, runs = [{ id: 9, created_at: hoursAgo(1) }] } = {}) {
  return {
    [`repos/o/r/commits/${SHA}`]: { parents: [{ sha: PARENT }], commit: { message, tree: { sha: TREE } }, files },
    "repos/o/r/pulls/5": { merged_at: hoursAgo(0), merge_commit_sha: SHA, head: { sha: HEAD }, ...pull },
    [`repos/o/r/actions/workflows/ci.yml/runs?head_sha=${HEAD}&event=pull_request&status=success&per_page=1`]: { workflow_runs: runs },
  };
}

function apiOf(responses) {
  return (endpoint) => {
    assert.ok(endpoint in responses, endpoint);
    return responses[endpoint];
  };
}

function decide(responses, { records = { 9: record() }, cachesReady = true, attempt = "1" } = {}) {
  return decideReuse({ api: apiOf(responses), download: (runId) => records[runId] ?? null, repository: "o/r", sha: SHA, attempt, cachesReady, now: NOW });
}

test("親と内容が同じ PR の CI が通っていれば、その件数を使い回す", () => {
  assert.deepEqual(decide(merged()), { reused: REUSED });
});

test("1つでも違えば使い回さず、理由を返す", () => {
  const cases = [
    ["別の main の上で試した", merged(), { records: { 9: record({ parent: id("7") }) } }, /別の main（7{40}）の上で試した/u],
    ["内容が違う", merged(), { records: { 9: record({ tree: id("7") }) } }, /試した内容と違う/u],
    ["記録がない", merged(), { records: {} }, /読める記録（artifact test-counts）がない/u],
    ["記録に内容の ID がない", merged(), { records: { 9: JSON.stringify({ sha: id("9"), counts: COUNTS }) } }, /別の main（undefined）/u],
    ["古い", merged({ runs: [{ id: 9, created_at: hoursAgo(MAX_AGE_HOURS + 0.01) }] }), {}, /24 時間以内に始まったと確かめられない/u],
    ["始まった時刻が読めない", merged({ runs: [{ id: 9 }] }), {}, /24 時間以内に始まったと確かめられない/u],
    ["成功した CI がない", merged({ runs: [] }), {}, /成功した CI がない/u],
    ["PR の番号がない", merged({ message: "直接 push した\n\n(#5)" }), {}, /題名に PR の番号がない/u],
    ["題名の番号の PR が作ったコミットではない", merged({ pull: { merge_commit_sha: id("8") } }), {}, /マージで作られたコミットではない/u],
    ["PR がマージされていない", merged({ pull: { merged_at: null } }), {}, /マージで作られたコミットではない/u],
    ["依存が変わった", merged({ files: [{ filename: "a.ts" }, { filename: "pnpm-lock.yaml" }] }), {}, /pnpm-lock\.yaml が変わった（依存の cache を main に残すため）/u],
    ["判定を変えた", merged({ files: [{ filename: "scripts/ci-result.mjs" }] }), {}, /ci-result\.mjs が変わった（main でだけ通る経路を試すため）/u],
    ["ファイルの一覧が途中で切れている", merged({ files: Array.from({ length: COMMIT_FILES_LIMIT }, (_, index) => ({ filename: `${index}.ts` })) }), {}, /300 件以上/u],
    ["CI を再実行した", {}, { attempt: "2" }, /再実行した（2 回目）/u],
    ["OS パッケージの cache がない", {}, { cachesReady: false }, /cache が main にない/u],
  ];
  for (const [name, responses, options, reason] of cases) {
    const decision = decide(responses, options);
    assert.equal(decision.reused, null, name);
    assert.match(decision.reason, reason, name);
  }
});

test("必ず全部動かすファイルは、いまのリポジトリにある", () => {
  for (const file of Object.keys(FULL_RUN_FILES)) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
});

function runMain(overrides, options) {
  const output = path.join(mkdtempSync(path.join(tmpdir(), "ci-reuse-")), "output");
  writeFileSync(output, "");
  const lines = [];
  const environment = { GITHUB_REPOSITORY: "o/r", GITHUB_SHA: SHA, GITHUB_RUN_ATTEMPT: "1", GITHUB_OUTPUT: output, CHROMIUM_PACKAGES_CACHED: "true", WEBKIT_PACKAGES_CACHED: "true", ...overrides };
  const code = main(environment, { api: apiOf(merged()), download: () => record(), log: (line) => lines.push(line), now: NOW, ...options });
  return { code, lines, output: readFileSync(output, "utf8") };
}

test("使い回すときは、PR と run と件数を job output に書く", () => {
  const { code, lines, output } = runMain({});
  assert.equal(code, 0);
  assert.equal(output, `reused=${JSON.stringify(REUSED)}\n`);
  assert.match(lines[0], /PR #5 の CI（run 9）が同じ親と内容で通っている/u);
});

test("CI を再実行したら、使い回さない", () => {
  assert.equal(runMain({ GITHUB_RUN_ATTEMPT: "2" }).output, "");
});

test("GitHub の情報を読めない・cache が片方でもないときは、全部のジョブを動かす", () => {
  const failed = runMain({}, { api: () => { throw new Error("HTTP 502"); } });
  assert.deepEqual([failed.code, failed.output], [0, ""]);
  assert.match(failed.lines[0], /^::warning::ci-reuse: 全部のジョブを動かす。使い回せるかを調べられなかった（HTTP 502）/u);
  for (const missing of ["CHROMIUM_PACKAGES_CACHED", "WEBKIT_PACKAGES_CACHED"]) {
    assert.equal(runMain({ [missing]: "" }).output, "", missing);
  }
});
