import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { baselinePath, check, duplicateGroups, helperUnits, REACHABLE_ZONES, run } from "../scripts/duplicate-helpers.mjs";
import { loadWorkspacePackages } from "../scripts/workspace-boundaries.mjs";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const CONTRACTS = "packages/contracts/src/shared.ts";
const API = "apps/api/src/feature.ts";
const CLIENT = "apps/client/app/feature.ts";
const SCRIPT = "scripts/tool.mjs";
const OTHER_SCRIPT = "scripts/other.mjs";

function groupsOf(files) {
  return duplicateGroups(Object.entries(files).flatMap(([file, text]) => helperUnits(file, text)))
    .map((group) => group.map((member) => member.id).toSorted());
}

function assertFound(files, ids) {
  assert.deepEqual(groupsOf(files), [ids.toSorted()]);
}

function assertClean(files) {
  assert.deepEqual(groupsOf(files), []);
}

async function withRepository({ files, groups = [], base = {} }, body) {
  const root = await mkdtemp(path.join(os.tmpdir(), "duplicate-helpers-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    const write = async (file, text) => {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    };
    const git = (...argv) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", ...argv], { cwd: root });
    for (const [file, text] of Object.entries(base)) await write(file, text);
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "base");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    for (const file of Object.keys(base)) await rm(path.join(root, file));
    for (const [file, text] of Object.entries(files)) await write(file, text);
    await write(baselinePath, `${JSON.stringify({ groups }, null, 2)}\n`);
    const output = [];
    const io = { root, log: (line) => output.push(line), error: (line) => output.push(line) };
    return await body({ root, write, output, run: (...argv) => run(argv, io), readBaseline: async () => JSON.parse(await readFile(path.join(root, baselinePath), "utf8")) });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

const PLAIN_OBJECT_GUARD = "export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {\n  return typeof value === \"object\" && value !== null && !Array.isArray(value);\n}\n";

const PLAIN_JS_GUARD = "export function isEntry(value) {\n  return typeof value === \"object\" && value !== null && !Array.isArray(value);\n}\n";

test("リポジトリの補助関数の重複は duplicate-helpers-baseline.json の一覧と一致し、増えていない", () => {
  const result = check();
  assert.ok(result.units.some((unit) => unit.id === "packages/contracts/src/record.ts#isRecord"), "contracts の isRecord を読めていない");
  assert.ok(result.units.some((unit) => unit.id === "scripts/typescript-ast.mjs#walk"), "scripts の walk を読めていない");
  assert.ok(result.units.some((unit) => unit.file.startsWith("tests/helpers/")), "tests/helpers を読めていない");
  assert.deepEqual(result.problems, []);
});

test("#407：名前・引数名・型注釈だけが違う判定の関数を見つける", () => {
  assertFound({
    [CONTRACTS]: PLAIN_OBJECT_GUARD,
    "packages/features/src/store.ts": "const isPlain = (candidate: unknown): candidate is Record<string, unknown> => typeof candidate === \"object\" && candidate !== null && !Array.isArray(candidate);\n",
  }, [`${CONTRACTS}#isPlainObject`, "packages/features/src/store.ts#isPlain"]);
});

test("#385・#454：自分を呼び直す関数の名前だけを変えた写しを見つける", () => {
  assertFound({
    [SCRIPT]: "import ts from \"typescript\";\nexport function walk(node, visit) {\n  visit(node);\n  ts.forEachChild(node, (child) => walk(child, visit));\n}\n",
    [OTHER_SCRIPT]: "import ts from \"typescript\";\nfunction visitAll(root, each) {\n  each(root);\n  ts.forEachChild(root, (next) => visitAll(next, each));\n}\n",
  }, [`${SCRIPT}#walk`, `${OTHER_SCRIPT}#visitAll`]);
});

test("#426：SQL の値を文字列にする関数の写しを見つける", () => {
  const literal = (name) => `function ${name}(value) {\n  if (value === null) return "NULL";\n  if (typeof value === "number" && Number.isSafeInteger(value)) return String(value);\n  if (typeof value === "string") return \`'\${value.replaceAll("'", "''")}'\`;\n  throw new TypeError(\`unsupported SQL value: \${typeof value}\`);\n}\n`;
  assertFound({ [SCRIPT]: literal("literal"), [OTHER_SCRIPT]: literal("sqlText") }, [`${SCRIPT}#literal`, `${OTHER_SCRIPT}#sqlText`]);
});

test("#439：同じ存在確認の関数の写しを見つける", () => {
  const exists = "async function exists(database: D1Database, sql: string, value: string): Promise<boolean> {\n  return await database.prepare(sql).bind(value).first() !== null;\n}\n";
  assertFound({ "apps/api/src/a.ts": exists, "apps/api/src/b.ts": exists.replaceAll("database", "db") }, ["apps/api/src/a.ts#exists", "apps/api/src/b.ts#exists"]);
});

test("#430：参照する定数だけが違う大きい関数の写しを見つける", () => {
  const rejection = (limits) => `import { isPublicApiError } from "@minori/contracts";\nimport { ${limits} } from "./limits";\nasync function rejectionCode(response: Response): Promise<string | null> {\n  const body: unknown = await readBoundedJson(response, ${limits}).catch(() => null);\n  return isPublicApiError(body) ? body.code : null;\n}\n`;
  assertFound({ "apps/client/app/a.ts": rejection("DELETION_LIMITS"), "apps/client/app/b.ts": rejection("CONSENT_LIMITS") }, ["apps/client/app/a.ts#rejectionCode", "apps/client/app/b.ts#rejectionCode"]);
});

test("HIRANO-629：モジュールの定数の同じ計算と、同じ書式の正規表現の写しを見つける", () => {
  const sql = (name) => `const ${name} = TEXT_FEATURE_IDS.map((id) => \`'\${id}'\`).join(", ");\n`;
  assertFound({ "apps/api/src/a.ts": sql("TEXT_FEATURE_SQL"), "apps/api/src/b.ts": sql("FEATURE_LIST") }, ["apps/api/src/a.ts#TEXT_FEATURE_SQL", "apps/api/src/b.ts#FEATURE_LIST"]);
  const pattern = (name) => `const ${name} = /^[A-Za-z0-9-]{1,64}$/u;\n`;
  assertFound({ [API]: pattern("CONSENT_ID_PATTERN"), [CONTRACTS]: pattern("CONSENT_ID") }, [`${API}#CONSENT_ID_PATTERN`, `${CONTRACTS}#CONSENT_ID`]);
});

test("同じ判定の別の書き方（矢印と宣言、括弧、as、satisfies、省略記法、テンプレート）でも同じ関数とみなす", () => {
  const base = "export function toHeaders(key) {\n  return { \"content-type\": \"application/json\", \"idempotency-key\": key, key };\n}\n";
  for (const variant of [
    "const build = (id) => ({ \"content-type\": \"application/json\", \"idempotency-key\": id, key: id });\n",
    "const build = function (id) { return ({ \"content-type\": \"application/json\", \"idempotency-key\": id, key: id }); };\n",
    "const build = ((id) => { return { \"content-type\": `application/json`, \"idempotency-key\": id, key: id }; });\n",
  ]) assertFound({ [SCRIPT]: base, [OTHER_SCRIPT]: variant }, [`${SCRIPT}#toHeaders`, `${OTHER_SCRIPT}#build`]);
  assertFound({
    [API]: base,
    [CLIENT]: "const build = (id: string) => ({ \"content-type\": \"application/json\" as const, \"idempotency-key\": id!, key: id } satisfies Record<string, string>);\n",
  }, [`${API}#toHeaders`, `${CLIENT}#build`]);
});

test("export された1式の補助関数と同じ式を、ほかの関数の中に書き直すと見つける", () => {
  const inlined = "export function parse(body: unknown): string[] {\n  if (!(typeof body === \"object\" && body !== null && !Array.isArray(body))) return [];\n  return Object.keys(body);\n}\n";
  assertFound({ [CONTRACTS]: PLAIN_OBJECT_GUARD, [CLIENT]: inlined }, [`${CONTRACTS}#isPlainObject`, `${CLIENT}#parse（式）`]);
});

test("ほかの条件とつないだ式、括弧の位置を変えた式、否定して早く抜ける式でも、同じ判定の書き直しを見つける", () => {
  for (const condition of [
    "ready && typeof body === \"object\" && body !== null && !Array.isArray(body) && \"id\" in body",
    "typeof body === \"object\" && (body !== null && !Array.isArray(body))",
    "typeof body !== \"object\" || body === null || Array.isArray(body)",
    "typeof body !== \"object\" || body === null || Array.isArray(body) || !(\"id\" in body)",
    "!(typeof body === \"object\" && body !== null && !Array.isArray(body))",
  ]) assertFound({ [CONTRACTS]: PLAIN_OBJECT_GUARD, [CLIENT]: `export function read(body: unknown, ready: boolean) {\n  if (${condition}) return null;\n  return body;\n}\n` }, [`${CONTRACTS}#isPlainObject`, `${CLIENT}#read（式）`]);
  for (const condition of [
    "typeof body === \"object\" && body !== null",
    "typeof body === \"object\" && body !== null && Array.isArray(body)",
    "typeof body === \"object\" || body !== null || !Array.isArray(body)",
    "typeof body !== \"object\" && body === null && Array.isArray(body)",
    "typeof body === \"object\" && ready !== null && !Array.isArray(body)",
  ]) assertClean({ [CONTRACTS]: PLAIN_OBJECT_GUARD, [CLIENT]: `export function read(body: unknown, ready: boolean) {\n  if (${condition}) return null;\n  return body;\n}\n` });
});

test("式の書き直しは、書いた場所から import できる補助関数があるときだけ見つける", () => {
  const helper = "export function toHex(bytes) {\n  return [...bytes].map((byte) => byte.toString(16).padStart(2, \"0\")).join(\"\");\n}\n";
  const user = "function digest(value) {\n  const text = [...value].map((item) => item.toString(16).padStart(2, \"0\")).join(\"\");\n  return text.slice(0, 8);\n}\n";
  assertFound({ "apps/api/src/hex.ts": helper, "apps/api/src/digest.ts": user }, ["apps/api/src/digest.ts#digest（式）", "apps/api/src/hex.ts#toHex"]);
  assertClean({ "apps/api/src/hex.ts": helper, [CLIENT]: user });
  assertClean({ "apps/api/src/hex.ts": helper.replace("export ", ""), "apps/api/src/digest.ts": user });
});

test("試験の中の計算は、期待値を実装から独立に求めるため、アプリの補助関数とは比べない", () => {
  assertClean({ [API]: PLAIN_JS_GUARD, "apps/api/tests/digest.test.mjs": "function read(body) {\n  if (typeof body !== \"object\" || body === null || Array.isArray(body)) return null;\n  return body;\n}\n" });
  const hash = "export async function digest(value) {\n  const bytes = await crypto.subtle.digest(\"SHA-256\", new TextEncoder().encode(value));\n  return Buffer.from(bytes).toString(\"hex\");\n}\n";
  assertClean({ [API]: hash, "apps/api/tests/digest.test.mjs": hash });
  assertFound({ "apps/api/tests/helpers/a.mjs": hash, "apps/api/tests/digest.test.mjs": hash }, ["apps/api/tests/helpers/a.mjs#digest", "apps/api/tests/digest.test.mjs#digest"]);
  assertFound({ [SCRIPT]: hash, "tests/helpers/a.mjs": hash }, [`${SCRIPT}#digest`, "tests/helpers/a.mjs#digest"]);
});

test("引数に渡す値が識別子でなく式でも、同じ判定の書き直しを見つける", () => {
  assertFound({
    [CONTRACTS]: "export function isOneOf(values, value) {\n  return typeof value === \"string\" && values.includes(value);\n}\n",
    [API]: "export function accepts(entry) {\n  return entry.open === true && (typeof entry.kind === \"string\" && [\"a\", \"b\"].includes(entry.kind));\n}\n",
  }, [`${CONTRACTS}#isOneOf`, `${API}#accepts（式）`]);
  assertClean({
    [CONTRACTS]: "export function isOneOf(values, value) {\n  return typeof value === \"string\" && values.includes(value);\n}\n",
    [API]: "export function accepts(entry) {\n  return typeof entry.kind === \"string\" && [\"a\", \"b\"].includes(entry.name);\n}\n",
  });
});

test("import できる範囲の表は、各 package.json の workspace 依存と一致する", async () => {
  const packages = await loadWorkspacePackages(repositoryRoot);
  const directories = new Map(packages.map(({ directory, manifest }) => [manifest.name, path.relative(repositoryRoot, directory)]));
  const declared = Object.fromEntries(packages.map(({ directory, manifest }) => [
    path.relative(repositoryRoot, directory),
    Object.keys({ ...manifest.dependencies, ...manifest.devDependencies }).filter((name) => directories.has(name)).map((name) => directories.get(name)).toSorted(),
  ]));
  assert.deepEqual(Object.fromEntries(Object.entries(REACHABLE_ZONES).map(([zone, reachable]) => [zone, [...reachable].toSorted()])), { ...declared, scripts: [] });
});

test("意味の違う関数は見つけない（演算子・プロパティ名・文字列・数値・引数の順・非同期・否定）", () => {
  const base = "export function pick(left, right) {\n  if (left.size >= 3 && right.kind === \"ready\") return left.name;\n  return right.name;\n}\n";
  for (const [from, to] of [
    [">=", ">"],
    ["left.size", "left.length"],
    ["\"ready\"", "\"done\""],
    [">= 3", ">= 4"],
    ["=== \"ready\"", "!== \"ready\""],
    ["pick(left, right)", "pick(right, left)"],
    ["export function", "export async function"],
    ["export function", "export function*"],
    ["return right.name", "return left.name"],
    [">= 3", ">= \"3\""],
  ]) {
    assert.ok(base.includes(from), from);
    assertClean({ [SCRIPT]: base, [OTHER_SCRIPT]: base.replace(from, to) });
  }
});

test("分割代入で取り出すプロパティ名が違えば、別の関数とみなす", () => {
  const read = (name) => `function read({ ${name} }) {\n  const text = String(${name}).trim();\n  return text === "" ? null : text;\n}\n`;
  assertClean({ [SCRIPT]: read("title"), [OTHER_SCRIPT]: read("summary") });
  assertFound({ [SCRIPT]: read("title"), [OTHER_SCRIPT]: read("title: label").replace("String(title: label)", "String(label)") }, [`${SCRIPT}#read`, `${OTHER_SCRIPT}#read`]);
});

test("小さい関数は、参照する定数や関数が違えば見つけない（列挙ごとの型ガードを重複にしない）", () => {
  const guard = (name, values) => `export function ${name}(value: unknown): value is string {\n  return typeof value === "string" && (${values} as readonly string[]).includes(value);\n}\n`;
  assertClean({ [CONTRACTS]: guard("isMailTone", "MAIL_TONES"), [API]: guard("isNurieAge", "NURIE_AGES") });
  assertFound({ [CONTRACTS]: guard("isMailTone", "MAIL_TONES"), [API]: guard("isTone", "MAIL_TONES") }, [`${CONTRACTS}#isMailTone`, `${API}#isTone`]);
});

test("短い関数、値だけの定数、無名のコールバック、型だけの宣言は見つけない", () => {
  const source = "const DAY_MS = 24 * 60 * 60 * 1000;\nconst EMPTY = { feature: null, status: null, from: null, to: null, page: 1, size: 20, sort: null };\nconst HEX = /^[a-f]+$/u;\nconst close = () => setOpen(false);\ninterface Shape { readonly id: string; readonly name: string; readonly kind: string }\nregister((event) => { event.preventDefault(); if (event.key === \"Enter\") submit(event.target.value); });\n";
  assertClean({ "apps/api/src/other.ts": source, [API]: source });
});

test("新しい重複は、import できる共有の関数を名指しして失敗する", async () => {
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: "function isRow(row: unknown) {\n  return typeof row === \"object\" && row !== null && !Array.isArray(row);\n}\n" } }, ({ output, run: check_ }) => {
    assert.equal(check_(), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")), [
      `✖ ${API}:1 isRow は ${CONTRACTS}:1 の isPlainObject と同じ処理を別に書いている。isPlainObject を import して使う（packages/contracts/src/index.ts から出ていなければ export を足す）。${baselinePath} には足さない。`,
    ]);
  });
});

