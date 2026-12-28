import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { run as collectRun } from "../scripts/branch-coverage.mjs";
import { CoverageFailure, readRecords } from "../scripts/branch-records.mjs";
import { MINIMUM_PERCENT, changedLines, parseChangedLines, renderMissed, run, verdict } from "../scripts/changed-branches.mjs";

const IDENTITY = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
const script = fileURLToPath(new URL("../scripts/changed-branches.mjs", import.meta.url));
const BASE = "export function greet(name) {\n  return `こんにちは、${name}さん`;\n}\n";

function repository(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), "changed-branches-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", [...IDENTITY, ...args], { cwd: root, encoding: "utf8" });
  const write = (file, text) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  };
  git("init", "-q", "-b", "main");
  write(".gitignore", "raw/\nrecords/\n");
  for (const [file, text] of Object.entries(files)) write(file, text);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("switch", "-q", "-c", "feature");
  const measure = (testFile, { suite = "root", shard = "1/1" } = {}) => {
    const raw = path.join(root, "raw", `${suite}-${shard.replace("/", "-")}`);
    const { status, stderr } = spawnSync(process.execPath, ["--test", path.join(root, testFile)], { env: { ...process.env, NODE_V8_COVERAGE: raw, NODE_TEST_CONTEXT: undefined }, encoding: "utf8" });
    assert.equal(status, 0, stderr);
    assert.equal(collectRun([suite, "--raw", raw, "--shard", shard, "--out", path.join(root, "records")], { root, log: () => undefined }), 0);
  };
  const judge = (...argv) => {
    const lines = [];
    const status = run(["--records", path.join(root, "records"), "--base", "main", ...argv], { root, log: (line) => lines.push(line), annotate: false });
    return { status, output: lines.join("\n") };
  };
  return { root, git, write, measure, judge };
}

const greetTest = (...calls) => `import test from "node:test";\nimport { greet } from "../scripts/greet.mjs";\ntest("greet", () => {\n${calls.map((call) => `  greet(${call});`).join("\n")}\n});\n`;

test("悪い例: 足した分岐に届く試験がないと失敗し、試験を足すと通る", (t) => {
  const { write, measure, judge } = repository(t, { "scripts/greet.mjs": BASE, "tests/greet.test.mjs": greetTest('"花"') });
  write("scripts/greet.mjs", BASE.replace("  return", "  if (name === \"\") return \"こんにちは\";\n  return"));
  measure("tests/greet.test.mjs");
  const missing = judge("--require", "root");
  assert.equal(missing.status, 1);
  assert.match(missing.output, /^✖ changed-branches: 変更した分岐 3 件のうち 2 件に試験が届いた（66.6%、基準 90%）。/u);
  assert.match(missing.output, /\n {2}scripts\/greet\.mjs:2 if の条件が真のとき$/u);

  write("tests/greet.test.mjs", greetTest('"花"', '""'));
  measure("tests/greet.test.mjs");
  const covered = judge("--require", "root");
  assert.deepEqual([covered.status, covered.output], [0, "changed-branches: 変更した分岐 3 件のうち 3 件に試験が届いた（100%、基準 90%）。"]);
});

test("悪い例: else のない if の偽の側と、?? の右の項に届いていないことも見つける", (t) => {
  const { write, measure, judge } = repository(t, { "scripts/greet.mjs": BASE, "tests/greet.test.mjs": greetTest('""') });
  write("scripts/greet.mjs", "export function greet(name) {\n  let text = name ?? \"だれか\";\n  if (name === \"\") text = \"みなさん\";\n  return text;\n}\n");
  measure("tests/greet.test.mjs");
  const { status, output } = judge();
  assert.equal(status, 1);
  assert.deepEqual(output.split("\n").slice(2), ["  scripts/greet.mjs:2 ?? の最後の項を調べるとき", "  scripts/greet.mjs:3 if の条件が偽のとき（else なし）"]);
});

test("悪い例: 前からある早期 return のあとに足した行が、一度も実行されていないことを見つける", (t) => {
  const old = "export function greet(name) {\n  if (!name) return null;\n  return name;\n}\n";
  const { write, measure, judge } = repository(t, { "scripts/greet.mjs": old, "tests/greet.test.mjs": greetTest('""') });
  write("scripts/greet.mjs", old.replace("  return name;", "  undefinedHelper(name);\n  return name;"));
  measure("tests/greet.test.mjs");
  const { status, output } = judge();
  assert.equal(status, 1);
  assert.deepEqual(output.split("\n").slice(2), ["  scripts/greet.mjs:2 if の条件が偽のとき（else なし）"]);
});

