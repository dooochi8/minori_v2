import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  buildFeatureMap,
  coverageProblems,
  extractDefinitionUi,
  extractUi,
  moduleCandidates,
  outputJson,
  outputMarkdown,
  parseBackLinkPaths,
  parseNavigation,
  parseRecipe,
  parseRoutes,
  relativeImports,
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

test("ナビゲーションは幅別の2つを同じ5項目で持ち、「園の管理」は園長・副管理者だけに出す", () => {
  assert.deepEqual(map.navigation.map((navigation) => navigation.name), ["メインナビゲーション", "モバイルナビゲーション"]);
  for (const navigation of map.navigation) {
    assert.deepEqual(navigation.items, [
      { label: "ホーム", to: "/" },
      { label: "園の管理", to: "/members", audience: "園長・副管理者のみ" },
      { label: "AI結果", to: "/runs" },
      { label: "園の共有", to: "/shared" },
      { label: "設定", to: "/settings" },
    ]);
  }
});

test("developmentRoutes に入れたルートはすべて開発ビルドのみ、ほかは常に出す画面になる", () => {
  const routes = parseRoutes(`const developmentRoutes = [
  route("ai/sample", "routes/sample.tsx"),
  route("ai/other", "routes/other.tsx"),
];

export default [
  index("routes/home.tsx"),
  ...(import.meta.env.DEV ? developmentRoutes : []),
  route("login", "routes/login.tsx"),
];`);
  assert.deepEqual(routes.map(({ id, availability }) => [id, availability]), [
    ["home", "always"], ["login", "always"], ["sample", "development-only"], ["other", "development-only"],
  ]);
});

test("routes.ts の import.meta.env が developmentRoutes の展開以外の形なら読み取りを止める", () => {
  const unsupported = [
    `export default [...(import.meta.env.DEV ? [route("a", "routes/a.tsx")] : [])];`,
    `export default [...(!import.meta.env.DEV ? [route("a", "routes/a.tsx")] : [])];`,
    `const developmentRoutes = [\n  route("a", "routes/a.tsx"),\n];\n\nexport default [...(import.meta.env.PROD ? [] : developmentRoutes)];`,
    `const developmentRoutes = [\n  route("a", "routes/a.tsx"),\n];\n\nexport default [index("routes/home.tsx")];`,
  ];
  for (const source of unsupported) assert.throws(() => parseRoutes(source), /developmentRoutes/u, source);
});