test("import できる共有の関数がなければ、まとめる置き場所を示して失敗する", async () => {
  const wait = "export function after(run: () => void, ms: number) {\n  const timer = setTimeout(run, ms);\n  return () => clearTimeout(timer);\n}\n";
  await withRepository({ files: { [API]: wait, [CLIENT]: wait } }, ({ output, run: check_ }) => {
    assert.equal(check_(), 1);
    const problems = output.filter((line) => line.startsWith("✖"));
    assert.equal(problems.length, 2);
    for (const problem of problems) assert.match(problem, /1つにまとめて packages\/contracts\/src に置き、export して/u);
  });
});

test("一覧にある重複は通し、3つ目の写しは一覧に載せない限り失敗する", async () => {
  const copy = PLAIN_OBJECT_GUARD.replace("isPlainObject", "isRow");
  const groups = [[`${API}#isRow`, `${CONTRACTS}#isPlainObject`]];
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: copy }, groups }, async ({ output, write, run: check_, readBaseline }) => {
    assert.equal(check_(), 0);
    await write("apps/api/src/third.ts", copy);
    assert.equal(check_(), 1);
    assert.match(output.filter((line) => line.startsWith("✖")).join("\n"), /^✖ apps\/api\/src\/third\.ts:1 isRow は packages\/contracts\/src\/shared\.ts:1 の isPlainObject と同じ処理/u);
    assert.equal(check_("--sync"), 1);
    assert.deepEqual((await readBaseline()).groups, groups);
  });
});

