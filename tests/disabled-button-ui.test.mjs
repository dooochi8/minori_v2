import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

const appDirectory = new URL("../apps/client/app/", import.meta.url);
const cssPaths = (await readdir(appDirectory, { recursive: true })).filter((path) => path.endsWith(".css"));
const cssSources = new Map(await Promise.all(cssPaths.map(async (path) => [path, await readFile(new URL(path, appDirectory), "utf8")])));
const styles = cssSources.get("styles.css");

const DISABLED_LOOK = /(?:^|[;\s])(?:opacity|filter|cursor|color|background(?:-color)?|border(?:-color)?|box-shadow|outline(?:-color|-style)?)\s*:/u;

function cssRules(source) {
  return [...source.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu)]
    .map((match) => ({ selectors: match.groups.selector.split(",").map((selector) => selector.trim()), body: match.groups.body }));
}

const isDisabledButtonSelector = (selector) =>
  /:disabled|\[disabled\]|\[aria-disabled/u.test(selector.replace(/:not\([^)]*\)/gu, "")) && !/\b(?:textarea|select|input)(?::disabled|\[)/u.test(selector);

const globalDisabledRule = () => cssRules(styles).find((rule) => rule.selectors.length === 1 && rule.selectors[0] === "button:disabled");

const themes = () => {
  const { light, darkOverrides, systemOverrides } = themeBlocks(styles);
  return [["light", light], ["dark", `${light}\n${darkOverrides}`], ["system", `${light}\n${systemOverrides}`]];
};

test("無効なボタンの文字はlight/dark/systemで4.5:1、破線の輪郭は周りの面と3:1を保つ", () => {
  for (const [name, theme] of themes()) {
    const textRatio = contrastRatio(tokenValue(theme, "--app-disabled-ink"), tokenValue(theme, "--app-disabled-surface"));
    assert.ok(textRatio >= 4.5, `${name}: --app-disabled-ink on --app-disabled-surface ${textRatio.toFixed(2)}:1`);
    for (const around of ["--app-bg", "--app-surface", "--app-surface-soft", "--app-disabled-surface"]) {
      const ratio = contrastRatio(tokenValue(theme, "--app-disabled-line"), tokenValue(theme, around));
      assert.ok(ratio >= 3, `${name}: --app-disabled-line on ${around} ${ratio.toFixed(2)}:1`);
    }
  }
});

test("共通の button:disabled は無効状態のtokenと、押せるボタンにない破線の輪郭で描き、透明度で薄めない", () => {
  const rule = globalDisabledRule();
  assert.ok(rule, "button:disabled だけを選ぶ共通の rule がない");
  assert.match(rule.body, /var\(--app-disabled-ink\)/u);
  assert.match(rule.body, /var\(--app-disabled-surface\)/u);
  assert.match(rule.body, /outline:\s*1px dashed var\(--app-disabled-line\)/u);
  assert.doesNotMatch(rule.body, /opacity:\s*0/u);
  for (const [path, source] of cssSources) {
    for (const rule of cssRules(source)) {
      if (rule.selectors.some(isDisabledButtonSelector) || !rule.selectors.some((selector) => /button/u.test(selector))) continue;
      assert.doesNotMatch(rule.body, /dashed/u, `${path}: ${rule.selectors.join(", ")} が無効表示と同じ破線を使っている`);
    }
  }
});

test("無効表示は部品ごとの色指定より優先する（共通 rule の見た目の宣言だけが !important）", () => {
  const rule = globalDisabledRule();
  for (const property of ["cursor", "color", "background", "border-color", "box-shadow", "outline", "opacity"]) {
    assert.match(rule.body, new RegExp(`(?:^|[;\\s])${property}:[^;]*!important`, "u"), `${property} が部品の指定に負ける`);
  }
  const buttonImportant = [];
  for (const [path, source] of cssSources) {
    for (const { selectors, body } of cssRules(source)) {
      if (selectors.some((selector) => /button/u.test(selector)) && /!important/u.test(body) && !(path === "styles.css" && selectors.join() === "button:disabled")) {
        buttonImportant.push(`${path}: ${selectors.join(", ")}`);
      }
    }
  }
  assert.deepEqual(buttonImportant, []);
});

test("部品ごとの無効なボタンの指定は、透明度・フィルタ・カーソル・色・面・輪郭で共通の無効表示を変えない", () => {
  const overrides = [];
  for (const [path, source] of cssSources) {
    for (const { selectors, body } of cssRules(source)) {
      const disabledButtons = selectors.filter(isDisabledButtonSelector);
      if (disabledButtons.length === 0 || (path === "styles.css" && selectors.join() === "button:disabled")) continue;
      if (DISABLED_LOOK.test(body)) overrides.push(`${path}: ${disabledButtons.join(", ")}`);
    }
  }
  assert.deepEqual(overrides, []);
});

const PRESS_SCALE = /(?:^|[;\s])transform:\s*scale\(/u;
const PRESS_RESET = /(?:^|[;\s])transform:\s*none/u;
const pressedLink = (selector) => /\ba:active/u.test(selector);

test("押したときに縮む部品ごとのボタンは、disabled と aria-disabled=\"true\" のとき縮まない", () => {
  const missing = [];
  for (const [path, source] of cssSources) {
    for (const { selectors, body } of cssRules(source)) {
      if (!PRESS_SCALE.test(body)) continue;
      for (const selector of selectors.filter((candidate) => candidate.includes(":active") && !pressedLink(candidate))) {
        if (!selector.includes(":not(:disabled)") || !selector.includes(':not([aria-disabled="true"])')) missing.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("押したときに縮む規則は、同じセレクタの transform: none で reduced-motion のとき止まる", () => {
  const unmatched = [];
  for (const [path, source] of cssSources) {
    const rules = cssRules(source);
    const resetSelectors = new Set(rules.filter(({ body }) => PRESS_RESET.test(body)).flatMap(({ selectors }) => selectors));
    for (const { selectors, body } of rules) {
      if (!PRESS_SCALE.test(body)) continue;
      for (const selector of selectors.filter((candidate) => candidate.includes(":active"))) {
        if (!resetSelectors.has(selector)) unmatched.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(unmatched, []);
});
