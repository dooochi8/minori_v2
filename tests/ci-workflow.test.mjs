import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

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
    "pnpm test",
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
