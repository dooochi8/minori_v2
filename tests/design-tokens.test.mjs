import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { FONTS, headingCharacters, missingCharacters } from "../scripts/build-fonts.mjs";
import { run } from "../scripts/harness-check.mjs";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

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
const SURFACES = ["--color-bg", "--color-surface", "--color-surface-soft", "--color-surface-input", "--color-accent-weak", "--color-warn-bg"];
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
const APPS = ["mail", "seisaku", "nurie", "illust", "youroku", "geki", "all"];
const PARTS = ["--color-control-line", "--color-focus", "--color-disabled-line", "--color-err-line"];

const ratio = (theme, foreground, background) => contrastRatio(tokenValue(theme, foreground), tokenValue(theme, background));

test("日だまりの基本色を tokens.css に持ち、root で styles.css より先に読み込む", () => {
  for (const [token, value] of [
    ["--color-bg", "#FFF3E6"], ["--color-surface", "#FFFFFF"], ["--color-ink", "#3B2A20"], ["--color-ink-muted", "#74604F"],
    ["--color-accent", "#B8551F"], ["--color-on-accent", "#FFFFFF"], ["--color-line", "#F1DCC6"],
  ]) assert.equal(tokenValue(light, token), value, token);
  assert.equal(tokenValue(light, "--radius-card"), "1.75rem");
  assert.equal(tokenValue(light, "--radius-pill"), "999px");
  assert.equal(tokenValue(light, "--shadow-card"), "0 1.125rem 2.5rem rgb(184 85 31 / 9%)");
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
    for (const [foreground, background] of [...STATUS_TEXT, ...FILLS]) {
      assert.ok(ratio(theme, foreground, background) >= 4.5, `${name}: ${foreground} on ${background}`);
    }
    for (const app of APPS) {
      assert.ok(ratio(theme, `--color-app-${app}-ink`, `--color-app-${app}-bg`) >= 4.5, `${name}: ${app}`);
      assert.ok(ratio(theme, "--color-on-accent", `--color-app-${app}-ink`) >= 4.5, `${name}: on ${app}`);
    }
    for (const part of PARTS) {
      for (const background of ["--color-bg", "--color-surface", "--color-surface-soft"]) {
        assert.ok(ratio(theme, part, background) >= 3, `${name}: ${part} on ${background}`);
      }
    }
  }
});

test("旧来の色・影・書体の名前は新しいトークンの別名として残る", () => {
  const legacy = [...light.matchAll(/(--(?:app|primary|accent|neutral|status)-[\w-]+|--font-(?:primary|english|number)):\s*([^;]+);/gu)]
    .filter(([, name]) => !/^--app-(?:dialog|button|touch|inline)-/u.test(name));
  assert.ok(legacy.length >= 50, `${legacy.length}`);
  for (const [, name, value] of legacy) assert.match(value, /^var\(--(?:color|font|shadow|gradient)-[\w-]+\)$/u, name);
});

test("トークンは tokens.css だけで定義し、色・影は他の CSS で :root に置かない", () => {
  for (const file of cssFiles.filter((name) => name !== "tokens.css")) {
    assert.doesNotMatch(read(file), /^\s*--(?:color|radius|shadow|ring|space|font)-[\w-]+\s*:/mu, file);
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
});

test("見出しの書体は、画面のソースに出てくる文字をすべて含む", () => {
  const built = read("fonts/heading-subset.txt");
  assert.deepEqual(missingCharacters(headingCharacters(), built), [], "node scripts/build-fonts.mjs で作り直す");
  assert.deepEqual(missingCharacters("見出しの文字", "見出し"), ["の", "文", "字"]);
});

test("CSS の生の色・角丸・影を足すと harness が落ち、tokens.css だけは通す", () => {
  const sandbox = mkdtempSync(path.join(tmpdir(), "design-tokens-"));
  try {
    const rules = repository.rules.filter((rule) => rule.id.startsWith("raw-css-"));
    assert.deepEqual(rules.map((rule) => rule.id), ["raw-css-color", "raw-css-radius", "raw-css-shadow"]);
    writeFileSync(path.join(sandbox, "harness.config.json"), JSON.stringify({ include: ["apps/client/app/**/*.css"], rules }));
    mkdirSync(path.join(sandbox, "apps/client/app/home"), { recursive: true });
    writeFileSync(path.join(sandbox, "apps/client/app/tokens.css"), ":root { --color-ink: #3B2A20; --radius-card: 1.75rem; --shadow-card: 0 1px 2px rgb(0 0 0 / 10%); }\n");
    writeFileSync(path.join(sandbox, "apps/client/app/home/styles.css"), ".card { color: var(--color-ink); border-radius: var(--radius-card); box-shadow: var(--shadow-card); }\n");
    assert.equal(run(["--root", sandbox], () => {}), 0);

    writeFileSync(path.join(sandbox, "apps/client/app/home/styles.css"), ".card { color: #3B2A20; border-radius: 1rem; box-shadow: 0 1px 2px var(--color-ink); }\n");
    const output = [];
    assert.equal(run(["--root", sandbox], (line) => output.push(line)), 1);
    for (const id of ["raw-css-color", "raw-css-radius", "raw-css-shadow"]) assert.match(output.join("\n"), new RegExp(`\\[${id}\\] apps/client/app/home/styles\\.css`, "u"));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});
