import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import ts from "typescript";

import { flagLiterals, manifestFile, manifestProblems, parsedFlags, reaches, readerModule, stringOptions } from "../scripts/cli-inputs-manifest.mjs";
import { USAGE_EXIT, check, explainSilentFallback, isCli, isEmptyValue, isPythonCli, localImports, repositoryRoot, run, silentFallbacks, summary } from "../scripts/silent-none-fallback.mjs";

const fallbacksOf = (source) => silentFallbacks("scripts/example.mjs", source).map(({ line, fallback }) => [line, fallback]);

test("読み取りの失敗を空の値・false・0・何もしないに置き換える catch を、書き方を変えても見つける", () => {
  const bad = [
    ['import { readFile } from "node:fs/promises";\nconst rows = await readFile(file, "utf8").catch(() => []);', [[2, "[]"]]],
    ['const rows = await readFile(file).catch(() => ([]));', [[1, "([])"]]],
    ['const rows = await readFile(file).catch(function () { return null; });', [[1, "null"]]],
    ['const rows = await fs.promises.readFile(file).then(JSON.parse, () => null);', [[1, "null"]]],
    ['await readFile(file).catch(() => {});', [[1, "何も返さず続ける"]]],
    ['function load() {\n  try {\n    return JSON.parse(readFileSync(file, "utf8"));\n  } catch {\n    return "";\n  }\n}', [[4, '""']]],
    ['function load() {\n  try {\n    return readFileSync(file, "utf8");\n  } catch (error) {\n    return;\n  }\n}', [[4, "return;"]]],
    ['let found = true;\ntry {\n  await access(file);\n} catch {\n  found = false;\n}', [[4, "found = false"]]],
    ['try {\n  statSync(file);\n} catch {}', [[3, "何も返さず続ける"]]],
    ['try {\n  readdirSync(dir);\n} catch (error) {\n  console.warn(error.message);\n}', [[3, "何も返さず続ける"]]],
    ['import { readFile as load } from "node:fs/promises";\nconst text = await load(file).catch(() => "null");', [[2, '"null"']]],
    ['async function rows(file) {\n  return JSON.parse(await readFile(file, "utf8"));\n}\nconst all = await rows(file).catch(() => new Map());', [[4, "new Map()"]]],
    ['const helper = (file) => lstatSync(file);\nfunction exists(file) {\n  try {\n    return helper(file).isFile();\n  } catch {\n    return false;\n  }\n}', [[5, "false"]]],
    ['function outer(file) {\n  return middle(file);\n}\nfunction middle(file) {\n  return lstatSync(file);\n}\nconst kind = (() => {\n  try {\n    return outer(file).isFile();\n  } catch {\n    return null;\n  }\n})();', [[10, "null"]]],
    ['try {\n  await Promise.all(files.map((file) => readFile(file)));\n} catch {\n  return void 0;\n}', [[3, "void 0"]]],
    ['try {\n  data = readFileSync(file);\n} catch {\n  if (strict) throw new Error("x");\n  return {};\n}', [[3, "{}"]]],
    ['const read = fs.readFileSync;\ntry {\n  read(file);\n} catch {\n  return [];\n}', [[4, "[]"]]],
    ['const { readFile: load } = fs.promises;\nconst text = await load(file).catch(() => null);', [[2, "null"]]],
    ['const pending = readFile(file, "utf8");\nconst text = await pending.catch(() => "");', [[2, '""']]],
    ['const NONE = Object.freeze([]);\nconst rows = await readFile(file).catch(() => NONE);', [[2, "NONE"]]],
    ['try {\n  return readFileSync(file).length;\n} catch {\n  return 0;\n}', [[3, "0"]]],
    ['try {\n  return readFileSync(file);\n} catch (error) {\n  return strict ? fail(error) : [];\n}', [[3, "strict ? fail(error) : []"]]],
    ['const rows = await readFile(file).catch(() => Array.of());', [[1, "Array.of()"]]],
    ['function none() {\n  return null;\n}\nconst rows = await readFile(file).catch(none);', [[4, "null"]]],
    ['try {\n  return await requireInput("--spec", file, { kind: "json" });\n} catch {\n  return [];\n}', [[3, "[]"]]],
    ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT") return null;\n}', [[3, "何も返さず続ける"]]],
    ['function text(file) {\n  if (!existsSync(file)) return null;\n  return readFileSync(file, "utf8");\n}', [[2, "null"]]],
    ['const rows = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];', [[1, "[]"]]],
    ['try {\n  readFileSync(file);\n} catch {\n  process.exitCode = 0;\n}', [[3, "何も返さず続ける"]]],
    ['const text = readFileSync(file, "utf8");\ntry {\n  return JSON.parse(text);\n} catch {\n  return [];\n}', [[4, "[]"]]],
    ['const pending = readFile(file);\ntry {\n  await pending;\n} catch {\n  return [];\n}', [[4, "[]"]]],
    ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code !== "ENOENT") return [];\n  throw error;\n}', [[3, "[]"]]],
    ['try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT" || error.code === "EACCES") return [];\n  throw error;\n}', [[3, "[]"]]],
    ['function rows(file) {\n  if (existsSync(file)) return readFileSync(file);\n  return [];\n}', [[2, "[]"]]],
    ['for (const file of files) {\n  if (!existsSync(file)) continue;\n  use(readFileSync(file));\n}', [[2, "continue"]]],
    ['const rows = existsSync(file) && readFileSync(file);', [[1, "existsSync(file) && …（ないとき false）"]]],
    ['const has = existsSync;\nfunction rows(file) {\n  if (!has(file)) return [];\n}', [[3, "[]"]]],
    ['function rows() {\n  const NONE = [];\n  return readFile(file).catch(() => NONE);\n}', [[3, "NONE"]]],
    ['function rows() {\n  try {\n    return readFileSync(file);\n  } finally {\n    return [];\n  }\n}', [[4, "[]"]]],
    ['try {\n  return fs["readFileSync"](file);\n} catch {\n  return [];\n}', [[3, "[]"]]],
    ['try {\n  return readFileSync.call(null, file);\n} catch {\n  return [];\n}', [[3, "[]"]]],
    ['const handlers = { empty: () => [] };\nconst rows = await readFile(file).catch(handlers.empty);', [[2, "[]"]]],
    ['let db;\ntry {\n  db = readFileSync(file);\n} catch (error) {\n  console.warn(error.message);\n  db = null;\n}', [[4, "db = null"]]],
  ];
  for (const value of ["({ rows: [] })", "Promise.resolve([])", "Array.from([])", "new Array(0)", "String()", "null ?? []", "strict && []", "(log(), [])"]) {
    assert.deepEqual(fallbacksOf(`const rows = await readFile(file).catch(() => ${value});`), [[1, value]], value);
  }
  for (const [source, expected] of bad) assert.deepEqual(fallbacksOf(source), expected, source);
});

