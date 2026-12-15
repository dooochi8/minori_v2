import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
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

function project(files) {
  const root = mkdtempSync(path.join(tmpdir(), "harness-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify(config));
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

test("リポジトリの全ルールが include を持ち、テストファイルを見るのは test-weakening と secret-literal だけ", () => {
  const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
  const testFile = "tests/example.test.mjs";
  for (const rule of repository.rules) {
    assert.ok(Array.isArray(rule.include) && rule.include.length > 0, `${rule.id} に include がない`);
    const scansTests = rule.include.some((glob) => globToRegExp(glob).test(testFile));
    assert.equal(scansTests, ["test-weakening", "secret-literal"].includes(rule.id), rule.id);
  }
});

const fakeAwsKeyId = ["AKIA", "IOSFODNN7EXAMPLE"].join("");

function secretProject(files) {
  const root = mkdtempSync(path.join(tmpdir(), "harness-secret-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify({
    include: ["src/**/*.ts"],
    rules: [
      {
        id: "secret-literal",
        pattern: "\\bAKIA[0-9A-Z]{16}\\b",
        scope: "repository",
        redact: true,
        include: ["src/**", "docs/**", "**/.env.example"],
        exclude: ["**/.env"],
        message: "move the key to a secret store",
        examples: { bad: [`KEY=${fakeAwsKeyId}`], good: ["KEY="] },
      },
      { id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", include: ["src/**", "docs/**"], message: "use the scheduler", examples: { bad: ["setTimeout(run, 0);"], good: ["schedule(run);"] } },
    ],
  }));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), content);
  }
  return root;
}

test("redact のルールは場所だけを出し、検出した値と行を表示しない", () => {
  const { code, output } = check(secretProject({ "src/config.ts": `const key = "${fakeAwsKeyId}";\n` }));
  assert.equal(code, 1);
  assert.match(output, /\[secret-literal\] src\/config\.ts: 1 found, 0 allowed/u);
  assert.match(output, /src\/config\.ts:1/u);
  assert.match(output, /move the key to a secret store/u);
  assert.ok(!output.includes(fakeAwsKeyId), output);
  assert.ok(!output.includes("const key"), output);
});

test("scope が repository のルールはトップレベルの include の外も見て、ほかのルールは見ない", () => {
  const root = secretProject({
    "docs/setup.md": `AWS_ACCESS_KEY_ID=${fakeAwsKeyId}\nsetTimeout(run, 0);\n`,
    "apps/api/.env.example": `AWS_ACCESS_KEY_ID=${fakeAwsKeyId}\n`,
  });
  const { code, output } = check(root);
  assert.equal(code, 1);
  assert.match(output, /\[secret-literal\] docs\/setup\.md/u);
  assert.match(output, /\[secret-literal\] apps\/api\/\.env\.example/u);
  assert.doesNotMatch(output, /raw-timer/u);
});

test("scope が repository のルールでも、自分の exclude に当たるファイルは見ない", () => {
  assert.equal(check(secretProject({ "src/.env": `AWS_ACCESS_KEY_ID=${fakeAwsKeyId}\n` })).code, 0);
});

test("redact のルールは baseline にも値と行を記録しない", () => {
  const root = secretProject({ "src/config.ts": `const key = "${fakeAwsKeyId}";\n` });
  assert.equal(check(root, "--init").code, 0);
  const recorded = readFileSync(path.join(root, "harness-baseline.json"), "utf8");
  assert.ok(!recorded.includes(fakeAwsKeyId), recorded);
  assert.deepEqual(JSON.parse(recorded)["secret-literal"], { "src/config.ts": 1 });
});

test("--self-test は redact のルールの例を番号で示し、値を表示しない", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harness-secret-self-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify({
    include: ["src/**"],
    rules: [{ id: "secret-literal", pattern: "\\bAKIA[0-9A-Z]{16}\\b", redact: true, include: ["src/**"], message: "m", examples: { bad: [`KEY=${fakeAwsKeyId.toLowerCase()}`], good: [`KEY=${fakeAwsKeyId}`] } }],
  }));
  const output = [];
  assert.equal(run(["--root", root, "--self-test"], (line) => output.push(line)), 1);
  const text = output.join("\n");
  assert.match(text, /\[secret-literal\] misses bad example #1/u);
  assert.match(text, /\[secret-literal\] flags good example #1/u);
  assert.ok(!text.toLowerCase().includes(fakeAwsKeyId.toLowerCase()), text);
});

test("--self-test は知らない scope を失敗にする", () => {
  const root = mkdtempSync(path.join(tmpdir(), "harness-scope-"));
  writeFileSync(path.join(root, "harness.config.json"), JSON.stringify({
    include: ["src/**"],
    rules: [{ id: "raw-timer", pattern: "\\bsetTimeout\\s*\\(", scope: "repo", include: ["src/**"], message: "m", examples: { bad: ["setTimeout(run, 0);"], good: ["schedule(run);"] } }],
  }));
  const output = [];
  assert.equal(run(["--root", root, "--self-test"], (line) => output.push(line)), 1);
  assert.match(output.join("\n"), /\[raw-timer\] scope must be "repository" or absent/u);
});

test("secret-literal は設定・文書・試験・.env.example を見て、Git に入らない .env と .dev.vars は見ない", () => {
  const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
  const rule = repository.rules.find((candidate) => candidate.id === "secret-literal");
  assert.equal(rule.scope, "repository");
  assert.equal(rule.redact, true);
  const scans = (file) => rule.include.some((glob) => globToRegExp(glob).test(file)) && !(rule.exclude ?? []).some((glob) => globToRegExp(glob).test(file));
  for (const file of ["apps/api/src/index.ts", "apps/api/wrangler.jsonc", "apps/api/.dev.vars.example", "apps/client/fixtures/run.json", "docs/development.md", "tests/a.test.mjs", "scripts/drive.mjs", ".github/workflows/ci.yml", "package.json", "apps/ios/ios/App/App/Info.plist"]) {
    assert.ok(scans(file), file);
  }
  for (const file of ["apps/api/.dev.vars", ".env", "apps/api/.env", ".artifacts/verify-app/summary.md", "docs/screens/home.png", "apps/ios/ios/App/App/public/assets/index.js"]) {
    assert.ok(!scans(file), file);
  }
});

test("secret-literal は代表的な鍵の形を捕まえ、試験用のダミーや鍵名だけの行を通す", () => {
  const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));
  const pattern = new RegExp(repository.rules.find((rule) => rule.id === "secret-literal").pattern, "u");
  const caught = [
    ["sk-proj-", "Ab12Cd34Ef56Gh78Ij90Kl12"].join(""),
    ["sk-ant-api03-", "Xy98Wv76Ut54Sr32Qp10"].join(""),
    fakeAwsKeyId,
    ["ASIA", "Y34FZKBOKMUTVV7A"].join(""),
    ["-----BEGIN ", "RSA PRIVATE KEY-----"].join(""),
    ["-----BEGIN ", "OPENSSH PRIVATE KEY-----"].join(""),
    ["-----BEGIN ", "PRIVATE KEY-----"].join(""),
    ["Authorization: Bearer ", "abc123def456ghi789jkl0"].join(""),
  ];
  for (const line of caught) assert.ok(pattern.test(line), `pattern misses example ${caught.indexOf(line) + 1}`);
  for (const line of [
    "OPENAI_API_KEY=",
    "AWS_ACCESS_KEY_ID=",
    "headers.set(\"Authorization\", `Bearer ${token}`);",
    "headers: { authorization: \"Bearer test-token\" }",
    "const className = \"sk-loading-skeleton-placeholder-row\";",
    "-----BEGIN PUBLIC KEY-----",
    "const id = \"AKIA\";",
  ]) {
    assert.ok(!pattern.test(line), line);
  }
});
