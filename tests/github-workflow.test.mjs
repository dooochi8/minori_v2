import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { lstat, readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) => readFile(path.join(root, relative), "utf8");

test("retired Linear CLI rejects both legacy and direct-key paths offline", () => {
  for (const script of ["scripts/test-linear-cli.sh", "scripts/test-linear-api.sh"]) {
    const result = spawnSync("bash", [script], { cwd: root, encoding: "utf8", timeout: 10_000 });
    assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
    assert.match(result.stdout, /24 invocations, no authentication\/network\/helper calls/u);
  }
});

test("migration map resolves 73 distinct repository-scoped historical IDs", async () => {
  const map = JSON.parse(await read("docs/github-issue-map.json"));
  assert.equal(Object.keys(map).length, 73);
  const numbers = new Set();
  for (const [legacy, issue] of Object.entries(map)) {
    assert.match(legacy, /^HIRANO-\d+$/u);
    assert.equal(issue.repo, "minori_v2");
    assert.ok(Number.isInteger(issue.number) && issue.number > 0);
    assert.equal(issue.url, `https://github.com/dooochi8/minori_v2/issues/${issue.number}`);
    assert.equal(numbers.has(issue.number), false, legacy);
    numbers.add(issue.number);
  }
});

test("current workflow links resolve after removing Linear skill and template", async () => {
  const documents = [
    "AGENTS.md", "README.md", "docs/github.md", "docs/linear.md", "docs/skills.md", "docs/workflows.md",
    "docs/requirements/README.md", "docs/requirements/v0.7/README.md",
    ".agents/skills/github-workflow/SKILL.md", ".agents/skills/poteto-mode/references/runtime.md",
  ];
  for (const relative of documents) {
    const content = await read(relative);
    for (const [, target] of content.matchAll(/\[[^\]]*\]\(([^)]+)\)/gu)) {
      if (/^(?:https?:|#)/u.test(target)) continue;
      const local = path.resolve(path.dirname(path.join(root, relative)), target.split("#")[0]);
      assert.equal(local.startsWith(root), true, `${relative} -> ${target}`);
      assert.ok(await lstat(local), `${relative} -> ${target}`);
    }
  }
  assert.equal((await readdir(path.join(root, ".agents/skills"))).includes("linear-workflow"), false);
  await assert.rejects(lstat(path.join(root, "templates/linear-issue.md")), { code: "ENOENT" });
});

test("executable gh examples are repository-scoped and Project changes require UI verification", async () => {
  const skill = await read(".agents/skills/github-workflow/SKILL.md");
  const guide = await read("docs/github.md");
  const examples = `${skill}\n${guide}`.match(/gh (?:issue|pr) [^`\n]+/gu);
  assert.ok(examples.length > 10);
  for (const example of examples) assert.match(example, /--repo dooochi8\/minori_v2/u, example);
  for (const content of [skill, guide]) {
    assert.match(content, /共有Project #3/u);
    assert.match(content, /life.*dooochi-blog.*minori_v2/u);
    assert.match(content, /UI/u);
    assert.match(content, /project scope/u);
    assert.match(content, /Status/u);
    assert.match(content, /open.*closed/u);
    assert.match(content, /Refs #N/u);
    assert.match(content, /盲目的に再/u);
    assert.match(content, /not planned/u);
  }
  assert.match(skill, /自動化経由で削除しない/u);
  const runtime = await read(".agents/skills/poteto-mode/references/runtime.md");
  assert.match(runtime, /whyの.*sources\/linear\.md/u);
  assert.match(runtime, /Linear MCP・直接API・旧CLIへ接続しない/u);
});

test("Issue and PR entry points support GitHub intake without premature closure", async () => {
  const config = await read(".github/ISSUE_TEMPLATE/config.yml");
  assert.doesNotMatch(config, /linear\.app/u);
  const issue = await read(".github/ISSUE_TEMPLATE/development.md");
  assert.match(issue, /共有Project #3.*UI/u);
  assert.match(issue, /Issue URL・Status/u);
  const pr = await read(".github/PULL_REQUEST_TEMPLATE.md");
  assert.match(pr, /Refs #N/u);
  assert.doesNotMatch(pr, /(?:Closes|Fixes|Resolves) #/iu);
});