test("読み取りを包まない catch、投げ直す catch、失敗の終了コードを立てる catch、ないときだけ値を返す catch、値のある結果は通す", () => {
  const good = [
    'function alive(pid) {\n  try {\n    process.kill(pid, 0);\n    return true;\n  } catch {\n    return false;\n  }\n}',
    'try {\n  return JSON.parse(text);\n} catch (error) {\n  throw new Error(`JSON として読めない: ${error.message}`);\n}',
    'function record(value) {\n  try {\n    return JSON.parse(value);\n  } catch {\n    return null;\n  }\n}',
    'try {\n  return await readFile(file, "utf8");\n} catch (error) {\n  if (error.code !== "ENOENT") throw error;\n  return { missing: file };\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  if (error.code === "ENOENT") return null;\n  throw error;\n}',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  return error.code === "ENOTDIR" ? null : fail(error);\n}',
    'main().catch((error) => {\n  console.error(error.message);\n  process.exitCode = 1;\n});',
    'try {\n  readFileSync(file);\n} catch (error) {\n  console.error(error.message);\n  process.exitCode = 1;\n  return;\n}',
    'try {\n  readFileSync(file);\n} catch {\n  process.exit(2);\n}',
    'const rows = await readFile(file).catch((error) => [failedRow(error.message)]);',
    'await readFile(file).catch((error) => console.error(error.message));',
    'const value = await fetchThing().catch(() => null);',
    'const rows = existsSync(file) ? readFileSync(file, "utf8") : fallbackText();',
    'const present = (file) => existsSync(file);',
    'new Promise((resolve, reject) => {\n  try {\n    resolve(readFileSync(file));\n  } catch (error) {\n    reject(error);\n  }\n});',
    'try {\n  return readFileSync(file);\n} catch (error) {\n  fail(error);\n}',
    'for (const file of files) {\n  try {\n    readFileSync(file);\n  } catch (error) {\n    problems.push(`${file}: ${error.message}`);\n  }\n}\nif (problems.length > 0) process.exitCode = 1;',
    'let failure;\ntry {\n  readFileSync(file);\n} catch (error) {\n  failure = error;\n}\nif (failure) throw failure;',
    'let db;\ntry {\n  db = open(file);\n} catch (error) {\n  db = null;\n  throw error;\n}',
    'const stats = statSync(file, { throwIfNoEntry: false });\nif (!stats) return [];',
    'function load() {\n  const text = readFileSync(file);\n  return text;\n}\nfunction parse(text) {\n  try {\n    return JSON.parse(text);\n  } catch {\n    return null;\n  }\n}',
    'const rows = [];\nrows.push(first);\nconst all = await readFile(file).catch(() => rows);',
    'if (existsSync(a) && ready) start();',
  ];
  for (const source of good) assert.deepEqual(fallbacksOf(source), [], source);
});