test("写しを1つ消して、別のファイルに別の名前の写しを足しても通さない", async () => {
  const copy = PLAIN_OBJECT_GUARD.replace("isPlainObject", "isEntry");
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/new.ts": copy }, groups: [[`${API}#isRow`, `${CONTRACTS}#isPlainObject`]] }, ({ run: check_ }) => {
    assert.equal(check_("--sync"), 1);
  });
});

test("使える範囲の狭い補助関数を contracts へ移す PR では、新しく置き換えられるようになった前からの式を止めずに知らせる", async () => {
  const inline = "export function read(body: unknown) {\n  if (typeof body !== \"object\" || body === null || Array.isArray(body)) return null;\n  return body;\n}\n";
  const users = { [API]: inline, [CLIENT]: inline.replace("return body", "return Object.keys(body)") };
  await withRepository({
    base: users,
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, ...users },
    groups: [[`${API}#read（式）`, "apps/api/src/record.ts#isPlainObject"]],
  }, ({ run: check_, output }) => {
    assert.equal(check_("--sync"), 0);
    assert.match(output.join("\n"), /apps\/client\/app\/feature\.ts:2 read の中の式 は、新しい共有の補助関数 isPlainObject に置き換えられる/u);
  });
});

test("別の判定の写しも持つ関数があっても、一覧の組を取り違えない", async () => {
  const both = "export function read(body: Body) {\n  if (typeof body !== \"object\" || body === null || Array.isArray(body)) return null;\n  return typeof body.kind === \"string\" && KINDS.includes(body.kind) ? body : null;\n}\n";
  const accepts = "export const accepts = (entry: Entry) => entry.open && typeof entry.kind === \"string\" && KINDS.includes(entry.kind);\n";
  await withRepository({
    base: { [API]: both, [CLIENT]: accepts },
    files: { [CONTRACTS]: `${PLAIN_OBJECT_GUARD}export function isOneOf(values: readonly string[], value: unknown) {\n  return typeof value === "string" && values.includes(value);\n}\n`, [API]: both, [CLIENT]: accepts },
    groups: [[`${API}#read（式）`, `${CONTRACTS}#isPlainObject`]],
  }, ({ run: check_ }) => assert.equal(check_("--sync"), 0));
});

test("初めての共有の補助関数を作る PR は止めず、残った写しを --sync で一覧に載せ、その後の写しは止める", async () => {
  const guard = (name) => `export function ${name}(entry: Entry) {\n  return entry.open && typeof entry.kind === "string" && KINDS.includes(entry.kind);\n}\n`;
  await withRepository({ files: { [CONTRACTS]: "export function isOneOf(values: readonly string[], value: unknown) {\n  return typeof value === \"string\" && values.includes(value);\n}\n", [API]: guard("accepts") }, base: { [API]: guard("accepts") } }, async ({ output, run: check_, readBaseline }) => {
    assert.equal(check_(), 1);
    assert.match(output.join("\n"), /accepts の中の式 は、新しい共有の補助関数 isOneOf に置き換えられる。[^]*現れた: [^]*isOneOf/u);
    assert.equal(check_("--sync"), 0);
    assert.deepEqual((await readBaseline()).groups, [[`${API}#accepts（式）`, `${CONTRACTS}#isOneOf`]]);
  });
});

