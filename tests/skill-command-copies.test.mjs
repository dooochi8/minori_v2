import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

import fc from "fast-check";

import { copiedCommandSettings, explainCopiedCommandSetting, isSkillDocument, numericCommandSettings } from "../scripts/skill-command-copies.mjs";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const repositoryRoot = new URL("../", import.meta.url);
const packageScripts = JSON.parse(readFileSync(new URL("package.json", repositoryRoot), "utf8")).scripts;
const SKILL = ".agents/skills/example/SKILL.md";
const GUIDE = "docs/guide.md";

const fenced = (...lines) => ["```bash", ...lines, "```"].join("\n");
const copies = (skill, guide) => copiedCommandSettings(new Map([[SKILL, skill], [GUIDE, guide]]), packageScripts);
const labels = (findings) => findings.map(({ line, name, value, sources }) => `${line} ${name}=${value} <- ${sources.map((source) => `${source.file}:${source.line}=${source.value}`).join(",")}`);

function trackedDocuments() {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", "--", "*.md"], { cwd: repositoryRoot, encoding: "utf8" });
  return new Map(files.split("\0").filter((file) => file !== "" && existsSync(new URL(file, repositoryRoot))).map((file) => [file, readFileSync(new URL(file, repositoryRoot), "utf8")]));
}

test("スキルは、ほかの文書にある数値つきのコマンドを写さずリンクにする（docs-contradicts-check）", () => {
  const documents = trackedDocuments();
  const settingsOf = (file) => numericCommandSettings(documents.get(file), packageScripts).map(({ name }) => name);
  assert.ok(settingsOf("docs/harness/property-testing.md").includes("FUZZ_RUNS"), "property-testing.md の FUZZ_RUNS を読めていない");
  assert.ok(settingsOf("docs/harness/fuzzing.md").includes("--runs"), "fuzzing.md の --runs を読めていない");
  assert.ok([...documents.keys()].some((file) => isSkillDocument(file) && settingsOf(file).length > 0), "スキルの数値つきのコマンドを1つも読めていない");
  assert.deepEqual(copiedCommandSettings(documents, packageScripts).map(explainCopiedCommandSetting), []);
});

test("#420 の修正前の SKILL.md（FUZZ_RUNS=10 など）を今の正本と照合すると写しをすべて見つけ、修正後のリンクは通す", () => {
  const documents = new Map(["docs/harness/fuzzing.md", "docs/harness/property-testing.md"].map((file) => [file, readFileSync(new URL(file, repositoryRoot), "utf8")]));
  const skillFile = ".agents/skills/fuzz-release/SKILL.md";
  const before = [
    fenced(
      "pnpm fuzz:api --runs 1000 --seed <seed>",
      "# 招待は時間がかかる",
      "FUZZ_RUNS=10 node --test tests/ai-run-property.test.mjs tests/offline-draft-property.test.mjs apps/api/tests/invitation-property.test.mjs",
      "node scripts/verify-app.mjs launch --synthetic",
      "node scripts/verify-app.mjs run explore/ui-random-walk --seed <seed> --steps 30 --role owner",
    ),
    "増量の倍率と所要時間は property-testing.md。招待は `FUZZ_RUNS=100` で約1時間かかるので、background で長い timeout を付ける。",
  ].join("\n");
  const findings = copiedCommandSettings(new Map([...documents, [skillFile, before]]), packageScripts);
  assert.deepEqual(findings.map(({ line, name, value }) => `${line} ${name}=${value}`), ["2 --runs=1000", "4 FUZZ_RUNS=10", "6 --steps=30", "8 FUZZ_RUNS=100"]);
  const message = explainCopiedCommandSetting(findings[1]);
  assert.match(message, /^\.agents\/skills\/fuzz-release\/SKILL\.md:4 FUZZ_RUNS=10 /u);
  assert.match(message, /docs\/harness\/property-testing\.md:\d+（\d+）/u);
  assert.match(message, /リンク/u);
  const after = "- プロパティテストの増量: [property-testing.md の「節目の増量実行」](../../../docs/harness/property-testing.md#節目の増量実行)。招待は時間がかかる。\n- fingerprint は `pnpm fuzz:api` の JSON を写す。";
  assert.deepEqual(copiedCommandSettings(new Map([...documents, [skillFile, after]]), packageScripts), []);
});

test("改行でつないだコマンドの後ろでも、行を正しく示す", () => {
  const skill = fenced("node scripts/sse-recovery.mjs \\", "  --only control", "pnpm fuzz:api --runs 10");
  assert.deepEqual(labels(copies(skill, "`pnpm fuzz:api --runs 1000`")), [`4 --runs=10 <- ${GUIDE}:1=1000`]);
});

test("値が同じ写しも失敗にする（後で片方だけ変わると食い違う）", () => {
  assert.deepEqual(labels(copies("`FUZZ_RUNS=100`", "FUZZ_RUNS=100 で回す")), [`1 FUZZ_RUNS=100 <- ${GUIDE}:1=100`]);
});

