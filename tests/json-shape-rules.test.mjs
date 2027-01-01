import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { describe } from "node:test";

import { manifestFile, readerModule } from "../scripts/cli-inputs-manifest.mjs";
import { unshapedJsonReads } from "../scripts/json-shape-rules.mjs";
import { recordOf } from "../scripts/json-shape.mjs";
import { check } from "../scripts/silent-none-fallback.mjs";

const IMPORTS = 'import { optionalInput, readInput, requireInput } from "./cli-input.mjs";\n';
const findings = (body, { file = "scripts/a.mjs", imports = IMPORTS } = {}) => unshapedJsonReads(file, imports + body, readerModule).map(({ line, how }) => [line - imports.split("\n").length + 1, how]);

describe("形を確かめない JSON の読み取りを落とす", () => {
  const rejected = {
    "requireInput に parse がない": ['requireInput("x", file, { kind: "json" });', [[1, "absent"]]],
    "readInput に parse がない": ['readInput(file, { kind: "json" });', [[1, "absent"]]],
    "optionalInput に parse がない": ['optionalInput("x", file, { kind: "json", maxBytes: 9 });', [[1, "absent"]]],
    "既定の引数の中の呼び出し": ['export function run({ read = (file) => requireInput("x", file, { kind: "json" }) } = {}) {}', [[1, "absent"]]],
    "引用符つきのキーとテンプレートの kind": ['requireInput("x", file, { "kind": `json` });', [[1, "absent"]]],
    "parse が undefined": ['requireInput("x", file, { kind: "json", parse: undefined });', [[1, "absent"]]],
    "parse が null": ['requireInput("x", file, { kind: "json", parse: null });', [[1, "absent"]]],
    "parse が void 0": ['requireInput("x", file, { kind: "json", parse: void 0 });', [[1, "absent"]]],
    "const の表に parse がない": ['const OPTIONS = { kind: "json" };\nrequireInput("x", file, OPTIONS);', [[2, "absent"]]],
    "Object.freeze した const の表に parse がない": ['const OPTIONS = Object.freeze({ kind: "json" });\nrequireInput("x", file, OPTIONS);', [[2, "absent"]]],
    "const の表を広げても parse がない": ['const BASE = { kind: "json" };\nrequireInput("x", file, { ...BASE, maxBytes: 9 });', [[2, "absent"]]],
    "後ろの parse: undefined が前の parse を消す": ['const BASE = { kind: "json", parse: check };\nrequireInput("x", file, { ...BASE, parse: undefined });', [[2, "absent"]]],
    "kind が const の文字列": ['const KIND = "json";\nrequireInput("x", file, { kind: KIND });', [[2, "absent"]]],
    "素通しの parse": ['requireInput("x", file, { kind: "json", parse: (value) => value });', [[1, "unchecked"]]],
    "一部を返すだけの parse": ['requireInput("x", file, { kind: "json", parse: ({ rows }) => rows ?? [] });', [[1, "unchecked"]]],
    "メソッドで書いた素通しの parse": ['requireInput("x", file, { kind: "json", parse(value) { return value; } });', [[1, "unchecked"]]],
    "素通しの関数の宣言": ['function parse(value) { return value; }\nrequireInput("x", file, { kind: "json", parse });', [[2, "unchecked"]]],
    "素通しの const の関数": ['const asIs = (value) => value;\nrequireInput("x", file, { kind: "json", parse: asIs });', [[2, "unchecked"]]],
    "素通しを既定にした引数": ['const read = (file, parse = (value) => value) => requireInput("x", file, { kind: "json", parse });', [[1, "unchecked"]]],
    "素通しを既定にした分割代入の引数": ['const read = (file, { parse = (value) => value }) => requireInput("x", file, { kind: "json", parse });', [[1, "unchecked"]]],
    "組み込みの関数": ['requireInput("x", file, { kind: "json", parse: structuredClone });', [[1, "unchecked"]]],
    "options が引数": ['const read = (file, options) => requireInput("x", file, options);', [[1, "untraceable"]]],
    "options が import した表": ['import { OPTIONS } from "./options.mjs";\nrequireInput("x", file, OPTIONS);', [[2, "untraceable"]]],
    "options が let": ['let options = { kind: "json", parse: check };\nrequireInput("x", file, options);', [[2, "untraceable"]]],
    "追えない表を広げる": ['const read = (file, rest) => requireInput("x", file, { kind: "text", ...rest });', [[1, "untraceable"]]],
    "計算したキー": ['requireInput("x", file, { [key]: "json" });', [[1, "untraceable"]]],
    "kind が引数": ['const read = (file, kind) => requireInput("x", file, { kind });', [[1, "untraceable"]]],
    "引数を広げて渡す": ['requireInput(...args);', [[1, "untraceable"]]],
  };
  for (const [name, [body, expected]] of Object.entries(rejected)) {
    test(name, () => assert.deepEqual(findings(body), expected));
  }

  test("別名・namespace・分割代入で受けた読み取りと、別の階層からの import", () => {
    assert.deepEqual(findings('read("x", file, { kind: "json" });', { imports: 'import { requireInput as read } from "./cli-input.mjs";\n' }), [[1, "absent"]]);
    assert.deepEqual(findings('input.requireInput("x", file, { kind: "json" });\ninput["readInput"](file, { kind: "json" });', { imports: 'import * as input from "./cli-input.mjs";\n' }), [[1, "absent"], [2, "absent"]]);
    assert.deepEqual(findings('const { readInput: read } = input;\nread(file, { kind: "json" });', { imports: 'import * as input from "./cli-input.mjs";\n' }), [[2, "absent"]]);
    assert.deepEqual(findings('readInput(file, { kind: "json" });', { file: "scripts/deep/down/a.mjs", imports: 'import { readInput } from "../../cli-input.mjs";\n' }), [[1, "absent"]]);
  });
});

