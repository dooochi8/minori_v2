import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import { collect, countAt, run } from "../scripts/branch-coverage.mjs";
import { listDecisions } from "../scripts/branch-decisions.mjs";
import { matchDecisions } from "../scripts/branch-match.mjs";
import { CoverageFailure } from "../scripts/branch-records.mjs";
import { isMeasured, repositoryRoot, sourceOf } from "../scripts/measured-sources.mjs";
import { parseShardSpec } from "../scripts/shard-spec.mjs";
import { branchProgram, renderProgram } from "./helpers/branch-program.mjs";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const COMPILER_OPTIONS = { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX };

function workspace(t, files) {
  const root = mkdtempSync(path.join(tmpdir(), "branch-coverage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  return { root, raw: path.join(root, "raw") };
}

function write(root, file, text) {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function execute({ root, raw }, file) {
  const { status, stderr } = spawnSync(process.execPath, [path.join(root, file)], { env: { ...process.env, NODE_V8_COVERAGE: raw }, encoding: "utf8" });
  assert.equal(status, 0, stderr);
}

function outcomes({ files }, file) {
  const { text, reached } = files.get(file);
  return Object.fromEntries(listDecisions(text, file).flatMap(({ kind, header, arms }, index) => arms.map(({ line }, arm) => [`${header?.from ?? line}:${kind}:${arm}`, reached[index][arm]])));
}

const SUPPORT = `export function attempt(main, input) {
  try {
    main(input);
  } catch (error) {
    if (error !== null) throw error;
  }
}
`;

function served(code, map, { before = "", after = "" } = {}) {
  const mappings = `${";".repeat(before.split("\n").length - 1)}${map.mappings}`;
  return `${before}${code.replace(/\/\/# sourceMappingURL=.*\s*$/u, "")}${after}//# sourceMappingURL=data:application/json;base64,${Buffer.from(JSON.stringify({ ...map, mappings })).toString("base64")}`;
}

function transpiled(text, fileName) {
  const { outputText, sourceMapText } = ts.transpileModule(text, { fileName, compilerOptions: { ...COMPILER_OPTIONS, sourceMap: true } });
  return { code: outputText, map: JSON.parse(sourceMapText) };
}

async function viteTransform() {
  const { transformWithOxc } = await import(pathToFileURL(createRequire(path.join(repositoryRoot, "apps/client/package.json")).resolve("vite")).href);
  return (text, file) => transformWithOxc(text, path.join(repositoryRoot, file), { jsx: { runtime: "automatic", development: true }, sourcemap: true });
}

function trackedSources(...directories) {
  return execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--deduplicate", ...directories], { cwd: repositoryRoot, encoding: "utf8" }).split("\0").filter((file) => isMeasured(file) && existsSync(path.join(repositoryRoot, file)));
}

const compile = (text, fileName) => ts.transpileModule(text, { fileName, compilerOptions: COMPILER_OPTIONS }).outputText;

test("ランダムに作ったプログラムで、届いたと数えた行き先が、同じプログラムを読み解いた結果と一致する", (t) => {
  fc.assert(fc.property(fc.array(branchProgram, { minLength: 25, maxLength: 25 }), (programs) => {
    const rendered = programs.map(renderProgram);
    const names = rendered.map((_, index) => `scripts/program-${index}.mjs`);
    const place = workspace(t, Object.fromEntries(rendered.map(({ text }, index) => [names[index], text])));
    write(place.root, "support.mjs", SUPPORT);
    write(place.root, "scripts/all.mjs", names.map((name) => `import "./${path.basename(name)}";`).join("\n"));
    execute(place, "scripts/all.mjs");
    const collected = collect(place);
    for (const [index, { text, reached }] of rendered.entries()) {
      assert.deepEqual(outcomes(collected, names[index]), Object.fromEntries(reached), text);
    }
  }), fuzzOptions({ numRuns: 8 }));
});

test("コンパイルした TypeScript を実行した記録を、元の .ts と .tsx の分岐へ戻す", (t) => {
  const source = "export type Kind = \"a\" | \"b\";\nexport function pick(kind: Kind): string {\n  if (kind === \"a\") return \"A\";\n  return (kind as string) || \"none\";\n}\n";
  const place = workspace(t, {
    "package.json": "{\"type\":\"module\"}",
    "apps/api/src/pick.ts": source,
    "apps/api/dist/pick.js": compile(source, "pick.ts"),
    "scripts/main.mjs": "import { pick } from \"../apps/api/dist/pick.js\";\npick(\"b\");\n",
  });
  execute(place, "scripts/main.mjs");
  assert.deepEqual(outcomes(collect(place), "apps/api/src/pick.ts"), {
    "2:function:0": true, "3:if:0": false, "3:if:1": true, "4:||:0": true, "4:||:1": false,
  });
});

test("別々のプロセスで届いた行き先を合わせ、途中で終わったプロセスの壊れた記録は件数を伝えて飛ばす", (t) => {
  const place = workspace(t, { "scripts/pick.mjs": "void (process.argv[2] === \"a\" ? 1 : 2);\n" });
  const run1 = (argument) => spawnSync(process.execPath, [path.join(place.root, "scripts/pick.mjs"), argument], { env: { ...process.env, NODE_V8_COVERAGE: place.raw } });
  run1("a");
  assert.deepEqual(collect(place).files.get("scripts/pick.mjs").reached, [[true, false]]);
  run1("b");
  for (const [index, text] of ["{\"result\":[", "null", "{}"].entries()) write(place.root, `raw/broken-${index}.json`, text);
  const { files, unreadable } = collect(place);
  assert.deepEqual(files.get("scripts/pick.mjs").reached, [[true, true]]);
  assert.equal(unreadable, 3);
});

test("ビルド結果がソースより古いときは、ずれた分岐を数えずに止める", (t) => {
  const place = workspace(t, {
    "package.json": "{\"type\":\"module\"}",
    "apps/api/src/pick.ts": "export const pick = (a: boolean) => (a ? 1 : 2);\nif (pick(true)) pick(false);\n",
    "apps/api/dist/pick.js": compile("export const pick = (a: boolean) => (a ? 1 : 2);\n", "pick.ts"),
  });
  execute(place, "apps/api/dist/pick.js");
  assert.throws(() => collect(place), (error) => error instanceof CoverageFailure && /apps\/api\/dist\/pick\.js の分岐の並びが apps\/api\/src\/pick\.ts と合わない/u.test(error.message));
});

test("記録がないディレクトリと空のディレクトリは、0件の成功にせず止める", (t) => {
  const { root, raw } = workspace(t, {});
  assert.throws(() => collect({ root, raw }), /^Error: 入力がない: .*（--raw）。NODE_V8_COVERAGE を付けて試験を回したか確かめる。$/u);
  mkdirSync(raw);
  assert.throws(() => collect({ root, raw }), /に網羅率の記録がない。NODE_V8_COVERAGE を付けて/u);
  for (const text of ["{\"result\":[", "{}"]) {
    writeFileSync(path.join(raw, "coverage.json"), text);
    assert.throws(() => collect({ root, raw }), /入力を読めない: .*（--raw）: 記録 1 件がどれも NODE_V8_COVERAGE の記録として読めない$/u, text);
  }
  writeFileSync(path.join(raw, "coverage.json"), "{\"result\":[]}");
  assert.equal(collect({ root, raw }).files.size, 0, "何も読み込まなかったプロセスの記録は、読めた記録として数える");
});

test("ブラウザへ配った変換後のコードは、前後に差し込まれた分岐を飛ばし、行の対応表で元の分岐へ戻す", () => {
  const source = "export const a = (x) => (x\n  ? 1\n  : 2);\nexport const b = (y) => y || 3;\n";
  const { code, map } = transpiled(source, "sample.ts");
  const original = listDecisions(source, "sample.ts");
  const match = (executedText) => matchDecisions(original, listDecisions(executedText, "executed.js"), executedText);

  const refreshed = served(code, map, { before: "if (window.refresh) window.refresh();\n" });
  assert.deepEqual(match(refreshed), listDecisions(refreshed, "executed.js").slice(1));

  const reloaded = served(code, map, { after: "if (import.meta.hot) import.meta.hot.accept((next) => next && 1);\n" });
  assert.deepEqual(match(reloaded), listDecisions(reloaded, "executed.js").slice(0, original.length));

  assert.deepEqual(match(served(code.replace("y || 3", "y"), map)).map((decision) => decision?.kind ?? null), ["function", "?:", "function", null]);
  assert.equal(match("a || b;"), null);
  assert.equal(matchDecisions(listDecisions("a && b;", "a.ts"), listDecisions("a || b;", "a.js"), "a || b;"), null);
  assert.equal(matchDecisions(listDecisions("a && b && c;", "a.ts"), listDecisions("a && b;", "a.js"), "a && b;"), null);
});

const KEYED_LISTS = [
  "export const V = (p) => <li key={p.a ?? \"KA\"} title={p.b ?? \"TB\"} />;\n",
  "export const V = (p) => <li key={p.a ?? \"KA\"}>{p.b ? \"TB\" : null}</li>;\n",
  "export const V = (p) => <li {...p} key={p.a ?? \"KA\"} title={p.b ? \"TB\" : null} />;\n",
  "export const V = (p) => <li key={p.a ?? \"KA\"} {...p} title={p.b ? \"TB\" : null} />;\n",
];

test("JSX の key は変換で最後に評価されるので、ビルド結果でも配信の形でも、key の分岐をほかの属性や子の分岐と取り違えない", async (t) => {
  const transform = await viteTransform();
  const expected = { "1:??:0": true, "1:??:1": false, "1:function:0": true, "1:?::0": false, "1:?::1": true };
  for (const source of KEYED_LISTS.slice(1)) {
    const place = workspace(t, {
      "package.json": "{\"type\":\"module\"}",
      "node_modules/react/package.json": "{\"type\":\"module\",\"exports\":{\".\":\"./index.js\",\"./jsx-runtime\":\"./index.js\"}}",
      "node_modules/react/index.js": "export const jsx = () => null;\nexport const createElement = () => null;\n",
      "apps/client/app/v.tsx": source,
      "apps/client/dist/types/app/v.js": compile(source, "v.tsx"),
      "scripts/main.mjs": "import { V } from \"../apps/client/dist/types/app/v.js\";\nV({ a: \"A\", b: null });\n",
    });
    execute(place, "scripts/main.mjs");
    assert.deepEqual(outcomes(collect(place), "apps/client/app/v.tsx"), expected, source);
  }
  const operands = (text, fileName) => listDecisions(text, fileName).map(({ kind, arms }) => (kind === "??" ? text.slice(arms[1].from[0], arms[1].from[0] + 4) : kind));
  for (const source of KEYED_LISTS) {
    const { code } = await transform(source, "apps/client/app/v.tsx");
    for (const executed of [code, compile(source, "v.tsx")]) assert.deepEqual(operands(executed, "executed.js"), operands(source, "v.tsx"), source);
  }
});

test("リポジトリの外と node_modules の記録は数えず、対応づけられない分岐は届いていないと数えて知らせる", (t) => {
  const source = "export const a = (x) => x || 1;\nexport const b = (y) => y || 2;\n";
  const place = workspace(t, { "apps/client/app/a.ts": source, "scripts/node_modules/x/a.mjs": "1;\n" });
  const { code, map } = transpiled(source, "a.ts");
  const executedText = served(code.replace("y || 2", "y"), map);
  const functions = [{ functionName: "", ranges: [{ startOffset: 0, endOffset: executedText.length, count: 1 }] }];
  const urlOf = (file) => pathToFileURL(path.join(place.root, file)).href;
  write(place.root, "raw/browser.json", JSON.stringify({ result: [
    { url: urlOf("apps/client/app/a.ts"), source: executedText, functions },
    { url: urlOf("scripts/node_modules/x/a.mjs"), functions },
    { url: urlOf("../outside.mjs"), functions },
    { url: "node:fs", functions },
  ] }));
  write(place.root, "raw/broken.json", "{");
  const lines = [];
  assert.equal(run(["drive", "--raw", place.raw, "--out", path.join(place.root, "out")], { root: place.root, log: (line) => lines.push(line) }), 0);
  assert.match(lines[0], /が読み込んだ 1 ファイルの分岐 6 件/u);
  assert.match(lines[1], /読めない記録 1 件は数えなかった/u);
  assert.match(lines[2], /apps\/client\/app\/a\.ts の分岐 1 件を、実行されたコードと対応づけられなかった/u);
});

test("同じファイルが違う中身で2回配信されても、それぞれの中身で対応づけて合わせる", (t) => {
  const file = "apps/client/app/a.ts";
  const source = "export const a = (x) => x || 1;\nexport const b = (y) => y || 2;\n";
  const place = workspace(t, { [file]: source });
  const { code, map } = transpiled(source, "a.ts");
  const url = pathToFileURL(path.join(place.root, file)).href;
  const bodies = [served(code.replace("y || 2", "y"), map), served(code, map, { before: "const before = 0;\n" })];
  write(place.root, "raw/browser.json", JSON.stringify({ result: bodies.map((body) => {
    const start = body.indexOf("(y) =>");
    const called = { functionName: "b", ranges: [{ startOffset: start, endOffset: body.indexOf(";", start), count: 1 }] };
    return { url, source: body, functions: [{ functionName: "", ranges: [{ startOffset: 0, endOffset: body.length, count: 1 }] }, ...(body.includes("y || 2") ? [called] : [])] };
  }) }));
  const collected = collect(place);
  const reached = outcomes(collected, file);
  assert.deepEqual([reached["2:||:0"], reached["2:||:1"]], [false, true]);
  assert.equal(collected.files.get(file).unmatched, 1);
});

test("else のない if の偽の側は、条件が例外で終わっただけでは届いたと数えない", (t) => {
  const guard = "export async function guard(load) {\n  if (!(await load())) return \"denied\";\n  return \"ok\";\n}\nexport function mark(check) {\n  if (check === null) void 2;\n  else if (check()) void 0;\n  void 1;\n}\n";
  const calls = (...values) => `import { guard, mark } from "./guard.mjs";\nconst fail = () => { throw new Error("x"); };\nawait guard(async () => fail()).catch(() => null);\nawait guard(async () => false);\ntry { mark(fail); } catch { void 0; }\n${values.map((value) => `await guard(async () => ${value});\nmark(() => ${value});\n`).join("")}`;
  const place = workspace(t, { "scripts/guard.mjs": guard, "scripts/main.mjs": calls() });
  execute(place, "scripts/main.mjs");
  assert.deepEqual(outcomes(collect(place), "scripts/guard.mjs"), { "1:function:0": true, "2:if:0": true, "2:if:1": false, "5:function:0": true, "6:if:0": false, "6:if:1": true, "7:if:0": false, "7:if:1": false });
  write(place.root, "scripts/main.mjs", calls("true", "false") + "mark(null);\n");
  execute(place, "scripts/main.mjs");
  assert.deepEqual(new Set(Object.values(outcomes(collect(place), "scripts/guard.mjs"))), new Set([true]));
});

test("早く抜けて一度も実行されていない行の && と、中に関数を書いた for のうしろの分岐を、届いたと数えない", (t) => {
  const place = workspace(t, { "scripts/walk.mjs": "export function walk(stop, list) {\n  if (stop) return;\n  void (list[0] && list[1]);\n  void (list[2]\n    && list[3]);\n}\nexport function loop(list) {\n  for (let i = 0; i < 2; i += 1) list.map((x) => x);\n  void (list[0]\n    || list[1]);\n}\nwalk(true, []);\nloop([0, 1]);\n" });
  execute(place, "scripts/walk.mjs");
  const reached = outcomes(collect(place), "scripts/walk.mjs");
  assert.deepEqual(["3:&&:0", "4:&&:0", "9:||:0", "9:||:1"].map((arm) => reached[arm]), [false, false, false, true]);
});

test("早く抜けて飛ばした && のうしろでも、どの種類の文のすぐあとでも、分岐は実際に動いた回数で数える", (t) => {
  const statements = ["for (let i = 0; i < 2; i += 1) list.map(String);", "for (var i = 0; i < 2; i += 1) list.map((x) => x);", "let i;\n  for (i = 0; i < 2; i += 1) list.map((x) => x);", "for (;;) break;", "{\n    void 0;\n  }", "named: {\n    break named;\n  }", "switch (list.length) {}", "try { void 0; } finally { void 1; }"];
  for (const statement of statements) {
    const file = "scripts/after.mjs";
    const place = workspace(t, { [file]: `export function after(stop, list) {\n  if (stop) return;\n  void (list[0] && list[1]);\n  ${statement}\n  void (list[0] || list[1]);\n}\nafter(true, []);\nafter(true, []);\nafter(false, [0, 1]);\n` });
    execute(place, file);
    const reached = outcomes(collect(place), file);
    const line = Object.keys(reached).find((arm) => arm.endsWith(":||:0")).split(":")[0];
    assert.deepEqual([reached["3:&&:0"], reached[`${line}:||:0`], reached[`${line}:||:1`]], [true, false, true], statement);
  }
});

test("ファイルが関数宣言で始まっても、関数の外の分岐をその関数の回数で数えない", (t) => {
  const place = workspace(t, {
    "scripts/called.mjs": "function pick() { return true; }\npick();\npick();\nif (pick()) void 1;\nvoid 2;\n",
    "scripts/idle.mjs": "function idle() {}\nvoid (process.argv.length === 0 && idle());\n",
  });
  execute(place, "scripts/called.mjs");
  execute(place, "scripts/idle.mjs");
  const collected = collect(place);
  assert.deepEqual(outcomes(collected, "scripts/called.mjs"), { "1:function:0": true, "4:if:0": true, "4:if:1": false });
  assert.deepEqual(outcomes(collected, "scripts/idle.mjs"), { "1:function:0": false, "2:&&:0": true, "2:&&:1": false });
});

test("クラスの初期値と do…while の条件は、それぞれが動いた回数で数える", (t) => {
  const place = workspace(t, { "scripts/box.mjs": "let left = 2;\nclass Box {\n  size = (left -= 1) > 0 && 1;\n}\nvoid [new Box(), new Box()];\nleft = 3;\ndo {\n  left -= 1;\n} while (left > 0 && left < 9);\n" });
  execute(place, "scripts/box.mjs");
  assert.deepEqual(outcomes(collect(place), "scripts/box.mjs"), { "3:&&:0": true, "3:&&:1": true, "9:&&:0": true, "9:&&:1": true });
});

test("呼ばれていない関数を選んだ側も、関数の値を作っていれば届いたと数える", (t) => {
  const place = workspace(t, { "scripts/pick.mjs": "void (process.argv.length > 0 ? () => 1 : 2);\n" });
  execute(place, "scripts/pick.mjs");
  assert.deepEqual(collect(place).files.get("scripts/pick.mjs").reached, [[true, false], [false]]);
  assert.equal(countAt([])(0), 0);
});

test("測るのは API・共有パッケージ・画面のソースと scripts で、試験・ビルド結果・型宣言・設定は測らない", () => {
  for (const file of ["apps/api/src/app.ts", "packages/db/src/schema.ts", "packages/added-later/src/a.ts", "apps/client/app/routes/home.tsx", "scripts/verify-app.mjs"]) assert.equal(isMeasured(file), true, file);
  for (const file of ["apps/api/dist/app.js", "apps/api/tests/app.test.mjs", "packages/db/tests/a.ts", "apps/client/app/types.d.ts", "apps/client/vite.config.ts", "tests/a.test.mjs", "scripts/cli-inputs.json"]) assert.equal(isMeasured(file), false, file);
  const known = new Set(["apps/api/src/app.ts", "apps/client/app/routes/home.tsx"]);
  assert.equal(sourceOf("apps/api/dist/app.js", (file) => known.has(file)), "apps/api/src/app.ts");
  assert.equal(sourceOf("apps/client/dist/types/app/routes/home.js", (file) => known.has(file)), "apps/client/app/routes/home.tsx");
  assert.equal(sourceOf("apps/api/dist/removed.js", (file) => known.has(file)), null);
  assert.equal(sourceOf("apps/api/tests/app.test.mjs", () => true), null);
});

test("このリポジトリの測る対象の全ファイルで、ビルド結果の分岐の並びがソースと一致する", () => {
  const files = trackedSources("apps", "packages");
  assert.ok(files.length > 300, String(files.length));
  const known = new Set(files);
  const problems = files.filter((file) => {
    const executed = file.replace(/^(apps\/api|packages\/[^/]+)\/src\//u, "$1/dist/").replace(/^apps\/client\/app\//u, "apps/client/dist/types/app/").replace(/\.tsx?$/u, ".js");
    const executedText = readFileSync(path.join(repositoryRoot, executed), "utf8");
    return sourceOf(executed, (candidate) => known.has(candidate)) !== file
      || matchDecisions(listDecisions(readFileSync(path.join(repositoryRoot, file), "utf8"), file), listDecisions(executedText, executed), executedText) === null;
  });
  assert.deepEqual(problems, []);
});

test("画面の全ファイルで、Vite が変換して前後にコードを差し込んだ配信の形でも、分岐を1つも取りこぼさず元へ戻す", async () => {
  const transform = await viteTransform();
  const files = trackedSources("apps/client/app");
  assert.ok(files.length > 200, String(files.length));
  const lost = [];
  for (const file of files) {
    const text = readFileSync(path.join(repositoryRoot, file), "utf8");
    const { code, map } = await transform(text, file);
    const executedText = served(`${code}\n`, map, { before: "if (window.refresh) window.refresh();\n", after: "if (import.meta.hot) import.meta.hot.accept((next) => next && 1);\n" });
    const source = listDecisions(text, file);
    const matched = matchDecisions(source, listDecisions(executedText, "executed.js"), executedText);
    for (const [index, decision] of matched.entries()) if (decision?.kind !== source[index].kind) lost.push(`${file}:${source[index].anchorLine} ${source[index].kind}`);
  }
  assert.deepEqual(lost, []);
});

test("CLI は suite と shard を付けた記録を書き、引数の誤りは 2、測れないときは 1 で終わる", (t) => {
  const place = workspace(t, { "scripts/pick.mjs": "void (process.argv[2] ? 1 : 2);\n" });
  execute(place, "scripts/pick.mjs");
  const out = path.join(place.root, "out");
  const lines = [];
  const cli = (...argv) => run(argv, { root: place.root, log: (line) => lines.push(line) });
  assert.equal(cli("api", "--raw", place.raw, "--out", out, "--shard", "2/3"), 0);
  const { files, ...head } = JSON.parse(readFileSync(path.join(out, "api-2-of-3.json"), "utf8"));
  assert.deepEqual(head, { version: 1, suite: "api", shard: "2/3" });
  assert.deepEqual(Object.entries(files).map(([file, { reached }]) => [file, reached]), [["scripts/pick.mjs", ["01"]]]);
  assert.match(lines.at(-1), /api（2\/3）が読み込んだ 1 ファイルの分岐 2 件のうち 1 件に届いた/u);
  for (const argv of [[], ["api", "--raw", place.raw], ["api", "--out", out], ["api", "extra", "--raw", place.raw, "--out", out], ["../api", "--raw", place.raw, "--out", out], ["api", "--raw", place.raw, "--out", out, "--shard", "4/3"], ["api", "--unknown"]]) {
    assert.equal(cli(...argv), 2, argv.join(" "));
    assert.match(lines.at(-1), /使い方: node scripts\/branch-coverage\.mjs/u);
  }
  assert.equal(cli("api", "--raw", path.join(place.root, "none"), "--out", out), 1);
  assert.match(lines.at(-1), /^✖ branch-coverage: 入力がない: .*（--raw）。NODE_V8_COVERAGE を付けて試験を回したか確かめる。$/u);
  assert.equal(cli("api", "--raw", path.join(place.root, "scripts/pick.mjs"), "--out", out), 1);
  assert.match(lines.at(-1), /^✖ branch-coverage: 入力を読めない: .*（--raw）: ディレクトリではない$/u);
  rmSync(path.join(place.root, "scripts/pick.mjs"));
  mkdirSync(path.join(place.root, "scripts/pick.mjs"));
  assert.throws(() => cli("api", "--raw", place.raw, "--out", out), { code: "EISDIR" }, "検査そのものの故障は、入力の誤りに見せずそのまま投げる");
  assert.equal(spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/branch-coverage.mjs")]).status, 2);
});

test("shard は 1 から総数までの番号だけを読む", () => {
  assert.deepEqual(parseShardSpec("2/3"), { spec: "2/3", index: 2, total: 3 });
  for (const spec of ["0/3", "4/3", "1", "a/b", "1/3/3"]) assert.equal(parseShardSpec(spec), null, spec);
});
