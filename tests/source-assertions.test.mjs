import assert from "node:assert/strict";
import test from "node:test";

import {
  allowlistPath,
  checkRepository,
  compareCounts,
  exportedReaders,
  loweredAllowlist,
  parseAllowlist,
  sourceAssertionLines,
} from "../scripts/source-assertions.mjs";

const lines = (...rows) => rows.join("\n");
const header = [
  `import assert from "node:assert/strict";`,
  `import { readFile, readFileSync, readdir } from "node:fs/promises";`,
];
const testFile = (...rows) => lines(...header, ...rows);
const lineOf = (row) => header.length + row;
const read = (file) => `readFile(new URL("../apps/client/app/${file}", import.meta.url), "utf8")`;

test("リポジトリのテストは、許可リストの件数を超えてアプリのソースを文字列で調べない", async (t) => {
  const { problems, lowerable } = await checkRepository();
  assert.deepEqual(problems, []);
  for (const notice of lowerable) t.diagnostic(notice);
});

test("新しいテストが tsx を readFile して assert.match すると、行番号と min-dom か drive を示して失敗する", () => {
  const text = testFile(
    `const login = await ${read("routes/login.tsx")};`,
    String.raw`assert.match(login, /className="primary"/u);`,
    String.raw`assert.doesNotMatch(login, /useEffect/u);`,
  );
  const found = sourceAssertionLines(text);
  assert.deepEqual(found, [lineOf(2), lineOf(3)]);

  const { problems } = compareCounts({ found: new Map([["tests/login-ui.test.mjs", found]]), limits: new Map() });
  assert.equal(problems.length, 1);
  assert.match(problems[0], new RegExp(`^tests/login-ui\\.test\\.mjs が.*2 件ある（上限 0、行 ${lineOf(2)}, ${lineOf(3)}）。.*min-dom で描画した結果か drive シナリオ`, "u"));
});

test("描画した HTML、CSS、アプリ以外のファイルへの assert は数えない", () => {
  const text = testFile(
    "const html = renderToStaticMarkup(createElement(Login));",
    `const styles = await ${read("styles.css")};`,
    `const pkg = await readFile(new URL("../apps/client/package.json", import.meta.url), "utf8");`,
    `const doc = await readFile("docs/verification.md", "utf8");`,
    "assert.match(html, /ログイン/u);",
    "assert.match(styles, /--primary/u);",
    "assert.match(pkg, /react/u);",
    "assert.match(doc, /min-dom/u);",
  );
  assert.deepEqual(sourceAssertionLines(text), []);
});

test("Promise.all の分割代入は、tsx・ts を読んだ名前だけを数える", () => {
  const text = testFile(
    "const [home, styles, model] = await Promise.all([",
    `  ${read("routes/home.tsx")},`,
    `  ${read("styles.css")},`,
    `  ${read("app-shell-model.ts")},`,
    "]);",
    "assert.match(home, /useSession/u);",
    "assert.match(styles, /grid/u);",
    "assert.doesNotMatch(model, /any/u);",
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(6), lineOf(8)]);
});

test("読み込み関数・派生した値・繰り返しの変数・オブジェクト・複合代入を通しても数える", () => {
  const text = testFile(
    `const clientApp = new URL("../apps/client/app/", import.meta.url);`,
    `const source = (file) => readFile(new URL(file, clientApp), "utf8");`,
    `const route = await source("routes/run.tsx");`,
    `const block = route.slice(route.indexOf("<Link"));`,
    "assert.match(block, /AI結果の一覧へ戻る/u);",
    `for (const [file, text] of await Promise.all(["a.tsx", "b.tsx"].map(async (file) => [file, await source(file)]))) {`,
    "  assert.doesNotMatch(text, /localStorage/u, file);",
    "}",
    `const sources = { home: await source("routes/home.tsx") };`,
    "assert.match(sources.home, /BackLink/u);",
    `let joined = "";`,
    `joined += await source("routes/runs.tsx");`,
    "assert.match(joined, /runs/u);",
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(5), lineOf(7), lineOf(10), lineOf(13)]);
});

test("同じ名前でも、別の関数の中で描画結果に付けた変数や、オブジェクトのキーは数えない", () => {
  const text = testFile(
    `test("source", async () => {`,
    `  const page = await ${read("routes/home.tsx")};`,
    "  assert.match(page, /ホーム/u);",
    "});",
    `test("rendered", () => {`,
    "  const page = render();",
    "  assert.match(page, /ホーム/u);",
    "});",
    `const [mail] = await Promise.all([${read("mail-compose/components.tsx")}]);`,
    `const samples = { mail: "件名" };`,
    "assert.match(render(samples.mail), /件名/u);",
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(3)]);
});

