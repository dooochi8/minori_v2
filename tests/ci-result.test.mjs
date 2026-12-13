import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { REQUIRED_JOBS, judgeResult } from "../scripts/ci-result.mjs";

const script = path.join(fileURLToPath(new URL("..", import.meta.url)), "scripts/ci-result.mjs");
const success = { result: "success" };
const allSuccess = Object.fromEntries(REQUIRED_JOBS.map((job) => [job, success]));

test("全部のジョブが成功したときだけ CI result が成功する", () => {
  assert.deepEqual(judgeResult(allSuccess), []);
  for (const job of REQUIRED_JOBS) {
    for (const result of ["failure", "cancelled", "skipped"]) {
      assert.deepEqual(judgeResult({ ...allSuccess, [job]: { result } }), [`${job}: ${result}`]);
    }
  }
});

test("必須のジョブが needs に欠けていたら失敗にする", () => {
  for (const job of REQUIRED_JOBS) {
    const { [job]: _omitted, ...rest } = allSuccess;
    assert.deepEqual(judgeResult(rest), [`${job}: missing`]);
  }
  assert.deepEqual(judgeResult({}), REQUIRED_JOBS.map((job) => `${job}: missing`));
});

test("needs にあるほかのジョブにも成功を求める", () => {
  assert.deepEqual(judgeResult({ ...allSuccess, extra: { result: "failure" } }), ["extra: failure"]);
});

test("コマンドは needs の JSON を読み、問題があれば理由を出して終了コード 1 で終わる", () => {
  const run = (needs) => {
    try {
      const stdout = execFileSync(process.execPath, [script], {
        env: { ...process.env, CI_NEEDS: JSON.stringify(needs) },
        encoding: "utf8",
        stdio: "pipe",
      });
      return { status: 0, stdout, stderr: "" };
    } catch (error) {
      return { status: error.status, stdout: error.stdout, stderr: error.stderr };
    }
  };
  const passed = run(allSuccess);
  assert.equal(passed.status, 0);
  assert.match(passed.stdout, /CI result: 成功/u);
  const failed = run({ ...allSuccess, drive: { result: "skipped" } });
  assert.equal(failed.status, 1);
  assert.equal(failed.stderr, "drive: skipped\n");
});
