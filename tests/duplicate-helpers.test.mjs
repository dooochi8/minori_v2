import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

async function withRepository({ files, groups = [] }, body) {
  const root = await mkdtemp(path.join(os.tmpdir(), "duplicate-helpers-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    const write = async (file, text) => {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), text);
    };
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
  const rejection = (limits) => `import { isPublicApiError } from "@minori/contracts";\nasync function rejectionCode(response: Response): Promise<string | null> {\n  const body: unknown = await readBoundedJson(response, ${limits}).catch(() => null);\n  return isPublicApiError(body) ? body.code : null;\n}\n`;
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
  const source = "const DAY_MS = 24 * 60 * 60 * 1000;\nconst EMPTY = { feature: null, status: null, from: null, to: null };\nconst close = () => setOpen(false);\ninterface Shape { readonly id: string; readonly name: string; readonly kind: string }\nregister((event) => { event.preventDefault(); if (event.key === \"Enter\") submit(event.target.value); });\n";
  assertClean({ [SCRIPT.replace(".mjs", ".ts")]: source, [API]: source });
});

test("新しい重複は、import できる共有の関数を名指しして失敗する", async () => {
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, [API]: "function isRow(row: unknown) {\n  return typeof row === \"object\" && row !== null && !Array.isArray(row);\n}\n" } }, ({ output, run: check_ }) => {
    assert.equal(check_(), 1);
    assert.deepEqual(output.filter((line) => line.startsWith("✖")), [
      `✖ ${API}:1 isRow は ${CONTRACTS}:1 の isPlainObject と同じ処理を別に書いている。isPlainObject を import して使う。${baselinePath} には足さない。`,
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

test("写しを1つ消して別の写しを足しても通さない", async () => {
  const copy = PLAIN_OBJECT_GUARD.replace("isPlainObject", "isRow");
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/new.ts": copy }, groups: [[`${API}#isRow`, `${CONTRACTS}#isPlainObject`]] }, ({ run: check_ }) => {
    assert.equal(check_(), 1);
  });
});

test("初めての共有の補助関数を作る PR は止めず、残った写しを --sync で一覧に載せ、その後の写しは止める", async () => {
  const guard = (name) => `export function ${name}(entry: Entry) {\n  return entry.open && typeof entry.kind === "string" && KINDS.includes(entry.kind);\n}\n`;
  await withRepository({ files: { [CONTRACTS]: "export function isOneOf(values: readonly string[], value: unknown) {\n  return typeof value === \"string\" && values.includes(value);\n}\n", [API]: guard("accepts") } }, async ({ output, write, run: check_, readBaseline }) => {
    assert.equal(check_(), 1);
    assert.match(output.join("\n"), /共有の補助関数が新しくできた/u);
    assert.equal(check_("--sync"), 0);
    assert.deepEqual((await readBaseline()).groups, [[`${API}#accepts（式）`, `${CONTRACTS}#isOneOf`]]);
    await write(CLIENT, guard("allows"));
    assert.equal(check_("--sync"), 1);
    assert.match(output.at(-1), /^✖ apps\/client\/app\/feature\.ts:2 allows の中の式 は packages\/contracts\/src\/shared\.ts:1 の isOneOf/u);
  });
});

test("一覧にある重複のために共有の補助関数を足す PR は止めない。写しと一緒に足した共有の補助関数では、写しだけを止める", async () => {
  const copy = (name) => PLAIN_OBJECT_GUARD.replace("isPlainObject", name).replace("export ", "");
  await withRepository({
    files: { [CONTRACTS]: PLAIN_OBJECT_GUARD, "apps/api/src/a.ts": copy("a"), "apps/client/app/b.ts": copy("b") },
    groups: [["apps/api/src/a.ts#a", "apps/client/app/b.ts#b"]],
  }, async ({ run: check_, readBaseline }) => {
    assert.equal(check_("--sync"), 0);
    assert.deepEqual((await readBaseline()).groups, [["apps/api/src/a.ts#a", "apps/client/app/b.ts#b", `${CONTRACTS}#isPlainObject`]]);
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
  }, ({ run: check_ }) => assert.equal(check_(), 1));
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

test("ファイルが1つも読めないとき、一覧の形が違うとき、知らない引数は失敗にする", async () => {
  await withRepository({ files: {} }, ({ run: check_ }) => assert.throws(() => check_(), /対象のファイルが1つもない/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD }, groups: [["one"]] }, ({ run: check_ }) => assert.throws(() => check_(), /2つ以上/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD }, groups: "all" }, ({ run: check_ }) => assert.throws(() => check_(), /groups/u));
  await withRepository({ files: { [CONTRACTS]: PLAIN_OBJECT_GUARD } }, ({ output, run: check_ }) => {
    assert.equal(check_("--adopt"), 2);
    assert.match(output.join("\n"), /使い方/u);
  });
});

test("構文を読めないファイルは、読み飛ばさずに失敗する", () => {
  assert.throws(() => helperUnits(SCRIPT, "export function broken( {\n"), /scripts\/tool\.mjs/u);
});
