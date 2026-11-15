import assert from "node:assert/strict";
import test from "node:test";
import { checkParallel, run } from "../scripts/parallel-check.mjs";

const files = [
  "AGENTS.md",
  "package.json",
  "harness-baseline.json",
  ".github/workflows/ci.yml",
  "packages/db/drizzle/0000_audit-logs-base.sql",
  "scripts/verify-app.mjs",
  "tests/verify-app.test.mjs",
  ".agents/skills/verify/scenarios/home-signed-in.mjs",
  "apps/client/app/garden-hooks.ts",
  "docs/github.md",
];

test("disjoint path sets may run in parallel", () => {
  assert.deepEqual(
    checkParallel({
      first: ["scripts/stack-sync.mjs", "tests/stack-sync.test.mjs"],
      second: ["scripts/verify-app.mjs", "tests/verify-app.test.mjs", ".agents/skills/verify/**"],
      files,
    }),
    [],
  );
});

test("the same tracked file in both sets is rejected", () => {
  const problems = checkParallel({ first: ["docs/github.md"], second: ["docs/**"], files });
  assert.ok(problems.some((problem) => problem.includes("docs/github.md")));
});

test("overlapping directories are rejected even when the files do not exist yet", () => {
  const problems = checkParallel({ first: ["apps/client/app/platform/**"], second: ["apps/client/app/platform/new-hook.ts"], files });
  assert.ok(problems.length > 0);
});

test("a wildcard and a not-yet-tracked file that it could match are rejected", () => {
  for (const [first, second] of [
    ["scripts/generated-*", "scripts/generated-report.mjs"],
    ["scripts/generated-report.mjs", "scripts/generated-*"],
    ["scripts/gen*", "scripts/generated-*.mjs"],
  ]) {
    assert.ok(checkParallel({ first: [first], second: [second], files }).length > 0, `${first} / ${second}`);
  }
  assert.deepEqual(checkParallel({ first: ["scripts/a.mjs"], second: ["scripts/ab.mjs"], files }), []);
});

test("serial paths are rejected by name and by glob", () => {
  for (const glob of ["harness-baseline.json", ".github/**", "packages/db/drizzle/0005_new.sql", "AGENTS.md", "package.json"]) {
    const problems = checkParallel({ first: [glob], second: ["scripts/stack-sync.mjs"], files });
    assert.ok(problems.some((problem) => problem.includes("直列")), glob);
  }
  const broad = checkParallel({ first: ["**"], second: ["scripts/stack-sync.mjs"], files });
  assert.ok(broad.some((problem) => problem.includes("直列")));
});

test("an empty declaration is rejected", () => {
  const problems = checkParallel({ first: [], second: ["scripts/stack-sync.mjs"], files });
  assert.ok(problems.some((problem) => problem.includes("変更予定パスが空")));
});

test("the CLI exits 0 for disjoint sets and 1 with reasons otherwise", () => {
  const output = [];
  assert.equal(run(["--a", "scripts/stack-sync.mjs", "--b", "scripts/verify-app.mjs"], (line) => output.push(line), files), 0);
  assert.equal(run(["--a", "docs/github.md", "--b", "docs/github.md"], (line) => output.push(line), files), 1);
  assert.match(output.join("\n"), /docs\/harness\/parallel-sessions\.md/u);
  assert.throws(() => run(["--c", "x"], () => {}, files), /Unknown argument/u);
});