test("assert.match 以外でも、ソースの文字列を includes・正規表現・indexOf で調べる assert を数える", () => {
  const text = testFile(
    `const root = await ${read("root.tsx")};`,
    `assert.ok(root.includes("viewport-fit=cover"));`,
    "assert(/useSession/u.test(root));",
    `assert.equal(root.indexOf("<Outlet") > 0, true);`,
    String.raw`const tokens = new Set(root.match(/content="([^"]+)"/u)[1].split(","));`,
    `assert.ok(tokens.has("initial-scale=1"));`,
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(2), lineOf(3), lineOf(4), lineOf(6)]);
});

test("assert を別の名前で import しても、t.assert で呼んでも、ローカルの helper に渡しても数える", () => {
  const text = lines(
    `import nodeAssert, { strict, match as expectMatch } from "node:assert";`,
    `import { readFile } from "node:fs/promises";`,
    `const login = await ${read("routes/login.tsx")};`,
    "nodeAssert.match(login, /a/u);",
    "strict.match(login, /b/u);",
    "expectMatch(login, /c/u);",
    `test("t", (t) => { t.assert.match(login, /d/u); });`,
    "const expectIn = (text, pattern) => nodeAssert.match(text, pattern);",
    "expectIn(login, /e/u);",
  );
  assert.deepEqual(sourceAssertionLines(text), [4, 5, 6, 7, 8]);
});

test("CommonJS の require で受け取った assert も数える", () => {
  const text = lines(
    `const assert = require("node:assert/strict");`,
    `const { match, strict } = require("node:assert");`,
    `const { readFileSync } = require("node:fs");`,
    `const login = readFileSync(require.resolve("../apps/client/app/routes/login.tsx"), "utf8");`,
    "assert.match(login, /a/u);",
    "match(login, /b/u);",
    "strict.doesNotMatch(login, /c/u);",
  );
  assert.deepEqual(sourceAssertionLines(text, { fileName: "tests/login.test.cjs" }), [5, 6, 7]);
});

test("ソースを構文木や検査関数に渡した結果を調べる assert は、helper にまとめても数えない", () => {
  const text = testFile(
    `const source = await ${read("routes/home.tsx")};`,
    `const problems = lint(ts.createSourceFile("home.tsx", source));`,
    "for (const problem of problems) assert.match(problem, /ok/u);",
    `assert.deepEqual(routeViolations("home.tsx", source), []);`,
    String.raw`assert.match(String(source.length), /\d/u);`,
    `async function violations(file) { const text = await ${read("routes/run.tsx")}; return lint(text); }`,
    `assert.deepEqual(await violations("run.tsx"), []);`,
    "const check = (file, text) => routeViolations(file, text);",
    `assert.deepEqual(check("home.tsx", source), []);`,
  );
  assert.deepEqual(sourceAssertionLines(text), []);
});

test("ソースにも使う変換 helper、オブジェクトや組の別の値、lint コマンドの出力は数えない", () => {
  const text = testFile(
    `const source = await ${read("routes/home.tsx")};`,
    String.raw`function normalize(text) { const squeezed = text.replace(/\s+/gu, " "); return squeezed; }`,
    "assert.match(normalize(source), /ホーム/u);",
    `assert.equal(normalize(render()), "<div>x</div>");`,
    `const fixture = { src: source, expected: "<p>x</p>" };`,
    "assert.equal(render(), fixture.expected);",
    "assert.match(fixture.src, /ホーム/u);",
    `for (const [name, value] of [["home", source], ["other", "plain"]]) assert.ok(name);`,
    `const lintOutput = execFileSync("pnpm", ["exec", "oxlint", "apps/client/app"], { encoding: "utf8" });`,
    `assert.equal(lintOutput, "");`,
    `assert.match(execSync("cat apps/client/app/routes/run.tsx", { encoding: "utf8" }), /run/u);`,
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(7), lineOf(11)]);
});

test("path.join の分割・基準 URL・git show でアプリのソースを読んでも数える", () => {
  const text = testFile(
    `import path from "node:path";`,
    `const joined = await readFile(path.join(root, "apps", "client", "app", "routes", "login.tsx"), "utf8");`,
    `const clientRoot = new URL("../apps/client/", import.meta.url);`,
    `const based = readFileSync(new URL("app/routes/home.tsx", clientRoot), "utf8");`,
    'const committed = execFileSync("git", ["show", `${head}:apps/client/app/routes/run.tsx`], { encoding: "utf8" });',
    "assert.match(joined, /login/u);",
    "assert.match(based, /ホーム/u);",
    "assert.equal(committed, joined);",
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(6), lineOf(7), lineOf(8)]);
});