test("前からある共有の補助関数と同じ式を新しく書くと、一覧にほかの写しがなくても --sync で載せられない", async () => {
  const shared = { [CONTRACTS]: "export function isOneOf(values: readonly string[], value: unknown) {\n  return typeof value === \"string\" && values.includes(value);\n}\n" };
  const accepts = "export function accepts(entry: Entry) {\n  return entry.open && typeof entry.kind === \"string\" && KINDS.includes(entry.kind);\n}\n";
  await withRepository({ base: shared, files: { ...shared, [CLIENT]: accepts } }, ({ output, run: check_ }) => {
    for (const argv of [[], ["--sync"]]) {
      assert.equal(check_(...argv), 1);
      assert.match(output.at(-1), /^✖ apps\/client\/app\/feature\.ts:2 accepts の中の式 は packages\/contracts\/src\/shared\.ts:1 の isOneOf と同じ処理/u);
    }
  });
  await withRepository({ base: shared, files: { "packages/contracts/src/moved.ts": shared[CONTRACTS], [CLIENT]: accepts } }, ({ output, run: check_ }) => {
    assert.equal(check_("--sync"), 1);
    assert.match(output.at(-1), /accepts の中の式 は packages\/contracts\/src\/moved\.ts:1 の isOneOf と同じ処理/u);
  });
  await withRepository({ base: { [CLIENT]: accepts }, files: { ...shared, [CLIENT]: accepts.replace("return entry.open", "if (typeof entry.type === \"string\" && TYPES.includes(entry.type)) return true;\n  return entry.open") } }, ({ output, run: check_ }) => {
    assert.equal(check_("--sync"), 1);
    assert.equal(output.filter((line) => line.startsWith("✖")).length, 1);
  });
  await withRepository({ base: { [CLIENT]: accepts }, files: { ...shared, [CLIENT]: `${accepts}${accepts.replace("accepts", "allows").replace("entry.open", "!entry.open")}` } }, ({ output, run: check_ }) => {
    assert.equal(check_("--sync"), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")).map((line) => line.split(" は ")[0]), ["✖ apps/client/app/feature.ts:5 allows の中の式"]);
  });
  const hidden = { [CONTRACTS]: shared[CONTRACTS].replace("export ", "") };
  await withRepository({ base: { ...hidden, [CLIENT]: accepts }, files: { ...shared, [CLIENT]: accepts } }, ({ output, run: check_ }) => {
    assert.equal(check_("--sync"), 0);
    assert.match(output.join("\n"), /accepts の中の式 は、新しい共有の補助関数 isOneOf に置き換えられる/u);
  });
});

test("一覧にある重複のために共有の補助関数を足す PR は止めない。写しと一緒に足した共有の補助関数では、写しだけを止める", async () => {
  const copy = (name) => PLAIN_OBJECT_GUARD.replace("isPlainObject", name).replace("export ", "");
  await withRepository({
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/a.ts": copy("a"), "apps/client/app/b.ts": copy("b") },
    groups: [["apps/api/src/a.ts#a", "apps/client/app/b.ts#b"]],
  }, async ({ run: check_, output, readBaseline }) => {
    assert.equal(check_("--sync"), 0);
    assert.deepEqual((await readBaseline()).groups, [["apps/api/src/a.ts#a", "apps/client/app/b.ts#b", `${CONTRACTS}#isPlainObject`]]);
    assert.deepEqual(output.filter((line) => line.startsWith("・")), [
      `・apps/api/src/a.ts:1 a は、新しい共有の補助関数 isPlainObject に置き換えられる。`,
      `・apps/client/app/b.ts:1 b は、新しい共有の補助関数 isPlainObject に置き換えられる。`,
    ]);
  });
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/a.ts": copy("a") } }, ({ output, run: check_ }) => {
    assert.equal(check_(), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")).map((line) => line.split(" は ")[0]), ["✖ apps/api/src/a.ts:1 a"]);
  });
});

test("互いに import できる export 済みの写しは、片方を残してもう片方を止める", async () => {
  await withRepository({ files: { "apps/api/src/a.ts": PLAIN_OBJECT_GUARD, "apps/api/src/b.ts": PLAIN_OBJECT_GUARD } }, ({ output, run: check_ }) => {
    assert.equal(check_(), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")).map((line) => line.split("。")[0]), ["✖ apps/api/src/b.ts:1 isPlainObject は apps/api/src/a.ts:1 の isPlainObject と同じ処理を別に書いている"]);
  });
});

test("別々の一覧にある重複が同じ処理になったら、新しい重複として失敗する", async () => {
  const copy = (name) => PLAIN_OBJECT_GUARD.replace("isPlainObject", name);
  await withRepository({
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/a.ts": copy("a"), "apps/api/src/b.ts": copy("b"), "apps/api/src/c.ts": copy("c") },
    groups: [["apps/api/src/a.ts#a", `${CONTRACTS}#isPlainObject`], ["apps/api/src/b.ts#b", "apps/api/src/c.ts#c"]],
  }, async ({ run: check_, output, readBaseline }) => {
    assert.equal(check_("--sync"), 1);
    assert.match(output.join("\n"), /と同じ処理を別に書いている/u);
    assert.equal((await readBaseline()).groups.length, 2);
  });
});

test("重複を直すと --sync を求め、--sync で一覧を縮めると通る", async () => {
  const groups = [[`${API}#isRow`, `${CONTRACTS}#isPlainObject`]];
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: "export const ready = true;\n" }, groups }, async ({ output, run: check_, readBaseline }) => {
    assert.equal(check_(), 1);
    assert.match(output.join("\n"), /node scripts\/duplicate-helpers\.mjs --sync/u);
    assert.equal(check_("--sync"), 0);
    assert.deepEqual((await readBaseline()).groups, []);
    assert.equal(check_(), 0);
  });
});

test("対象外のファイル（ルートの試験・生成物・型宣言・git が無視するもの）は読まない", async () => {
  await withRepository({ files: {
    [CONTRACTS]: PLAIN_OBJECT_GUARD,
    ".gitignore": "dist/\n",
    "tests/some.test.mjs": PLAIN_OBJECT_GUARD.replace(/: unknown\).*\{/u, ") {"),
    "apps/api/src/schema.generated.ts": PLAIN_OBJECT_GUARD,
    "apps/api/src/env.d.ts": PLAIN_OBJECT_GUARD,
    "apps/api/dist/record.ts": PLAIN_OBJECT_GUARD,
  } }, ({ run: check_ }) => assert.equal(check_(), 0));
});

test("対象のファイルや一覧を読めないとき、一覧の形が違うとき、知らない引数は、理由を出して失敗にする", async () => {
  await withRepository({ files: {} }, ({ run: check_ }) => assert.throws(() => check_(), /対象のファイルが1つもない/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD }, groups: [["one"]] }, ({ run: check_ }) => assert.throws(() => check_(), /2つ以上/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD }, groups: "all" }, ({ run: check_ }) => assert.throws(() => check_(), /groups/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD }, groups: [["same", "same"]] }, ({ run: check_ }) => assert.throws(() => check_(), /重なりのない/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD } }, async ({ root, write, run: check_ }) => {
    await write(baselinePath, "<<<<<<< HEAD\n{}\n");
    assert.throws(() => check_(), /duplicate-helpers-baseline\.json を JSON として読めない/u);
    await rm(path.join(root, baselinePath));
    assert.throws(() => check_(), /duplicate-helpers-baseline\.json/u);
    await write(baselinePath, "{\"groups\":[]}\n");
    await write(API, "function read(body: unknown) { if (typeof body === \"object\" && body !== null && !Array.isArray(body)) return body; return null; }\n");
    execFileSync("git", ["update-ref", "-d", "refs/remotes/origin/main"], { cwd: root });
    assert.throws(() => check_(), /origin\/main と比べられなかった。git fetch origin main/u);
    await rm(path.join(root, ".git"), { recursive: true });
    assert.throws(() => check_(), /git ls-files で集められなかった/u);
  });
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD } }, ({ output, run: check_ }) => {
    assert.equal(check_("--sync", "--sync"), 2);
    assert.equal(check_("--adopt"), 2);
    assert.match(output.join("\n"), /使い方/u);
  });
});

