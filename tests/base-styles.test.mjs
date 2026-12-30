import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import test from "node:test";
import { cssRules, declarations } from "./helpers/css-rules.mjs";

const source = (path) => readFileSync(new URL(`../apps/client/app/${path}`, import.meta.url), "utf8");
const baseRules = cssRules(source("styles.css")).filter((rule) => rule.conditions.length === 0);
const valueOf = (rule, property) => declarations(rule?.body ?? "").find(([name]) => name === property)?.[1];
const ruleFor = (rules, selector, property) => rules.find((rule) => rule.selectors.includes(selector) && valueOf(rule, property) !== undefined);

test("押せる部品は touch-action: manipulation でダブルタップの拡大待ちを外す", () => {
  for (const selector of ["a", "button", "input", "select", "textarea", "label", "summary"]) {
    assert.equal(valueOf(ruleFor(baseRules, selector, "touch-action"), "touch-action"), "manipulation", selector);
  }
});

test("タップの色はルートで薄いアクセントにし、自前の押下表示を持つ部品と親で消した部品では出さない", () => {
  assert.equal(valueOf(ruleFor(baseRules, ":root", "-webkit-tap-highlight-color"), "-webkit-tap-highlight-color"), "var(--tap-highlight)");
  assert.match(valueOf(ruleFor(cssRules(source("tokens.css")), ":root", "--tap-highlight"), "--tap-highlight") ?? "", /^color-mix\(in srgb, var\(--color-accent\) \d+%, transparent\)$/u);
  for (const selector of ["button", ".primary-link", ".app-nav a"]) {
    assert.equal(valueOf(ruleFor(baseRules, selector, "-webkit-tap-highlight-color"), "-webkit-tap-highlight-color"), "transparent", selector);
  }
  const inheritedTransparent = [
    ["launch-intro/launch-intro.css", ".launch-intro"],
    ["ai-results/feature-carousel.css", ".feature-carousel__item"],
  ];
  for (const [path, selector] of inheritedTransparent) {
    assert.equal(valueOf(ruleFor(cssRules(source(path)), selector, "-webkit-tap-highlight-color"), "-webkit-tap-highlight-color"), "transparent", `${path} ${selector}`);
  }
  const elementLevel = baseRules.filter((rule) => valueOf(rule, "-webkit-tap-highlight-color") && valueOf(rule, "-webkit-tap-highlight-color") !== "transparent");
  assert.deepEqual(elementLevel.map((rule) => rule.selectors.join(", ")), [":root"], "色付きのタップ色は継承で効かせ、要素ごとに上書きしない");
});

test("日時は等幅の数字で、段落・項目・説明は最後の行が短く残らないように折り返す", () => {
  assert.equal(valueOf(ruleFor(baseRules, "time", "font-variant-numeric"), "font-variant-numeric"), "tabular-nums");
  for (const selector of ["p", "li", "dd"]) {
    assert.equal(valueOf(ruleFor(baseRules, selector, "text-wrap"), "text-wrap"), "pretty", selector);
  }
});

test("下のタブバーが隠す高さは --bottom-navigation-clearance で読み、計算の部品を styles.css の外で使わない", () => {
  const app = new URL("../apps/client/app/", import.meta.url);
  const files = globSync("**/*.css", { cwd: app });
  const users = (part) => files.filter((path) => cssRules(source(path)).some((rule) => declarations(rule.body).some(([, value]) => value.includes(part))));
  assert.deepEqual(users("--bottom-navigation-clearance").sort(), ["compose-screen.css", "styles.css"]);
  for (const part of ["--bottom-navigation-size", "--bottom-navigation-gap"]) assert.deepEqual(users(part), ["styles.css"], part);
});
