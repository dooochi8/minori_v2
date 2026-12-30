import assert from "node:assert/strict";
import test from "node:test";

import { repositoryFiles } from "../scripts/repository-files.mjs";
import { STORAGE_TEST_PATHSPECS, checkStorageDeadlines, storageDeadlines } from "../scripts/storage-deadline.mjs";
import { repositoryRoot } from "../scripts/verify-app.mjs";

const HELPER = "apps/api/tests/helpers/local-d1-r2.mjs";
const TEST = "apps/api/tests/health.test.mjs";
const IMPORT_HELPER = 'import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";';
const problemsOf = (text, others = {}) => storageDeadlines(new Map(Object.entries({
  [HELPER]: 'import { Miniflare } from "miniflare";',
  [TEST]: text,
  ...others,
}))).problems;

test("本物の D1・R2 を使う試験は、時間の上限を 1000ms より短くしない", async () => {
  const { files, problems } = await checkStorageDeadlines(repositoryRoot);
  assert.ok(files > 0, "本物の D1・R2 を使う試験が1件も見つからない");
  assert.deepEqual(problems, []);
  assert.ok(repositoryFiles(repositoryRoot, STORAGE_TEST_PATHSPECS).includes("tests/minimum-apps.test.mjs"), "直下の試験を集めていない");
});

test("上限を 50ms に縮めて本物の R2 にも問い合わせた形（HIRANO-816 で落ちた形）を、行番号と代わりの書き方つきで止める", () => {
  const [problem, ...rest] = problemsOf(`${IMPORT_HELPER}\nconst check = createHealthChecker({ deadlineMs: 50 });`);
  assert.deepEqual(rest, []);
  assert.match(problem, /^apps\/api\/tests\/health\.test\.mjs:2 が、本物の D1・R2（Miniflare）を使う試験で、時間の上限を 1000ms より短くしている（deadlineMs: 50）/u);
  assert.match(problem, /t\.mock\.timers\.enable/u);
  assert.match(problem, /withSetTimeoutHeld/u);
});

test("同じ意味の別の書き方も止める", () => {
  for (const row of [
    "run({ timeoutMs: 999 });",
    'run({ "requestTimeoutMs": 50 });',
    "const SHORT = 50; run({ deadlineMs: SHORT });",
    "const timeoutMs = 50; run({ timeoutMs });",
    "fetch(url, { signal: AbortSignal.timeout(200) });",
  ]) assert.equal(problemsOf(`${IMPORT_HELPER}\n${row}`).length, 1, row);
});

test("本番と同じ長さの上限、無制限、実行時に決まる上限、時間切れでない値は止めない", () => {
  for (const row of [
    "run({ timeoutMs: 1000 });",
    "run({ timeoutMs: 3_000 });",
    "run({ timeout: 0 });",
    "run({ timeoutMs: readDeadline() });",
    "run({ limit: 50, [key]: 50, timeoutMsLabel: 50 });",
    "AbortSignal.any(signals); client.timeout(50);",
  ]) assert.deepEqual(problemsOf(`${IMPORT_HELPER}\n${row}`), [], row);
});

test("見逃すと分かっている書き方：計算、書き換える変数、二段の定数、別の形の名前、既定値、代入、位置で渡す引数、自前の setTimeout", () => {
  for (const row of [
    "run({ timeoutMs: 0.05 * 1000 });",
    "run({ timeoutMs: slow ? 50 : 100 });",
    "let timeoutMs = 50; run({ timeoutMs });",
    "const SHORT = 50; const deadlineMs = SHORT; run({ deadlineMs });",
    "run({ timeoutInMs: 50 });",
    "function run({ timeoutMs = 50 } = {}) {}",
    "options.deadlineMs = 50;",
    "withDeadline(check(), 50);",
    "setTimeout(() => controller.abort(), 50);",
  ]) assert.deepEqual(problemsOf(`${IMPORT_HELPER}\n${row}`), [], row);
});

test("リポジトリの直下の試験も見て、scripts は対象にしない", () => {
  const short = "run({ timeoutMs: 50 });";
  const importHelper = 'import "../apps/api/tests/helpers/local-d1-r2.mjs";';
  const { files, problems } = storageDeadlines(new Map([[HELPER, 'import "miniflare";'], ["tests/apps.test.mjs", `${importHelper}\n${short}`], ["scripts/measure.mjs", `${importHelper}\n${short}`]]));
  assert.equal(files, 2);
  assert.deepEqual(problems.map((problem) => problem.split(" ")[0]), ["tests/apps.test.mjs:2"]);
});

test("ほかの補助や scripts を経て本物の D1・R2 に届く試験も見て、届かない試験と補助の循環は止めない", () => {
  const short = "run({ timeoutMs: 50 });";
  const through = { "scripts/storage.mjs": 'export { open } from "../apps/api/tests/helpers/local-d1-r2.mjs";' };
  assert.equal(problemsOf(`const { open } = await import("../../../scripts/storage.mjs");\n${short}`, through).length, 1);
  assert.deepEqual(problemsOf(`import "./helpers/a.mjs";\n${short}`, {
    "apps/api/tests/helpers/a.mjs": 'import "./b.mjs";',
    "apps/api/tests/helpers/b.mjs": 'import "./a.mjs"; import "../dist/index.js"; import "node:fs";',
  }), []);
});
