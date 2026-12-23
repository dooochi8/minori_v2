import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

import { check, explainSilentFallback, isCli, isEmptyValue, localImports, manifestProblems, reaches, readerModule, repositoryRoot, silentFallbacks, summary } from "../scripts/silent-none-fallback.mjs";

const fallbacksOf = (source) => silentFallbacks("scripts/example.mjs", source).map(({ line, fallback }) => [line, fallback]);

test("読み取りの失敗を空の値・false・何もしないに置き換える catch を、書き方を変えても見つける", () => {
  const bad = [
    ['import { readFile } from "node:fs/promises";\nconst rows = await readFile(file, "utf8").catch(() => []);', [[2, "[]"]]],
    ['const rows = await readFile(file).catch(() => ([]));', [[1, "([])"]]],
    ['const rows = await readFile(file).catch(function () { return null; });', [[1, "null"]]],
    ['const rows = await fs.promises.readFile(file).then(JSON.parse, () => null);', [[1, "null"]]],
    ['await readFile(file).catch(() => {});', [[1, "何も返さず続ける"]]],
    ['function load() {\n  try {\n    return JSON.parse(readFileSync(file, "utf8"));\n  } catch {\n    return "";\n  }\n}', [[4, '""']]],
    ['function load() {\n  try {\n    return JSON.parse(text);\n  } catch (error) {\n    return;\n  }\n}', [[4, "return;"]]],
    ['let found = true;\ntry {\n  await access(file);\n} catch {\n  found = false;\n}', [[4, "found = false"]]],
    ['try {\n  statSync(file);\n} catch {}', [[3, "何も返さず続ける"]]],
    ['try {\n  readdirSync(dir);\n} catch (error) {\n  console.warn(error.message);\n}', [[3, "何も返さず続ける"]]],
    ['import { readFile as load } from "node:fs/promises";\nconst text = await load(file).catch(() => "null");', [[2, '"null"']]],
    ['async function rows(file) {\n  return JSON.parse(await readFile(file, "utf8"));\n}\nconst all = await rows(file).catch(() => new Map());', [[4, "new Map()"]]],
    ['const helper = (file) => lstatSync(file);\nfunction exists(file) {\n  try {\n    return helper(file).isFile();\n  } catch {\n    return false;\n  }\n}', [[5, "false"]]],
    ['function outer(file) {\n  return middle(file);\n}\nfunction middle(file) {\n  return lstatSync(file);\n}\nconst kind = (() => {\n  try {\n    return outer(file).isFile();\n  } catch {\n    return null;\n  }\n})();', [[10, "null"]]],
    ['try {\n  await Promise.all(files.map((file) => readFile(file)));\n} catch {\n  return void 0;\n}', [[3, "void 0"]]],
    ['try {\n  data = JSON.parse(text);\n} catch {\n  if (strict) throw new Error("x");\n  return {};\n}', [[3, "{}"]]],
  ];
  for (const [source, expected] of bad) assert.deepEqual(fallbacksOf(source), expected, source);
});

test("読み取りを包まない catch、投げ直す catch、失敗の終了コードを立てる catch、値のある結果は通す", () => {
  const good = [
    'function alive(pid) {\n  try {\n    process.kill(pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}',
    'try {\n  return JSON.parse(text);\n} catch (error) {\n  throw new Error(`JSON として読めない: ${error.message}`);\n}',
    'try {\n  return await readFile(file, "utf8");\n} catch (error) {\n  if (error.code !== "ENOENT") throw error;\n  return { missing: file };\n}',
    'main().catch((error) => {\n  console.error(error.message);\n  process.exitCode = 1;\n});',
    'try {\n  readFileSync(file);\n} catch {\n  process.exit(2);\n}',
    'const rows = await readFile(file).catch((error) => [failedRow(error.message)]);',
    'await readFile(file).catch((error) => console.error(error.message));',
    'const value = await fetchThing().catch(() => null);',
  ];
  for (const source of good) assert.deepEqual(fallbacksOf(source), [], source);
});

test("process.exitCode に 0 を入れるだけの catch は失敗にしない置き換えとして見つける", () => {
  assert.deepEqual(fallbacksOf("try {\n  readFileSync(file);\n} catch {\n  process.exitCode = 0;\n}"), [[3, "何も返さず続ける"]]);
});

test("空の値の判定は、空の配列・表・文字列・null・undefined・false・空の Map と Set だけを空とみなす", async () => {
  const { default: ts } = await import("typescript");
  const expression = (text) => ts.createSourceFile("x.mjs", `(${text});`, ts.ScriptTarget.Latest, true).statements[0].expression;
  for (const text of ["[]", "{}", '""', "''", "``", '"null"', '"[]"', "null", "undefined", "false", "void 0", "new Map()", "new Set()", "Array()"]) {
    assert.equal(isEmptyValue(expression(text)), true, text);
  }
  for (const text of ["[1]", "{ a: 1 }", '"x"', "0", "true", "new Map(entries)", "rows", "`${x}`"]) {
    assert.equal(isEmptyValue(expression(text)), false, text);
  }
});

