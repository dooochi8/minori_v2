import assert from "node:assert/strict";
import test from "node:test";

import {
  allowlistPath,
  collectSourceAssertions,
  compareCounts,
  exportedReaders,
  loweredAllowlist,
  parseAllowlist,
  readAllowlistValue,
  sourceAssertionLines,
} from "../scripts/source-assertions.mjs";

const countSourceAssertions = (text, options) => sourceAssertionLines(text, options).length;

const header = `import assert from "node:assert/strict";\nimport { readFile } from "node:fs/promises";\n`;
const read = (file) => `readFile(new URL("../apps/client/app/${file}", import.meta.url), "utf8")`;

test("リポジトリのテストは、許可リストの件数を超えてアプリのソースを文字列で調べない", async (t) => {
  const [found, value] = await Promise.all([collectSourceAssertions(), readAllowlistValue()]);
  const { limits, problems: shapeProblems } = parseAllowlist(value);
  assert.deepEqual(shapeProblems, []);
  const { problems, lowerable } = compareCounts({ found, limits });
  assert.deepEqual(problems, []);
  for (const notice of lowerable) t.diagnostic(notice);
});

test("新しいテストが tsx を readFile して assert.match すると失敗し、min-dom か drive を示す", () => {
  const text = `${header}const login = await ${read("routes/login.tsx")};\nassert.match(login, /className="primary"/u);\nassert.doesNotMatch(login, /useEffect/u);\n`;
  const lines = sourceAssertionLines(text);
  assert.deepEqual(lines, [4, 5]);

  const { problems } = compareCounts({ found: new Map([["tests/login-ui.test.mjs", lines]]), limits: new Map() });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^tests\/login-ui\.test\.mjs が.*2 件ある（上限 0、行 4, 5）。.*min-dom で描画した結果か drive シナリオ/u);
});

test("描画した HTML と CSS への assert.match は数えない", () => {
  const text = `${header}const html = renderToStaticMarkup(createElement(Login));\nconst styles = await ${read("styles.css")};\nassert.match(html, /ログイン/u);\nassert.match(styles, /--primary/u);\n`;
  assert.equal(countSourceAssertions(text), 0);
});

test("Promise.all の分割代入は、tsx・ts を読んだ名前だけを数える", () => {
  const text = `${header}const [home, styles, model] = await Promise.all([\n  ${read("routes/home.tsx")},\n  ${read("styles.css")},\n  ${read("app-shell-model.ts")},\n]);\nassert.match(home, /useSession/u);\nassert.match(styles, /grid/u);\nassert.doesNotMatch(model, /any/u);\n`;
  assert.equal(countSourceAssertions(text), 2);
});

test("読み込み関数・派生した値・繰り返しの変数を通しても数える", () => {
  const text = `${header}const clientApp = new URL("../apps/client/app/", import.meta.url);
const source = (file) => readFile(new URL(file, clientApp), "utf8");
const route = await source("routes/run.tsx");
const block = route.slice(route.indexOf("<Link"));
assert.match(block, /AI結果の一覧へ戻る/u);
for (const [file, text] of await Promise.all(["a.tsx", "b.tsx"].map(async (file) => [file, await source(file)]))) {
  assert.doesNotMatch(text, /localStorage/u, file);
}
const sources = await Promise.all(["c.tsx"].map((file) => source(file)));
sources.forEach((text) => assert.match(text, /BackLink/u));
`;
  assert.equal(countSourceAssertions(text), 3);
});

test("同じ名前でも、別の関数の中で描画結果に付けた変数は数えない", () => {
  const text = `${header}test("source", async () => {\n  const page = await ${read("routes/home.tsx")};\n  assert.match(page, /home/u);\n});\ntest("rendered", () => {\n  const page = render();\n  assert.match(page, /home/u);\n});\n`;
  assert.equal(countSourceAssertions(text), 1);
});

test("オブジェクトのキーがソースの変数名と同じでも、値は汚染しない", () => {
  const text = `${header}const [mail] = await Promise.all([${read("mail-compose/components.tsx")}]);\nconst samples = { mail: "件名" };\nconst html = render(samples.mail);\nassert.match(html, /件名/u);\nassert.match(mail, /TEXT_FIELD_LABELS/u);\n`;
  assert.equal(countSourceAssertions(text), 1);
});