test("どの試験も読み込まない新しいファイルは、コミットの前でも全部の分岐を届いていないと数える", (t) => {
  const { write, measure, judge } = repository(t, { "scripts/greet.mjs": BASE, "tests/greet.test.mjs": greetTest('"花"') });
  write("scripts/unused.mjs", "export const unused = (a) => (a ? 1 : 2);\n");
  measure("tests/greet.test.mjs");
  const { status, output } = judge();
  assert.equal(status, 1);
  assert.match(output, /変更した分岐 3 件のうち 0 件/u);
});

test("変えていない分岐の届いていない側、空白だけの変更、消した行、測らないファイルでは失敗しない", (t) => {
  const old = "export function greet(name) {\n  if (name === \"\") return \"\";\n  void 0;\n  return name;\n}\n";
  const { git, write, measure, judge } = repository(t, { "scripts/greet.mjs": old, "scripts/moved.mjs": "export const moved = (a) => (a ? 1 : 2);\nexport const kept = 1;\n", "tests/greet.test.mjs": greetTest('"花"'), "README.md": "a\n" });
  write("scripts/greet.mjs", old.replace("  if (name", "    if (name").replace("  void 0;\n", ""));
  write("README.md", "b\n");
  write("notes.md", "c\n");
  git("mv", "scripts/moved.mjs", "scripts/renamed.mjs");
  measure("tests/greet.test.mjs");
  assert.deepEqual(judge(), { status: 0, output: "changed-branches: 測る対象の分岐は変わっていない。" });
});

test("shard と suite に分かれた記録を合わせて数える", (t) => {
  const { write, measure, judge } = repository(t, { "scripts/greet.mjs": BASE, "tests/a.test.mjs": greetTest('"花"'), "tests/b.test.mjs": greetTest('""') });
  write("scripts/greet.mjs", BASE.replace("  return", "  if (name === \"\") return \"こんにちは\";\n  return"));
  measure("tests/a.test.mjs", { suite: "api", shard: "1/2" });
  const partial = judge();
  assert.equal(partial.status, 1);
  assert.match(partial.output, /^✖ changed-branches: api の shard の記録がそろわない（あるのは 1\/2）。CI の古い実行を一部だけ再実行したときは、保存期間を過ぎた記録が消えているので、全部のジョブを再実行する。$/u);
  measure("tests/b.test.mjs", { suite: "api", shard: "2/2" });
  assert.equal(judge("--require", "api").status, 0);
  const required = judge("--require", "root,api,drive");
  assert.equal(required.status, 1);
  assert.match(required.output, /root・drive の網羅率の記録がない。CI の古い実行を一部だけ再実行したときは、保存期間を過ぎた記録が消えているので、全部のジョブを再実行する。$/u);
});

test("記録を取ったあとに変えたファイル、壊れた記録、記録なし、ない比較元は、成功にせず止める", (t) => {
  const { root, write, measure, judge } = repository(t, { "scripts/greet.mjs": BASE, "tests/greet.test.mjs": greetTest('"花"') });
  assert.match(judge().output, /入力がない: .*（--records）。CI の古い実行を一部だけ再実行したときは、保存期間を過ぎた記録が消えているので、全部のジョブを再実行する。$/u);
  write("scripts/greet.mjs", BASE.replace("name)", "name = \"\")"));
  measure("tests/greet.test.mjs");
  assert.equal(judge().status, 0);
  write("scripts/greet.mjs", BASE.replace("name)", "name = \"花\")"));
  const stale = judge();
  assert.deepEqual([stale.status, /scripts\/greet\.mjs が root の記録を取ったあとに変わっている/u.test(stale.output)], [1, true]);
  const lines = [];
  assert.equal(run(["--records", path.join(root, "records"), "--base", "missing"], { root, log: (line) => lines.push(line) }), 1);
  assert.match(lines[0], /git merge-base が失敗した。/u);
  for (const [text, message] of [["{", /JSON として読めない/u], ["{\"version\":0,\"suite\":\"root\",\"shard\":\"1/1\",\"files\":{}}", /記録（version 1）ではない/u], ["null", /ではない/u], ["{\"version\":1,\"suite\":\"root\",\"shard\":\"1/1\"}", /ではない/u], ["{\"version\":1,\"shard\":\"1/1\",\"files\":{}}", /ではない/u], ["{\"version\":1,\"suite\":\"root\",\"shard\":\"1/1\",\"files\":null}", /ではない/u], ["{\"version\":1,\"suite\":\"root\",\"shard\":\"3/1\",\"files\":{}}", /ではない/u]]) {
    write("records/root-1-of-1.json", text);
    assert.throws(() => readRecords(path.join(root, "records")), message);
    const { status, output } = judge();
    assert.deepEqual([status, message.test(output), /保存期間|。。/u.test(output)], [1, true, false], "壊れた記録に、記録が消えたときの助言を付けない");
  }
});