test("見つけた箇所の説明は、場所・置き換えた値・共通の読み取り関数を示す", () => {
  const [finding] = silentFallbacks("scripts/a.mjs", "await readFile(f).catch(() => []);");
  const text = explainSilentFallback(finding);
  assert.match(text, /^scripts\/a\.mjs:1 読み取りの失敗を \[\] に置き換えている/u);
  assert.ok(text.includes(readerModule));
});

test("CLI は process.argv を読むファイルで、相対 import をたどって共通の読み取りに届くかを見る", () => {
  assert.equal(isCli("if (process.argv[1]) main();"), true);
  assert.equal(isCli("export const argv = [];"), false);
  assert.deepEqual(localImports("scripts/core6-eval/cli.mjs", 'import { a } from "../cli-input.mjs";\nexport { b } from "./plan.mjs";\nawait import("./late.mjs");\nimport ts from "typescript";'), [
    "scripts/cli-input.mjs",
    "scripts/core6-eval/plan.mjs",
    "scripts/core6-eval/late.mjs",
  ]);
  const graph = new Map([["scripts/a.mjs", ["scripts/b.mjs"]], ["scripts/b.mjs", ["scripts/a.mjs", readerModule]], ["scripts/c.mjs", []]]);
  const importsOf = (file) => graph.get(file) ?? [];
  assert.equal(reaches("scripts/a.mjs", readerModule, importsOf), true);
  assert.equal(reaches("scripts/c.mjs", readerModule, importsOf), false);
});

const input = (overrides = {}) => ({
  argument: "--spec",
  missing: ["{missing}"],
  unreadable: ["{unreadable}"],
  fixture: { name: "spec.json", file: "{" },
  ...overrides,
});
const reading = () => [readerModule];

test("台帳は、パスを取る CLI に2つの試験を、取らない CLI に理由を求め、台帳にない CLI と古い行を落とす", () => {
  const clis = ["scripts/a.mjs", "scripts/b.mjs", "scripts/c.mjs"];
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/b.mjs": { none: "引数を取らない" }, "scripts/c.mjs": { exempt: "dev-base の正本" } }, clis, reading), []);
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/gone.mjs": { none: "引数を取らない" } }, clis, reading);
  assert.ok(problems.some((problem) => problem.startsWith("scripts/b.mjs は process.argv を読む CLI だが scripts/cli-inputs.json にない")), problems.join("\n"));
  assert.ok(problems.some((problem) => problem.startsWith("scripts/c.mjs は process.argv を読む CLI だが")));
  assert.ok(problems.some((problem) => problem.includes("scripts/gone.mjs は scripts/ の process.argv を読む CLI ではない")));
});

test("台帳の行の形が崩れていれば、試験が空振りしないように落とす", () => {
  const clis = ["scripts/a.mjs"];
  const problemsOf = (entry) => manifestProblems({ "scripts/a.mjs": entry }, clis, reading);
  const expectations = [
    [{ none: "理由", inputs: [input()] }, /どれか1つだけ/u],
    [{ none: "" }, /none に理由を書く/u],
    [{ exempt: 1 }, /exempt に理由を書く/u],
    [{ inputs: [] }, /inputs は空でない配列/u],
    [{ inputs: [input({ missing: ["spec.json"] })] }, /missing の引数に \{missing\} を入れる/u],
    [{ inputs: [input({ unreadable: "{unreadable}" })] }, /unreadable は CLI に渡す引数の配列/u],
    [{ inputs: [input({ argument: "" })] }, /argument に引数の名前/u],
    [{ inputs: [input({ fixture: { name: "spec.json" } })] }, /file（中身の文字列）か directory/u],
    [{ inputs: [input({ fixture: { name: "a/b", file: "" } })] }, /fixture.name は \/ を含まない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: { "../escape": "" } } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: {} } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ prepare: [] })] }, /prepare は空でない/u],
    [{ inputs: [input({ expect: "x" })] }, /知らない項目 expect/u],
    [{ inputs: ["--spec"] }, /argument・missing・unreadable・fixture を持つ表/u],
  ];
  for (const [entry, pattern] of expectations) {
    const problems = problemsOf(entry);
    assert.ok(problems.some((problem) => pattern.test(problem)), `${JSON.stringify(entry)}:\n${problems.join("\n")}`);
  }
});

test("パスを取ると書いた CLI が共通の読み取りに届かなければ落とす", () => {
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] } }, ["scripts/a.mjs"], () => []);
  assert.deepEqual(problems, [`scripts/a.mjs: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`]);
});

test("このリポジトリの scripts/ は台帳どおりで、読み取りの失敗を空の値に置き換える catch がない", () => {
  const result = check();
  assert.deepEqual(result.problems, []);
  assert.ok(result.clis.length > 0);
  assert.match(summary(result), /^silent-none-fallback: CLI \d+ 本（入力の試験 \d+ 件を持つ \d+ 本/u);
});

test("pnpm check:harness は harness-check のあとにこの検査を走らせる（CI の Check agent guardrails と pre-push が通る道）", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(repositoryRoot, "package.json"), "utf8"));
  assert.equal(scripts["check:harness"], "node scripts/harness-check.mjs && node scripts/silent-none-fallback.mjs");
});
