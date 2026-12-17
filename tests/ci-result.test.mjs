import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { judgeCi, judgeResult } from "../scripts/ci-result.mjs";
import { readFloor } from "../scripts/test-floor.mjs";

const script = fileURLToPath(new URL("../scripts/ci-result.mjs", import.meta.url));
const success = { result: "success" };
const allSuccess = { check: success, "test-api": success, "test-db": success, drive: success };
const repositoryFloor = readFloor();

function apiShards(passes) {
  const total = passes.length;
  const outputs = Object.fromEntries(passes.map((pass, index) => [`api_shard_${index + 1}`, JSON.stringify({ shard: `${index + 1}/${total}`, summary: { tests: pass, pass, fail: 0, cancelled: 0, skipped: 0, todo: 0 } })]));
  return { result: "success", outputs };
}

function splitInThree(count) {
  const share = Math.floor(count / 3);
  return [share, share, count - share * 2];
}

const allSuccessWithShards = { ...allSuccess, "test-api": apiShards(splitInThree(repositoryFloor.api)) };

test("needs の全部のジョブが成功したときだけ CI result が成功する", () => {
  assert.deepEqual(judgeResult(allSuccess), []);
  for (const result of ["failure", "cancelled", "skipped", "neutral", ""]) {
    assert.deepEqual(judgeResult({ ...allSuccess, drive: { result } }), [`drive: ${result}`]);
  }
  assert.deepEqual(judgeResult({ ...allSuccess, check: { result: "failure" }, drive: { result: "cancelled" } }), ["check: failure", "drive: cancelled"]);
});

test("結果のないジョブと空の needs は失敗にする", () => {
  assert.deepEqual(judgeResult({ ...allSuccess, drive: {} }), ["drive: missing"]);
  assert.deepEqual(judgeResult({ ...allSuccess, drive: null }), ["drive: missing"]);
  assert.equal(judgeResult({}).length, 1);
});

test("API の shard の成功件数を合計して下限と比べ、下回っても上回っても CI result を失敗にする", () => {
  const floor = { api: 30 };
  assert.deepEqual(judgeCi({ ...allSuccess, "test-api": apiShards([10, 10, 10]) }, floor), { problems: [], notes: ["test-floor: api の成功 30 件（下限 30 件）。"] });
  const above = judgeCi({ ...allSuccess, "test-api": apiShards([10, 10, 11]) }, floor);
  assert.deepEqual(above.notes, []);
  assert.equal(above.problems.length, 1);
  assert.match(above.problems[0], /^✖ test-floor: api の成功 31 件が下限 30 件を上回った。node scripts\/test-floor\.mjs --raise api 31 を流して test-floor\.json をコミットしてください。/u);
  const below = judgeCi({ ...allSuccess, "test-api": apiShards([10, 10, 9]) }, floor);
  assert.deepEqual(below.notes, []);
  assert.match(below.problems[0], /^✖ test-floor: api の成功 29 件が下限 30 件を下回った/u);
});

test("shard の件数がそろわないと、全ジョブが成功でも CI result を失敗にする", () => {
  const { problems } = judgeCi(allSuccess, { api: 1 });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /api の shard の件数がそろわない（なし）/u);
});

test("ほかのジョブの失敗と shard の欠けは、両方を CI result の失敗に並べる", () => {
  const { problems } = judgeCi({ ...allSuccess, drive: { result: "failure" } }, { api: 1 });
  assert.equal(problems.length, 2);
  assert.equal(problems[0], "drive: failure");
  assert.match(problems[1], /api の shard の件数がそろわない/u);
});

test("test-api が成功していないときは、件数を比べずにジョブの失敗だけを示す", () => {
  assert.deepEqual(judgeCi({ ...allSuccess, "test-api": { result: "failure", outputs: {} } }, { api: 1 }), { problems: ["test-api: failure"], notes: [] });
});

test("コマンドは CI_NEEDS の JSON とリポジトリの下限を読み、結果を終了コードと出力で示す", () => {
  const run = (CI_NEEDS) => spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS }, encoding: "utf8" });
  const passed = run(JSON.stringify(allSuccessWithShards));
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, new RegExp(`api の成功 ${repositoryFloor.api} 件（下限 ${repositoryFloor.api} 件）`, "u"));
  assert.match(passed.stdout, /CI result: 成功/u);
  const failed = run(JSON.stringify({ ...allSuccessWithShards, drive: { result: "skipped" } }));
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr, "drive: skipped\n");
  const tooFew = run(JSON.stringify({ ...allSuccess, "test-api": apiShards(splitInThree(repositoryFloor.api - 1)) }));
  assert.equal(tooFew.status, 1);
  assert.match(tooFew.stderr, /下回った/u);
});

test("コマンドは CI_NEEDS が読めないときに成功で終わらない", () => {
  const { CI_NEEDS: _unset, ...withoutNeeds } = process.env;
  assert.notEqual(spawnSync(process.execPath, [script], { env: withoutNeeds }).status, 0);
  for (const value of ["", "{", "null"]) {
    assert.notEqual(spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS: value } }).status, 0, value);
  }
});
