import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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

test("CI splits the gates into parallel jobs that each install from the lockfile", () => {
  const jobs = jobBlocks(workflow);
  assert.deepEqual(jobs.map(({ name }) => name), ["static", "test-root", "test-api", "test-api-all", "drive", "test-db", "build"]);
  for (const { name, body } of jobs) {
    assert.match(body, /timeout-minutes: \d+/u, name);
    if (name === "test-api-all") continue;
    assert.match(body, /run: pnpm install --frozen-lockfile/u, name);
    assert.doesNotMatch(body, /needs:/u, name);
  }
  assert.match(jobs.find((job) => job.name === "build").body, /run: pnpm typegen/u);
});

test("only the root test job fetches full history for the Phase 0 evidence checks", () => {
  for (const { name, body } of jobBlocks(workflow)) {
    if (name === "test-root") assert.match(body, /fetch-depth: 0/u);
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

test("API tests は Node の test-shard で分け、全部の shard が成功したときだけ API tests の結果が成功になる", async () => {
  const jobs = jobBlocks(workflow);
  const shards = jobs.find((job) => job.name === "test-api").body;
  const matrix = /shard: \[([\d, ]+)\]/u.exec(shards);
  assert.ok(matrix, "test-api は shard の matrix を持つ");
  const indexes = matrix[1].split(",").map((value) => Number(value.trim()));
  assert.deepEqual(indexes, indexes.map((_, index) => index + 1), "shard は 1 から順に抜けなく並べる");
  assert.match(shards, new RegExp(`API_TEST_SHARD: \\$\\{\\{ matrix\\.shard \\}\\}/${indexes.length}\\n`, "u"), "総数は matrix の数と一致させる");
  assert.match(shards, /fail-fast: false/u);
  assert.match(shards, /run: pnpm test:api:shard/u);
  const all = jobs.find((job) => job.name === "test-api-all").body;
  assert.match(all, /name: API tests\n/u, "必須チェックの名前 API tests を保つ");
  assert.match(all, /needs: test-api\n/u);
  assert.match(all, /if: always\(\)/u);
  assert.match(all, /needs\.test-api\.result \}\}" = "success"/u);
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