test("同じコマンドの別の書き方（pnpm の別名・node 直接・改行・引用符・= 区切り・コード記法の外）も同じ写しとして数える", () => {
  const guide = fenced("pnpm fuzz:api --runs 1000 --seed 42");
  for (const skill of [
    "`pnpm fuzz:api --runs 10`",
    "`pnpm run fuzz:api --runs=10`",
    "`pnpm -s fuzz:api -- --runs \"10\"`",
    "`node scripts/fuzz-api.mjs --only http --runs 10`",
    "`node --enable-source-maps ./scripts/fuzz-api.mjs --runs='10'`",
    "pnpm fuzz:api --runs 10 で回す",
    "`pnpm fuzz:api` を `--runs 10` で回す",
    "| API | `pnpm typecheck && pnpm fuzz:api --runs 10` |",
    fenced("pnpm fuzz:api \\", "  --only <api|http> \\", "  --runs 10").replace("```bash\n", ""),
    "> - `pnpm fuzz:api --runs 10 | tee run.log`",
    "pnpm fuzz:api --runs \\\n  10",
    "`pnpm typecheck` の後に `scripts/fuzz-api.mjs --runs 10`",
    "`pnpm fuzz:api --report scripts/out.json --runs 10`",
    "ファザー（pnpm fuzz:api --runs 10）を回す",
    "例：pnpm fuzz:api --runs 10",
    "**pnpm fuzz:api --runs 10**",
    "1. pnpm fuzz:api --runs 10",
    "- pnpm fuzz:api --runs 10",
    "`pnpm typecheck||pnpm fuzz:api --runs 10`",
    "`node ../../../scripts/fuzz-api.mjs --runs 10`",
    "1. scripts/fuzz-api.mjs --runs 10",
    "(pnpm fuzz:api --runs 10)",
    "`pnpm typecheck&&pnpm fuzz:api --runs 10; echo done`",
    "pnpm fuzz:api --runs 10, then stop.",
    "Run pnpm fuzz:api --runs 10. Then stop.",
    "`pnpm typecheck` のあと `API_MODE=http scripts/fuzz-api.mjs --runs 10`",
    "`pnpm fuzz:api` とランダムウォーク（`--runs 10`）",
  ]) {
    assert.deepEqual(copies(skill, guide).map(({ line, name, value }) => [line, name, value]), [[1, "--runs", "10"]], skill);
    assert.equal(copies(guide, skill).length, 1, `正本の側の書き方: ${skill}`);
  }
  for (const [skill, guideLine, name = "--limit", value = "5"] of [
    ["`./scripts/linear list --limit=5`", "scripts/linear list --state Todo --limit 9"],
    ["`pnpm drive run explore/ui-random-walk --limit 5`", "`node scripts/verify-app.mjs run explore/ui-random-walk --limit 9`"],
    ["`scripts/linear list -n 5`", "`scripts/linear list -n 9`", "-n"],
    ["`pnpm fuzz:api --path 5:1:1`", "`pnpm fuzz:api --path 90:1:1`", "--path", "5:1:1"],
    ["`python3 apps/a.py --limit 5`", "`./apps/a.py --limit 9`"],
    ["Run bash packages/a.sh --limit 5", "`sh packages/a.sh --limit 9`"],
    ["Run sh poc/a.sh --limit 5", "`poc/a.sh --limit 9`"],
    ["`node .agents/skills/a/run.mjs --limit 5`", "`.agents/skills/a/run.mjs --limit 9`"],
  ]) {
    assert.deepEqual(copies(skill, guideLine).map((finding) => [finding.name, finding.value]), [[name, value]], skill);
  }
  for (const skill of ["export FUZZ_RUNS=10", "`env FUZZ_RUNS=\"10\" pnpm test:root`", "FUZZ_SEED=<seed> FUZZ_RUNS=10 node --test"]) {
    assert.deepEqual(copies(skill, "`FUZZ_RUNS=100 node --test tests/a.test.mjs`").map(({ name, value }) => [name, value]), [["FUZZ_RUNS", "10"]], skill);
  }
});