test("assert.match 以外でも、ソースの文字列を includes・正規表現・indexOf で調べる assert を数える", () => {
  const text = `${header}const root = await ${read("root.tsx")};
assert.ok(root.includes("viewport-fit=cover"));
assert(/useSession/u.test(root));
assert.equal(root.indexOf("<Outlet") > 0, true);
const tokens = new Set(root.match(/content="([^"]+)"/u)[1].split(","));
assert.ok(tokens.has("initial-scale=1"));
`;
  assert.equal(countSourceAssertions(text), 4);
});

test("ソースを構文木や検査関数に渡した結果を調べる assert は数えない", () => {
  const text = `${header}const source = await ${read("routes/home.tsx")};
const problems = lint(ts.createSourceFile("home.tsx", source));
for (const problem of problems) assert.match(problem, /ok/u);
assert.deepEqual(routeViolations("home.tsx", source), []);
assert.match(String(source.length), /\\d/u);
`;
  assert.equal(countSourceAssertions(text), 0);
});

test("path.join の分割・基準 URL・git show でアプリのソースを読んでも数える", () => {
  const text = `${header}import path from "node:path";
const joined = await readFile(path.join(root, "apps", "client", "app", "routes", "login.tsx"), "utf8");
const clientRoot = new URL("../apps/client/", import.meta.url);
const based = readFileSync(new URL("app/routes/home.tsx", clientRoot), "utf8");
const committed = execFileSync("git", ["show", \`\${head}:apps/client/app/routes/run.tsx\`], { encoding: "utf8" });
assert.match(joined, /login/u);
assert.match(based, /home/u);
assert.equal(committed, joined);
`;
  assert.equal(countSourceAssertions(text), 3);
});

test("readdir で CSS に絞ったファイルや、CSS を読む helper の値は数えない", () => {
  const text = `${header}const appDirectory = new URL("../apps/client/app/", import.meta.url);
const cssPaths = (await readdir(appDirectory, { recursive: true })).filter((file) => file.endsWith(".css"));
const cssSources = new Map(await Promise.all(cssPaths.map(async (file) => [file, await readFile(new URL(file, appDirectory), "utf8")])));
const source = (file) => readFile(new URL(file, appDirectory), "utf8");
for (const [file, css] of cssSources) assert.doesNotMatch(css, /opacity/u, file);
assert.match(await source("styles.css"), /--primary/u);
assert.match(await source("routes/home.tsx"), /home/u);
`;
  assert.equal(countSourceAssertions(text), 1);
});

test("別ファイルの helper が export した読み込み関数を import して使っても数える", () => {
  const helper = `import { readFile } from "node:fs/promises";\nexport const readClientSource = (file) => readFile(new URL(\`../../apps/client/app/\${file}\`, import.meta.url), "utf8");\nexport function readJson(file) { return readFile(file, "utf8"); }\n`;
  assert.deepEqual([...exportedReaders(helper)], ["readClientSource"]);

  const text = `import assert from "node:assert/strict";\nimport { readClientSource as read, readJson } from "./helpers/source.mjs";\nassert.match(await read("routes/home.tsx"), /home/u);\nassert.match(await readJson("package.json"), /react/u);\n`;
  const resolveExportedReaders = (specifier) => (specifier === "./helpers/source.mjs" ? exportedReaders(helper) : new Set());
  assert.equal(countSourceAssertions(text, { resolveExportedReaders }), 1);
  assert.equal(countSourceAssertions(text), 0);
});

test("TypeScript で書いたテストも数える", () => {
  const text = `${header}const login: string = await ${read("routes/login.tsx")};\nassert.match(login as string, /className/u);\n`;
  assert.equal(countSourceAssertions(text, { fileName: "tests/login.test.ts" }), 1);
});

test("アプリ以外のファイルを readFile しても数えない", () => {
  const text = `${header}const pkg = await readFile(new URL("../apps/client/package.json", import.meta.url), "utf8");\nconst doc = await readFile("docs/verification.md", "utf8");\nassert.match(pkg, /react/u);\nassert.match(doc, /min-dom/u);\n`;
  assert.equal(countSourceAssertions(text), 0);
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
