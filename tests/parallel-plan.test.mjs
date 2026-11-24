import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { extractPaths, planParallel, run } from "../scripts/parallel-plan.mjs";

const files = ["AGENTS.md", "scripts/a.mjs", "scripts/b.mjs", "docs/x.md", "docs/y.md"];

const issue = (id, paths) => ({
  id,
  description: `## 目的\n\nなにか\n\n## 変更予定パス\n${paths.map((path) => `* ${path}`).join("\n")}\n\n## 対象外\n\n* docs/x.md\n`,
});

test("extractPaths reads only bullets under the declared-paths heading", () => {
  assert.deepEqual(extractPaths(issue("H-1", ["scripts/a.mjs", "`docs/**`"]).description), ["scripts/a.mjs", "docs/**"]);
  assert.deepEqual(extractPaths("## 目的\n\n* docs/x.md\n"), []);
  assert.deepEqual(extractPaths(undefined), []);
});

test("issues without declarations are reported and excluded from pairs", () => {
  const plan = planParallel({ issues: [issue("H-1", ["scripts/a.mjs"]), { id: "H-2", description: "本文なし" }], files });
  assert.deepEqual(plan.undeclared, ["H-2"]);
  assert.deepEqual(plan.compatible, []);
});

test("disjoint issues are compatible and overlapping or serial ones are not", () => {
  const plan = planParallel({
    issues: [issue("H-1", ["scripts/a.mjs"]), issue("H-2", ["scripts/b.mjs"]), issue("H-3", ["docs/**"]), issue("H-4", ["docs/x.md"]), issue("H-5", ["AGENTS.md"])],
    files,
  });
  assert.ok(plan.compatible.some(([a, b]) => a === "H-1" && b === "H-2"));
  assert.ok(plan.serial.some(({ pair }) => pair.join() === "H-3,H-4"));
  assert.ok(plan.serial.some(({ pair }) => pair.includes("H-5")));
  assert.ok(!plan.compatible.some((pair) => pair.includes("H-5")));
});

test("run exits 1 while any issue lacks a declaration and 0 otherwise", () => {
  const dir = mkdtempSync(join(tmpdir(), "parallel-plan-"));
  const write = (name, issues) => {
    const path = join(dir, name);
    writeFileSync(path, JSON.stringify(issues));
    return path;
  };
  const lines = [];
  const log = (line) => lines.push(line);
  assert.equal(run([write("ok.json", [issue("H-1", ["scripts/a.mjs"]), issue("H-2", ["scripts/b.mjs"])])], log, files), 0);
  assert.ok(lines.includes("並列可: H-1 と H-2"));
  assert.equal(run([write("bad.json", [{ id: "H-3", description: "" }])], log, files), 1);
  assert.throws(() => run([write("shape.json", { id: "H-1" })], log, files));
  assert.throws(() => run([], log, files));
});
