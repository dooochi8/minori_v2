import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { FULL_CI_LABEL, HEAVY, HEAVY_JOBS } from "../scripts/ci-plan.mjs";

function jobBlocks(source) {
  const jobsSection = source.slice(source.indexOf("\njobs:\n"));
  return [...jobsSection.matchAll(/^ {2}([a-z-]+):\n((?: {4}.*\n|\n)+)/gmu)].map(([, name, body]) => ({ name, body }));
}

const workflowUrl = new URL("../.github/workflows/ci.yml", import.meta.url);
const workflow = await readFile(workflowUrl, "utf8");

test("CI runs every required gate for pull requests", () => {
  assert.match(workflow, /^\s{2}pull_request:\s*$/mu);

  for (const command of [
    "pnpm install --frozen-lockfile",
    "pnpm lint",
    "pnpm check:boundaries",
    "pnpm check:harness",
    "pnpm typecheck",
    "pnpm test:root",
    "pnpm test:api",
    "pnpm test:db",
    "pnpm build",
  ]) {
    assert.match(workflow, new RegExp(`run: ${command.replaceAll(" ", "\\s")}`, "u"));
  }

  assert.doesNotMatch(workflow, /continue-on-error:/u);
});

test("CI uses read-only permissions and does not expose or upload secrets", () => {
  assert.match(workflow, /^permissions:\n\s{2}contents: read$/mu);
  assert.doesNotMatch(workflow, /^\s+[a-z-]+: write\s*$/mu);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./u);
  assert.doesNotMatch(workflow, /upload-artifact/u);
});

test("CI pins every third-party action to an immutable commit", () => {
  const actionReferences = [...workflow.matchAll(/^\s+uses:\s+([^\s#]+)/gmu)].map(
    ([, reference]) => reference,
  );

  assert.ok(actionReferences.length > 0);
  for (const reference of actionReferences) {
    assert.match(reference, /^[^@\s]+@[a-f0-9]{40}$/u);
  }
});

test("CI は軽いジョブを1つにまとめ、重いジョブは plan が求めたときだけ動かし、判定を CI result に集める", () => {
  const jobs = jobBlocks(workflow);
  const names = jobs.map(({ name }) => name);
  assert.deepEqual(names, ["plan", "check", "test-api", "drive", "test-db", "result"]);
  const job = (name) => jobs.find((candidate) => candidate.name === name).body;
  for (const { name, body } of jobs) assert.match(body, /timeout-minutes: \d+/u, name);
  for (const name of ["plan", "check", "result"]) {
    assert.match(job(name), /github\.event\.pull_request\.draft == false/u, `${name} は draft では動かさない`);
  }
  assert.doesNotMatch(job("plan"), /needs:/u);
  assert.doesNotMatch(job("check"), /needs:/u, "軽いジョブは plan を待たずに始める");
  for (const name of ["check", ...HEAVY_JOBS]) {
    assert.match(job(name), /run: pnpm install --frozen-lockfile/u, name);
  }
  for (const name of HEAVY_JOBS) {
    assert.match(job(name), /needs: plan\n/u, name);
    assert.match(job(name), new RegExp(`if: needs\\.plan\\.outputs\\.heavy == '${HEAVY.run}'\\n`, "u"), name);
  }

  const result = job("result");
  assert.match(result, /name: CI result\n/u);
  const needs = /needs: \[([a-z, -]+)\]\n/u.exec(result);
  assert.ok(needs, "result は needs を一覧で持つ");
  assert.deepEqual(new Set(needs[1].split(", ")), new Set(names.filter((name) => name !== "result")), "CI result はほかの全ジョブを判定する");
  assert.match(result, /if: always\(\) && github\.event\.pull_request\.draft == false\n/u);
  assert.match(result, /CI_NEEDS: \$\{\{ toJSON\(needs\) \}\}\n/u);
  assert.match(result, /CI_HEAVY: \$\{\{ needs\.plan\.outputs\.heavy \}\}\n/u);
  assert.match(result, /run: node scripts\/ci-plan\.mjs result\n/u);
  assert.doesNotMatch(result, /pnpm install/u, "判定だけのジョブは依存を入れない");
});

test("check は Build が typegen 済みの状態を前提にする順で回し、途中の失敗でも残りの検査の結果を出す", () => {
  const check = jobBlocks(workflow).find((job) => job.name === "check").body;
  const steps = ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "pnpm typecheck", "pnpm test:root", "pnpm build"];
  const order = steps.map((command) => check.indexOf(`run: ${command}\n`));
  assert.ok(order.every((index) => index >= 0), "check は Lint・境界・ハーネス・型・Root tests・Build を回す");
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "Build は typecheck の typegen のあとに回す");
  assert.match(check, /id: install\n\s+run: pnpm install --frozen-lockfile\n/u);
  for (const command of steps) {
    assert.match(check, new RegExp(`if: \\$\\{\\{ !cancelled\\(\\) && steps\\.install\\.outcome == 'success' \\}\\}\\n\\s+run: ${command}\\n`, "u"), command);
  }
});

test("plan は PR のマージコミットの差分とイベントから重いジョブの扱いを決める", () => {
  const plan = jobBlocks(workflow).find((job) => job.name === "plan").body;
  assert.match(plan, /fetch-depth: 2\n/u, "HEAD^1 との差分にマージコミットの親が要る");
  assert.match(plan, /run: node scripts\/ci-plan\.mjs plan\n/u);
  assert.match(plan, /heavy: \$\{\{ steps\.plan\.outputs\.heavy \}\}\n/u);
  assert.doesNotMatch(plan, /pnpm install/u);
});

test("full-ci ラベルを付けたときと ready_for_review でも CI が始まり、ほかのラベルでは進行中の実行を取り消さない", () => {
  assert.match(workflow, /types: \[opened, synchronize, reopened, ready_for_review, labeled\]\n/u);
  assert.match(workflow, /cancel-in-progress: true\n/u);
  const group = /^ {2}group: (.+)$/mu.exec(workflow)[1];
  assert.equal(
    group,
    `ci-\${{ github.workflow }}-\${{ github.event.pull_request.number }}\${{ github.event.action == 'labeled' && github.event.label.name != '${FULL_CI_LABEL}' && format('-label-{0}', github.run_id) || '' }}`,
  );
});

test("完全履歴は Phase 0 証跡の検査を回す check ジョブだけが取得する", () => {
  for (const { name, body } of jobBlocks(workflow)) {
    if (name === "check") assert.match(body, /fetch-depth: 0/u);
    else assert.doesNotMatch(body, /fetch-depth: 0/u, name);
  }
});

test("pnpm test and pnpm verify still run every suite locally", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts.test, "pnpm test:root && pnpm test:api && pnpm test:db");
  assert.match(scripts["test:root"], /^pnpm check:history && pnpm typegen && tsc -b && /u, "test:root must stop early on a shallow clone and run standalone from a fresh checkout");
  assert.match(scripts["test:api"], /^pnpm typegen && tsc -b && /u, "test:api must run standalone from a fresh checkout");
  assert.doesNotMatch(scripts["test:db"], /tsc -b|typegen/u);
  for (const gate of ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "pnpm typecheck", "pnpm test", "pnpm build"]) {
    assert.ok(scripts.verify.includes(gate), gate);
  }
});

