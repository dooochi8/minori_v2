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
import { CoverageFailure, collect, countAt, isMeasured, matchDecisions, parseShard, repositoryRoot, run, sourceOf } from "../scripts/branch-coverage.mjs";
import { listDecisions } from "../scripts/branch-decisions.mjs";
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
  let index = 0;
  return new Map(listDecisions(text, file).flatMap(({ kind, header, arms }) => arms.map(({ line }, arm) => {
    index += 1;
    return [`${header?.from ?? line}:${kind}:${arm}`, reached[index - 1]];
  })));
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
    write(place.root, "scripts/all.mjs", names.map((name) => `import "./${path.basename(name)}";`).join("\n"));
    execute(place, "scripts/all.mjs");
    const collected = collect(place);
    for (const [index, { text, reached }] of rendered.entries()) {
      assert.deepEqual(Object.fromEntries(outcomes(collected, names[index])), Object.fromEntries(reached), text);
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
  assert.deepEqual(Object.fromEntries(outcomes(collect(place), "apps/api/src/pick.ts")), {
    "2:function:0": true, "3:if:0": false, "3:if:1": true, "4:||:0": true, "4:||:1": false,
  });
});

test("別々のプロセスで届いた行き先を合わせ、途中で終わったプロセスの壊れた記録は件数を伝えて飛ばす", (t) => {
  const place = workspace(t, { "scripts/pick.mjs": "void (process.argv[2] === \"a\" ? 1 : 2);\n" });
  const run1 = (argument) => spawnSync(process.execPath, [path.join(place.root, "scripts/pick.mjs"), argument], { env: { ...process.env, NODE_V8_COVERAGE: place.raw } });
  run1("a");
  assert.deepEqual(collect(place).files.get("scripts/pick.mjs").reached, [true, false]);
  run1("b");
  for (const [index, text] of ["{\"result\":[", "null", "{}"].entries()) write(place.root, `raw/broken-${index}.json`, text);
  const { files, unreadable } = collect(place);
  assert.deepEqual(files.get("scripts/pick.mjs").reached, [true, true]);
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
  assert.throws(() => collect({ root, raw }), /がない。NODE_V8_COVERAGE を付けて/u);
  mkdirSync(raw);
  assert.throws(() => collect({ root, raw }), /に網羅率の記録がない。/u);
});

test("ブラウザへ配った変換後のコードは、行の対応表で元の分岐へ戻し、差し込まれた分岐は数えない", () => {
  const source = "export const a = (x) => (x\n  ? 1\n  : 2);\nexport const b = (y) => y || 3;\n";
  const { outputText, sourceMapText } = ts.transpileModule(source, { fileName: "sample.ts", compilerOptions: { ...COMPILER_OPTIONS, sourceMap: true } });
  const inline = `//# sourceMappingURL=data:application/json;base64,${Buffer.from(sourceMapText).toString("base64")}`;
  const executedText = `${outputText.replace(/\/\/# sourceMappingURL=.*\s*$/u, "")}if (import.meta.hot) import.meta.hot.accept((next) => next && 1);\n${inline}`;
  const original = listDecisions(source, "sample.ts");
  const matched = matchDecisions(original, listDecisions(executedText, "executed.js"), { sourceText: source, executedText });
  assert.deepEqual(matched.map(({ kind }) => kind), original.map(({ kind }) => kind));
  const reordered = matchDecisions(original, listDecisions(executedText.replace("y || 3", "y"), "executed.js"), { sourceText: source, executedText });
  assert.deepEqual(reordered.map((decision) => decision?.kind ?? null), ["function", "?:", "function", null]);
  assert.equal(matchDecisions(original, original.slice(1), { sourceText: source, executedText: source }), null);
});

test("先頭に差し込まれた対応のないコードを飛ばし、残りを元の分岐へ順に当てる", () => {
  const source = "export const a = (x) => (x ? 1 : 2);\n";
  const { outputText, sourceMapText } = ts.transpileModule(source, { fileName: "sample.ts", compilerOptions: { ...COMPILER_OPTIONS, sourceMap: true } });
  const map = JSON.parse(sourceMapText);
  const shifted = Buffer.from(JSON.stringify({ ...map, mappings: `;${map.mappings}` })).toString("base64");
  const executedText = `if (window.refresh) window.refresh();\n${outputText.replace(/\/\/# sourceMappingURL=.*\s*$/u, "")}//# sourceMappingURL=data:application/json;base64,${shifted}`;
  const executed = listDecisions(executedText, "executed.js");
  assert.deepEqual(matchDecisions(listDecisions(source, "sample.ts"), executed, { sourceText: source, executedText }), executed.slice(1));
});