test("構文を読めないファイルは、読み飛ばさずに失敗する", () => {
  assert.throws(() => helperUnits(SCRIPT, "export function broken( {\n"), /scripts\/tool\.mjs/u);
});

test("内側で宣言した名前は、宣言ごとに見分ける（使い回し、別名、外側と同じ名前）", () => {
  const same = [
    ["(rows) { return rows.filter((row) => row.ok).map((row) => row.id).join(\",\"); }", "(items) { return items.filter((item) => item.ok).map((entry) => entry.id).join(\",\"); }"],
    ["(value) { return value.map((value) => value.inner.name).join(\",\"); }", "(list) { return list.map((each) => each.inner.name).join(\",\"); }"],
    ["(ready) { if (ready) { const text = first(ready); send(text); } const text = second(ready); send(text); }", "(ready) { if (ready) { const early = first(ready); send(early); } const late = second(ready); send(late); }"],
    ["(input) { try { return JSON.parse(input).value; } catch (error) { return String(error.message); } }", "(text) { try { return JSON.parse(text).value; } catch (failure) { return String(failure.message); } }"],
    ["(input) { try { return read(input); } catch (error) { return error; } }", "(input) { try { return read(input); } catch (failure) { return failure; } }"],
    ["(input) { switch (input) { default: const text = read(input); return text; } }", "(input) { switch (input) { default: const line = read(input); return line; } }"],
    ["(input) { return input.map(function next(item) { return next(item.child); }); }", "(input) { return input.map(function step(item) { return step(item.child); }); }"],
    ["(rows) { let total = 0; for (const row of rows) total += row.size; return total; }", "(items) { let sum = 0; for (const item of items) { sum += item.size; } return sum; }"],
  ];
  for (const [left, right] of same) {
    const outside = "import { first, second, send } from \"./shared.mjs\";\n";
    assertFound({ [SCRIPT]: `${outside}function left${left}\n`, [OTHER_SCRIPT]: `${outside}function right${right}\n` }, [`${SCRIPT}#left`, `${OTHER_SCRIPT}#right`]);
  }
  assertClean({
    [SCRIPT]: "function left(rows) { const value = 1; rows.each((value) => value.inner.name); return value; }\n",
    [OTHER_SCRIPT]: "function right(rows) { const other = 1; rows.each((value) => other.inner.name); return other; }\n",
  });
});

test("組み込みやモジュールの名前と、同じ名前の引数や変数を取り違えない", () => {
  const load = (name) => `export async function ${name}(url) { const response = await fetch(url); return await response.json(); }\n`;
  const long = (name) => `export async function ${name}(url) { const response = await fetch(url); if (!response.ok) return null; const body = await response.json(); return body.items.map((item) => item.id); }\n`;
  for (const unrelated of ["export function later(fetch) { return fetch; }\n", "class Client { constructor(fetch) { this.fetch = fetch; } }\n"]) {
    assertFound({ [SCRIPT]: load("one"), [OTHER_SCRIPT]: `${load("two")}${unrelated}` }, [`${SCRIPT}#one`, `${OTHER_SCRIPT}#two`]);
    assertFound({ [SCRIPT]: long("one"), [OTHER_SCRIPT]: `${long("two")}${unrelated}` }, [`${SCRIPT}#one`, `${OTHER_SCRIPT}#two`]);
  }
  assertClean({ [SCRIPT]: load("one"), [OTHER_SCRIPT]: `import { fetch } from "./client.mjs";\n${load("two")}` });
  const helper = "const allowed = [\"a\"];\nexport function isTone(value) { return typeof value === \"string\" && allowed.includes(value); }\n";
  assertClean({ [SCRIPT]: helper, [OTHER_SCRIPT]: "function pick(value, allowed) { if (typeof value === \"string\" && allowed.includes(value)) return value; return null; }\n" });
  const request = "export function request(url) { return fetch(url, { headers: { accept: \"text/plain\" }, method: \"GET\" }); }\n";
  const use = "function read(url) { const response = fetch(url, { headers: { accept: \"text/plain\" }, method: \"GET\" }); return response.body; }\n";
  assertFound({ [SCRIPT]: request, [OTHER_SCRIPT]: use }, [`${SCRIPT}#request`, `${OTHER_SCRIPT}#read（式）`]);
  assertClean({ [SCRIPT]: request, [OTHER_SCRIPT]: `import { fetch } from "./client.mjs";\n${use}` });
  assertClean({ [SCRIPT]: request, [OTHER_SCRIPT]: use.replace("read(url)", "read(url, fetch)") });
  assertClean({ [SCRIPT]: load("one"), [OTHER_SCRIPT]: `class Client { constructor(fetch) { ${load("two").replace("export ", "")} this.load = two; } }\n` });
  const parser = (line) => `${line}\nexport function load(text) { return parse(text.trim(), { strict: true, mode: "full" }); }\n`;
  const reader = (line) => `${line}\nfunction read(text) { const result = parse(text.trim(), { strict: true, mode: "full" }); return result.body; }\n`;
  assertFound({ [SCRIPT]: parser("import { parse } from \"yaml\";"), [OTHER_SCRIPT]: reader("import { parse } from \"yaml\";") }, [`${SCRIPT}#load`, `${OTHER_SCRIPT}#read（式）`]);
  for (const line of ["import parse from \"json5\";", "import { parse } from \"json5\";", "import { other as parse } from \"yaml\";"]) {
    assertClean({ [SCRIPT]: parser("import { parse } from \"yaml\";"), [OTHER_SCRIPT]: reader(line) });
    assertClean({ [SCRIPT]: parser("import { parse } from \"yaml\";"), [OTHER_SCRIPT]: parser(line) });
  }
  const size = (imports, width, height) => `${imports}\nexport function fits(row) { return row.size < ${width} && row.width < ${height} && row.kind; }\n`;
  assertClean({
    [SCRIPT]: size("import { LIMIT as X } from \"./x.mjs\"; import { LIMIT as Y } from \"./y.mjs\";", "X", "Y"),
    [OTHER_SCRIPT]: size("import { LIMIT } from \"./x.mjs\";", "LIMIT", "LIMIT"),
  });
  const field = (label) => `export function Field({ label${label === "label" ? "" : `: ${label}`}, id }) { return <label className="field" htmlFor={id}>{${label}}</label>; }\n`;
  assertFound({ "apps/client/app/a.tsx": field("label"), "apps/client/app/b.tsx": field("text") }, ["apps/client/app/a.tsx#Field", "apps/client/app/b.tsx#Field"]);
});

test("型だけの印、修飾子、引用符、添字、1文の波括弧の違いは無視する", () => {
  for (const [left, right] of [
    ["export function send(id?: string) { report(id); return track.push({ id }); }", "function send(id: string | undefined) { report(id); return track.push({ id }); }"],
    ["function send(id) { let found!: string; found = id; return track.push({ found }); }", "function send(id) { let found; found = id; return track.push({ found }); }"],
    ["function send(id) { return track.push({ \"kind\": \"send\", id: id.value }); }", "function send(id) { return track.push({ kind: \"send\", id: id.value }); }"],
    ["function send(id) { return track[\"push\"]({ id, name: id?.[\"name\"] }); }", "function send(id) { return track.push({ id, name: id?.name }); }"],
    ["function send(id) { if (id.ready) { return track.push({ id }); } return null; }", "function send(id) { if (id.ready) return track.push({ id }); return null; }"],
    ["function send(id) { return new (class extends Base<string> { readonly id = id; })(track); }", "function send(id) { return new (class extends Base implements Shape { private id = id; })(track); }"],
    ["function send(id) { let entry = id.value; return track.push({ entry }); }", "function send(id) { const entry = id.value; return track.push({ entry }); }"],
  ]) assertFound({ "apps/api/src/a.ts": left, "apps/api/src/b.ts": right }, ["apps/api/src/a.ts#send", "apps/api/src/b.ts#send"]);
});