test("本番ビルドに出さない画面は画面確認用の共通フォームだけ", () => {
  assert.deepEqual(map.screens.filter((screen) => screen.availability !== "always").map((screen) => screen.id), ["shared-form"]);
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

test("文言の表（copy.ts）に置いたボタン名も、button を名前に含むキーと *_BUTTON 定数から抽出する", () => {
  const ui = extractUi(`const RETRY_BUTTON = "利用状態を再確認";\nconst table = { error: { title: "確認できません", retryButton: RETRY_BUTTON }, busy: { note: "待つ", button: "生成中…" }, confirm: { guide: "確かめる", button: "受付を確認" } };`);
  assert.deepEqual(ui.buttons, ["受付を確認", "生成中…", "利用状態を再確認"]);
  assert.deepEqual(ui.headings, []);
});

test("共通の部品へ渡す見出しと、作成画面の定義に書いた見出し・項目名・ボタン名を抽出する", () => {
  assert.deepEqual(extractUi(`<TextGenerateCard heading="劇脚本の生成" note="送信します" /><Card heading={copy.heading} />`).headings, ["劇脚本の生成"]);
  const ui = extractDefinitionUi("app/definition.ts", `const app = { inputs: { season: {\n  hint: "書きます",\n  label: "季節" } }, copy: { inputHeading: "材料を入力", generateButton: "レシピを生成" } };`);
  assert.deepEqual([ui.headings, ui.labels, ui.buttons], [["材料を入力"], ["季節"], ["レシピを生成"]]);
});

test("作成画面の定義から項目名を読めないときは、機能マップから黙って落とさずに失敗する", () => {
  assert.throws(() => extractDefinitionUi("app/definition.ts", `const app = { inputs: { season: { label: SEASON } }, copy: { inputHeading: "材料を入力", generateButton: "レシピを生成" } };`), /app\/definition\.ts から項目名を読めない/u);
  assert.throws(() => extractDefinitionUi("app/definition.ts", `const app = { inputs: { age: { label: "年齢" }, season: { label: SEASON } }, copy: { inputHeading: "材料を入力", generateButton: "レシピを生成" } };`), /から項目名を読めない/u);
  assert.throws(() => extractDefinitionUi("app/definition.ts", `const app = { inputs: { age: { label: "年齢" } }, copy: { inputHeading: "材料を入力", manualHeading, generateHeading: HEADING, generateButton: "生成", regenerateButton: AGAIN } };`), /から見出し・ボタン名を読めない/u);
  assert.throws(() => extractDefinitionUi("app/definition.ts", "export const app = {};"), /見出し・項目名・ボタン名を読めない/u);
});

test("ボタン名を copy.ts に持つ画像の定義だけは、ボタン名がなくても読む", () => {
  const source = (type) => `export const app: ${type}<Field> = { inputs: { theme: { label: "テーマ" } }, copy: { inputHeading: "題材を入力" } };`;
  const ui = extractDefinitionUi("app/definition.ts", source("ImageComposeDefinition"));
  assert.deepEqual([ui.headings, ui.labels, ui.buttons], [["題材を入力"], ["テーマ"], []]);
  assert.throws(() => extractDefinitionUi("app/definition.ts", source("TextComposeDefinition")), /からボタン名を読めない/u);
  assert.throws(() => extractDefinitionUi("app/definition.ts", source("ImageComposeDefinition").replace('"テーマ"', "THEME")), /から項目名を読めない/u);
});

test("画像の定義が持たないボタン名は、image-generation/copy.ts から読める", async () => {
  const { buttons } = extractUi(await readFile(path.join(repositoryRoot, "apps/client/app/image-generation/copy.ts"), "utf8"));
  assert.deepEqual(["ぬりえを生成", "別のぬりえを生成", "イラストを生成", "別のイラストを生成"].filter((name) => !buttons.includes(name)), []);
});

test("機能マップは、共通のフォームと定義で作ったぬりえ・イラストの見出しと項目名を載せる", () => {
  for (const [id, heading, labels] of [["nurie", "ぬりえの題材を入力", ["テーマ", "対象年齢"]], ["illust", "イラストの題材を入力", ["画風", "内容"]]]) {
    const { ui } = map.screens.find((screen) => screen.id === id);
    assert.deepEqual([ui.headings.includes(heading), ui.labels], [true, labels], id);
  }
});

test("機能マップは、定義だけで作った製作レシピの画面の見出し・項目名・ボタン名を載せる", () => {
  const { ui } = map.screens.find((screen) => screen.id === "seisaku");
  assert.deepEqual([ui.headings.includes("製作の材料を入力"), ui.labels.includes("素材"), ui.buttons.includes("製作レシピを生成")], [true, true, true]);
});

test("操作の定数に書いた行き先 to: '/…' もリンクとして抽出する", () => {
  const ui = extractUi(`const BACK = { label: "戻る", to: "/shared" };\nconst CHOOSE = { label: "選ぶ", to: "/#apps-title" };`);
  assert.deepEqual(ui.links, ["/", "/shared"]);
});

test("戻るリンクは行き先の名前を back-link.tsx の表でパスにしてリンクとして抽出する", () => {
  const paths = parseBackLinkPaths(`const FIXED_BACK_LINK_PATHS: { readonly [D in X]: string } = {\n  ホーム: "/",\n  設定: "/settings",\n};\n`);
  assert.deepEqual(paths, { ホーム: "/", 設定: "/settings" });
  const ui = extractUi(`<BackLink destination="設定" />\nback={{ destination: "ホーム" }}\n<BackLink destination="AI結果の詳細" to={detail} />\nconst d = { destination: "garden" };`, paths);
  assert.deepEqual([...ui.links].sort(), ["/", "/settings"]);
  assert.throws(() => parseBackLinkPaths("export function BackLink() {}"), /FIXED_BACK_LINK_PATHS/u);
});

test("AI結果の履歴へのリンクは、園の指定を付けて組み立てる関数から抽出する", () => {
  assert.deepEqual(extractUi("<Link to={aiRunHistoryPath(organizationId)}>AI結果の履歴を開く</Link>").links, ["/runs"]);
  assert.deepEqual(extractUi("<Link to={aiRunDetailPath(runId, organizationId)}>結果を開く</Link>").links, []);
});

test("マークのロゴ BrandLink はホーム / へのリンクとして抽出する", () => {
  assert.deepEqual(extractUi(`<BrandLink size="large" />\n<a href="/register">登録</a>`).links, ["/", "/register"]);
  assert.deepEqual(extractUi(`<a href="/register">登録</a>`).links, ["/register"]);
});

test("ナビゲーションの項目は navItems の並びから読み、園長・副管理者だけの項目に印を付ける", () => {
  const navigationSource = `const A: NavItem = { id: "a", to: "/", label: "ホーム" };\nconst B: NavItem = { id: "b", to: "/b", label: "管理" };\nreturn canManageGarden ? [A, B] : [A];`;
  const navigation = parseNavigation(`<nav className="x" aria-label="下"><NavigationLinks items={items} /></nav><nav aria-label="空"></nav>`, navigationSource);
  assert.deepEqual(navigation, [
    { name: "下", items: [{ label: "ホーム", to: "/" }, { label: "管理", to: "/b", audience: "園長・副管理者のみ" }] },
    { name: "空", items: [] },
  ]);
  assert.throws(() => parseNavigation("<nav aria-label=\"下\"></nav>", "export const x = 1;"), /navItems/u);
  assert.throws(() => parseNavigation("<nav aria-label=\"下\"></nav>", "return canManageGarden ? [A] : [A];"), /A の定義がない/u);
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

test("子要素の中の静的テキストも名前として抽出し、式は除く", () => {
  const ui = extractUi(`
    <label className="field" htmlFor="mail-original-email">
      <span>受信したメール <small>必須</small></span>
      <em>相手から届いたメール本文を貼り付けます。</em>
      <textarea id="mail-original-email" onChange={(event) => set(event.target.value)} />
      {error ? <p role="alert">{error}</p> : null}
    </label>
    <label htmlFor="role">付与するRole<select id="role" value={role}><option value="member">member</option><option value="admin">admin</option></select></label>
    <h1 id="page-title">ことばを育てる場所へ、<br />おかえりなさい。<span>{user.name}</span></h1>
    <button type="button" onClick={() => open(a > b)}><span aria-hidden="true">⌂</span>ホーム</button>
  `);
  assert.deepEqual(ui.labels, ["受信したメール 必須 相手から届いたメール本文を貼り付けます。", "付与するRole"]);
  assert.deepEqual(ui.headings, ["ことばを育てる場所へ、 おかえりなさい。"]);
  assert.deepEqual(ui.buttons, ["⌂ ホーム"]);
});

test("ComposeField の項目名・必須か任意か・説明をラベルとして抽出し、式の項目名は除く", () => {
  const ui = extractUi(`
    <ComposeField {...inputField("reply_points")} label="返信で伝える要点" requirement="必須" hint="「日程OK」など、伝えたい内容を入力します。">
      {(control) => <textarea {...control} value={points} placeholder={"例：\n・持参OK"} onChange={(event) => set(event.currentTarget.value)} />}
    </ComposeField>
    <ComposeField {...inputField("tone")} label="文体・トーン">{(control) => <select {...control}><option value="polite">丁寧</option></select>}</ComposeField>
    <ComposeField {...binding} label={input.label} requirement={input.required ? "必須" : "任意"} hint={input.hint}>{(control) => <input {...control} />}</ComposeField>
  `);
  assert.deepEqual(ui.labels, ["文体・トーン", "返信で伝える要点 必須 「日程OK」など、伝えたい内容を入力します。"]);
});

test("文節で区切った見出しは文節をつないだ名前として抽出し、文節が式なら除く", () => {
  const ui = extractUi(`
    <h1 id="page-title"><PhraseText phrases={["ことばを", "育てる", "場所へ、"]} /><span><PhraseText phrases={["おかえり", "なさい。"]} /></span></h1>
    <h2>見出し<PhraseText phrases={TITLE_PHRASES[kind]} /></h2>
  `);
  assert.deepEqual(ui.headings, ["ことばを育てる場所へ、 おかえりなさい。", "見出し"]);
});

test("文節は前後の地の文とつなげ、文字列でない文節は機能マップを作らずに失敗する", () => {
  assert.deepEqual(extractUi(`<h1>前<PhraseText phrases={["中, ", "[後]"]} />続き</h1>`).headings, ["前中, [後]続き"]);
  assert.deepEqual(extractUi(`<h1>前<PhraseText phrases={TITLE_PHRASES[kind]} />後</h1>`).headings, ["前 後"]);
  assert.throws(() => extractUi(`<h1><PhraseText phrases={['単引用符']} /></h1>`), /二重引用符/u);
});

test("機能マップは mail 画面の入力ラベル「受信したメール」を載せる", () => {
  const mail = map.screens.find((screen) => screen.id === "mail");
  assert.ok(mail.ui.labels.some((label) => label.startsWith("受信したメール")), JSON.stringify(mail.ui.labels));
});

test("import と再 export の相対パスを読み、.js 付きの指定も .ts・.tsx の候補にする", () => {
  const source = 'import { a } from "./a.js";\nexport { b } from "../b";\nimport "./styles.css";\nimport { c } from "@minori/contracts";\n';
  assert.deepEqual(relativeImports(source), ["./a.js", "../b"]);
  assert.deepEqual(relativeImports(source, { styles: true }), ["./a.js", "../b", "./styles.css"]);
  assert.deepEqual(moduleCandidates("apps/client/app/x/y.tsx", "./a.js"), [
    "apps/client/app/x/a", "apps/client/app/x/a.tsx", "apps/client/app/x/a.ts", "apps/client/app/x/a/index.tsx", "apps/client/app/x/a/index.ts",
  ]);
});