test("リポジトリの外と node_modules の記録は数えず、対応づけられない分岐は届いていないと数えて知らせる", (t) => {
  const source = "export const a = (x) => x || 1;\nexport const b = (y) => y || 2;\n";
  const place = workspace(t, { "apps/client/app/a.ts": source, "scripts/node_modules/x/a.mjs": "1;\n" });
  const { outputText, sourceMapText } = ts.transpileModule(source, { fileName: "a.ts", compilerOptions: { ...COMPILER_OPTIONS, sourceMap: true } });
  const served = `${outputText.replace(/\/\/# sourceMappingURL=.*\s*$/u, "").replace("y || 2", "y")}//# sourceMappingURL=data:application/json;base64,${Buffer.from(sourceMapText).toString("base64")}`;
  const functions = [{ functionName: "", ranges: [{ startOffset: 0, endOffset: served.length, count: 1 }] }];
  const urlOf = (file) => pathToFileURL(path.join(place.root, file)).href;
  write(place.root, "raw/browser.json", JSON.stringify({ result: [
    { url: urlOf("apps/client/app/a.ts"), source: served, functions },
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

test("呼ばれていない関数を選んだ側も、関数の値を作っていれば届いたと数える", (t) => {
  const place = workspace(t, { "scripts/pick.mjs": "void (process.argv.length > 0 ? () => 1 : 2);\n" });
  execute(place, "scripts/pick.mjs");
  assert.deepEqual(collect(place).files.get("scripts/pick.mjs").reached, [true, false, false]);
  assert.equal(countAt([])(0), 0);
});

test("測るのは API・共有パッケージ・画面のソースと scripts で、試験・ビルド結果・型宣言・設定は測らない", () => {
  for (const file of ["apps/api/src/app.ts", "packages/db/src/schema.ts", "apps/client/app/routes/home.tsx", "scripts/verify-app.mjs"]) assert.equal(isMeasured(file), true, file);
  for (const file of ["apps/api/dist/app.js", "apps/api/tests/app.test.mjs", "apps/client/app/types.d.ts", "apps/client/vite.config.ts", "tests/a.test.mjs", "scripts/cli-inputs.json"]) assert.equal(isMeasured(file), false, file);
  const known = new Set(["apps/api/src/app.ts", "apps/client/app/routes/home.tsx"]);
  assert.equal(sourceOf("apps/api/dist/app.js", (file) => known.has(file)), "apps/api/src/app.ts");
  assert.equal(sourceOf("apps/client/dist/types/app/routes/home.js", (file) => known.has(file)), "apps/client/app/routes/home.tsx");
  assert.equal(sourceOf("apps/api/dist/removed.js", (file) => known.has(file)), null);
  assert.equal(sourceOf("apps/api/tests/app.test.mjs", () => true), null);
});

test("このリポジトリの測る対象の全ファイルで、ビルド結果の分岐の並びがソースと一致する", () => {
  const files = trackedSources("apps", "packages");
  assert.ok(files.length > 300, String(files.length));
  const compiled = files.map((file) => [file, file.replace(/^(apps\/api|packages\/\w+)\/src\//u, "$1/dist/").replace(/^apps\/client\/app\//u, "apps/client/dist/types/app/").replace(/\.tsx?$/u, ".js")]);
  const mismatched = compiled.filter(([file, executed]) => {
    const sourceText = readFileSync(path.join(repositoryRoot, file), "utf8");
    const executedText = readFileSync(path.join(repositoryRoot, executed), "utf8");
    return matchDecisions(listDecisions(sourceText, file), listDecisions(executedText, executed), { sourceText, executedText }) === null;
  });
  assert.deepEqual(mismatched, []);
});

test("画面の全ファイルで、Vite が変換して前後にコードを差し込んだ配信の形でも、分岐を1つも取りこぼさず元へ戻す", async () => {
  const { transformWithOxc } = await import(pathToFileURL(createRequire(path.join(repositoryRoot, "apps/client/package.json")).resolve("vite")).href);
  const files = trackedSources("apps/client/app");
  assert.ok(files.length > 200, String(files.length));
  const lost = [];
  for (const file of files) {
    const sourceText = readFileSync(path.join(repositoryRoot, file), "utf8");
    const { code, map } = await transformWithOxc(sourceText, path.join(repositoryRoot, file), { jsx: { runtime: "automatic", development: true }, sourcemap: true });
    const shifted = Buffer.from(JSON.stringify({ ...map, mappings: `;${map.mappings}` })).toString("base64");
    const executedText = `if (window.refresh) window.refresh();\n${code}\nif (import.meta.hot) import.meta.hot.accept((next) => next && 1);\n//# sourceMappingURL=data:application/json;base64,${shifted}`;
    const source = listDecisions(sourceText, file);
    const matched = matchDecisions(source, listDecisions(executedText, "executed.js"), { sourceText, executedText });
    for (const [index, decision] of matched.entries()) if (decision?.kind !== source[index].kind) lost.push(`${file}:${source[index].arms[0].line} ${source[index].kind}`);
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
  assert.deepEqual(Object.entries(files).map(([file, { reached }]) => [file, reached]), [["scripts/pick.mjs", "01"]]);
  assert.match(lines.at(-1), /api（2\/3）が読み込んだ 1 ファイルの分岐 2 件のうち 1 件に届いた/u);
  for (const argv of [[], ["api", "--raw", place.raw], ["api", "--out", out], ["api", "extra", "--raw", place.raw, "--out", out], ["../api", "--raw", place.raw, "--out", out], ["api", "--raw", place.raw, "--out", out, "--shard", "4/3"], ["api", "--unknown"]]) {
    assert.equal(cli(...argv), 2, argv.join(" "));
    assert.match(lines.at(-1), /使い方: node scripts\/branch-coverage\.mjs/u);
  }
  assert.equal(cli("api", "--raw", path.join(place.root, "none"), "--out", out), 1);
  assert.match(lines.at(-1), /^✖ branch-coverage: /u);
  assert.throws(() => cli("api", "--raw", path.join(place.root, "scripts/pick.mjs"), "--out", out), { code: "ENOTDIR" });
  assert.equal(spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/branch-coverage.mjs")]).status, 2);
});

test("shard は 1 から総数までの番号だけを読む", () => {
  assert.deepEqual(parseShard("2/3"), { index: 2, total: 3 });
  for (const spec of ["0/3", "4/3", "1", "a/b", "1/3/3"]) assert.equal(parseShard(spec), null, spec);
});