test("書き方の似た別の処理を区別する（JSX の要素と文字、for の部品、?. の切れ目、private 名、組み込みと外部の関数）", () => {
  const component = (body) => `export function Card({ item }) { return ${body}; }\n`;
  for (const [left, right] of [
    [component("<div className=\"card\"><span>{item.title}</span>保存</div>"), component("<section className=\"card\"><span>{item.title}</span>保存</section>")],
    [component("<div className=\"card\"><span>{item.title}</span>保存</div>"), component("<div className=\"card\"><span>{item.title}</span>削除</div>")],
    [component("<div className=\"card\"><span>{item.title}</span></div>"), component("<div id=\"card\"><span>{item.title}</span></div>")],
    ["function run(state) { for (; state.next(); ) state.count += 1; return state; }", "function run(state) { for (; ; state.next()) state.count += 1; return state; }"],
    ["function run(state) { return [(state?.first).second, state.third.fourth]; }", "function run(state) { return [state?.first.second, state.third.fourth]; }"],
    ["function run(state) { return new (class { #first = state; #second = 1; read() { return this.#first; } })(); }", "function run(state) { return new (class { #first = state; #second = 1; read() { return this.#second; } })(); }"],
    ["function run(state) { return [String.raw`a\\n${state}`, state.value.name]; }", "function run(state) { return [String.raw`a\n${state}`, state.value.name]; }"],
    ["function run(state) { let first; ({ first = 1 } = state); return [first, state.other]; }", "function run(state) { let first; ({ first } = state); return [first, state.other]; }"],
    ["function run(pairs) { return pairs.map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`).join(\"&\"); }", "function run(pairs) { return pairs.map(([key, value]) => `${decodeURIComponent(key)}=${decodeURIComponent(value)}`).join(\"&\"); }"],
    ["function run(rows) { return rows.map((row) => rows.first + row.second); }", "function run(rows) { return rows.map((row) => row.first + rows.second); }"],
    ["function run(state) { using held = state.open(); return held.read(state); }", "function run(state) { const held = state.open(); return held.read(state); }"],
    ["import { useEffect } from \"react\";\nfunction useRun(key, start) { useEffect(() => { const stop = start(key); return () => { stop(); }; }, [key, start]); }", "import { useLayoutEffect } from \"react\";\nfunction useRun(key, start) { useLayoutEffect(() => { const stop = start(key); return () => { stop(); }; }, [key, start]); }"],
  ]) assertClean({ "apps/client/app/a.tsx": left, "apps/client/app/b.tsx": right });
});

test("式の書き直しは、置き換えられる形だけを見つける", () => {
  const helper = "export function sameId(rows, id) { return rows.filter((row) => row.id === id); }\n";
  assertFound({ [SCRIPT]: helper, [OTHER_SCRIPT]: "function pick(nodes, chosen) { const found = nodes.filter((node) => node.id === chosen.id); return found[0]; }\n" }, [`${SCRIPT}#sameId`, `${OTHER_SCRIPT}#pick（式）`]);
  assertClean({ [SCRIPT]: helper, [OTHER_SCRIPT]: "function pick(nodes) { const found = nodes.filter((node) => node.id === node.parentId); return found[0]; }\n" });
  assertFound({
    [SCRIPT]: "export function names(rows, id) { return [id.name, rows.map((id) => id.name.trim())]; }\n",
    [OTHER_SCRIPT]: "function pick(nodes, owner) { const found = [owner.name, nodes.map((node) => node.name.trim())]; return found[0]; }\n",
  }, [`${SCRIPT}#names`, `${OTHER_SCRIPT}#pick（式）`]);
  assertClean({
    [SCRIPT]: "export function pairs(rows) { return rows.map((left) => rows.map((right) => left.id === right.id)); }\n",
    [OTHER_SCRIPT]: "function pick(rows) { const found = rows.map((left) => rows.map((right) => right.id === right.id)); return found[0]; }\n",
  });
  const user = "function pick(rows, id) { const found = rows.filter((row) => row.id === id); return found[0]; }\n";
  for (const other of [
    "export async function sameId(rows, id) { return rows.filter((row) => row.id === id); }\n",
    "export function sameId(rows, id = null) { return rows.filter((row) => row.id === id); }\n",
    "export function sameId(id, ...rows) { return rows.filter((row) => row.id === id); }\n",
  ]) assertClean({ [SCRIPT]: other, [OTHER_SCRIPT]: user });
});

test("宣言の後ろでまとめて export した補助関数も、共有の補助関数として扱う", () => {
  for (const helper of [
    "const sameId = (rows, id) => rows.filter((row) => row.id === id);\nexport { sameId as pickById };\n",
    "function sameId(rows, id) { return rows.filter((row) => row.id === id); }\nexport { sameId };\n",
  ]) assertFound({ [SCRIPT]: helper, [OTHER_SCRIPT]: "function pick(nodes, id) { const found = nodes.filter((node) => node.id === id); return found[0]; }\n" }, [`${SCRIPT}#sameId`, `${OTHER_SCRIPT}#pick（式）`]);
});

test("置き場所で値が変わる定数は、同じ式でも重複にしない", () => {
  const root = "const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), \"..\", \"..\");\n";
  assertClean({ [SCRIPT]: root, "packages/db/tests/root.test.mjs": root });
  assertFound({ [SCRIPT]: root.replace("import.meta.url", "entry.url"), [OTHER_SCRIPT]: root.replace("import.meta.url", "entry.url") }, [`${SCRIPT}#root`, `${OTHER_SCRIPT}#root`]);
});

test("同じ行に足した2つ目の式の書き直しも数える", async () => {
  const copy = "typeof body === \"object\" && body !== null && !Array.isArray(body)";
  await withRepository({
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: `function read(body: unknown) { send(${copy}); send(${copy}); }\n` },
    base: { [CONTRACTS]: PLAIN_OBJECT_GUARD },
    groups: [[`${API}#read（式）`, `${CONTRACTS}#isPlainObject`]],
  }, ({ run: check_, output }) => {
    assert.equal(check_(), 1);
    assert.match(output.filter((line) => line.startsWith("✖")).join("\n"), /^✖ apps\/api\/src\/feature\.ts:1 read の中の式 は [^\n]*と同じ処理を別に書いている。[^\n]*$/u);
  });
});

