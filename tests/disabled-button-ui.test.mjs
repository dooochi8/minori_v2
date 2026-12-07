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

const PRESS_SCALE = /(?:^|[;\s])(?:transform:[^;]*\bscale\(|scale:\s*(?!none\b)\S)/u;
const PRESS_RESET = /(?:^|[;\s])transform:\s*none\b/u;
const REDUCED_MOTION = /prefers-reduced-motion:\s*reduce/u;

function splitTopLevel(text, separator) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "(" || character === "[") depth += 1;
    if (character === ")" || character === "]") depth -= 1;
    if (character === separator && depth === 0) {
      parts.push(current.trim());
      current = "";
    } else current += character;
  }
  parts.push(current.trim());
  return parts.filter(Boolean);
}

function contextualRules(source) {
  const text = source.replace(/\/\*[\s\S]*?\*\//gu, "");
  const rules = [];
  const blocks = [];
  let prelude = "";
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (character === "{") {
      const end = text.indexOf("}", index);
      const nextOpen = text.indexOf("{", index + 1);
      if (nextOpen !== -1 && nextOpen < end) {
        blocks.push(prelude.trim());
        prelude = "";
        continue;
      }
      rules.push({ selectors: splitTopLevel(prelude, ","), body: text.slice(index + 1, end), order: rules.length, conditions: [...blocks] });
      prelude = "";
      index = end;
    } else if (character === "}") {
      blocks.pop();
      prelude = "";
    } else prelude += character;
  }
  return rules;
}

const pressedSubject = (selector) => splitTopLevel(selector, " ").filter((compound) => compound.includes(":active")).at(-1);
const subjectIsLink = (subject) => /^a(?=[:.[]|$)/u.test(subject);
const pressScaleRules = (rules) => rules.filter(({ body, conditions }) => PRESS_SCALE.test(body) && !conditions.some((condition) => REDUCED_MOTION.test(condition)));

test("試験の CSS 読み取りは、:is() の中のカンマで割らず、メディアの中か外かと順序を持つ", () => {
  const rules = contextualRules(".x:is(.a, .b):active { transform: scale(0.97); }\n@media (prefers-reduced-motion: reduce) { .x:is(.a, .b):active { transform: none; } }");
  assert.deepEqual(rules.map(({ selectors, order, conditions }) => ({ selectors, order, conditions })), [
    { selectors: [".x:is(.a, .b):active"], order: 0, conditions: [] },
    { selectors: [".x:is(.a, .b):active"], order: 1, conditions: ["@media (prefers-reduced-motion: reduce)"] },
  ]);
  assert.equal(pressedSubject(".p:not(:disabled) .b:active"), ".b:active");
  assert.ok(PRESS_SCALE.test("transform: translateY(1px) scale(0.97);"));
  assert.ok(PRESS_SCALE.test("scale: 0.97;"));
  assert.ok(!PRESS_SCALE.test("scale: none;"));
});

test("押したときに縮む部品ごとのボタンは、disabled と aria-disabled=\"true\" のとき縮まない", () => {
  const missing = [];
  for (const [path, source] of cssSources) {
    for (const { selectors } of pressScaleRules(contextualRules(source))) {
      for (const selector of selectors) {
        const subject = pressedSubject(selector);
        if (subject === undefined || subjectIsLink(subject)) continue;
        if (!subject.includes(":not(:disabled)") || !subject.includes(':not([aria-disabled="true"])')) missing.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("押したときに縮む規則は、後ろにある reduced-motion の中の同じセレクタの transform: none で止まる", () => {
  const unmatched = [];
  for (const [path, source] of cssSources) {
    const rules = contextualRules(source);
    const resets = rules.filter(({ body, conditions }) => PRESS_RESET.test(body) && conditions.some((condition) => REDUCED_MOTION.test(condition)));
    for (const { selectors, order } of pressScaleRules(rules)) {
      for (const selector of selectors.filter((candidate) => candidate.includes(":active"))) {
        if (!resets.some((reset) => reset.order > order && reset.selectors.includes(selector))) unmatched.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(unmatched, []);
});
