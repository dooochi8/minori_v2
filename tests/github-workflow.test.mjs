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

test("GitHub commands stay repository-scoped while implementation issues stay on Linear", async () => {
  const skill = await read(".agents/skills/github-workflow/SKILL.md");
  const guide = await read("docs/github.md");
  const linear = await read("docs/linear.md");
  const agents = await read("AGENTS.md");
  const examples = `${skill}\n${guide}`.match(/gh (?:issue|pr) [^`\n]+/gu);
  assert.ok(examples.length >= 5);
  for (const example of examples) assert.match(example, /--repo dooochi8\/minori_v2/u, example);
  for (const content of [skill, guide]) {
    assert.doesNotMatch(content, /gh issue create/u);
    assert.match(content, /HIRANO-123/u);
    assert.match(content, /Thermos/u);
    assert.match(content, /実装進捗の正本にしない/u);
    assert.match(content, /Refs #N/u);
    assert.match(content, /盲目的に再試行しない/u);
    assert.match(content, /not planned/u);
    assert.match(content, /新規の実装 GitHub Issue は作らない/u);
  }
  assert.match(skill, /自動化経由で削除しない/u);
  assert.match(guide, /life.*dooochi-blog.*minori_v2/u);
  assert.match(linear, /https:\/\/linear\.app\/dooochi\/project\/minori-v2-30a272d6c662/u);
  assert.match(linear, /Linear MCP/u);
  assert.match(linear, /終了64/u);
  assert.match(linear, /チーム `hirano`/u);
  assert.match(agents, /ワークスペース `dooochi`/u);
  assert.match(agents, /チーム `hirano`/u);
  assert.match(agents, /実装イシュー（目的・優先順位・進捗・完了条件）の正本は Linear/u);
  const runtime = await read(".agents/skills/poteto-mode/references/runtime.md");
  assert.match(runtime, /whyの.*sources\/linear\.md/u);
  assert.match(runtime, /Linear MCP または Linear 公式の手順/u);
  assert.doesNotMatch(runtime, /Linear MCP・直接API・旧CLIへ接続しない/u);
  assert.doesNotMatch(runtime, /GitHub Issue調査へ読み替える/u);
});

test("Issue and PR entry points send implementation work to Linear without premature closure", async () => {
  const config = await read(".github/ISSUE_TEMPLATE/config.yml");
  assert.doesNotMatch(config, /linear\.app/u);
  const issue = await read(".github/ISSUE_TEMPLATE/development.md");
  assert.match(issue, /https:\/\/linear\.app\/dooochi\/project\/minori-v2-30a272d6c662/u);
  assert.match(issue, /新規の実装 GitHub Issue は作らない/u);
  assert.doesNotMatch(issue, /共有Project #3へ/u);
  assert.doesNotMatch(issue, /Project #3へUI/u);
  const pr = await read(".github/PULL_REQUEST_TEMPLATE.md");
  assert.match(pr, /Refs #N/u);
  assert.match(pr, /HIRANO-123/u);
  assert.doesNotMatch(pr, /共有Project #3/u);
  assert.doesNotMatch(pr, /(?:Closes|Fixes|Resolves) #/iu);
});

test("live instructions do not keep the retired GitHub Project or Linear connection ban", async () => {
  const live = [
    "AGENTS.md",
    "README.md",
    "docs/github.md",
    "docs/linear.md",
    "docs/development.md",
    "docs/skills.md",
    "docs/workflows.md",
    "docs/ecc-adoption.md",
    "docs/skill-sources.md",
    "docs/phase0-backlog.md",
    "docs/requirements/README.md",
    "docs/requirements/v0.7/README.md",
    "docs/pstack-adoption.md",
    ".agents/skills/github-workflow/SKILL.md",
    ".agents/skills/poteto-mode/SKILL.md",
    ".agents/skills/poteto-mode/references/runtime.md",
    ".agents/skills/prd-to-issues/SKILL.md",
    ".github/ISSUE_TEMPLATE/development.md",
    ".github/PULL_REQUEST_TEMPLATE.md",
    "templates/github-issue.md",
  ];
  const banned = [
    /Linear MCP・直接API・旧CLIへ接続しない/u,
    /Linear API\/MCPへ迂回しない/u,
    /直接APIやLinear MCPへ迂回しない/u,
    /直接Linear API\/MCPへの迂回は行わない/u,
    /Linear MCP、直接API、外部の旧CLIへ迂回しない/u,
    /共有\s*Project #3\s*へ/u,
    /Project #3\s*へ追加/u,
    /Project #3\s*へ割り当て/u,
    /開発タスクはGitHub Issues/u,
    /開発の目的、優先順位、完了条件は GitHub Issues/u,
  ];
  for (const relative of live) {
    const content = await read(relative);
    for (const pattern of banned) {
      assert.doesNotMatch(content, pattern, `${relative} matches ${pattern}`);
    }
  }
});

test("GitHub のプランを書く現行の指示は、GitHub Pro と、larger runners を使わない決まりに揃う", async () => {
  const documents = [
    "AGENTS.md",
    "docs/development.md",
    "docs/github.md",
    ".agents/skills/github-workflow/SKILL.md",
  ];
  for (const relative of documents) {
    const content = await read(relative);
    assert.match(content, /GitHub Pro/u, relative);
    assert.match(content, /larger runners/u, relative);
    assert.doesNotMatch(content, /\$5(?!\d)/u, relative);
    assert.doesNotMatch(content, /spending limit/u, relative);
    assert.doesNotMatch(content, /GitHub Free/u, relative);
  }
  assert.match(await read("docs/github.md"), /公開リポジトリで標準ランナーだけを使うので、Actions の分数は無料/u);
  const factory = await read("docs/harness/factory.md");
  assert.match(factory, /GitHub Pro/u);
  assert.match(factory, /2026-11-24 時点では未設定/u);
  assert.doesNotMatch(factory, /branch protection を設定できないため/u);
  assert.doesNotMatch(factory, /プラン変更（追加予算が必要）/u);
});

test("並列とマージの現行の手順は、並列2本・人のマージ・CI より先のレビューなしの Draft 解除に戻らない", async () => {
  const documents = [
    "docs/github.md",
    "docs/harness/parallel-sessions.md",
    "docs/harness/README.md",
    ".agents/skills/handoff-brief/SKILL.md",
    ".agents/skills/github-workflow/SKILL.md",
  ];
  for (const relative of documents) {
    const content = await read(relative);
    assert.doesNotMatch(content, /2並列|並列数は2|マージは人が行う|マージの承認条件はこの節では変えない|CI がすべて成功したら Draft を外す/u, relative);
  }
  const github = await read("docs/github.md");
  const merge = github.slice(github.indexOf("\n## マージ\n"), github.indexOf("\n## 検証成果物\n"));
  const order = ["Draft で PR を作る", "Draft のまま、上の「レビュー」を行う", "`pnpm verify` をやり直し", "Draft を外す。", "`CI result` が緑になったら、squash でマージする"];
  const positions = order.map((step) => merge.indexOf(step));
  assert.ok(positions.every((position) => position >= 0), `docs/github.md のマージ節に手順が揃っていない: ${positions}`);
  assert.deepEqual(positions, positions.toSorted((left, right) => left - right));
  assert.match(merge, /security-review/u);
  assert.match(await read("docs/harness/parallel-sessions.md"), /最大3本/u);
});

test("PR と Linear の結び方は、マージで自動的に Done になる連携に合わせる", async () => {
  const documents = [
    "AGENTS.md",
    "docs/linear.md",
    "docs/github.md",
    "docs/development.md",
    ".agents/skills/github-workflow/SKILL.md",
    ".agents/skills/poteto-mode/references/runtime.md",
    ".github/PULL_REQUEST_TEMPLATE.md",
  ];
  for (const relative of documents) {
    const content = await read(relative);
    assert.match(content, /Part of HIRANO-123/u, relative);
    assert.doesNotMatch(content, /マージだけで(?: Linear の)? Done/u, relative);
    assert.doesNotMatch(content, /マージだけで Done/u, relative);
    assert.doesNotMatch(content, /PRのマージだけで Done/u, relative);
    assert.doesNotMatch(content, /PRマージ単独で完了扱いしない/u, relative);
    assert.doesNotMatch(content, /タイトルとブランチ名に ID を入れず/u, relative);
  }
  const agents = await read("AGENTS.md");
  assert.match(agents, /自動的に Done/u);
  assert.match(agents, /タイトルに `\(HIRANO-123\)`/u);
  assert.match(agents, /`hirano-123` の形はブランチ名に入れない/u);
  assert.match(agents, /`docs\/harness\/mistakes\.md` に記録し、同じ分類キーが2回目になったら `mistake-to-rule`/u);
  assert.match(await read(".agents/skills/github-workflow/SKILL.md"), /指摘の台帳\]\(\.\.\/\.\.\/\.\.\/docs\/harness\/mistakes\.md\).*同じ分類キーが2回目.*`mistake-to-rule`/u);
});
