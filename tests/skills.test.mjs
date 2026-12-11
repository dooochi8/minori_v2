import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const existingSkillNames = [
  "animate", "animate-expo", "animation-vocabulary", "apple-design", "ask-sonner", "find-animation-opportunities", "improve-animations", "mobile-native", "pick-ui-library", "prototype", "review-animations", "write-swift",
  "debug", "dev-base", "emil-design-eng", "empirical-prompt-tuning",
  "grill-me", "grilling", "handoff-brief", "improve-codebase-architecture", "github-workflow", "mistake-to-rule",
  "orient", "plan-design-review", "plan-eng-review", "plan-handoff",
  "prd-to-issues", "review-diff", "search-first", "security-review", "show-me", "smart-docs", "tdd", "verify",
  "write-a-prd",
].sort();
const pstackManifest = JSON.parse(await readFile(path.join(root, "docs/pstack-manifest.json"), "utf8"));
const skillNames = [...new Set([...existingSkillNames, ...Object.keys(pstackManifest.skills)])].sort();
const cursorLock = JSON.parse(await readFile(path.join(root, ".cursor/skills/skills-lock.json"), "utf8"));
const cursorSkillNames = Object.keys(cursorLock.skills).sort();
const cursorOnlySkillNames = cursorSkillNames.filter((name) => !skillNames.includes(name));
const cursorShadowedSkillNames = cursorSkillNames.filter((name) => skillNames.includes(name));

function sync(directory, args = []) {
  return spawnSync("bash", [path.join(directory, "scripts/sync-skills.sh"), ...args], {
    cwd: os.tmpdir(), encoding: "utf8", timeout: 10_000,
  });
}

async function writeSkill(directory, root, name, content = `${name}\n`) {
  await mkdir(path.join(directory, root, name), { recursive: true });
  await writeFile(path.join(directory, root, name, "SKILL.md"), content);
}

async function fixture(t, withSkill = true) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "minori skills "));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await mkdir(path.join(directory, "scripts"));
  await cp(path.join(root, "scripts/sync-skills.sh"), path.join(directory, "scripts/sync-skills.sh"));
  if (withSkill) {
    await mkdir(path.join(directory, ".agents/skills/example"), { recursive: true });
    await writeFile(path.join(directory, ".agents/skills/example/SKILL.md"), "example\n");
  }
  return directory;
}

test("existing and pinned pstack skill packages resolve from both clients", async () => {
  assert.equal(existingSkillNames.length, 35);
  assert.equal(Object.keys(pstackManifest.skills).length, 69);
  assert.equal(skillNames.length, 103);
  assert.deepEqual((await readdir(path.join(root, ".agents/skills"))).sort(), skillNames);
  assert.deepEqual((await readdir(path.join(root, ".claude/skills"))).sort(), [...skillNames, ...cursorOnlySkillNames].sort());
  for (const name of skillNames) {
    const source = path.join(root, ".agents/skills", name);
    const link = path.join(root, ".claude/skills", name);
    assert.equal((await lstat(source)).isDirectory(), true, name);
    const content = await readFile(path.join(source, "SKILL.md"), "utf8");
    assert.match(content, new RegExp(`^---\\nname: ${name}\\ndescription: .+\\n`, "u"));
    assert.equal(await readlink(link), `../../.agents/skills/${name}`);
    assert.equal(await realpath(link), await realpath(source));
  }
  const result = sync(root, ["--check"]);
  assert.equal(result.status, 0, result.stderr);
});

test("mattpocock skills resolve from .cursor/skills, and pstack wins on the same name", async () => {
  assert.equal(cursorOnlySkillNames.length, 21);
  assert.deepEqual(cursorShadowedSkillNames, ["grill-me", "grilling", "improve-codebase-architecture", "prototype", "tdd", "teach"]);
  assert.deepEqual((await readdir(path.join(root, ".cursor/skills"))).sort(), [...cursorSkillNames, "LICENSE", "skills-lock.json"].sort());
  for (const name of cursorOnlySkillNames) {
    const source = path.join(root, ".cursor/skills", name);
    assert.equal((await lstat(source)).isDirectory(), true, name);
    assert.ok((await readFile(path.join(source, "SKILL.md"), "utf8")).length > 0, name);
    assert.equal(await readlink(path.join(root, ".claude/skills", name)), `../../.cursor/skills/${name}`);
  }
  for (const name of cursorShadowedSkillNames) {
    assert.ok((await readFile(path.join(root, ".cursor/skills", name, "SKILL.md"), "utf8")).length > 0, name);
    assert.equal(await readlink(path.join(root, ".claude/skills", name)), `../../.agents/skills/${name}`);
  }
});