test("API tests は Node の test-shard で分け、shard の失敗を隠さない", async () => {
  const jobs = jobBlocks(workflow);
  const shards = jobs.find((job) => job.name === "test-api").body;
  const matrix = /shard: \[([\d, ]+)\]/u.exec(shards);
  assert.ok(matrix, "test-api は shard の matrix を持つ");
  const indexes = matrix[1].split(",").map((value) => Number(value.trim()));
  assert.deepEqual(indexes, indexes.map((_, index) => index + 1), "shard は 1 から順に抜けなく並べる");
  assert.match(shards, new RegExp(`API_TEST_SHARD: \\$\\{\\{ matrix\\.shard \\}\\}/${indexes.length}\\n`, "u"), "総数は matrix の数と一致させる");
  assert.match(shards, /fail-fast: false/u);
  assert.match(shards, /run: pnpm test:api:shard/u);
  const { scripts } = JSON.parse(await readFile(new URL("../apps/api/package.json", import.meta.url), "utf8"));
  assert.equal(scripts.test, "pnpm build:test-workers && node --test tests/*.test.mjs");
  assert.equal(scripts["test:shard"], 'pnpm build:test-workers && node --test --test-shard="$API_TEST_SHARD" tests/*.test.mjs');
  const root = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).scripts;
  assert.match(root["test:api:shard"], /^pnpm typegen && tsc -b && pnpm --filter @minori\/api test:shard$/u);
});

test("Drive scenarios は合成モードの全シナリオを版を固定した Chromium で回し、秘密情報を使わない", async () => {
  const drive = jobBlocks(workflow).find((job) => job.name === "drive").body;
  assert.match(drive, /name: Drive scenarios\n/u);
  assert.match(drive, /npm install --global playwright@\d+\.\d+\.\d+\n/u, "Playwright は版を固定する");
  assert.match(drive, /playwright install --with-deps chromium\n/u);
  assert.match(drive, /NODE_PATH=\$\(npm root -g\)/u);
  assert.match(drive, /run: pnpm typegen && pnpm exec tsc -b\n/u);
  assert.match(drive, /run: pnpm drive:ci\n/u);
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["drive:ci"], "node scripts/verify-app.mjs suite");
});