describe("形を確かめる読み取りと、JSON でない読み取りは通す", () => {
  const accepted = {
    "throw する parse": 'requireInput("x", file, { kind: "json", parse: (value) => { if (!Array.isArray(value)) throw new Error("配列にする"); return value; } });',
    "確かめる関数を呼ぶ parse": 'requireInput("x", file, { kind: "json", parse: (packet) => applyScores(input, packet) });',
    "宣言が後ろにある parse": 'requireInput("x", file, { kind: "json", parse });\nfunction parse(value) { return checked(value); }',
    "import した parse": 'import { parseRows } from "./rows.mjs";\nrequireInput("x", file, { kind: "json", parse: parseRows });',
    "parse を作る呼び出し": 'requireInput("x", file, { kind: "json", parse: recordOf("表") });',
    "表が持つ parse": 'requireInput("x", file, { kind: "json", parse: schema.parse });',
    "Object.freeze した const の表": 'const OPTIONS = Object.freeze({ kind: "json", parse: parseRow });\nconst parseRow = (value) => checked(value);\nrequireInput("x", file, OPTIONS);',
    "広げた表の parse": 'const BASE = { kind: "json", parse: (value) => checked(value) };\nrequireInput("x", file, { ...BASE, maxBytes: 9 });',
    "呼び出し元から受ける parse": 'const readJson = (label, file, parse) => requireInput(label, file, { kind: "json", parse });',
    "kind が分からなくても parse がある": 'const read = (file, kind) => requireInput("x", file, { kind, parse: (value) => checked(value) });',
    "options なし": 'requireInput("x", file);\nreadInput(file);',
    "kind なし": 'requireInput("x", file, { maxBytes: 9 });',
    "json 以外の kind": 'requireInput("x", file, { kind: "text" });\nreadInput(file, { kind: "directory" });\nrequireInput("x", file, { kind: "text", parse: (value) => value });',
  };
  for (const [name, body] of Object.entries(accepted)) {
    test(name, () => assert.deepEqual(findings(body), []));
  }

  test("同じ名前でも scripts/cli-input.mjs から来ていない関数", () => {
    for (const imports of ["", 'import { readInput } from "./other/cli-input.mjs";\n', 'import { readInput } from "cli-input.mjs";\n']) {
      assert.deepEqual(findings('readInput(file, { kind: "json" });', { imports }), [], imports);
    }
  });
});

test("check は CLI でない scripts のファイルも見て、種類ごとの直し方と行を示し、対象外の CLI は見ない", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "json-shape-rules-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "scripts/deep"), { recursive: true });
  const bad = 'import { requireInput } from "../cli-input.mjs";\nexport const read = (file) => requireInput("x", file, { kind: "json" });\nexport const asIs = (file) => requireInput("x", file, { kind: "json", parse: (value) => value });\nexport const any = (file, options) => requireInput("x", file, options);\n';
  await writeFile(path.join(root, "scripts/deep/helper.mjs"), bad);
  await writeFile(path.join(root, "scripts/exempt.mjs"), `#!/usr/bin/env node\n${bad.replace("../cli-input", "./cli-input")}`);
  await writeFile(path.join(root, manifestFile), '{ "scripts/exempt.mjs": { "exempt": "別のリポジトリの正本" } }');
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const { problems } = check(root);
  assert.equal(problems.length, 3, problems.join("\n"));
  for (const [index, pattern] of [/^scripts\/deep\/helper\.mjs:2 requireInput が JSON を parse なしで読んでいる/u, /^scripts\/deep\/helper\.mjs:3 requireInput の parse が何も確かめずに/u, /^scripts\/deep\/helper\.mjs:4 requireInput に渡す kind・parse をこの呼び出しから読み取れない/u].entries()) {
    assert.match(problems[index], pattern);
    assert.match(problems[index], /形を確かめて、違えば理由を投げる関数を parse に渡す$/u);
  }
});

test("recordOf は表だけを返し、それ以外は決めた形を理由にして投げる", () => {
  const value = { a: 1 };
  assert.equal(recordOf("「a: 数」の表")(value), value);
  for (const wrong of [null, [], "x", 1, true]) assert.throws(() => recordOf("「a: 数」の表")(wrong), { message: "「a: 数」の表にする" });
});
