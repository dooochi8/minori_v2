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

const IMPORT = 'import { optionalInput, readInput, requireInput } from "./cli-input.mjs";\n';
const findings = (body, { file = "scripts/a.mjs", imports = IMPORT } = {}) => unshapedJsonReads(file, imports + body, readerModule).map(({ line, how }) => [line - imports.split("\n").length + 1, how]);
const readWith = (parse) => `requireInput("x", file, { kind: "json", parse: ${parse} });`;

describe("形を確かめない JSON の読み取りを落とす", () => {
  const absent = {
    "requireInput に parse がない": 'requireInput("x", file, { kind: "json" });',
    "readInput に parse がない": 'readInput(file, { kind: "json" });',
    "optionalInput に parse がない": 'optionalInput("x", file, { kind: "json", maxBytes: 9 });',
    "既定の引数の中の呼び出し": 'export function run({ read = (file) => requireInput("x", file, { kind: "json" }) } = {}) {}',
    "読み取りを変数に入れ直した呼び出し": 'const read = requireInput; read("x", file, { kind: "json" });',
    "引用符つきのキーとテンプレートの kind": 'requireInput("x", file, { "kind": `json` });',
    "const に置いた表": 'const OPTIONS = Object.freeze({ kind: "json" }); requireInput("x", file, OPTIONS);',
    "const に置いた kind": 'const KIND = "json"; requireInput("x", file, { kind: KIND });',
    "parse が undefined": readWith("undefined"),
    "parse が null": readWith("null"),
    "parse が void 0": readWith("void 0"),
    "後ろの parse: undefined が前の parse を消す": 'requireInput("x", file, { kind: "json", parse: check, parse: undefined });',
    "&& の左が null": readWith("null && ((value) => checked(value))"),
    "?? の両側が undefined と null": readWith("undefined ?? null"),
    "条件の片側が undefined": readWith("strict ? (value) => checked(value) : undefined"),
  };
  for (const [name, body] of Object.entries(absent)) test(name, () => assert.deepEqual(findings(body), [[1, "absent"]]));

  const unchecked = {
    "素通しの parse": readWith("(value) => value"),
    "一部を返すだけの parse": readWith("({ rows }) => rows ?? []"),
    "メソッドで書いた素通しの parse": 'requireInput("x", file, { kind: "json", parse(value) { return value; } });',
    "素通しの関数の宣言": 'function parse(value) { return value; } requireInput("x", file, { kind: "json", parse });',
    "素通しの const の関数": `const asIs = (value) => value; ${readWith("asIs")}`,
    "素通しの let の関数": `let asIs = (value) => value; ${readWith("asIs")}`,
    "素通しを既定にした引数": 'const read = (file, parse = (value) => value) => requireInput("x", file, { kind: "json", parse });',
    "素通しを既定にした分割代入の引数": 'const read = (file, { parse = (value) => value }) => requireInput("x", file, { kind: "json", parse });',
    "?? で補った素通し": 'const read = (file, parse) => requireInput("x", file, { kind: "json", parse: parse ?? ((value) => value) });',
    "|| で補った素通し": 'const read = (file, parse) => requireInput("x", file, { kind: "json", parse: parse || ((value) => value) });',
    "既定の null を補った素通し": readWith("null ?? ((value) => value)"),
    "条件の片側が素通し": readWith("strict ? (value) => value : (value) => checked(value)"),
    "const の表が持つ素通し": `const SHAPES = Object.freeze({ any: (value) => value }); ${readWith("SHAPES.any")}`,
    "const の表が持つ素通しを添字で渡す": `const SHAPES = { any: (value) => value }; ${readWith('SHAPES["any"]')}`,
    "組み込みの関数": readWith("structuredClone"),
    "組み込みの表が持つ関数": readWith("Object.freeze"),
    "async の関数は、投げても呼び出し元で失敗にならない": readWith('async (value) => { if (!value.a) throw new Error("表にする"); return value; }'),
    "generator の関数は、呼んでも本体が動かない": 'function* parse(value) { throw new Error("表にする"); } requireInput("x", file, { kind: "json", parse });',
    "互いを指して値が決まらない const": `const a = b; const b = a; ${readWith("a")}`,
    "自分を既定値にした引数": 'const read = (file, parse = parse) => requireInput("x", file, { kind: "json", parse });',
  };
  for (const [name, body] of Object.entries(unchecked)) test(name, () => assert.deepEqual(findings(body), [[1, "unchecked"]]));

  test("表のある行を示し、別名・namespace・動的な import・再 export・別の階層からの import も見る", () => {
    assert.deepEqual(findings('requireInput(\n  "x",\n  file,\n  { kind: "json" },\n);\nreadInput(file, { kind: "json" });'), [[4, "absent"], [6, "absent"]]);
    for (const imports of ['import { requireInput as read } from "./cli-input.mjs";\n', 'import * as input from "./cli-input.mjs";\n', 'const input = await import("./cli-input.mjs");\n', 'export { readInput } from "./cli-input.mjs";\n']) {
      assert.deepEqual(findings('const OPTIONS = { kind: "json" };', { imports }), [[1, "absent"]], imports);
    }
    assert.deepEqual(findings('readInput(file, { kind: "json" });', { file: "scripts/deep/down/a.mjs", imports: 'import { readInput } from "../../cli-input.mjs";\n' }), [[1, "absent"]]);
  });
});

