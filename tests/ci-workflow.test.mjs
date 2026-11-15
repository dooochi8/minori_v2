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
  assert.deepEqual(jobs.map(({ name }) => name), ["static", "test-root", "test-api", "test-db", "build"]);
  for (const { name, body } of jobs) {
    assert.match(body, /run: pnpm install --frozen-lockfile/u, name);
    assert.match(body, /timeout-minutes: \d+/u, name);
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
  for (const name of ["test:root", "test:api"]) {
    assert.match(scripts[name], /^pnpm typegen && tsc -b && /u, `${name} must run standalone from a fresh checkout`);
  }
  assert.doesNotMatch(scripts["test:db"], /tsc -b|typegen/u);
  for (const gate of ["pnpm lint", "pnpm check:boundaries", "pnpm check:harness", "pnpm typecheck", "pnpm test", "pnpm build"]) {
    assert.ok(scripts.verify.includes(gate), gate);
  }
});
