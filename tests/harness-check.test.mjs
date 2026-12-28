import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { globToRegExp, run } from "../scripts/harness-check.mjs";

const config = {
  include: ["src/**/*.ts"],
  exclude: ["**/*.test.ts"],
  rules: [
    { id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", allow: ["src/platform/**"], message: "use the scheduler" },
    { id: "domain-react", pattern: "from \"react\"", include: ["src/domain/**"], message: "keep React out of the domain" },
  ],
};

function project(files, projectConfig = config) {
  const root = mkdtempSync(path.join(tmpdir(), "harness-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify(projectConfig));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

function check(root, ...flags) {
  const output = [];
  const code = run(["--root", root, ...flags], (line) => output.push(line));
  return { code, output: output.join("\n") };
}

function baselineOf(root) {
  return JSON.parse(readFileSync(path.join(root, "harness-baseline.json"), "utf8"));
}

test("globToRegExp matches nested and single segments", () => {
  assert.ok(globToRegExp("src/**/*.ts").test("src/a.ts"));
  assert.ok(globToRegExp("src/**/*.ts").test("src/a/b/c.ts"));
  assert.ok(!globToRegExp("src/*.ts").test("src/a/b.ts"));
  assert.ok(globToRegExp("apps/*/src/**").test("apps/demo/src/x/y.tsx"));
});

test("passes when nothing matches", () => {
  assert.equal(check(project({ "src/a.ts": "export const a = 1;\n" })).code, 0);
});

test("fails on a new occurrence with the rule message and location", () => {
  const { code, output } = check(project({ "src/a.ts": "const x = 1;\nsetTimeout(run, 0);\n" }));
  assert.equal(code, 1);
  assert.match(output, /\[raw-timer\] src\/a\.ts/);
  assert.match(output, /src\/a\.ts:2/);
  assert.match(output, /use the scheduler/);
});

test("allow, exclude and per-rule include are respected", () => {
  const root = project({
    "src/platform/scheduler.ts": "setTimeout(run, 0);\n",
    "src/a.test.ts": "setTimeout(run, 0);\n",
    "src/ui/view.ts": "import { useState } from \"react\";\n",
    "lib/other.ts": "setTimeout(run, 0);\n",
  });
  assert.equal(check(root).code, 0);
  const domain = project({ "src/domain/log.ts": "import { useState } from \"react\";\n" });
  assert.match(check(domain).output, /domain-react/);
});

test("init records existing debt, then only increases fail", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  assert.equal(check(root, "--init").code, 0);
  assert.deepEqual(baselineOf(root), { adopted: ["domain-react", "raw-timer"], "raw-timer": { "src/a.ts": 1 } });
  assert.equal(check(root).code, 0);
  writeFileSync(path.join(root, "src/a.ts"), "setTimeout(a, 0);\nsetTimeout(b, 0);\n");
  assert.equal(check(root).code, 1);
  writeFileSync(path.join(root, "src/b.ts"), "setTimeout(c, 0);\n");
  writeFileSync(path.join(root, "src/a.ts"), "setTimeout(a, 0);\n");
  assert.match(check(root).output, /src\/b\.ts: 1 found, 0 allowed/);
});

test("init refuses to overwrite an existing baseline", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  check(root, "--init");
  assert.equal(check(root, "--init").code, 1);
});

test("a fixed occurrence fails until pruned, and prune never grows the baseline", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\nsetTimeout(b, 0);\n" });
  check(root, "--init");
  writeFileSync(path.join(root, "src/a.ts"), "setTimeout(a, 0);\n");
  const stale = check(root);
  assert.equal(stale.code, 1);
  assert.match(stale.output, /--prune/);
  writeFileSync(path.join(root, "src/new.ts"), "setTimeout(n, 0);\n");
  assert.equal(check(root, "--prune").code, 0);
  assert.deepEqual(baselineOf(root), { adopted: ["domain-react", "raw-timer"], "raw-timer": { "src/a.ts": 1 } });
  assert.equal(check(root).code, 1);
});

const baselineReadingModes = [[], ["--prune"], ["--adopt", "raw-timer"], ["--migrate-text", "code-comment"], ["--rewrite", "code-comment", "src/a.ts"]];
const commentedConfig = { ...config, rules: [...config.rules, { id: "code-comment", pattern: "//", baseline: "text", message: "move it" }] };

test("明示した --baseline のファイルがなければ、どのモードでも理由を出して失敗し、ファイルを作らない", () => {
  for (const name of ["typo.json", "harness-baseline.json"]) {
    for (const mode of baselineReadingModes) {
      const root = project({ "src/a.ts": "export const a = 1;\n" }, commentedConfig);
      const { code, output } = check(root, ...mode, "--baseline", name);
      const label = [...mode, name].join(" ");
      assert.equal(code, 1, label);
      assert.equal(output, `✖ --baseline で指定した ${name} がない。`, label);
      assert.ok(!existsSync(path.join(root, name)), label);
    }
  }
});

