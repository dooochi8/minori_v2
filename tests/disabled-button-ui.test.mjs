import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";
import { cssRules, splitTopLevel } from "./helpers/css-rules.mjs";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

const appDirectory = new URL("../apps/client/app/", import.meta.url);
const cssPaths = (await readdir(appDirectory, { recursive: true })).filter((path) => path.endsWith(".css"));
const cssSources = new Map(await Promise.all(cssPaths.map(async (path) => [path, await readFile(new URL(path, appDirectory), "utf8")])));
const styles = cssSources.get("styles.css");

const DISABLED_LOOK = /(?:^|[;\s])(?:opacity|filter|cursor|color|background(?:-color)?|border(?:-color)?|box-shadow|outline(?:-color|-style)?)\s*:/u;

const isDisabledButtonSelector = (selector) =>
  /:disabled|\[disabled\]|\[aria-disabled/u.test(selector.replace(/:not\([^)]*\)/gu, "")) && !/\b(?:textarea|select|input)(?::disabled|\[)/u.test(selector);

const globalDisabledRule = () => cssRules(styles).find((rule) => rule.selectors.length === 1 && rule.selectors[0] === "button:disabled");

const themes = () => {
  const { light, darkOverrides, systemOverrides } = themeBlocks(cssSources.get("tokens.css"));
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

const withoutNegations = (selector) => selector.replace(/:not\((?:[^()]|\([^()]*\))*\)/gu, "");
const pressedSubject = (selector) => splitTopLevel(selector, /[\s>+~]/u).filter((compound) => withoutNegations(compound).includes(":active")).at(-1);
const EXCLUDES_DISABLED = /:not\(:disabled\)|:not\(:disabled,\s*\[aria-disabled="true"\]\)/u;
const EXCLUDES_ARIA_DISABLED = /:not\(\[aria-disabled="true"\]\)|:not\(:disabled,\s*\[aria-disabled="true"\]\)/u;
const subjectIsLink = (subject) => /^a(?=[:.[]|$)/u.test(subject);
const pressScaleRules = (rules) => rules.filter(({ body, conditions }) => PRESS_SCALE.test(body) && !conditions.some((condition) => REDUCED_MOTION.test(condition)));

test("押した対象の読み取りは、:not() の中の :active と結合子を区別し、同じ意味の除外の書き方を受け付ける", () => {
  assert.equal(pressedSubject(".p:not(:disabled) .b:active"), ".b:active");
  assert.equal(pressedSubject(".card>.b:active"), ".b:active");
  assert.equal(pressedSubject(".b:hover:not(:active)"), undefined);
  assert.equal(pressedSubject(".card:active button"), ".card:active");
  assert.ok(EXCLUDES_DISABLED.test('.b:active:not(:disabled, [aria-disabled="true"])'));
  assert.ok(EXCLUDES_ARIA_DISABLED.test('.b:active:not(:disabled, [aria-disabled="true"])'));
  assert.ok(PRESS_SCALE.test("transform: translateY(1px) scale(0.97);"));
  assert.ok(PRESS_SCALE.test("scale: 0.97;"));
  assert.ok(!PRESS_SCALE.test("scale: none;"));
});

test("押したときに縮む部品ごとのボタンは、disabled と aria-disabled=\"true\" のとき縮まない", () => {
  const missing = [];
  for (const [path, source] of cssSources) {
    for (const { selectors } of pressScaleRules(cssRules(source))) {
      for (const selector of selectors) {
        const subject = pressedSubject(selector);
        if (subject === undefined || subjectIsLink(subject)) continue;
        if (!EXCLUDES_DISABLED.test(subject) || !EXCLUDES_ARIA_DISABLED.test(subject)) missing.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test("押したときに縮む規則は、後ろにある reduced-motion の中の同じセレクタの transform: none で止まる", () => {
  const unmatched = [];
  for (const [path, source] of cssSources) {
    const rules = cssRules(source);
    const resets = rules.filter(({ body, conditions }) => PRESS_RESET.test(body) && conditions.some((condition) => REDUCED_MOTION.test(condition)));
    for (const { selectors, order } of pressScaleRules(rules)) {
      for (const selector of selectors.filter((candidate) => pressedSubject(candidate) !== undefined)) {
        if (!resets.some((reset) => reset.order > order && reset.selectors.includes(selector))) unmatched.push(`${path}: ${selector}`);
      }
    }
  }
  assert.deepEqual(unmatched, []);
});