test("空の値の判定は、空の配列・表・文字列・0・null・undefined・false・空の Map と Set と、それを凍らせた値と定数だけを空とみなす", () => {
  const expression = (text) => ts.createSourceFile("x.mjs", `(${text});`, ts.ScriptTarget.Latest, true).statements[0].expression;
  for (const text of ["[]", "{}", '""', "''", "``", '"null"', '"[]"', "0", "null", "undefined", "false", "void 0", "new Map()", "new Set()", "Array()", "Array.of()", "Object.freeze([])", "a ? b : []", "NONE"]) {
    assert.equal(isEmptyValue(expression(text), new Set(["NONE"])), true, text);
  }
  for (const text of ["[1]", "{ a: 1 }", '"x"', "1", "true", "new Map(entries)", "rows", "`${x}`", "Array.of(1)", "a ? b : c", "Object.freeze([1])"]) {
    assert.equal(isEmptyValue(expression(text), new Set(["NONE"])), false, text);
  }
});

test("見つけた箇所の説明は、場所・置き換えた値・共通の読み取り関数を示し、existsSync は「ない」と「読めない」を分けられないと書く", () => {
  const [finding] = silentFallbacks("scripts/a.mjs", "await readFile(f).catch(() => []);");
  const text = explainSilentFallback(finding);
  assert.match(text, /^scripts\/a\.mjs:1 読み取りの失敗を \[\] に置き換えている/u);
  assert.ok(text.includes(readerModule));
  const [exists] = silentFallbacks("scripts/b.mjs", "if (!existsSync(f)) return [];");
  assert.match(explainSilentFallback(exists), /^scripts\/b\.mjs:1 existsSync の結果だけで \[\] にしている/u);
});

test("CLI は argv を読むファイルで、shebang・別名の argv・args のない parseArgs も CLI とみなす", () => {
  const clis = [
    "if (process.argv[1]) main();",
    'const flag = process["argv"][2];',
    'import { argv } from "node:process";\nmain(argv);',
    "const { argv } = process;\nmain(argv);",
    'import { parseArgs } from "node:util";\nconst { values } = parseArgs({ options: { out: { type: "string" } } });',
    'import { parseArgs as parse } from "util";\nparse();',
    "#!/usr/bin/env node\nawait main();",
    "main(globalThis.process.argv.slice(2));",
    'import proc from "node:process";\nmain(proc.argv);',
    'import * as util from "node:util";\nutil.parseArgs({ options: {} });',
  ];
  for (const source of clis) assert.equal(isCli(source), true, source);
  for (const source of ["export const argv = [];", 'import { parseArgs } from "node:util";\nexport const parse = (args) => parseArgs({ args, options: {} });', "export function parseArgs(argv) { return argv; }"]) {
    assert.equal(isCli(source), false, source);
  }
  assert.equal(isPythonCli("import argparse\nparser = argparse.ArgumentParser()"), true);
  assert.equal(isPythonCli("import sys\nprint(sys.argv[1])"), true);
  assert.equal(isPythonCli("import os, argparse\nparser = argparse.ArgumentParser()"), true);
  assert.equal(isPythonCli("from argparse import ArgumentParser"), true);
  assert.equal(isPythonCli("def helper():\n    return 1\n"), false);
  assert.equal(isPythonCli("# argparse は使わない\nprint(1)"), false);
});