test("supporting references, scripts, licenses and repository guides are included", async () => {
  const required = [
    ".agents/skills/dev-base/references/discovery.md",
    ".agents/skills/dev-base/references/slicing.md",
    ".agents/skills/dev-base/references/tdd.md",
    ".agents/skills/dev-base/references/architecture.md",
    ".agents/skills/dev-base/references/prd-lite.md",
    ".agents/skills/emil-design-eng/references/upstream.md",
    ".agents/skills/emil-design-eng/UPSTREAM.md",
    ".agents/skills/emil-design-eng/LICENSE",
    ".agents/skills/empirical-prompt-tuning/scripts/ept_score.py",
    ".agents/skills/empirical-prompt-tuning/references/example-run.md",
    ".agents/skills/empirical-prompt-tuning/references/manual-scoring.md",
    ".agents/skills/grilling/references/upstream.md",
    ".agents/skills/grilling/evals/evals.json",
    ".agents/skills/smart-docs/references/documentation-templates.md",
    ".agents/skills/smart-docs/UPSTREAM.md",
    ".agents/skills/smart-docs/LICENSE",
    "docs/workflows.md", "docs/skill-sources.md", "docs/skills.md",
    "docs/codex.md", "docs/ecc-adoption.md", "docs/third-party/ecc/LICENSE",
    ".codex/config.toml",
    ".agents/skills/search-first/UPSTREAM.md", ".agents/skills/search-first/LICENSE",
    ".agents/skills/security-review/UPSTREAM.md", ".agents/skills/security-review/LICENSE",
    ".agents/skills/verify/UPSTREAM.md", ".agents/skills/verify/LICENSE",
    "templates/github-issue.md", "CLAUDE.md",
  ];
  for (const relative of required) {
    assert.ok((await readFile(path.join(root, relative))).length > 0, relative);
  }
  assert.match(await readFile(path.join(root, "CLAUDE.md"), "utf8"), /^@AGENTS\.md/mu);
});

test("a relocated checkout keeps relative links, and synchronization is idempotent", async (t) => {
  const directory = await fixture(t, false);
  await cp(path.join(root, ".agents"), path.join(directory, ".agents"), { recursive: true });
  await cp(path.join(root, ".cursor"), path.join(directory, ".cursor"), { recursive: true });
  await cp(path.join(root, ".claude"), path.join(directory, ".claude"), {
    recursive: true, verbatimSymlinks: true,
  });
  for (const args of [["--check"], [], []]) {
    const result = sync(directory, args);
    assert.equal(result.status, 0, result.stderr);
  }
  for (const name of skillNames) {
    const relative = path.join(".agents/skills", name, "SKILL.md");
    assert.equal(await readFile(path.join(directory, relative), "utf8"), await readFile(path.join(root, relative), "utf8"));
    assert.equal(await realpath(path.join(directory, ".claude/skills", name)), await realpath(path.join(directory, ".agents/skills", name)));
  }
  for (const name of cursorOnlySkillNames) {
    assert.equal(await realpath(path.join(directory, ".claude/skills", name)), await realpath(path.join(directory, ".cursor/skills", name)));
  }
});

test("check detects missing links without writing; sync creates them", async (t) => {
  const directory = await fixture(t);
  assert.equal(sync(directory, ["--check"]).status, 1);
  await assert.rejects(lstat(path.join(directory, ".claude")), { code: "ENOENT" });
  assert.equal(sync(directory).status, 0);
  assert.equal(sync(directory, ["--check"]).status, 0);
  await writeFile(path.join(directory, ".agents/skills/example/SKILL.md"), "updated\n");
  assert.equal(await readFile(path.join(directory, ".claude/skills/example/SKILL.md"), "utf8"), "updated\n");
});

test("secondary skills link to .cursor, same-name sources prefer .agents, and plain files are ignored", async (t) => {
  const directory = await fixture(t);
  await writeSkill(directory, ".cursor/skills", "matt-only");
  await writeSkill(directory, ".cursor/skills", "example", "cursor copy\n");
  await writeFile(path.join(directory, ".cursor/skills/LICENSE"), "license\n");
  assert.equal(sync(directory, ["--check"]).status, 1);
  const result = sync(directory);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /OK: 2 skills \(1 from \.agents\/skills, 1 from \.cursor\/skills\)/u);
  assert.equal(await readlink(path.join(directory, ".claude/skills/matt-only")), "../../.cursor/skills/matt-only");
  assert.equal(await readlink(path.join(directory, ".claude/skills/example")), "../../.agents/skills/example");
  assert.deepEqual((await readdir(path.join(directory, ".claude/skills"))).sort(), ["example", "matt-only"]);
  assert.equal(sync(directory, ["--check"]).status, 0);
});

