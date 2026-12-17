import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { cssRules, declarations, splitTopLevel } from "./helpers/css-rules.mjs";
import { contrastRatio, themeBlocks, tokenValue } from "./helpers/css-tokens.mjs";

const [styles, tokens, invitation, results] = await Promise.all([
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/tokens.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/results.css", import.meta.url), "utf8"),
]);

test("招待管理・AI結果の状態tokenはlight/dark/systemで4.5:1を保つ", () => {
  const { light, darkOverrides, systemOverrides } = themeBlocks(tokens);
  assert.ok(light.length > 0);
  assert.ok(darkOverrides.length > 0);
  assert.equal(systemOverrides.replace(/\s/gu, ""), darkOverrides.replace(/\s/gu, ""));

  for (const theme of [light, `${light}\n${darkOverrides}`, `${light}\n${systemOverrides}`]) {
    for (const [foreground, background] of [
      ["--app-danger-ink", "--app-danger"],
      ["--app-status-pending", "--app-surface"],
      ["--app-status-success", "--app-surface"],
      ["--app-status-error", "--app-surface"],
      ["--app-error-ink", "--app-error-surface"],
    ]) {
      const ratio = contrastRatio(tokenValue(theme, foreground), tokenValue(theme, background));
      assert.ok(ratio >= 4.5, `${foreground} on ${background}: ${ratio.toFixed(2)}:1`);
    }
  }
});

test("新画面は共通tokenへ接続し、旧色直書きとMincho指定を持たない", () => {
  for (const source of [invitation, results]) {
    assert.doesNotMatch(source, /#[0-9a-f]{3,8}|rgb\(/iu);
    assert.doesNotMatch(source, /Hiragino Mincho|Yu Mincho|serif/u);
    assert.match(styles, /:focus-visible/u);
    assert.match(source, /@media \(hover: hover\) and \(pointer: fine\)/u);
    assert.match(source, /@media \(max-width:/u);
    assert.match(source, /@media \(prefers-reduced-motion: reduce\)/u);
  }
  assert.match(invitation, /var\(--app-danger\)/u);
  assert.match(invitation, /var\(--app-danger-ink\)/u);
  assert.match(invitation, /var\(--app-card-shadow\)/u);
  assert.match(results, /var\(--app-status-pending\)/u);
  assert.match(results, /var\(--app-status-success\)/u);
  assert.match(results, /var\(--app-status-error\)/u);
  assert.match(results, /var\(--app-error-border\)/u);
  assert.match(results, /var\(--app-list-shadow\)/u);
});

test("新画面の操作部は44px以上で、招待入力は16pxかつ状態別スタイルを持つ", () => {
  for (const source of [invitation, results]) {
    assert.match(source, /min-height:\s*2\.75rem/u);
    assert.match(source, /:hover/u);
    assert.match(source, /:active/u);
    assert.match(source, /:disabled/u);
    assert.match(source, /:focus-visible/u);
  }
  assert.match(invitation, /\.management-field input,[\s\S]*?font-size:\s*1rem/u);
});

const appDirectory = new URL("../apps/client/app/", import.meta.url);
const allCss = readdirSync(appDirectory, { recursive: true })
  .filter((file) => file.endsWith(".css"))
  .map((file) => [file, readFileSync(new URL(file, appDirectory), "utf8")]);
const headingSubject = (selector) => /^h[1-6](?=[:.[]|$)/u.test(splitTopLevel(selector, /[\s>+~]/u).at(-1) ?? "");

test("見出しは画面ごとに書体を差し替えず、大きさは見出しの段のトークンで決める", () => {
  const fontOverrides = [];
  const rawSizes = [];
  for (const [file, source] of allCss) {
    for (const { selectors, body } of cssRules(source)) {
      const headings = selectors.filter(headingSubject);
      if (headings.length === 0 || (file === "styles.css" && selectors.join() === "h1,h2,h3")) continue;
      if (/(?:^|[;\s])font(?:-family)?\s*:/u.test(body)) fontOverrides.push(`${file}: ${headings.join(", ")}`);
      const size = body.match(/(?:^|[;\s])font-size\s*:\s*([^;]+)/u)?.[1].trim();
      if (size !== undefined && !/^var\(--font-size-[a-z-]+\)$/u.test(size)) rawSizes.push(`${file}: ${headings.join(", ")} ${size}`);
    }
  }
  assert.deepEqual(fontOverrides, []);
  assert.deepEqual(rawSizes, ["styles.css: .home-hero h1 clamp(1.5rem, 3vw, 2.25rem)"]);
});

test("作成画面の結果待ちの空き枠は枠線と光を使わず落ち着いた面で場所を取り、生成中の光だけを残す", () => {
  const rules = cssRules(readFileSync(new URL("../apps/client/app/compose-screen.css", import.meta.url), "utf8"));
  const wide = rules.filter((rule) => rule.conditions.some((condition) => condition.startsWith("@container")));
  const emptyPanels = wide.filter((rule) => rule.selectors.some((selector) => selector.startsWith(".compose-layout__result:empty")));
  const idle = emptyPanels.find((rule) => rule.selectors.includes(".compose-layout__result:empty"));
  const busyPanel = emptyPanels.find((rule) => rule.selectors.includes(".compose-layout__result:empty[data-busy]"));
  const minHeight = (rule) => declarations(rule?.body ?? "").find(([property]) => property === "min-height")?.[1];
  assert.ok(minHeight(idle), "空き枠は高さを取る");
  assert.equal(minHeight(busyPanel), minHeight(idle), "生成を始めても空き枠の高さを変えない");
  assert.match(idle.body, /background:\s*color-mix\(in srgb, var\(--color-surface-soft\)/u);
  for (const rule of emptyPanels) {
    for (const [property, value] of declarations(rule.body)) {
      if (/^border(?!-radius)/u.test(property)) assert.match(value, /\btransparent\b/u, `${rule.selectors.join(", ")} の ${property}`);
      assert.doesNotMatch(`${property}: ${value}`, /^(?:outline|box-shadow)\b|gradient\(|--color-(?:bg|busy|accent)-glow/u, `${rule.selectors.join(", ")} の ${property}`);
    }
  }
  const busyGlow = rules.find((rule) => rule.conditions.length === 0 && rule.selectors.includes(".compose-layout__result[data-busy]::before"));
  assert.match(busyGlow?.body ?? "", /radial-gradient\(/u);
});