test("相対 import をたどって共通の読み取りに届くかを見る", () => {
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

test("node:util の parseArgs の文字列の引数を、定数・別名・展開した options も含めて取り出し、真偽の引数と自前の parseArgs は数えない", () => {
  const util = 'import { parseArgs } from "node:util";\n';
  const inline = util + 'parseArgs({ options: { snapshot: { type: "string" }, "r2-orphans": { type: "string" }, keep: { type: "boolean" } } });';
  assert.deepEqual([...stringOptions("a.mjs", inline)], ["--snapshot", "--r2-orphans"]);
  const hoisted = util + 'const OPTIONS = Object.freeze({ device: { type: "string" }, help: { type: "boolean" } });\nparseArgs({ args: argv, options: OPTIONS, strict: true });';
  assert.deepEqual([...stringOptions("a.mjs", hoisted)], ["--device"]);
  const aliased = 'import { parseArgs as parse } from "util";\nconst SHARED = { config: { type: "string" } };\nparse({ options: { ...SHARED, out: { type: "string" } } });';
  assert.deepEqual([...stringOptions("a.mjs", aliased)], ["--config", "--out"]);
  assert.deepEqual([...stringOptions("a.mjs", 'import * as util from "node:util";\nutil.parseArgs({ options: { at: { type: "string" } } });')], ["--at"]);
  assert.deepEqual([...stringOptions("a.mjs", 'import util from "node:util";\nconst config = { options: { since: { type: "string" } } };\nutil.parseArgs(config);')], ["--since"]);
  assert.deepEqual([...stringOptions("a.mjs", 'function parseArgs(options) { return options; }\nparseArgs({ options: { out: { type: "string" } } });')], []);
  assert.deepEqual([...flagLiterals("a.mjs", 'if (token === "--criteria") x = options["run-id"];\nconst word = "criteria";')], ["--criteria", "--run-id"]);
});

test("手書きの引数の解析が比べる --名前 を、=== と !==・case・includes／has／get／indexOf の表から取り出し、子プロセスに渡す引数は数えない", () => {
  const source = [
    'const OPTION_NAMES = ["--since", "--until"];',
    'const COMMANDS = new Map([["weekly", new Map([["--week", "week"]])]]);',
    'if (argv[i] === "--a") first = argv[++i];',
    'if (mode !== "--prune") fail();',
    'switch (name) { case "--branch": break; }',
    'if (OPTION_NAMES.includes(name)) take(name);',
    'if (["--base", "--head"].indexOf(name) >= 0) take(name);',
    'COMMANDS.get(command);',
    'spawnSync("git", ["ls-tree", "--name-only", head]);',
    'const args = ["deploy", "--config", file];',
    'const usage = "使い方: --env <名前>";',
  ].join("\n");
  assert.deepEqual([...parsedFlags("a.mjs", source)].toSorted(), ["--a", "--base", "--branch", "--head", "--prune", "--since", "--until", "--week"]);
});

const input = (overrides = {}) => ({
  argument: "--spec",
  label: "--spec",
  argv: ["--spec", "{input}"],
  fixture: { name: "spec.json", file: "{" },
  ...overrides,
});
const programOf = (sources, imports = () => [readerModule]) => ({ clis: Object.keys(sources), sourceOf: (file) => sources[file], importsOf: imports });
const PARSE_ARGS_CLI = 'import { parseArgs } from "node:util";\nparseArgs({ options: { spec: { type: "string" }, at: { type: "string" } } });';

test("台帳は、パスを取る CLI に試験を、取らない CLI に理由を求め、台帳にない CLI と古い行を落とす", () => {
  const program = programOf({ "scripts/a.mjs": "", "scripts/b.mjs": "", "scripts/c.mjs": "", "scripts/d.py": "" });
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/b.mjs": { none: "引数を取らない" }, "scripts/c.mjs": { exempt: "dev-base の正本" }, "scripts/d.py": { exempt: "Python" } }, program), []);
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] }, "scripts/gone.mjs": { none: "引数を取らない" } }, program);
  for (const expected of ["scripts/b.mjs は引数を読む CLI だが scripts/cli-inputs.json にない", "scripts/c.mjs は引数を読む CLI だが", "scripts/d.py は引数を読む CLI だが", "scripts/gone.mjs は scripts/ の引数を読む CLI ではない"]) {
    assert.ok(problems.some((problem) => problem.includes(expected)), `${expected}\n${problems.join("\n")}`);
  }
});