test("readdir を CSS に絞ったときだけ数えず、CSS を除いたときは数える", () => {
  const text = testFile(
    `const appDirectory = new URL("../apps/client/app/", import.meta.url);`,
    "const files = await readdir(appDirectory, { recursive: true });",
    `const cssPaths = files.filter((file) => file.endsWith(".css"));`,
    `const codePaths = files.filter((file) => !file.endsWith(".css"));`,
    `const read = (file) => readFile(new URL(file, appDirectory), "utf8");`,
    "for (const file of cssPaths) assert.doesNotMatch(await read(file), /opacity/u, file);",
    "for (const file of codePaths) assert.doesNotMatch(await read(file), /localStorage/u, file);",
    `assert.match(await read("styles.css"), /--primary/u);`,
  );
  assert.deepEqual(sourceAssertionLines(text), [lineOf(7)]);
});

test("別ファイルの helper が export した読み込み関数を、名前・別名・namespace で import しても数える", () => {
  const helper = lines(
    `import { readFile } from "node:fs/promises";`,
    'export const readClientSource = (file) => readFile(new URL(`../../apps/client/app/${file}`, import.meta.url), "utf8");',
    'const readRoute = (file) => readFile(new URL(`../../apps/client/app/routes/${file}`, import.meta.url), "utf8");',
    "export { readRoute as route };",
    `export function readJson(file) { return readFile(file, "utf8"); }`,
  );
  assert.deepEqual([...exportedReaders(helper)].sort(), ["readClientSource", "route"]);

  const text = lines(
    `import assert from "node:assert/strict";`,
    `import { readClientSource as read, readJson } from "./helpers/source.mjs";`,
    `import * as helpers from "./helpers/source.mjs";`,
    `assert.match(await read("routes/home.tsx"), /ホーム/u);`,
    `assert.match(await helpers.route("run.tsx"), /run/u);`,
    `assert.match(await readJson("package.json"), /react/u);`,
  );
  const resolveExportedReaders = (specifier) => (specifier === "./helpers/source.mjs" ? exportedReaders(helper) : new Set());
  assert.deepEqual(sourceAssertionLines(text, { resolveExportedReaders }), [4, 5]);
  assert.deepEqual(sourceAssertionLines(text), []);
});

test("TypeScript で書いたテストも数える", () => {
  const text = testFile(`const login: string = await ${read("routes/login.tsx")};`, "assert.match(login as string, /className/u);");
  assert.deepEqual(sourceAssertionLines(text, { fileName: "tests/login.test.ts" }), [lineOf(2)]);
});

test("許可リストのファイルが上限を超えると失敗し、減ったときは下げ方を示すだけにする", () => {
  const limits = new Map([["tests/a.test.mjs", 3], ["tests/b.test.mjs", 2], ["tests/c.test.mjs", 1]]);
  const found = new Map([["tests/a.test.mjs", [1, 2, 3, 4]], ["tests/b.test.mjs", [9]]]);
  const { problems, lowerable } = compareCounts({ found, limits });

  assert.equal(problems.length, 1);
  assert.match(problems[0], /^tests\/a\.test\.mjs が.*4 件ある（上限 3、行 1, 2, 3, 4）/u);
  assert.deepEqual(lowerable, [
    "tests/b.test.mjs は 1 件に減った（上限 2）。node scripts/source-assertions.mjs --write で上限を下げる",
    "tests/c.test.mjs は 0 件になった（上限 1）。node scripts/source-assertions.mjs --write で許可リストから外す",
  ]);
});

test("--write の許可リストは上限を下げ、0 件のファイルを外し、上げも足しもしない", () => {
  const limits = new Map([["tests/b.test.mjs", 2], ["tests/a.test.mjs", 3], ["tests/c.test.mjs", 1]]);
  const found = new Map([["tests/a.test.mjs", [1, 2, 3, 4, 5]], ["tests/b.test.mjs", [1]], ["tests/new.test.mjs", [1, 2]]]);
  assert.deepEqual(loweredAllowlist({ found, limits }), { files: { "tests/a.test.mjs": 3, "tests/b.test.mjs": 1 } });
});

test("許可リストの形が違うと、直し方を示して失敗する", () => {
  assert.deepEqual(parseAllowlist([]).problems, [`${allowlistPath} は { "files": { "<パス>": <件数> } } の形にする`]);
  assert.deepEqual(parseAllowlist({ files: { "tests/a.test.mjs": 0, "tests/b.test.mjs": "2" } }).problems, [
    `${allowlistPath} の tests/a.test.mjs の件数 0 は1以上の整数にする`,
    `${allowlistPath} の tests/b.test.mjs の件数 "2" は1以上の整数にする`,
  ]);
});
