import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CORE6_FEATURE_IDS, isAiRunFeatureId } from "../packages/contracts/dist/index.js";
import { FONTS, displayedText, fileDigest, headingCharacters, missingCharacters, readManifest } from "../scripts/build-fonts.mjs";
import { run } from "../scripts/harness-check.mjs";
import { colorDistance, contrastRatio, darkCoverageProblems, lightOnlyUsageProblems, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

const appDirectory = fileURLToPath(new URL("../apps/client/app/", import.meta.url));
const read = (file) => readFileSync(path.join(appDirectory, file), "utf8");
const tokens = read("tokens.css");
const fonts = read("fonts.css");
const root = read("root.tsx");
const cssFiles = readdirSync(appDirectory, { recursive: true }).filter((file) => file.endsWith(".css"));
const repository = JSON.parse(readFileSync(new URL("../harness.config.json", import.meta.url), "utf8"));

const { light, darkOverrides, systemOverrides } = themeBlocks(tokens);
const themes = [["light", light], ["dark", `${light}\n${darkOverrides}`], ["system", `${light}\n${systemOverrides}`]];

const TEXT = ["--color-ink", "--color-ink-muted", "--color-accent-ink"];
const ACCENT_ON_PAGE_TEXT = [["--color-accent", "--color-bg"], ["--color-accent", "--color-surface"]];
const SURFACES = ["--color-bg", "--color-surface", "--color-surface-soft", "--color-accent-weak", "--color-warn-bg", "--color-input-bg"];
const STATUS_TEXT = [
  ["--color-ok-ink", "--color-ok-bg"], ["--color-ok-ink", "--color-surface"],
  ["--color-warn-ink", "--color-warn-bg"], ["--color-warn-ink", "--color-surface"],
  ["--color-err-ink", "--color-err-bg"], ["--color-err-ink", "--color-surface"],
  ["--color-disabled-ink", "--color-disabled-surface"],
];
const FILLS = [
  ["--color-on-accent", "--color-accent"], ["--color-on-accent", "--color-accent-hover"], ["--color-on-accent", "--color-accent-active"],
  ["--color-on-accent", "--color-ok"], ["--color-on-accent", "--color-warn"],
  ["--color-on-danger", "--color-danger"], ["--color-on-danger", "--color-danger-hover"], ["--color-on-danger", "--color-danger-active"],
];
const NAV_TEXT = [["--color-nav-ink", "--color-nav-bg"], ["--color-nav-pill-ink", "--color-nav-pill"]];
const NAV_PARTS = [["--color-nav-pill", "--color-nav-bg"], ["--color-nav-focus", "--color-nav-bg"], ["--color-control-line", "--color-input-bg"]];
const RUN_APPS = CORE6_FEATURE_IDS.filter(isAiRunFeatureId);
const APPS = [...RUN_APPS, "all"];
const MIN_APP_COLOR_DISTANCE = 0.05;
const PARTS = ["--color-control-line", "--color-focus", "--color-disabled-line", "--color-err-line", "--color-accent", "--color-ok", "--color-warn", "--color-danger"];
const LEGACY = [
  "--primary-main", "--primary-light", "--primary-dark", "--primary-gradient", "--accent-peach", "--accent-yellow", "--accent-coral", "--accent-brown",
  "--neutral-white", "--neutral-black", "--neutral-gray-dark", "--neutral-gray-medium", "--neutral-gray-light", "--neutral-gray-bg",
  "--status-success", "--status-warning", "--status-error", "--chart-bar-primary", "--chart-bar-light", "--chart-bar-secondary", "--chart-bar-accent",
  "--font-primary", "--font-english", "--font-number", "--compose-card-radius",
  "--app-bg", "--app-surface", "--app-surface-soft", "--app-highlight", "--app-ink", "--app-heading", "--app-muted", "--app-label",
  "--app-on-accent", "--app-line", "--app-control-line", "--app-accent", "--app-accent-strong", "--app-focus", "--app-link", "--app-warm",
  "--app-danger", "--app-danger-ink", "--app-success-ink", "--app-success-bg", "--app-error-ink", "--app-error-bg", "--app-status-pending",
  "--app-status-success", "--app-status-error", "--app-error-surface", "--app-error-border", "--app-danger-hover", "--app-danger-active",
  "--app-disabled-surface", "--app-disabled-ink", "--app-disabled-line", "--app-card-shadow", "--app-list-shadow", "--app-shadow",
];

const LIGHT_ONLY = {
  "--color-accent-glow": {
    reason: "起動演出のマーク本体のグラデーションと周りの光（aria-hidden の装飾）にだけ使う。文字のコントラストに関わらないので、ダークでも同じ暖色の光でよい。生成中の文字の上を流れる光は、ダークの値を持つ --color-busy-glow を使う",
    places: ["launch-intro/"],
  },
};
const appSources = new Map(readdirSync(appDirectory, { recursive: true })
  .filter((file) => /\.(?:css|tsx?)$/u.test(file) && file !== "tokens.css")
  .map((file) => [file, read(file)]));

const ratio = (theme, foreground, background) => contrastRatio(tokenValue(theme, foreground), tokenValue(theme, background));

test("日だまりの色（主色は HIRANO-740 の #A65C3A）・角丸・影を tokens.css に持ち、root で styles.css より先に読み込む", () => {
  for (const [token, value] of [
    ["--color-bg", "#FFF3E6"], ["--color-surface", "#FFFFFF"], ["--color-ink", "#3B2A20"], ["--color-ink-muted", "#74604F"],
    ["--color-accent", "#A65C3A"], ["--color-on-accent", "#FFFFFF"], ["--color-line", "#F1DCC6"],
  ]) assert.equal(tokenValue(light, token), value, token);
  assert.equal(tokenValue(light, "--radius-card"), "1.75rem");
  assert.equal(tokenValue(light, "--radius-pill"), "999px");
  assert.equal(tokenValue(light, "--shadow-card"), "0 1px 2px rgb(59 42 32 / 6%), 0 0.375rem 1rem rgb(59 42 32 / 6%)");
  assert.deepEqual(root.match(/import "\.\/(?:fonts|tokens|styles|motion)\.css";/gu), [
    'import "./fonts.css";', 'import "./tokens.css";', 'import "./styles.css";', 'import "./motion.css";',
  ]);
});

test("本文は 4.5:1、大きな文字と部品は 3:1 を light・dark・system で保つ", () => {
  assert.equal(systemOverrides.replace(/\s/gu, ""), darkOverrides.replace(/\s/gu, ""));
  for (const [name, theme] of themes) {
    for (const foreground of TEXT) {
      for (const background of SURFACES) assert.ok(ratio(theme, foreground, background) >= 4.5, `${name}: ${foreground} on ${background}`);
    }
    for (const [foreground, background] of [...STATUS_TEXT, ...FILLS, ...ACCENT_ON_PAGE_TEXT, ...NAV_TEXT]) {
      assert.ok(ratio(theme, foreground, background) >= 4.5, `${name}: ${foreground} on ${background}`);
    }
    for (const [foreground, background] of NAV_PARTS) {
      assert.ok(ratio(theme, foreground, background) >= 3, `${name}: ${foreground} on ${background}`);
    }
    for (const app of APPS) assert.ok(ratio(theme, "--color-on-accent", `--color-app-${app}`) >= 4.5, `${name}: on ${app}`);
    for (const part of PARTS) {
      for (const background of ["--color-bg", "--color-surface", "--color-surface-soft"]) {
        assert.ok(ratio(theme, part, background) >= 3, `${name}: ${part} on ${background}`);
      }
    }
  }
});

test("App の色は1つずつ割り当てられ、どの2つも light・dark・system で見分けられるだけ離れている", () => {
  const styles = read("styles.css");
  for (const app of RUN_APPS) assert.ok(styles.includes(`[data-ai-app="${app}"] { --ai-app-accent: var(--color-app-${app}); }`), app);
  for (const [name, theme] of themes) {
    for (const [index, first] of APPS.entries()) {
      for (const second of APPS.slice(index + 1)) {
        const distance = colorDistance(tokenValue(theme, `--color-app-${first}`), tokenValue(theme, `--color-app-${second}`));
        assert.ok(distance >= MIN_APP_COLOR_DISTANCE, `${name}: ${first} と ${second} が近い（${distance.toFixed(3)}）`);
      }
    }
  }
});

test("明るいテーマのメール返信の App の色は主色を参照し、主色を変えると一緒に変わる（HIRANO-760）", () => {
  const accent = /--color-accent:\s*[^;]+;/u;
  assert.match(light, accent);
  const recolored = light.replace(accent, "--color-accent: #A15A39;");
  assert.equal(tokenValue(recolored, "--color-app-mail"), "#A15A39");
});

test("ライトの --color-* は、dark と system の両方で上書きするか、理由つきの例外に載る", () => {
  assert.deepEqual(darkCoverageProblems(tokens, LIGHT_ONLY), []);
});

test("ダークの値も例外もない色トークンを足すと、dark と system の両方で落ちる", () => {
  const added = tokens.replace(":root {", ":root {\n  --color-new-glow: #FFC79A;");
  assert.deepEqual(darkCoverageProblems(added, LIGHT_ONLY), [
    "dark: --color-new-glow にダークの値がない。値を足すか、例外の一覧に理由を書く",
    "system: --color-new-glow にダークの値がない。値を足すか、例外の一覧に理由を書く",
  ]);
});

test("dark だけで上書きを消すか、コメントにすると dark で落ちる", () => {
  const removed = tokens.replace(/(html\[data-theme="dark"\] \{[^}]*?)\n\s*--color-accent-weak: [^;]+;/u, "$1");
  const commented = tokens.replace(/(html\[data-theme="dark"\] \{[^}]*?)(--color-accent-weak: [^;]+;)/u, "$1/* $2 */");
  for (const source of [removed, commented]) {
    assert.deepEqual(darkCoverageProblems(source, LIGHT_ONLY), [
      "dark: --color-accent-weak にダークの値がない。値を足すか、例外の一覧に理由を書く",
      "--color-accent-weak の値が dark と system で違う",
    ]);
  }
});

test("system の上書きが prefers-color-scheme: dark の外にあると、system の全色で落ちる", () => {
  const problems = darkCoverageProblems(tokens.replace("prefers-color-scheme: dark", "prefers-color-scheme: light"), LIGHT_ONLY);
  const colors = [...light.matchAll(/(--color-[\w-]+)\s*:/gu)].length;
  assert.equal(problems[0], "system のブロックが 0 個ある。1つにまとめる");
  assert.equal(problems.filter((problem) => problem.startsWith("system: ")).length, colors - Object.keys(LIGHT_ONLY).length);
  assert.equal(problems.filter((problem) => problem.startsWith("dark: ")).length, 0);
});

test("dark や system のブロックを後ろにもう1つ足すと落ちる", () => {
  const appended = `${tokens}\nhtml[data-theme="dark"] { --color-busy-glow: var(--color-accent-glow); }\n@media (prefers-color-scheme: dark) { html[data-theme="system"] { --color-busy-glow: var(--color-accent-glow); } }\n`;
  assert.deepEqual(darkCoverageProblems(appended, LIGHT_ONLY), ["dark のブロックが 2 個ある。1つにまとめる", "system のブロックが 2 個ある。1つにまとめる"]);
  assert.deepEqual(darkCoverageProblems(`${tokens}\n:root { --color-late: #FFFFFF; }\n`, LIGHT_ONLY), ["light のブロックが 2 個ある。1つにまとめる"]);
});

test("dark と system で上書きの値が違うと落ちる", () => {
  const darkOnly = tokens.replace('html[data-theme="dark"] {', 'html[data-theme="dark"] {\n  --chart-bar-light: var(--color-accent);');
  assert.deepEqual(darkCoverageProblems(darkOnly, LIGHT_ONLY), ["--chart-bar-light の値が dark と system で違う"]);
});

test("ダークの上書きが、ダークの値のない例外のトークンを参照すると落ちる", () => {
  const borrowed = tokens.replaceAll("--color-busy-glow: #FFF1E6;", "--color-busy-glow: color-mix(in srgb, var(--color-accent-glow) 40%, transparent);");
  assert.deepEqual(darkCoverageProblems(borrowed, LIGHT_ONLY), [
    "dark: --color-busy-glow がダークの値のない --color-accent-glow を参照している",
    "system: --color-busy-glow がダークの値のない --color-accent-glow を参照している",
  ]);
});

test("例外の一覧が実際と食い違うと落ちる", () => {
  const stale = { "--color-accent": { reason: "上書きがあるのに例外", places: ["launch-intro/"] }, "--color-gone": { reason: "ライトにない", places: ["launch-intro/"] } };
  assert.deepEqual(darkCoverageProblems(tokens, { ...LIGHT_ONLY, ...stale }), [
    "dark: --color-accent は上書きされているので例外の一覧から消す",
    "system: --color-accent は上書きされているので例外の一覧から消す",
    "--color-gone はライトにないので例外の一覧から消す",
  ]);
  assert.deepEqual(darkCoverageProblems(tokens, { "--color-accent-glow": { reason: " ", places: [] } }), [
    "--color-accent-glow: 例外の理由を書く",
    "--color-accent-glow: 使ってよい場所を書く",
  ]);
  assert.deepEqual(lightOnlyUsageProblems(tokens, { "--color-accent-glow": { reason: "改名前", places: ["launch-old/"] } }, appSources)
    .filter((problem) => problem.startsWith("--color-accent-glow:")), ["--color-accent-glow: 使ってよい場所 launch-old/ にファイルがない"]);
});

test("ダークの値のない例外のトークンと、その上書きのない別名は、決めた場所の外で使わない", () => {
  assert.deepEqual(lightOnlyUsageProblems(tokens, LIGHT_ONLY, appSources), []);
  const misuse = new Map([
    ["compose/compose-screen.css", ".busy { background: var(--color-accent-glow); }"],
    ["home/chart.css", ".bar { fill: var(--chart-bar-light); }"],
    ["home/busy.css", ".busy { background: var(--color-busy-glow); }"],
    ["launch-intro/launch-intro.css", ".glow { background: var(--color-accent-glow); }"],
  ]);
  const darkAlias = tokens.replace(":root {", ":root {\n  --app-busy: var(--color-busy-glow);");
  assert.deepEqual(lightOnlyUsageProblems(darkAlias, LIGHT_ONLY, new Map([...misuse, ["home/app-busy.css", ".busy { background: var(--app-busy); }"]])),
    lightOnlyUsageProblems(tokens, LIGHT_ONLY, misuse));
  assert.deepEqual(lightOnlyUsageProblems(tokens, LIGHT_ONLY, misuse), [
    "compose/compose-screen.css: ダークの値のない --color-accent-glow を使っている（--color-accent-glow は launch-intro/ だけで使う）",
    "home/chart.css: ダークの値のない --chart-bar-light を使っている（--color-accent-glow は launch-intro/ だけで使う）",
  ]);
});

test("置き換え前の変数名は、すべて新しいトークンへの別名として残る", () => {
  for (const name of LEGACY) {
    const value = [...light.matchAll(new RegExp(`${name}:\\s*([^;]+);`, "gu"))].at(-1)?.[1];
    assert.match(value ?? "", /^var\(--(?:color|font|shadow|gradient|radius)-[\w-]+\)$/u, name);
  }
});

test("見出しと英数字の書体は同梱のファイルから読み、外部へ通信しない", () => {
  const sources = [...fonts.matchAll(/url\("([^"]+)"\)/gu)].map(([, url]) => url);
  assert.deepEqual(sources.toSorted(), FONTS.map((font) => `./fonts/${font.output}`).toSorted());
  for (const source of sources) {
    const file = readFileSync(path.join(appDirectory, source));
    assert.equal(file.subarray(0, 4).toString("latin1"), "wOF2", source);
  }
  for (const file of cssFiles) assert.doesNotMatch(read(file), /https?:\/\/|fonts\.(?:googleapis|gstatic)/u, file);
  assert.match(tokens, /--font-heading:\s*"Zen Kaku Gothic New", var\(--font-body\);/u);
  assert.match(tokens, /--font-latin:\s*"Outfit",/u);
  const outfit = FONTS.find((font) => font.output === "outfit-latin.woff2");
  const declared = fonts.match(/font-family: "Outfit";[^}]*unicode-range:\s*([^;]+);/u)?.[1];
  assert.equal(declared?.replace(/\s/gu, ""), outfit.unicodes);
});

test("見出しの書体は、画面のソースの文字列に出る文字をすべて含み、記録どおりのファイルである", () => {
  const manifest = readManifest();
  assert.deepEqual(missingCharacters(headingCharacters(), manifest.characters), [], "node scripts/build-fonts.mjs で作り直す");
  for (const font of FONTS) assert.equal(fileDigest(font.output), manifest.files[font.output], `${font.output} が manifest.json と違う`);
});

test("書体に入れる文字は、文字列と JSX の文言から集め、コメントは数えない", () => {
  const source = "// 鬱\nconst label = `見${1}出`;\nexport const View = () => <h1 title=\"題\">園の名前</h1>;\n";
  assert.equal(displayedText("view.tsx", source), "見出題園の名前");
  assert.deepEqual(missingCharacters("見出しの文字", "見出し"), ["の", "文", "字"]);
});

test("CSS の生の色・角丸・影とトークンの定義を足すと harness が落ち、tokens.css だけは通す", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "design-tokens-"));
  const ids = ["css-token-definition", "raw-css-color", "raw-css-radius", "raw-css-shadow"];
  try {
    const rules = repository.rules.filter((rule) => ids.includes(rule.id));
    assert.equal(rules.length, ids.length);
    writeFileSync(path.join(sandbox, "harness.config.json"), JSON.stringify({ include: ["apps/client/app/**/*.css"], rules }));
    mkdirSync(path.join(sandbox, "apps/client/app/home"), { recursive: true });
    writeFileSync(path.join(sandbox, "apps/client/app/tokens.css"), ":root { --color-ink: #3B2A20; --radius-card: 1.75rem; --shadow-card: 0 1px 2px rgb(0 0 0 / 10%); }\n");
    writeFileSync(path.join(sandbox, "apps/client/app/home/styles.css"), ".card { color: var(--color-ink); border-radius: var(--radius-card); box-shadow: var(--shadow-card); }\n");
    assert.equal(run(["--root", sandbox], () => {}), 0);

    writeFileSync(path.join(sandbox, "apps/client/app/home/styles.css"), ".card { --color-card: var(--color-ink); color: #3B2A20; border-radius: 1rem; box-shadow: 0 1px 2px var(--color-ink); }\n");
    const output = [];
    assert.equal(run(["--root", sandbox], (line) => output.push(line)), 1);
    for (const id of ids) assert.match(output.join("\n"), new RegExp(`\\[${id}\\] apps/client/app/home/styles\\.css`, "u"));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