describe("形を確かめる読み取りと、JSON でない読み取りは通す", () => {
  const accepted = {
    "throw する parse": readWith('(value) => { if (!Array.isArray(value)) throw new Error("配列にする"); return value; }'),
    "呼び出しなしで throw する parse": readWith("(value) => { if (value === null) throw reason; return value; }"),
    "確かめる関数を呼ぶ parse": readWith("(packet) => applyScores(input, packet)"),
    "宣言が後ろにある parse": 'requireInput("x", file, { kind: "json", parse });\nfunction parse(value) { return checked(value); }',
    "import した parse": `import { parseRows } from "./rows.mjs";\n${readWith("parseRows")}`,
    "import した表の parse": `import { schema } from "./rows.mjs";\n${readWith("schema.parse")}`,
    "parse を作る呼び出し": readWith('recordOf("表")'),
    "const の表が持つ確かめる parse": `const SHAPES = { row: (value) => checked(value) };\n${readWith("SHAPES.row")}`,
    "条件の両側が確かめる": `const { given } = options;\nconst row = given ?? ((value) => checked(value));\n${readWith("strict ? row : row")}`,
    "既定の null を ?? で補った確かめる parse": 'const read = (file, parse = null) => requireInput("x", file, { kind: "json", parse: parse ?? ((value) => checked(value)) });',
    "既定の undefined を || で補った確かめる parse": 'const read = (file, { parse = undefined }) => requireInput("x", file, { kind: "json", parse: parse || ((value) => checked(value)) });',
    "呼び出し元から受ける parse": 'const readJson = (label, file, parse) => requireInput(label, file, { kind: "json", parse });',
    "後ろに広げる表": 'const read = (file, rest) => requireInput("x", file, { ...rest, kind: "json", parse: (value) => checked(value) });',
    "options なし": 'requireInput("x", file);\nreadInput(file, { maxBytes: 9 });',
    "json 以外の kind": 'requireInput("x", file, { kind: "text", parse: (value) => value });\nreadInput(file, { kind: "directory" });',
    "決まらない kind": 'const read = (file, kind) => readInput(file, { kind });',
  };
  for (const [name, body] of Object.entries(accepted)) test(name, () => assert.deepEqual(findings(body), []));

  test("scripts/cli-input.mjs を import しないファイルの同じ形の表", () => {
    for (const imports of ["", 'import { readInput } from "./other/cli-input.mjs";\n', 'import { readInput } from "cli-input.mjs";\n']) {
      assert.deepEqual(findings('readInput(file, { kind: "json" });', { imports }), [], imports);
    }
  });
});

test("check は CLI でない scripts のファイルも見て、種類ごとの理由と行を示し、対象外の CLI は見ない", async (t) => {
  const root = await mkdtemp(path.join(tmpdir(), "json-shape-rules-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(path.join(root, "scripts/deep"), { recursive: true });
  const bad = 'import { requireInput } from "../cli-input.mjs";\nexport const read = (file) => requireInput("x", file, { kind: "json" });\nexport const asIs = (file) => requireInput("x", file, { kind: "json", parse: (value) => value });\n';
  await writeFile(path.join(root, "scripts/deep/helper.mjs"), bad);
  await writeFile(path.join(root, "scripts/exempt.mjs"), `#!/usr/bin/env node\n${bad.replace("../cli-input", "./cli-input")}`);
  await writeFile(path.join(root, manifestFile), '{ "scripts/exempt.mjs": { "exempt": "別のリポジトリの正本" } }');
  execFileSync("git", ["init", "--quiet"], { cwd: root });
  const { problems } = check(root);
  assert.equal(problems.length, 2, problems.join("\n"));
  assert.match(problems[0], /^scripts\/deep\/helper\.mjs:2 \{ kind: "json" \} に parse がない。.*違えば理由を投げる関数を、同じ表の parse に書く$/u);
  assert.match(problems[1], /^scripts\/deep\/helper\.mjs:3 \{ kind: "json" \} の parse が何も確かめずに値を返している。.*違えば理由を投げる関数を、同じ表の parse に書く$/u);
});

test("recordOf は表だけを返し、それ以外は決めた形を理由にして投げる", () => {
  const value = { a: 1 };
  assert.equal(recordOf("「a: 数」の表")(value), value);
  for (const wrong of [null, [], "x", 1, true]) assert.throws(() => recordOf("「a: 数」の表")(wrong), { message: "「a: 数」の表にする" });
});