test("--baseline を省いて既定のファイルがなければ、空の baseline として検査する", () => {
  assert.equal(check(project({ "src/a.ts": "export const a = 1;\n" })).code, 0);
  const { code, output } = check(project({ "src/a.ts": "setTimeout(a, 0);\n" }));
  assert.equal(code, 1);
  assert.match(output, /src\/a\.ts: 1 found, 0 allowed/u);
});

test("明示した --baseline は --init で作れ、その後の検査はそのファイルの上限を使う", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  assert.equal(check(root, "--init", "--baseline", "other.json").code, 0);
  assert.equal(check(root, "--baseline", "other.json").code, 0);
  assert.equal(check(root).code, 1);
});

test("baseline を JSON の baseline の形として読めなければ、どのモードでも理由を出して失敗し、書き換えない", () => {
  const syntax = /^✖ \S+ を JSON として読めない（.+）。$/u;
  const shape = /^✖ \S+ は baseline の形ではない。/u;
  const unreadable = [
    ["", syntax],
    ["{\"adopted\":", syntax],
    ["null", shape],
    ["[]", shape],
    ["\"raw-timer\"", shape],
    [JSON.stringify(config), shape],
    [JSON.stringify({ adopted: 5 }), shape],
    [JSON.stringify({ adopted: [5] }), shape],
    [JSON.stringify({ adopted: ["raw-timer", 5] }), shape],
    [JSON.stringify({ "raw-timer": null }), shape],
    [JSON.stringify({ "raw-timer": [1] }), shape],
    ...[null, "many", -1, 1.5, [1], { "setTimeout(a, 0);": "1" }].map((allowance) => [JSON.stringify({ "raw-timer": { "src/a.ts": allowance } }), shape]),
  ];
  for (const [content, reason] of unreadable) {
    for (const [name, ...flags] of [["harness-baseline.json"], ["other.json", "--baseline", "other.json"]]) {
      for (const mode of baselineReadingModes) {
        const root = project({ "src/a.ts": "setTimeout(a, 0);\n", [name]: content }, commentedConfig);
        const { code, output } = check(root, ...mode, ...flags);
        const label = [name, content, ...mode].join(" ");
        assert.equal(code, 1, label);
        assert.match(output, reason, label);
        assert.ok(output.startsWith(`✖ ${name} `), label);
        assert.equal(readFileSync(path.join(root, name), "utf8"), content, label);
      }
    }
  }
});

test("--init は壊れた baseline も上書きせず、--self-test は明示した baseline を読まない", () => {
  const broken = project({ "src/a.ts": "export const a = 1;\n", "harness-baseline.json": "{" });
  const { code, output } = check(broken, "--init");
  assert.equal(code, 1);
  assert.match(output, /already exists/u);
  assert.equal(readFileSync(path.join(broken, "harness-baseline.json"), "utf8"), "{");
  const examples = { bad: ["setTimeout(run, 0);"], good: ["run();"] };
  const root = project({}, { ...config, rules: [{ ...config.rules[0], examples }] });
  assert.equal(check(root, "--self-test", "--baseline", "typo.json").code, 0);
});

test("--baseline の値がない・空なら、理由を出して失敗する", () => {
  const root = project({ "src/a.ts": "export const a = 1;\n" });
  for (const flags of [["--baseline"], ["--init", "--baseline"], ["--baseline", ""]]) {
    assert.deepEqual(check(root, ...flags), { code: 1, output: "✖ --baseline にはファイルのパスが要る。" }, flags.join(" "));
  }
});

test("baseline のパスがディレクトリなら、理由を出して失敗する", () => {
  const root = project({ "src/a.ts": "export const a = 1;\n" });
  const { code, output } = check(root, "--baseline", "src");
  assert.equal(code, 1);
  assert.match(output, /^✖ src を読めない（EISDIR.*）/u);
});

test("空・adopted のない形・件数 0 の baseline は、正しい形として受け入れる", () => {
  for (const [source, baseline] of [
    ["export const a = 1;\n", {}],
    ["export const a = 1;\n", { "raw-timer": { "src/a.ts": 0 } }],
    ["setTimeout(a, 0);\n", { "raw-timer": { "src/a.ts": 1 } }],
  ]) {
    const { code, output } = check(project({ "src/a.ts": source, "harness-baseline.json": JSON.stringify(baseline) }));
    assert.equal(code, 0, output);
  }
});