test("参照先だけが違う関数は、置き換えると結果が変わることと、違う参照先を示す", async () => {
  const guard = (name, values) => `export function ${name}(value: unknown): value is string {\n  return typeof value === "string" && ${values}.some((candidate) => candidate === value.trim().toLowerCase());\n}\n`;
  const messages = async (files) => await withRepository({ files }, ({ run: check_, output }) => {
    assert.equal(check_(), 1);
    return output.filter((line) => line.startsWith("✖"));
  });
  assert.deepEqual(await messages({
    [CONTRACTS]: `import { TONES } from "./tones";\n${guard("isTone", "TONES")}`,
    [API]: `import { AGES } from "./ages";\n${guard("isAge", "AGES")}`,
  }), [`✖ ${API}:2 isAge は ${CONTRACTS}:2 の isTone と形が同じで、参照先だけが違う（TONES と AGES）。違う所を引数にして1つにまとめ、packages/contracts/src に置いて全部の箇所から使う。そのまま isTone に置き換えると結果が変わることがある。`]);
  assert.match((await messages({
    [CONTRACTS]: `const VALUES = ["a", "b"];\n${guard("isTone", "VALUES")}`,
    [API]: `const VALUES = ["c", "d"];\n${guard("isAge", "VALUES")}`,
  }))[0], /参照先だけが違う（VALUES の中身）/u);
  assert.match((await messages({
    [CONTRACTS]: `const VALUES = ["a", "b"];\n${guard("isTone", "VALUES")}`,
    [API]: `import { VALUES as allowed } from "@minori/contracts";\n${guard("isAge", "allowed")}`,
  }))[0], /isTone と同じ処理を別に書いている。isTone を import して使う/u);
  const labelledBy = (name) => `function ${name}(rows) { return rows.filter((row) => row.size < limit); }\n`;
  const labelled = (name, body) => `function label(value) { return ${body}; }\nexport function ${name}(rows, limit) {\n  const kept = rows.filter((row) => row.size < limit);\n  return kept.map((row) => label(row.name)).join(",");\n}\n`;
  const short = (list) => `import { ${list} } from "./lists";\nexport function has(value) { return ${list}.some((one) => one === value.trim()); }\n`;
  assertClean({ [SCRIPT]: short("TONES"), [OTHER_SCRIPT]: short("AGES") });
  assert.match((await messages({ [SCRIPT]: labelled("first", "value.trim()"), [OTHER_SCRIPT]: labelled("second", "value.length") })).join("\n"), /参照先だけが違う（label の中身）/u);
  assert.match((await messages({
    [SCRIPT]: `const limit = 3;\n${labelledBy("first")}`,
    [OTHER_SCRIPT]: `function outer(limit) {\n  ${labelledBy("second")}  return second;\n}\n`,
  })).join("\n"), /参照先だけが違う（limit の中身）/u);
  const nested = (limit, name) => `function outer${name}(rows) {\n  const limit = ${limit};\n  ${labelledBy(name)}  return [${name}, rows];\n}\n`;
  assert.match((await messages({ [SCRIPT]: nested(3, "first"), [OTHER_SCRIPT]: nested("load()", "second") })).join("\n"), /参照先だけが違う（limit の中身）/u);
  const importing = (module, name) => `import { limit } from "${module}";\n${labelledBy(name)}`;
  assert.match((await messages({ [SCRIPT]: importing("./x.mjs", "first"), [OTHER_SCRIPT]: importing("./y.mjs", "second") }))[0], /参照先だけが違う（limit の中身）/u);
  assert.doesNotMatch((await messages({ [SCRIPT]: importing("./x.mjs", "first"), "scripts/nested/other.mjs": importing("../x.mjs", "second") }))[0], /参照先/u);
  assert.doesNotMatch((await messages({ [SCRIPT]: labelled("first", "value.trim()"), [OTHER_SCRIPT]: `export ${labelled("second", "value.trim()")}` }))[0], /参照先/u);
  const own = (prefix, name) => `${prefix}const limit = 3;\n${labelledBy(name)}`;
  assert.doesNotMatch((await messages({ [SCRIPT]: own("export ", "first"), [OTHER_SCRIPT]: own("", "second") }))[0], /参照先/u);
  const walk = (name) => `export function ${name}(node, visit) {\n  visit(node);\n  for (const child of node.children) if (child.ready) ${name}(child.inner, visit);\n}\n`;
  assert.match((await messages({ [SCRIPT]: walk("visitAll"), [OTHER_SCRIPT]: walk("walkAll") })).join("\n"), /visitAll と同じ処理を別に書いている|walkAll と同じ処理を別に書いている/u);
  const [chosen] = (await messages({
    [CONTRACTS]: `import { TONES, AGES } from "./lists";\n${guard("isAChoice", "TONES")}${guard("isAge", "AGES")}`,
    [API]: `import { AGES } from "@minori/contracts";\n${guard("isYears", "AGES")}`,
  })).filter((line) => line.startsWith(`✖ ${API}`));
  assert.match(chosen, /の isAge と同じ処理/u);
});

test("前からある関数を、別の関数と同じ処理に書き換えても止める", async () => {
  const guard = PLAIN_JS_GUARD.replace("isEntry", "isRow").replace("export ", "");
  await withRepository({ base: { [API]: "function isRow(value) { return [value].length; }\n" }, files: { [API]: guard, [CLIENT]: guard } }, ({ run: check_, output }) => {
    assert.equal(check_("--sync"), 1);
    assert.equal(output.filter((line) => line.startsWith("✖")).length, 2);
  });
});

test("まとめる置き場所は、写しのある全部の箇所から import できる所を示す", async () => {
  const helper = "function after(run, delay) {\n  const timer = start(run, delay);\n  return () => stop(timer);\n}\n";
  for (const [left, right, home] of [
    ["apps/api/src/a.ts", "apps/api/src/b.ts", "apps/api/src に"],
    ["apps/client/app/a.ts", "apps/client/app/b.ts", "apps/client/app に"],
    ["apps/api/src/a.ts", "packages/db/src/b.ts", "packages/db/src に"],
    ["apps/client/app/a.ts", "packages/features/src/b.ts", "packages/features/src に"],
    ["apps/api/src/a.ts", "apps/client/app/b.ts", "packages/contracts/src に"],
    ["packages/db/src/a.ts", "apps/client/app/b.ts", "packages/contracts/src（packages/db の package.json に @minori/contracts の依存を足す） に"],
    ["scripts/a.mjs", "tests/helpers/b.mjs", "scripts に"],
    ["apps/api/tests/a.test.mjs", "apps/api/tests/b.test.mjs", "apps/api/tests/helpers に"],
    ["apps/api/tests/a.test.mjs", "packages/db/tests/b.test.mjs", "tests/helpers に"],
  ]) {
    await withRepository({ files: { [left]: helper, [right]: helper } }, ({ run: check_, output }) => {
      assert.equal(check_(), 1);
      const problems = output.filter((line) => line.startsWith("✖"));
      assert.equal(problems.length, 2);
      for (const problem of problems) assert.ok(problem.includes(`1つにまとめて ${home}置き、`), problem);
    });
  }
});

test("import できない関数は、import 先として示さない", async () => {
  const helper = "function after(run, delay) {\n  const timer = start(run, delay);\n  return () => stop(timer);\n}\n";
  for (const [shared, user] of [
    [["apps/api/src/a.ts", helper], "apps/api/src/b.ts"],
    [["apps/api/tests/a.test.mjs", `export ${helper}`], "apps/api/tests/b.test.mjs"],
    [["apps/api/tests/helpers/a.mjs", `export ${helper}`], "packages/db/tests/b.test.mjs"],
    [["tests/helpers/a.mjs", `export ${helper}`], "scripts/b.mjs"],
    [["scripts/a.mjs", `export ${helper}export ${helper.replace("after", "later")}`], "scripts/a.mjs"],
  ]) {
    await withRepository({ files: { [user]: helper, [shared[0]]: shared[1] } }, ({ run: check_, output }) => {
      assert.equal(check_(), 1);
      assert.match(output.join("\n"), /1つにまとめて/u);
      assert.doesNotMatch(output.join("\n"), /を import して使う/u);
    });
  }
});