test("parseArgs の文字列の引数は、どれも inputs の試験か flags の理由のどちらかに書かないと落とす", () => {
  const program = programOf({ "scripts/a.mjs": PARSE_ARGS_CLI });
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻" } } }, program), []);
  const missingAt = manifestProblems({ "scripts/a.mjs": { inputs: [input()] } }, program);
  assert.deepEqual(missingAt, [`scripts/a.mjs: parseArgs の文字列の引数 --at が ${manifestFile} にない。パスや証跡なら inputs に試験を書き、そうでないなら flags に理由を書く`]);
  const noneHidesPath = manifestProblems({ "scripts/a.mjs": { none: "パスを取らない", flags: { "--at": "時刻" } } }, program);
  assert.ok(noneHidesPath.some((problem) => problem.includes("--spec が")), noneHidesPath.join("\n"));
  const stale = manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻", "--gone": "消した" } } }, program);
  assert.ok(stale.some((problem) => problem.includes("flags の --gone は CLI のソースにない")), stale.join("\n"));
  const both = manifestProblems({ "scripts/a.mjs": { inputs: [input()], flags: { "--at": "時刻", "--spec": "x" } } }, program);
  assert.ok(both.some((problem) => problem.includes("--spec は inputs と flags の両方にある")), both.join("\n"));
});

test("手書きの引数の解析が比べる --名前 も、inputs の試験か flags の理由がなければ落とす", () => {
  const program = programOf({ "scripts/a.mjs": 'for (const name of argv) {\n  if (name === "--snapshot") snapshot = next();\n  else if (name === "--push") push = true;\n}' });
  const missing = manifestProblems({ "scripts/a.mjs": { none: "パスを取らない" } }, program);
  assert.deepEqual(missing.map((problem) => problem.split(" が ")[0]).toSorted(), ["scripts/a.mjs: 引数の解析が比べている --push", "scripts/a.mjs: 引数の解析が比べている --snapshot"]);
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { none: "パスを取らない", flags: { "--push": "真偽の引数", "--snapshot": "名前" } } }, program), []);
});

test("台帳の行の形が崩れていれば、試験が空振りしないように落とす", () => {
  const problemsOf = (entry, file = "scripts/a.mjs") => manifestProblems({ [file]: entry }, programOf({ [file]: "" }));
  const expectations = [
    [{ none: "理由", inputs: [input()] }, /どれか1つだけ/u],
    [{ none: "" }, /none に理由を書く/u],
    [{ exempt: 1 }, /exempt に理由を書く/u],
    [{ exempt: "理由", flags: { "--a": "x" } }, /flags は inputs か none と一緒に/u],
    [{ none: "理由", flags: {} }, /flags は inputs か none と一緒に/u],
    [{ none: "理由", flags: { a: "x" } }, /--name の形にする/u],
    [{ none: "理由", extra: 1 }, /知らない項目 extra/u],
    [{ inputs: [] }, /inputs は空でない配列/u],
    [{ inputs: [input({ argv: ["spec.json"] })] }, /ちょうど1か所に \{input\} を入れる/u],
    [{ inputs: [input({ argv: ["{input}", "{input}"] })] }, /ちょうど1か所に \{input\} を入れる/u],
    [{ inputs: [input({ argv: "{input}" })] }, /argv は CLI に渡す引数の配列/u],
    [{ inputs: [input({ argument: "" })] }, /argument に引数の名前/u],
    [{ inputs: [input({ label: "" })] }, /label に CLI が/u],
    [{ inputs: [input({ label: { missing: "a" } })] }, /label に CLI が/u],
    [{ inputs: [input({ note: "" })] }, /note は空でない文字列/u],
    [{ inputs: [input({ fixture: { name: "spec.json" } })] }, /file（中身の文字列）か directory/u],
    [{ inputs: [input({ fixture: { name: "a/b", file: "" } })] }, /fixture.name は \/ を含まない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: { "../escape": "" } } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ fixture: { name: "d", directory: {} } })] }, /fixture.directory は空でない/u],
    [{ inputs: [input({ prepare: [] })] }, /prepare は空でない/u],
    [{ inputs: [input({ missing: ["{missing}"] })] }, /知らない項目 missing/u],
    [{ inputs: ["--spec"] }, /argument・label・argv・fixture を持つ表/u],
  ];
  for (const [entry, pattern] of expectations) {
    const problems = problemsOf(entry);
    assert.ok(problems.some((problem) => pattern.test(problem)), `${JSON.stringify(entry)}:\n${problems.join("\n")}`);
  }
  assert.ok(problemsOf({ inputs: [input()] }, "scripts/a.py").some((problem) => problem.includes("Python の CLI は")));
  assert.deepEqual(manifestProblems({ "scripts/a.mjs": { inputs: [input({ label: { missing: "a", unreadable: "b" } })] } }, programOf({ "scripts/a.mjs": "" })), []);
});