test("件数で数えるルールは、本文の形の記録が残っていても合計を上限にする", () => {
  const recorded = JSON.stringify({ "raw-timer": { "src/a.ts": { "setTimeout(a, 0);": 1 } } });
  assert.equal(check(project({ "src/a.ts": "setTimeout(a, 0);\n", "harness-baseline.json": recorded }, config)).code, 0);
  const { code, output } = check(project({ "src/a.ts": "setTimeout(a, 0);\nsetTimeout(b, 0);\n", "harness-baseline.json": recorded }, config));
  assert.equal(code, 1);
  assert.match(output, /src\/a\.ts: 2 found, 1 allowed/u);
});

test("本文が Object の持つ名前でも件数を記録し、adopted という id のルールは拒む", () => {
  const root = project({ "src/a.ts": "constructor\n" }, { ...config, rules: [{ id: "bare-name", pattern: "constructor", baseline: "text", message: "rename" }] });
  assert.equal(check(root, "--init").code, 0);
  assert.deepEqual(baselineOf(root)["bare-name"], { "src/a.ts": { constructor: 1 } });
  assert.equal(check(root).code, 0);
  writeFileSync(path.join(root, "harness-baseline.json"), JSON.stringify({ "bare-name": { "src/a.ts": { other: 1 } } }));
  assert.match(check(root).output, /1 new or rewritten/u);
  assert.match(check(project({}, { ...config, rules: [{ ...config.rules[0], id: "adopted" }] })).output, /\[adopted\] id is reserved/u);
});

test("unknown arguments are rejected", () => {
  assert.throws(() => run(["--root", project({}), "--force"], () => {}), /Unknown argument/);
});

test("adopt records debt for a newly added rule exactly once", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  writeFileSync(path.join(root, "harness-baseline.json"), JSON.stringify({ adopted: ["domain-react"] }));
  assert.equal(check(root).code, 1);
  assert.equal(check(root, "--adopt", "raw-timer").code, 0);
  assert.deepEqual(baselineOf(root), { adopted: ["domain-react", "raw-timer"], "raw-timer": { "src/a.ts": 1 } });
  assert.equal(check(root).code, 0);
  assert.equal(check(root, "--adopt", "raw-timer").code, 1);
  assert.equal(check(root, "--adopt", "domain-react").code, 1);
  assert.equal(check(root, "--adopt", "missing-rule").code, 1);
});

test("prune keeps the adopted list", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  check(root, "--init");
  writeFileSync(path.join(root, "src/a.ts"), "export {};\n");
  check(root, "--prune");
  assert.deepEqual(baselineOf(root), { adopted: ["domain-react", "raw-timer"] });
  assert.equal(check(root).code, 0);
});

test("counts every occurrence on the same line", () => {
  const root = project({ "src/a.ts": "setTimeout(a, 0);\n" });
  check(root, "--init");
  writeFileSync(path.join(root, "src/a.ts"), "setTimeout(a, 0); setTimeout(b, 0);\n");
  const { code, output } = check(root);
  assert.equal(code, 1);
  assert.match(output, /src\/a\.ts: 2 found, 1 allowed/);
});

test("the template rules catch any in every type position and inline block comments", () => {
  const template = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
  const pattern = (id) => new RegExp(template.rules.find((rule) => rule.id === id).pattern);
  const anyRule = pattern("explicit-any");
  for (const line of ["let a: any;", "x as any", "type X = any;", "Record<string, any>", "string | any", "Array<any>", "any[]", "f(a, any)"]) {
    assert.ok(anyRule.test(line), line);
  }
  for (const line of ["const anyValue = 1;", "if (items.some(Boolean)) {}", "const many = 2;", "const message = \"pick any\";"]) {
    assert.ok(!anyRule.test(line), line);
  }
  const commentRule = pattern("code-comment");
  for (const line of ["// note", "/* note */", " * note", "run(); // note", "const x = /* note */ 1;", "foo(/* note */ value);"]) {
    assert.ok(commentRule.test(line), line);
  }
  for (const line of ["const url = \"https://example.com\";", "const glob = \"src/**/*.ts\";", "/// <reference types=\"vite/client\" />", "const total = a * b;"]) {
    assert.ok(!commentRule.test(line), line);
  }
});

test("このリポジトリの全ルールは悪例で失敗し、良例を通す（--self-test）", () => {
  const output = [];
  const code = run(["--root", path.join(import.meta.dirname, ".."), "--self-test"], (line) => output.push(line));
  assert.equal(code, 0, output.join("\n"));
  assert.match(output.join("\n"), /rules caught their bad examples and spared their good ones/u);
});

