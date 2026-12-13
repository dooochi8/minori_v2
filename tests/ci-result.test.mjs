import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { judgeResult } from "../scripts/ci-result.mjs";

const script = fileURLToPath(new URL("../scripts/ci-result.mjs", import.meta.url));
const success = { result: "success" };
const allSuccess = { check: success, "test-api": success, "test-db": success, drive: success };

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

test("コマンドは CI_NEEDS の JSON を読み、結果を終了コードと出力で示す", () => {
  const run = (CI_NEEDS) => spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS }, encoding: "utf8" });
  const passed = run(JSON.stringify(allSuccess));
  assert.equal(passed.status, 0);
  assert.match(passed.stdout, /CI result: 成功/u);
  const failed = run(JSON.stringify({ ...allSuccess, drive: { result: "skipped" } }));
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr, "drive: skipped\n");
});

test("コマンドは CI_NEEDS が読めないときに成功で終わらない", () => {
  const { CI_NEEDS: _unset, ...withoutNeeds } = process.env;
  assert.notEqual(spawnSync(process.execPath, [script], { env: withoutNeeds }).status, 0);
  for (const value of ["", "{", "null"]) {
    assert.notEqual(spawnSync(process.execPath, [script], { env: { ...process.env, CI_NEEDS: value } }).status, 0, value);
  }
});