test("a .cursor directory without SKILL.md or a symlinked .cursor skill fails closed", async (t) => {
  const missing = await fixture(t);
  await writeSkill(missing, ".cursor/skills", "matt-only");
  await mkdir(path.join(missing, ".cursor/skills/no-skill-file"), { recursive: true });
  assert.equal(sync(missing).status, 1);
  await assert.rejects(lstat(path.join(missing, ".claude")), { code: "ENOENT" });

  const linked = await fixture(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "minori skills outside skill "));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(path.join(outside, "SKILL.md"), "outside\n");
  await mkdir(path.join(linked, ".cursor/skills"), { recursive: true });
  await symlink(outside, path.join(linked, ".cursor/skills/evil"));
  assert.equal(sync(linked).status, 1);
  await assert.rejects(lstat(path.join(linked, ".claude")), { code: "ENOENT" });
});

test("a link to the shadowed .cursor copy is a conflict and is kept", async (t) => {
  const directory = await fixture(t);
  await writeSkill(directory, ".cursor/skills", "example");
  await mkdir(path.join(directory, ".claude/skills"), { recursive: true });
  const link = path.join(directory, ".claude/skills/example");
  await symlink("../../.cursor/skills/example", link);
  assert.equal(sync(directory, ["--check"]).status, 1);
  assert.equal(sync(directory).status, 1);
  assert.equal(await readlink(link), "../../.cursor/skills/example");
});

test("a symlinked .cursor directory is rejected without writing", async (t) => {
  const directory = await fixture(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "minori skills cursor "));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeSkill(outside, "skills", "matt-only");
  await symlink(outside, path.join(directory, ".cursor"));
  assert.equal(sync(directory).status, 1);
  await assert.rejects(lstat(path.join(directory, ".claude")), { code: "ENOENT" });
});

test("a real directory collision is preserved without partial synchronization", async (t) => {
  const directory = await fixture(t);
  const collision = path.join(directory, ".claude/skills/owned");
  await mkdir(collision, { recursive: true });
  await writeFile(path.join(collision, "notes.md"), "user-owned");
  assert.equal(sync(directory).status, 1);
  assert.equal(await readFile(path.join(collision, "notes.md"), "utf8"), "user-owned");
  await assert.rejects(lstat(path.join(directory, ".claude/skills/example")), { code: "ENOENT" });
});

test("wrong and orphan links are reported, never replaced or deleted", async (t) => {
  for (const [name, target] of [["example", "/missing-target"], ["orphan", "../../.agents/skills/orphan"]]) {
    const directory = await fixture(t);
    await mkdir(path.join(directory, ".claude/skills"), { recursive: true });
    const link = path.join(directory, ".claude/skills", name);
    await symlink(target, link);
    assert.equal(sync(directory, ["--check"]).status, 1);
    assert.equal(sync(directory).status, 1);
    assert.equal(await readlink(link), target);
  }
});

test("missing SKILL.md and an empty source fail closed", async (t) => {
  const directory = await fixture(t);
  await rm(path.join(directory, ".agents/skills/example/SKILL.md"));
  assert.equal(sync(directory).status, 1);
  const empty = await fixture(t, false);
  assert.equal(sync(empty).status, 1);
});

test("a symlinked management directory is not followed for writes", async (t) => {
  const directory = await fixture(t);
  const outside = await mkdtemp(path.join(os.tmpdir(), "minori skills outside "));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, path.join(directory, ".claude"));
  assert.equal(sync(directory).status, 1);
  assert.deepEqual(await readdir(outside), []);
});

test("unexpected arguments fail without mutation", async (t) => {
  const directory = await fixture(t);
  assert.equal(sync(directory, ["--unknown"]).status, 2);
  assert.equal(sync(directory, ["--check", "extra"]).status, 2);
  await assert.rejects(lstat(path.join(directory, ".claude")), { code: "ENOENT" });
});

test("GitHub skill uses explicit repository, body files and no-delete rules", async () => {
  const content = await readFile(path.join(root, ".agents/skills/github-workflow/SKILL.md"), "utf8");
  assert.match(content, /--repo dooochi8\/minori_v2/u);
  assert.match(content, /--body-file/u);
  assert.match(content, /自動化経由で削除しない/u);
  assert.match(content, /Refs #N/u);
  assert.match(content, /not planned/u);
  assert.match(content, /盲目的に再試行しない/u);
});