test("--self-test は examples のないルールを失敗にする", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harness-self-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify({ include: ["src/**"], rules: [{ id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", message: "use the scheduler" }] }));
  const output = [];
  assert.equal(run(["--root", root, "--self-test"], (line) => output.push(line)), 1);
  assert.match(output.join("\n"), /\[raw-timer\] needs examples\.bad and examples\.good/u);
});

test("リポジトリの全ルールが include を持ち、テストファイルを見るのは test-weakening・vacuous-status-assertion と repository 範囲のルールだけ", () => {
  const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
  const testFile = "tests/example.test.mjs";
  const testRules = new Set(["test-weakening", "vacuous-status-assertion"]);
  for (const rule of repository.rules) {
    assert.ok(Array.isArray(rule.include) && rule.include.length > 0, `${rule.id} に include がない`);
    const scansTests = rule.include.some((glob) => globToRegExp(glob).test(testFile));
    assert.equal(scansTests, testRules.has(rule.id) || rule.scope === "repository", rule.id);
  }
});

const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
const secretRule = repository.rules.find((rule) => rule.id === "secret-literal");
const fakeAwsKeyId = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
const commentRule = repository.rules.find((rule) => rule.id === "code-comment");
const secretConfig = { include: ["src/**/*.ts"], rules: [{ ...secretRule, message: "move the key to a secret store" }, { ...commentRule, include: ["src/**"] }] };

function gitProject(tracked, untracked = {}) {
  const root = project({ ...tracked, ".gitignore": ".env\n.dev.vars\nsrc/local.ts\n" }, secretConfig);
  symlinkSync("src", path.join(root, "linked-src"));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  for (const [file, content] of Object.entries(untracked)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

test("redact のルールは場所だけを出し、検出した値と行を表示しない", () => {
  const { code, output } = check(gitProject({ "src/config.ts": `const key = "${fakeAwsKeyId}";\n` }));
  assert.equal(code, 1);
  assert.match(output, /\[secret-literal\] src\/config\.ts: 1 found, 0 allowed/u);
  assert.match(output, /src\/config\.ts:1/u);
  assert.match(output, /move the key to a secret store/u);
  assert.ok(!output.includes(fakeAwsKeyId), output);
  assert.ok(!output.includes("const key"), output);
});

test("redact のルールが当たった行は、同じ行を見つけたほかのルールの出力でも伏せる", () => {
  const { code, output } = check(gitProject({ "src/config.ts": `// temporary ${fakeAwsKeyId}\n` }));
  assert.equal(code, 1);
  assert.match(output, /\[code-comment\] src\/config\.ts/u);
  assert.ok(!output.includes(fakeAwsKeyId), output);
  assert.ok(!output.includes("temporary"), output);
});

test(".gitignore の対象で secret-literal が見ないファイルでも、redact のルールの形をした値はほかのルールの出力で伏せる", () => {
  const { code, output } = check(gitProject({}, { "src/local.ts": `// temporary ${fakeAwsKeyId}\n` }));
  assert.equal(code, 1);
  assert.match(output, /\[code-comment\] src\/local\.ts/u);
  assert.doesNotMatch(output, /\[secret-literal\]/u);
  assert.ok(!output.includes(fakeAwsKeyId), output);
});

test("scope が repository のルールは Git に入る・入りうる全ファイルを見て、.gitignore の対象とリンクは見ない", () => {
  const value = `KEY=${fakeAwsKeyId}\n`;
  const root = gitProject(
    { ".env.example": value, "docs/setup.md": value, "infra/deploy.yml": value, "packages/db/drizzle/0001_seed.sql": value, "tests/a.test.mjs": value },
    { ".env": value, "apps/api/.dev.vars": value, "notes/draft.md": value },
  );
  const { output } = check(root);
  const reported = [...output.matchAll(/\[secret-literal\] (\S+):/gu)].map((match) => match[1]).toSorted();
  assert.deepEqual(reported, [".env.example", "docs/setup.md", "infra/deploy.yml", "notes/draft.md", "packages/db/drizzle/0001_seed.sql", "tests/a.test.mjs"]);
});

test("redact のルールは baseline にも値と行を記録しない", () => {
  const root = gitProject({ "src/config.ts": `const key = "${fakeAwsKeyId}"; // ${fakeAwsKeyId}\n` });
  assert.equal(check(root, "--init").code, 0);
  const recorded = readFileSync(path.join(root, "harness-baseline.json"), "utf8");
  assert.ok(!recorded.includes(fakeAwsKeyId), recorded);
  assert.deepEqual(JSON.parse(recorded)["secret-literal"], { "src/config.ts": 2 });
  assert.deepEqual(JSON.parse(recorded)["code-comment"], { "src/config.ts": { "（値は表示しない）": 1 } });
});

test("--self-test は redact のルールの例を番号で示し、値を表示しない", () => {
  const rule = { ...secretRule, examples: { bad: [`KEY=${fakeAwsKeyId.toLowerCase()}`], good: [`KEY=${fakeAwsKeyId}`] } };
  const output = [];
  assert.equal(run(["--root", project({}, { include: ["src/**"], rules: [rule] }), "--self-test"], (line) => output.push(line)), 1);
  const text = output.join("\n");
  assert.match(text, /\[secret-literal\] misses bad example: #1/u);
  assert.match(text, /\[secret-literal\] flags good example: #1/u);
  assert.ok(!text.toLowerCase().includes(fakeAwsKeyId.toLowerCase()), text);
});

test("設定の scope・redact が不正なら、どのモードでも走らせずに失敗する", () => {
  const timer = { id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", include: ["src/**"], message: "m", examples: { bad: ["setTimeout(run, 0);"], good: ["schedule(run);"] } };
  const cases = [
    [{ ...timer, scope: "repo" }, /\[raw-timer\] scope must be "repository" or absent/u],
    [{ ...timer, redact: "false" }, /\[raw-timer\] redact must be true, false or absent/u],
    [{ ...timer, redact: true, baseline: "text" }, /\[raw-timer\] redact cannot be combined with "baseline": "text"/u],
  ];
  for (const [rule, message] of cases) {
    const root = project({ "src/a.ts": "setTimeout(run, 0);\n" }, { include: ["src/**"], rules: [rule] });
    for (const flags of [[], ["--self-test"], ["--init"]]) {
      const { code, output } = check(root, ...flags);
      assert.equal(code, 1, flags.join(" "));
      assert.match(output, message);
    }
  }
});

test("redact のルールが当たったファイルは、ほかの行もほかのルールの出力で伏せる", () => {
  const pem = [["-----BEGIN ", "PRIVATE KEY-----"].join(""), "// MIIEvQIBADANBgkqhkiG9w0BAQEFAASC", "-----END PRIVATE KEY-----"].join("\n");
  const { code, output } = check(gitProject({ "src/fixture.ts": `export const pem = \`\n${pem}\n\`;\n` }));
  assert.equal(code, 1);
  assert.match(output, /\[code-comment\] src\/fixture\.ts/u);
  assert.ok(!output.includes("MIIEvQ"), output);
});

test("追跡したまま作業ツリーから消したファイルがあっても、止まらずに検査する", () => {
  const root = gitProject({ "docs/old.md": "old\n", "docs/setup.md": `KEY=${fakeAwsKeyId}\n` });
  rmSync(path.join(root, "docs/old.md"));
  const { code, output } = check(root);
  assert.equal(code, 1);
  assert.match(output, /\[secret-literal\] docs\/setup\.md/u);
});

test("scope が repository のルールは、Git の作業ツリーの外では理由を示して失敗する", () => {
  const { code, output } = check(project({ "docs/setup.md": "ok\n" }, secretConfig));
  assert.equal(code, 1);
  assert.match(output, /scope: "repository" のルールは Git の作業ツリーで実行する/u);
});

test("--self-test の失敗表示は、ほかのルールの例でも redact のルールの形をした行を伏せる", () => {
  const timer = { id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", include: ["src/**"], message: "m", examples: { bad: [`schedule("${fakeAwsKeyId}");`], good: ["schedule(run);"] } };
  const { code, output } = check(project({}, { include: ["src/**"], rules: [secretRule, timer] }), "--self-test");
  assert.equal(code, 1);
  assert.match(output, /\[raw-timer\] misses bad example: #1/u);
  assert.ok(!output.includes(fakeAwsKeyId), output);
});

test("ルールの設定の形が違えば、走らせずに失敗する", () => {
  const timer = { id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", include: ["src/**"], message: "m", examples: { bad: ["setTimeout(run, 0);"], good: ["schedule(run);"] } };
  const cases = [
    [{ ...timer, baseline: "txt" }, /\[raw-timer\] baseline must be "text" or absent/u],
    [{ ...timer, include: "src/**" }, /\[raw-timer\] include must be a list of globs/u],
    [{ ...timer, allow: [1] }, /\[raw-timer\] allow must be a list of globs/u],
    [{ ...timer, pattern: 1 }, /\[raw-timer\] pattern must be a string/u],
    [{ ...timer, message: undefined }, /\[raw-timer\] message must be a string/u],
    [{ ...timer, flags: 1 }, /\[raw-timer\] flags must be a string/u],
  ];
  for (const [rule, message] of cases) {
    const { code, output } = check(project({ "src/a.ts": "ok\n" }, { include: ["src/**"], rules: [rule] }));
    assert.equal(code, 1, message.source);
    assert.match(output, message);
  }
});

test("改行を含むファイル名も glob に当たる", () => {
  assert.ok(globToRegExp("**").test("docs/a\nb.md"));
});

test("危険APIのルールは platform の外で使うと失敗し、platform の中と別名は通す", () => {
  const ids = ["raw-random", "raw-process-env", "raw-inner-html", "raw-web-storage"];
  const rules = ids.map((id) => repository.rules.find((rule) => rule.id === id));
  assert.deepEqual(rules.map((rule) => rule?.id), ids);
  const files = {
    "apps/client/app/token.ts": "export const token = Math.random();\n",
    "packages/contracts/src/pick.ts": "export const pick = Math.random ();\nexport const other = Math[\"random\"]();\n",
    "apps/api/src/config.ts": "export const origin = process.env.ORIGIN;\nconst { env } = process;\n",
    "packages/features/src/flags.ts": "import { env } from \"node:process\";\nconst { env: vars } = await import(`node:process`);\n",
    "apps/api/src/platform/seed.ts": "export const seed = Math.random();\nexport const store = localStorage;\nnode.innerHTML = html;\n",
    "apps/client/app/note.tsx": "export const Note = () => <div dangerouslySetInnerHTML={{ __html: html }} />;\n",
    "apps/client/app/banner.ts": "banner.innerHTML = html;\nbanner.insertAdjacentHTML(\"beforeend\", html);\nbanner[\"outerHTML\"] = html;\ndocument.write(html);\nbanner.innerHTML ||= html;\n",
    "apps/client/app/draft.ts": "window.localStorage.setItem(key, value);\nsessionStorage.getItem(key);\n",
    "apps/client/app/platform/web-storage.ts": "export const store = window.sessionStorage;\nexport const seed = Math.random();\n",
    "apps/client/app/platform/script.tsx": "export const Script = () => <script dangerouslySetInnerHTML={{ __html: source }} />;\n",
    "apps/api/src/platform/env.ts": "export const origin = process.env.ORIGIN;\n",
    "apps/client/app/safe.ts": "const same = banner.innerHTML === html;\nconst id = crypto.randomUUID();\nconst storage: Pick<Storage, \"getItem\"> = webStorage(\"session\");\nconst env = c.env.ORIGIN;\nconst { max } = Math;\nconst { argv } = process;\n",
    "apps/client/app/draft.test.ts": "sessionStorage.getItem(key);\n",
  };
  const { code, output } = check(project(files, { include: ["apps/*/app/**/*.ts", "apps/*/app/**/*.tsx", "apps/*/src/**/*.ts", "packages/*/src/**/*.ts"], exclude: ["**/*.test.ts"], rules }));
  assert.equal(code, 1);
  const reported = [...output.matchAll(/\[([a-z-]+)\] (\S+): (\d+) found/gu)].map(([, id, file, count]) => `${id} ${file} ${count}`).toSorted();
  assert.deepEqual(reported, [
    "raw-inner-html apps/api/src/platform/seed.ts 1",
    "raw-inner-html apps/client/app/banner.ts 5",
    "raw-inner-html apps/client/app/note.tsx 1",
    "raw-process-env apps/api/src/config.ts 2",
    "raw-process-env packages/features/src/flags.ts 2",
    "raw-random apps/client/app/token.ts 1",
    "raw-random packages/contracts/src/pick.ts 2",
    "raw-web-storage apps/api/src/platform/seed.ts 1",
    "raw-web-storage apps/client/app/draft.ts 2",
  ]);
});

test("raw-clock は API の platform の外で今の時刻を読むと失敗し、時刻の解析と platform の中は通す", () => {
  const rule = repository.rules.find((candidate) => candidate.id === "raw-clock");
  assert.equal(rule?.id, "raw-clock");
  const files = {
    "apps/api/src/session.ts": "const now = Date.now();\nconst at = new Date().toISOString();\nconst bare = new Date;\n",
    "apps/api/src/router.ts": "const read = Date.now;\nconst value = Date[\"now\"]();\nconst { now } = Date;\nconst spaced = new Date ( );\n",
    "apps/api/src/legacy.ts": "const stamp = String(Date());\nconst maybe = Date?.now();\nconst gap = Date. now();\nconst global = new globalThis.Date();\nconst { now: typed }: DateConstructor = Date;\n",
    "apps/api/src/platform/clock.ts": "export const epochMs = () => Date.now();\nexport const isoString = () => new Date().toISOString();\n",
    "apps/api/src/parse.ts": "const expires = new Date(value).toISOString();\nconst at = new Date(systemClock.epochMs());\nconst ms = Date.parse(value);\nconst spaced = new  Date(value);\nconst named = calendar.Date(value);\nconst updated = DateTime.now();\nconst nowMs = options.now?.() ?? systemClock.epochMs();\n",
    "apps/client/app/time.ts": "const now = Date.now();\n",
    "apps/api/src/session.test.ts": "const now = Date.now();\n",
  };
  const { code, output } = check(project(files, { include: ["apps/*/app/**/*.ts", "apps/*/src/**/*.ts"], exclude: ["**/*.test.ts"], rules: [rule] }));
  assert.equal(code, 1);
  const reported = [...output.matchAll(/\[([a-z-]+)\] (\S+): (\d+) found/gu)].map(([, id, file, count]) => `${id} ${file} ${count}`).toSorted();
  assert.deepEqual(reported, [
    "raw-clock apps/api/src/legacy.ts 5",
    "raw-clock apps/api/src/router.ts 4",
    "raw-clock apps/api/src/session.ts 3",
  ]);
});

test("raw-fetch は client の platform の外で fetch を直接呼ぶ・別名に入れると失敗し、注入の既定値と platform の中は通す", () => {
  const rule = repository.rules.find((candidate) => candidate.id === "raw-fetch");
  assert.equal(rule?.id, "raw-fetch");
  const files = {
    "apps/client/app/routes/login.tsx": "const response = await fetch(\"/api/auth/sign-in/email\", init);\nconst other = await window.fetch(url);\nconst global = await globalThis[\"fetch\"](url);\n",
    "apps/client/app/legacy.ts": "const maybe = fetch?.(url);\nconst bound = fetch.bind(window);\nconst { fetch: request } = globalThis;\nconst spaced = await fetch (url);\nconst worker = await self.fetch(url);\nconst optional = await window?.fetch(url);\nconst called = fetch.call(window, url);\nconst applied = fetch.apply(window, [url]);\nconst { fetch: own } = self;\nconst indexed = await globalThis?.[\"fetch\"](url);\n",
    "apps/client/app/alias.ts": "const send = fetch;\nlet typed: typeof fetch = fetch;\nconst comma = await (0, fetch)(url);\nconst wrapped = await (fetch)(url);\nconst reflected = Reflect.apply(fetch, undefined, [url]);\nconst parenthesized = (fetch);\nconst commaAlias = (0, fetch);\n",
    "apps/client/app/platform/api-client.ts": "export const postAuth = (request = fetch) => request(url);\nexport const raw = () => fetch(url);\n",
    "apps/client/app/garden-model.ts": "export function fetchGardens(request: GardenRequest = fetch) {}\nconst restored = await restoreSession(fetch, signal);\nawait refetch();\nconst run = await fetchAiRun(fetch, runId);\nconst response = await postAuth(\"sign-out\", {});\nconst request = options.request ?? fetch;\nconst cached = this.#fetch(url);\nconst nested = state.self.fetch(url);\nconst hooks = { request: fetch };\n",
    "apps/api/src/proxy.ts": "const response = await fetch(url);\n",
    "apps/client/app/login.test.ts": "const response = await fetch(url);\n",
  };
  const { code, output } = check(project(files, { include: ["apps/*/app/**/*.ts", "apps/*/app/**/*.tsx", "apps/*/src/**/*.ts"], exclude: ["**/*.test.ts"], rules: [rule] }));
  assert.equal(code, 1);
  const reported = [...output.matchAll(/\[([a-z-]+)\] (\S+): (\d+) found/gu)].map(([, id, file, count]) => `${id} ${file} ${count}`).toSorted();
  assert.deepEqual(reported, [
    "raw-fetch apps/client/app/alias.ts 7",
    "raw-fetch apps/client/app/legacy.ts 10",
    "raw-fetch apps/client/app/routes/login.tsx 3",
  ]);
});

const guardName = ["is", "Record"].join("");

test("duplicate-is-record は contracts の record.ts と .agents/ の外で isRecord を定義すると失敗し、import と呼び出しは通す", () => {
  const rule = repository.rules.find((candidate) => candidate.id === "duplicate-is-record");
  assert.equal(rule?.id, "duplicate-is-record");
  const name = guardName;
  const root = project({
    "packages/contracts/src/record.ts": `export function ${name}(value: unknown): value is Readonly<Record<string, unknown>> {\n`,
    "packages/features/src/offline/store.ts": `import { ${name} } from "@minori/contracts";\nfunction ${name}(value: unknown): value is Record<string, unknown> {\n`,
    "apps/api/src/domain/guard.ts": `export const ${name} = (value: unknown) => typeof value === "object";\nlet ${name} = guard;\nvar ready = true, ${name} = guard;\nimport { isPlainObject as ${name} } from "./guards.js";\n`,
    "apps/client/app/guards.tsx": `class Guards {\n  static ${name}(value: unknown): value is Record<string, unknown> {\n  ${name}(value: unknown) {\n}\nconst guards = { ${name}: (value: unknown) => value !== null };\n`,
    "packages/db/src/guard.cts": `const ${name} = (value) => value !== null;\n`,
    "scripts/tool.mjs": `function* ${name}() {}\n`,
    "tests/helper.test.mjs": `const ${name} = (value) => value !== null;\n`,
    "apps/client/app/model.ts": `import { ${name} } from "@minori/contracts";\nconst ok = ${name}(value);\n    ${name}(value) &&\nif (${name}(value)) {\nfunction ${name}Like(value: unknown): value is object {\nexport { ${name} } from "./record.js";\n  ${name}(value: unknown): value is Record<string, unknown>;\nconst { ${name} } = contracts;\n`,
    ".agents/skills/statechart/scripts/ir.ts": `export const ${name} = (v: unknown) => true;\n`,
    "docs/notes.md": `function ${name}(value) {}\n`,
  }, { include: ["apps/*/src/**/*.ts"], rules: [rule] });
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", "-A"], { cwd: root });
  const { code, output } = check(root);
  assert.equal(code, 1);
  const reported = [...output.matchAll(/\[([a-z-]+)\] (\S+): (\d+) found/gu)].map(([, id, file, count]) => `${id} ${file} ${count}`).toSorted();
  assert.deepEqual(reported, [
    "duplicate-is-record apps/api/src/domain/guard.ts 4",
    "duplicate-is-record apps/client/app/guards.tsx 3",
    "duplicate-is-record packages/db/src/guard.cts 1",
    "duplicate-is-record packages/features/src/offline/store.ts 1",
    "duplicate-is-record scripts/tool.mjs 1",
    "duplicate-is-record tests/helper.test.mjs 1",
  ]);
});

test("raw-use-blocker は compose-leave-guard と mail の navigation-guard の外で useBlocker・usePrompt を使うと失敗し、ガードの呼び出しは通す", () => {
  const rule = repository.rules.find((candidate) => candidate.id === "raw-use-blocker");
  assert.equal(rule?.id, "raw-use-blocker");
  const files = {
    "apps/client/app/compose-leave-guard.tsx": "import { useBlocker } from \"react-router\";\nconst blocker = useBlocker(shouldBlock);\n",
    "apps/client/app/mail-compose/navigation-guard.tsx": "import { useBlocker } from \"react-router\";\nconst blocker = useBlocker(shouldBlock);\n",
    "apps/client/app/nurie/form.tsx": "import { useBlocker, type BlockerFunction } from \"react-router\";\nconst blocker = useBlocker(shouldBlock);\n",
    "apps/client/app/illust/leave.ts": "import { unstable_useBlocker as useLeaveBlocker } from \"react-router\";\nconst blocker = Router.useBlocker(shouldBlock);\nimport { unstable_usePrompt } from \"react-router\";\n",
    "apps/client/app/mail-compose/editor.tsx": "const guard = useMailNavigationGuard({ hasUnsavedWork });\nconst state = useBlockerState();\n",
    "apps/client/app/routes/compose.tsx": "const guard = useComposeLeaveGuard({ hasInput, selectedGardenId, onSelectGarden, discardsInput });\n",
    "apps/api/src/router.ts": "const blocker = useBlocker(shouldBlock);\n",
  };
  const { code, output } = check(project(files, { include: ["apps/*/app/**/*.ts", "apps/*/app/**/*.tsx", "apps/*/src/**/*.ts"], rules: [rule] }));
  assert.equal(code, 1);
  const reported = [...output.matchAll(/\[([a-z-]+)\] (\S+): (\d+) found/gu)].map(([, id, file, count]) => `${id} ${file} ${count}`).toSorted();
  assert.deepEqual(reported, [
    "raw-use-blocker apps/client/app/illust/leave.ts 3",
    "raw-use-blocker apps/client/app/nurie/form.tsx 2",
  ]);
});

test("docs/verification.md のルール数は harness.config.json のルール数と同じ", () => {
  const verification = readFileSync(new URL("../docs/verification.md", import.meta.url), "utf8");
  const stated = [...verification.matchAll(/(\d+) rules (?:passed|caught their bad examples)/gu)].map(([, count]) => Number(count));
  assert.equal(stated.length, 2, verification);
  assert.deepEqual(stated, [repository.rules.length, repository.rules.length]);
});