test("パスを取ると書いた CLI が共通の読み取りに届かなければ落とす", () => {
  const problems = manifestProblems({ "scripts/a.mjs": { inputs: [input()] } }, programOf({ "scripts/a.mjs": "" }, () => []));
  assert.deepEqual(problems, [`scripts/a.mjs: 入力を ${readerModule} の readInput・requireInput で読んでいない（import をたどって届かない）`]);
});

const manifest = JSON.parse(readFileSync(path.join(repositoryRoot, manifestFile), "utf8"));
const REVIEWED_INPUTS = Object.freeze([
  "scripts/acceptance-plan.mjs --criteria",
  "scripts/bootstrap-owner.mjs --config",
  "scripts/bootstrap-owner.mjs --persist-to",
  "scripts/core6-eval/cli.mjs dataset.json",
  "scripts/core6-eval/cli.mjs review.json",
  "scripts/handoff-brief.mjs 依頼の JSON",
  "scripts/mistakes-check.mjs harness の設定",
  "scripts/mistakes-check.mjs 指摘の台帳",
  "scripts/ops-kpi.mjs --config",
  "scripts/ops-kpi.mjs --persist-to",
  "scripts/recovery-drill.mjs --snapshot",
  "scripts/recovery-reapply.mjs --before",
  "scripts/recovery-reapply.mjs --restored",
  "scripts/recovery-reapply.mjs --snapshot",
  "scripts/requirements-checksums.mjs リポジトリの root",
  "scripts/requirements-checksums.mjs 版のディレクトリ",
  "scripts/verify-app.mjs --evidence",
  "scripts/verify-app.mjs --evidence",
  "scripts/verify-app.mjs --verify-log",
  "scripts/verify-app.mjs <scenario>",
]);
const REVIEWED_EXEMPT = Object.freeze(["scripts/check_pstack.py", "scripts/harness-check.mjs", "scripts/import_pstack.py"]);

test("試験を持つ入力と対象外の CLI は、レビューした一覧と一致する（inputs を none に書き換えて試験を消すと落ちる）", () => {
  const inputs = Object.entries(manifest).flatMap(([file, entry]) => (entry.inputs ?? []).map((item) => `${file} ${item.argument}`)).toSorted();
  assert.deepEqual(inputs, [...REVIEWED_INPUTS].toSorted());
  assert.deepEqual(Object.keys(manifest).filter((file) => Object.hasOwn(manifest[file], "exempt")).toSorted(), REVIEWED_EXEMPT);
});

test("このリポジトリの scripts/ は台帳どおりで、読み取りの失敗を空の値に置き換える箇所がない", () => {
  const result = check();
  assert.deepEqual(result.problems, []);
  assert.ok(result.clis.length > 0);
  assert.match(summary(result), new RegExp(`^silent-none-fallback: CLI \\d+ 本（入力 ${REVIEWED_INPUTS.length} 個・試験 ${REVIEWED_INPUTS.length * 2} 件を持つ`, "u"));
});

test("引数を渡すと、黙って無視せず使い方の誤りで止まる（pnpm check:harness --prune の引数はこの検査に渡る）", () => {
  const errors = [];
  assert.equal(run({ argv: ["--prune"], log: () => {}, error: (line) => errors.push(line) }), USAGE_EXIT);
  assert.match(errors.join("\n"), /引数を取らない: --prune。harness-check の --prune などは `node scripts\/harness-check\.mjs --prune` で直接実行する/u);
});

test("pnpm check:harness は harness-check のあとにこの検査を走らせる（CI の Check agent guardrails と pre-push が通る道）", () => {
  const { scripts } = JSON.parse(readFileSync(path.join(repositoryRoot, "package.json"), "utf8"));
  assert.ok(scripts["check:harness"].split(" && ").includes("node scripts/silent-none-fallback.mjs"), scripts["check:harness"]);
});