test("差分の行番号は、中身が +++ や @@ で始まる行に惑わされない", () => {
  const diff = "diff --git a/scripts/a.mjs b/scripts/a.mjs\n--- a/scripts/a.mjs\n+++ b/scripts/a.mjs\n@@ -1 +1,2 @@\n-x\n+++ b/scripts/fake.mjs\n+@@ -1 +9 @@\n@@ -5,2 +6,0 @@\n-y\n-z\n@@ -9 +9 @@ function f() {\n-p\n+q\n";
  assert.deepEqual([...parseChangedLines(diff)].map(([file, lines]) => [file, [...lines]]), [["scripts/a.mjs", [1, 2, 9]]]);
  assert.throws(() => parseChangedLines("+++ \"b/scripts/a\\tb.mjs\"\n@@ -0,0 +1 @@\n+1;\n"), (error) => error instanceof CoverageFailure && /差分は読めない/u.test(error.message));
});

test("変えた行は、分かれた時点の main と比べて数え、main で後から変わった行を含めない", (t) => {
  const { root, git, write } = repository(t, { "scripts/a.mjs": "1;\n2;\n3;\n", "scripts/日本語.mjs": "1;\n" });
  write("scripts/日本語.mjs", "2;\n");
  git("commit", "-qam", "feature");
  git("switch", "-q", "main");
  write("scripts/a.mjs", "0;\n2;\n3;\n");
  git("commit", "-qam", "main");
  git("switch", "-q", "feature");
  assert.deepEqual([...changedLines({ root, base: "main" })].map(([file, lines]) => [file, [...lines]]), [["scripts/日本語.mjs", [1]]]);
});

test("基準ちょうどは通し、下回れば落とす", () => {
  const missed = (count) => Array.from({ length: count }, () => ({}));
  assert.equal(MINIMUM_PERCENT, 90);
  assert.deepEqual(verdict({ total: 10, missed: missed(1) }), { reached: 9, total: 10, percent: 90, passed: true });
  assert.deepEqual(verdict({ total: 1000, missed: missed(101) }), { reached: 899, total: 1000, percent: 89.9, passed: false });
  assert.deepEqual(verdict({ total: 0, missed: [] }), { reached: 0, total: 0, percent: null, passed: true });
});

test("GitHub Actions では差分の行に付く注釈にし、区切りの文字を逃がす", () => {
  const miss = { file: "scripts/a,b.mjs", line: 3, label: "case \"100%\"" };
  assert.equal(renderMissed(miss, { annotate: true, passed: true }), "::warning file=scripts/a%2Cb.mjs,line=3,title=試験が届いていない分岐::scripts/a,b.mjs:3 case \"100%25\"");
  assert.match(renderMissed(miss, { annotate: true, passed: false }), /^::error file=/u);
  assert.equal(renderMissed(miss, { annotate: false, passed: false }), "  scripts/a,b.mjs:3 case \"100%\"");
});

test("引数の誤りは使い方を出して 2 で終わる", () => {
  for (const argv of [[], ["--unknown"], ["extra", "--records", "x"]]) {
    const lines = [];
    assert.equal(run(argv, { log: (line) => lines.push(line) }), 2, argv.join(" "));
    assert.match(lines.at(-1), /使い方: node scripts\/changed-branches\.mjs/u);
  }
  const { status, stdout } = spawnSync(process.execPath, [script], { encoding: "utf8" });
  assert.deepEqual([status, stdout.startsWith("使い方: ")], [2, true]);
});

test("検査そのものの故障は、試験不足の失敗に見せずそのまま投げる", (t) => {
  const { root, measure } = repository(t, { "scripts/greet.mjs": BASE, "tests/greet.test.mjs": greetTest('"花"') });
  measure("tests/greet.test.mjs");
  symlinkSync("missing.mjs", path.join(root, "scripts/dangling.mjs"));
  assert.throws(() => run(["--records", path.join(root, "records"), "--base", "main"], { root, log: () => undefined }), { code: "ENOENT" });
});