test("別のコマンド・別のシナリオ・値の置き場所だけの例・数値でない設定・スキルにしかない設定は写しに数えない", () => {
  const guide = fenced("pnpm fuzz:api --runs 1000 --only http", "node scripts/verify-app.mjs run explore/ui-random-walk --viewport 390x844", "CI=true pnpm verify", "FUZZ_RUNS=100 node --test");
  for (const skill of [
    "`pnpm fuzz:api --runs <回数>`",
    "`pnpm fuzz:api`",
    "`pnpm fuzz:api --only http`",
    "`node scripts/sse-recovery.mjs --runs 3`",
    "`pnpm fuzz:api && node scripts/sse-recovery.mjs --runs 3`",
    ...["&&", "||", ";", "|"].map((end) => `\`pnpm fuzz:api ${end} sample --runs 3\``),
    "`pnpm drive run home-signed-in --viewport 320x640`",
    "`SAMPLE_FUZZ_RUNS=10`",
    "`?FUZZ_RUNS=10`",
    "`pnpm fuzz:api` のあと `gh run list --runs 5`",
    "`pnpm fuzz:api` のあと gh run list --runs 5",
    "`pnpm fuzz:api` と UI ランダムウォーク（`--runs 5`）",
    "`pnpm fuzz:api` のあと `CI=true npx sample --runs 5`",
    "`pnpm fuzz:api` のあと `$HOME/bin/sample --runs 5`",
    "`pnpm fuzz:api & npx sample --runs 5`",
    "| 確認 | `pnpm fuzz:api \\| tail --runs 5` |",
    "`git log --runs 5 scripts/fuzz-api.mjs`",
    "`pnpm --filter @minori/api fuzz:api --runs 5`",
    "`node scripts/verify-app.mjs run home-signed-in --viewport 320x640`",
    "`CI=true pnpm verify`",
    "`pnpm fuzz:api --seed 7`",
    "`--runs 10`",
  ]) {
    assert.deepEqual(copies(skill, guide), [], skill);
  }
  assert.deepEqual(copies("`gh run list --limit 5`", "`gh pr list --limit 20`"), []);
});

test("数字で始まるだけの値・リダイレクト・環境変数でない大文字の代入は設定に数えない", () => {
  for (const text of ["`pnpm fuzz:api --help 2>&1`", "`pnpm fuzz:api --name \"403 を返す\"`", "標本は N=1000", "`xcodebuild -destination 'platform=iOS Simulator,OS=26.2'`", "`MIN_OS=<版>`"]) {
    assert.deepEqual(numericCommandSettings(text, packageScripts), [], text);
  }
});

test("写しに数えるのはスキルと、過去の記録でない文書の間だけ", () => {
  const command = "`pnpm fuzz:api --runs 10`";
  const check = (...files) => copiedCommandSettings(new Map(files.map((file) => [file, command])), packageScripts).map(({ file }) => file);
  assert.deepEqual(check("docs/a.md", "docs/b.md"), []);
  assert.deepEqual(check(".agents/skills/a/SKILL.md", ".agents/skills/b/SKILL.md"), []);
  assert.deepEqual(check("docs/harness/mistakes.md", "docs/verification/hirano000-run.md", ".agents/skills/a/SKILL.md"), []);
  assert.deepEqual(check("docs/verification.md", ".agents/skills/a/SKILL.md"), [".agents/skills/a/SKILL.md"]);
  assert.deepEqual(check(".agents/skills/a/references/run.md", ".cursor/skills/b/SKILL.md", "README.md"), [".agents/skills/a/references/run.md", ".cursor/skills/b/SKILL.md"]);
});

test("数値・呼び出し方・囲み方・行の位置を変えても、行と値を正しく示す", () => {
  const option = fc.constantFrom("--runs", "--seed", "--trials");
  const value = fc.oneof(fc.integer().map(String), fc.tuple(fc.nat(999), fc.nat(999)).map(([left, right]) => `${left}x${right}`));
  const invocation = fc.constantFrom("pnpm fuzz:api", "pnpm run fuzz:api --", "node scripts/fuzz-api.mjs", "./scripts/fuzz-api.mjs");
  const wrap = fc.constantFrom((line) => line, (line) => `- \`${line}\` で回す`, (line) => `| 説明 | \`${line}\` |`, (line) => `> ${line}`);
  const separator = fc.constantFrom(" ", "=");
  fc.assert(
    fc.property(option, value, value, invocation, invocation, wrap, separator, fc.nat(5), (name, copied, original, skillCommand, guideCommand, decorate, between, before) => {
      const skill = [...Array.from({ length: before }, () => "本文"), decorate(`${skillCommand} --only http ${name}${between}${copied} --dry-run`)].join("\n");
      const findings = copies(skill, `\`${guideCommand} ${name} ${original}\``);
      assert.deepEqual(labels(findings), [`${before + 1} ${name}=${copied} <- ${GUIDE}:1=${original}`]);
    }),
    fuzzOptions({ numRuns: 300 }),
  );
});

test("任意の文字列を渡しても例外にせず、実在する行だけを示す", () => {
  const piece = fc.oneof(fc.string({ unit: "binary" }), fc.constantFrom("`", "\\\n", "\n", " | ", "pnpm ", "pnpm fuzz:api ", "node ", "--runs ", "10", "FUZZ_RUNS=", "&&", "constructor ", "```"));
  fc.assert(
    fc.property(fc.array(piece, { maxLength: 30 }), (pieces) => {
      const markdown = pieces.join("");
      for (const { line, value } of numericCommandSettings(markdown, packageScripts)) {
        assert.ok(line >= 1 && line <= markdown.split("\n").length);
        assert.match(value, /^-?\d/u);
      }
    }),
    fuzzOptions({ numRuns: 1_000 }),
  );
});
