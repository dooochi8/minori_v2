import assert from "node:assert/strict";
import test from "node:test";

import {
  allowlistPath,
  collectCounts,
  compareCounts,
  countSourceAssertions,
  loweredAllowlist,
  parseAllowlist,
  readAllowlistValue,
} from "../scripts/source-assertions.mjs";

const header = `import assert from "node:assert/strict";\nimport { readFile } from "node:fs/promises";\n`;
const read = (file) => `readFile(new URL("../apps/client/app/${file}", import.meta.url), "utf8")`;

test("リポジトリのテストは、許可リストの件数を超えてアプリのソースを文字列で調べない", async (t) => {
  const [counts, value] = await Promise.all([collectCounts(), readAllowlistValue()]);
  const { limits, problems: shapeProblems } = parseAllowlist(value);
  assert.deepEqual(shapeProblems, []);
  const { problems, lowerable } = compareCounts({ counts, limits });
  assert.deepEqual(problems, []);
  for (const notice of lowerable) t.diagnostic(notice);
});

test("新しいテストが tsx を readFile して assert.match すると失敗し、min-dom か drive を示す", () => {
  const text = `${header}const login = await ${read("routes/login.tsx")};\nassert.match(login, /className="primary"/u);\nassert.doesNotMatch(login, /useEffect/u);\n`;
  const count = countSourceAssertions(text);
  assert.equal(count, 2);

  const { problems } = compareCounts({ counts: new Map([["tests/login-ui.test.mjs", count]]), limits: new Map() });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^tests\/login-ui\.test\.mjs が.*2 件ある（上限 0）.*min-dom で描画した結果か drive シナリオ/u);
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

test("アプリ以外のファイルを readFile しても数えない", () => {
  const text = `${header}const pkg = await readFile(new URL("../apps/client/package.json", import.meta.url), "utf8");\nconst doc = await readFile("docs/verification.md", "utf8");\nassert.match(pkg, /react/u);\nassert.match(doc, /min-dom/u);\n`;
  assert.equal(countSourceAssertions(text), 0);
});

test("許可リストのファイルが上限を超えると失敗し、減ったときは下げ方を示すだけにする", () => {
  const limits = new Map([["tests/a.test.mjs", 3], ["tests/b.test.mjs", 2], ["tests/c.test.mjs", 1]]);
  const counts = new Map([["tests/a.test.mjs", 4], ["tests/b.test.mjs", 1]]);
  const { problems, lowerable } = compareCounts({ counts, limits });

  assert.equal(problems.length, 1);
  assert.match(problems[0], /^tests\/a\.test\.mjs が.*4 件ある（上限 3）/u);
  assert.deepEqual(lowerable, [
    "tests/b.test.mjs は 1 件に減った（上限 2）。node scripts/source-assertions.mjs --write で上限を下げる",
    "tests/c.test.mjs は 0 件になった（上限 1）。node scripts/source-assertions.mjs --write で許可リストから外す",
  ]);
});

test("--write の許可リストは上限を下げ、0 件のファイルを外し、上げも足しもしない", () => {
  const limits = new Map([["tests/b.test.mjs", 2], ["tests/a.test.mjs", 3], ["tests/c.test.mjs", 1]]);
  const counts = new Map([["tests/a.test.mjs", 5], ["tests/b.test.mjs", 1], ["tests/new.test.mjs", 2]]);
  assert.deepEqual(loweredAllowlist({ counts, limits }), { files: { "tests/a.test.mjs": 3, "tests/b.test.mjs": 1 } });
});

test("許可リストの形が違うと、直し方を示して失敗する", () => {
  assert.deepEqual(parseAllowlist([]).problems, [`${allowlistPath} は { "files": { "<パス>": <件数> } } の形にする`]);
  assert.deepEqual(parseAllowlist({ files: { "tests/a.test.mjs": 0, "tests/b.test.mjs": "2" } }).problems, [
    `${allowlistPath} の tests/a.test.mjs の件数 0 は1以上の整数にする`,
    `${allowlistPath} の tests/b.test.mjs の件数 "2" は1以上の整数にする`,
  ]);
});
