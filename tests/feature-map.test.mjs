import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  buildFeatureMap,
  coverageProblems,
  extractUi,
  outputJson,
  outputMarkdown,
  parseNavigation,
  parseRecipe,
  parseRoutes,
  recipesDirectory,
  renderJson,
  renderMarkdown,
  repositoryRoot,
} from "../scripts/feature-map.mjs";

const map = await buildFeatureMap();

test("生成した機能マップはコミット済みのファイルと一致する", async () => {
  assert.equal(await readFile(path.join(repositoryRoot, outputJson), "utf8"), renderJson(map), `${outputJson} が古い。node scripts/feature-map.mjs --write`);
  assert.equal(await readFile(path.join(repositoryRoot, outputMarkdown), "utf8"), renderMarkdown(map), `${outputMarkdown} が古い。node scripts/feature-map.mjs --write`);
});

test("全画面がいずれかの検証レシピに属し、レシピは実在する画面だけを参照する", () => {
  assert.deepEqual(map.problems, []);
  for (const screen of map.screens) assert.ok(screen.recipes.length > 0, screen.id);
});

test("ルート定義の全ルートが画面として載り、画面IDは重複しない", async () => {
  const routes = parseRoutes(await readFile(path.join(repositoryRoot, "apps/client/app/routes.ts"), "utf8"));
  assert.deepEqual(map.screens.map((screen) => screen.path), routes.map((route) => route.path));
  assert.equal(new Set(map.screens.map((screen) => screen.id)).size, map.screens.length);
  for (const screen of map.screens) assert.match(screen.title ?? "", / \| minori$/u, `${screen.id} の meta title`);
});

test("Feature Manifest の各機能を画面へ対応づけ、画面がない機能を検出事項に出す", () => {
  for (const entry of map.manifest) {
    const screen = map.screens.find((candidate) => candidate.path === entry.route);
    assert.equal(entry.screen, screen?.id ?? null, entry.featureId);
    if (!screen) assert.ok(map.findings.some((finding) => finding.includes(entry.featureId)), entry.featureId);
  }
});

test("ナビゲーションは幅別の2つを同じ4項目で持つ", () => {
  assert.deepEqual(map.navigation.map((navigation) => navigation.name), ["メインナビゲーション", "モバイルナビゲーション"]);
  for (const navigation of map.navigation) {
    assert.deepEqual(navigation.items, [
      { label: "ホーム", to: "/" },
      { label: "園の管理", to: "/members" },
      { label: "AI結果", to: "/runs" },
      { label: "設定", to: "/settings" },
    ]);
  }
});

test("ルートを追加すると担当レシピのない画面として検出し、削除するとレシピの参照切れを検出する", () => {
  const screens = parseRoutes(`export default [index("routes/home.tsx"), route("login", "routes/login.tsx"), route("new-page", "routes/new-page.tsx")];`);
  const recipes = [
    parseRecipe("a.md", "---\nfeature: shell\nscreens: home, login\n---\n\n# 枠\n"),
  ];
  assert.deepEqual(coverageProblems(screens, recipes), ["画面 new-page（/new-page）を担当する検証レシピがない"]);

  const removed = parseRoutes(`export default [index("routes/home.tsx")];`);
  assert.deepEqual(coverageProblems(removed, recipes), ["a.md: 存在しない画面 login を参照している"]);
});

test("レシピの front matter と見出しの欠落・機能IDの重複を拒否する", () => {
  const screens = parseRoutes(`export default [index("routes/home.tsx")];`);
  const problems = coverageProblems(screens, [
    parseRecipe("a.md", "# 見出しだけ\n"),
    parseRecipe("b.md", "---\nfeature: x\nscreens: home\n---\n"),
    parseRecipe("c.md", "---\nfeature: x\nscreens: home\n---\n\n# 重複\n"),
  ]);
  assert.deepEqual(problems, [
    "a.md: front matter に feature がない",
    "a.md: screens が空",
    "b.md: H1 の見出しがない",
    "c.md: feature x が b.md と重複",
  ]);
});

test("静的な見出し・ボタン・ラベル・aria-label・リンクだけを抽出する", () => {
  const ui = extractUi(`
    <h1 id="t">園の管理</h1>
    <h2>{dynamic}</h2>
    <button type="button" onClick={() => go(a > b)}>
      招待を送信
    </button>
    <button type="submit">{busy ? "送信中" : "送信"}</button>
    <label htmlFor="email">メールアドレス</label>
    <nav aria-label="メインナビゲーション"><Link to="/members?x=1">a</Link><a href="/login">b</a></nav>
  `);
  assert.deepEqual(ui, {
    headings: ["園の管理"],
    buttons: ["招待を送信"],
    labels: ["メールアドレス"],
    ariaLabels: ["メインナビゲーション"],
    links: ["/login", "/members"],
  });
});

test("ナビゲーションのラベルは装飾記号を除いて読む", () => {
  const navigation = parseNavigation(`<nav className="x" aria-label="下"><SessionActivityLink to="/" onUserAction={f}><span aria-hidden="true">⌂</span><span className="l">ホーム</span></SessionActivityLink></nav>`);
  assert.deepEqual(navigation, [{ name: "下", items: [{ label: "ホーム", to: "/" }] }]);
});

test("検証レシピは決められた4つのH2をこの順に持つ", async () => {
  const directory = path.join(repositoryRoot, recipesDirectory);
  const names = (await readdir(directory)).filter((name) => name.endsWith(".md") && name !== "README.md");
  assert.ok(names.length > 0);
  for (const name of names) {
    const text = await readFile(path.join(directory, name), "utf8");
    const headings = [...text.matchAll(/^## (.+)$/gmu)].map((match) => match[1]);
    assert.deepEqual(headings, ["Sub-features", "How to get to it (user POV)", "Driving it with verify-app", "Gotchas"], name);
    assert.match(text, /\nPreconditions:\n/u, name);
  }
});