test("改名・移動しただけの写しは --sync で一覧を書き換えられ、数が増えれば止める", async () => {
  const copy = (name) => PLAIN_OBJECT_GUARD.replace("isPlainObject", name).replace("export ", "");
  const groups = [[`${API}#isRow`, `${CONTRACTS}#isPlainObject`]];
  for (const [file, name] of [[API, "isLine"], ["apps/api/src/moved.ts", "isRow"]]) {
    await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [file]: copy(name) }, groups }, async ({ run: check_, output, readBaseline }) => {
      assert.equal(check_(), 1);
      assert.match(output.join("\n"), /消えた: apps\/api\/src\/feature\.ts#isRow[^]*移動・改名した/u);
      assert.equal(check_("--sync"), 0);
      assert.deepEqual((await readBaseline()).groups, [[`${file}#${name}`, `${CONTRACTS}#isPlainObject`].toSorted()]);
    });
  }
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: `${copy("isLine")}${copy("isEntry")}` }, groups }, ({ run: check_ }) => assert.equal(check_("--sync"), 1));
});

test("一覧にある関数が残っているのに、同じ名前の写しを足しても、移動とはみなさない", async () => {
  const other = "function isRow(row) {\n  return row.size > 3 && row.kind === \"line\" && row.owner !== null;\n}\n";
  const guard = PLAIN_JS_GUARD.replace("isEntry", "isRow").replace("export ", "");
  await withRepository({
    files: { "scripts/a.mjs": other, "scripts/b.mjs": guard, "scripts/new.mjs": guard },
    groups: [["scripts/a.mjs#isRow", "scripts/b.mjs#isRow"]],
  }, ({ run: check_ }) => assert.equal(check_("--sync"), 1));
  await withRepository({
    files: { "scripts/a.mjs": `${guard}function main() {\n  ${other}  return isRow;\n}\n`, "scripts/b.mjs": guard, "scripts/new.mjs": other },
    groups: [["scripts/a.mjs#isRow", "scripts/b.mjs#isRow"]],
  }, ({ run: check_ }) => assert.equal(check_("--sync"), 1));
});

test("消えた写し1件を、2つの組の移動とは数えない", async () => {
  const guard = (name) => PLAIN_JS_GUARD.replace("isEntry", name).replace("export ", "");
  const area = (name) => `function ${name}(shape) {\n  return shape.width * shape.height + shape.border.left + shape.border.right;\n}\n`;
  await withRepository({
    files: { "scripts/a.mjs": guard("isRow"), "scripts/c.mjs": area("area"), "scripts/z.mjs": `${guard("first")}${area("second")}` },
    groups: [["scripts/a.mjs#isRow", "scripts/c.mjs#area", "scripts/z.mjs#gone"]],
  }, ({ run: check_, output }) => {
    assert.equal(check_("--sync"), 1);
    assert.equal(output.filter((line) => line.startsWith("✖")).length, 1);
  });
});

test("新しい共有の補助関数と参照先が違う写しには、引数にする必要があることを知らせる", async () => {
  const joined = (name, call) => `export function ${name}(rows: Row[]) {\n  const kept = rows.filter((row) => row.size > 3);\n  return kept.map((row) => ${call}(row.name)).join(",");\n}\n`;
  await withRepository({
    files: { [CONTRACTS]: `import { plain } from "./plain";\n${joined("joined", "plain")}`, [API]: `import { shout } from "./shout";\n${joined("a", "shout")}`, [CLIENT]: `import { shout } from "./shout";\n${joined("b", "shout")}` },
    groups: [[`${API}#a`, `${CLIENT}#b`]],
  }, ({ run: check_, output }) => {
    assert.equal(check_("--sync"), 0);
    assert.match(output.join("\n"), /a は、新しい共有の補助関数 joined に、違う参照先（plain と shout）を引数にすれば置き換えられる/u);
  });
});

test("名前と置き場所を入れ替えた改名も、数が増えなければ --sync で通る", async () => {
  const guard = (name) => PLAIN_JS_GUARD.replace("isEntry", name).replace("export ", "");
  await withRepository({
    files: { "scripts/0.mjs": guard("fresh"), "scripts/a.mjs": guard("isRow"), "scripts/s.mjs": guard("shared") },
    groups: [["scripts/0.mjs#isRow", "scripts/s.mjs#shared", "scripts/z.mjs#fresh"]],
  }, ({ run: check_ }) => assert.equal(check_("--sync"), 0));
});

test("共有の補助関数を改名する PR に紛れた、新しい式の書き直しは止める", async () => {
  const inline = (name, result) => `export function ${name}(body: unknown) {\n  if (typeof body !== "object" || body === null || Array.isArray(body)) return null;\n  return ${result};\n}\n`;
  await withRepository({
    base: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: inline("read", "body") },
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD.replace("isPlainObject", "isDictionary"), [API]: inline("read", "body"), "apps/api/src/new.ts": inline("load", "Object.keys(body)") },
    groups: [[`${API}#read（式）`, `${CONTRACTS}#isPlainObject`]],
  }, ({ run: check_, output }) => {
    assert.equal(check_("--sync"), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")).map((line) => line.split(" は ")[0]), ["✖ apps/api/src/new.ts:2 load の中の式"]);
  });
});

test("新しく足した2つの写しは、一覧にある共有の補助関数があれば両方を止める", async () => {
  const copy = (name) => PLAIN_OBJECT_GUARD.replace("isPlainObject", name);
  await withRepository({
    files: { "apps/api/src/z.ts": copy("known"), "apps/api/src/y.ts": copy("other"), "apps/api/src/a.ts": copy("added"), "apps/api/src/b.ts": copy("hidden").replace("export ", "") },
    groups: [["apps/api/src/y.ts#other", "apps/api/src/z.ts#known"]],
  }, ({ run: check_, output }) => {
    assert.equal(check_(), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")).map((line) => line.split(" は ")[0]).toSorted(), ["✖ apps/api/src/a.ts:1 added", "✖ apps/api/src/b.ts:1 hidden"]);
  });
});

test("試験の補助関数の写しは、同じ区画の helpers を import する直し方を示し、消したファイルは読まない", async () => {
  await withRepository({ files: { "apps/api/tests/helpers/a.mjs": PLAIN_JS_GUARD, "apps/api/tests/b.test.mjs": PLAIN_JS_GUARD } }, async ({ root, run: check_, output }) => {
    assert.equal(check_(), 1);
    assert.match(output.join("\n"), /b\.test\.mjs:1 isEntry は apps\/api\/tests\/helpers\/a\.mjs:1 の isEntry と同じ処理を別に書いている。isEntry を import して使う。/u);
    execFileSync("git", ["add", "-A"], { cwd: root });
    await rm(path.join(root, "apps/api/tests/b.test.mjs"));
    assert.equal(check_(), 0);
  });
});

test("コマンドとして動かすと、終了コードで結果を返す", () => {
  const command = (...argv) => spawnSync(process.execPath, [path.join(repositoryRoot, "scripts/duplicate-helpers.mjs"), ...argv], { encoding: "utf8" });
  const unknown = command("--adopt");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /使い方/u);
});
