import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [styles, invitation, results] = await Promise.all([
  readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/invitations/styles.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/results.css", import.meta.url), "utf8"),
]);

function tokenBlock(source, selector) {
  return source.match(new RegExp(`${selector}\\s*\\{(?<block>[^}]+)\\}`, "u"))?.groups?.block ?? "";
}

function tokenValue(block, token, visited = new Set()) {
  assert.equal(visited.has(token), false, `cyclic token ${token}`);
  visited.add(token);
  const raw = [...block.matchAll(new RegExp(`${token}:\\s*([^;]+);`, "gu"))].at(-1)?.[1];
  assert.ok(raw, `missing token ${token}`);
  const alias = raw.match(/^var\((--[\w-]+)\)$/u)?.[1];
  return alias ? tokenValue(block, alias, visited) : raw;
}

function relativeLuminance(hex) {
  const channels = hex.match(/[0-9a-f]{2}/giu).map((value) => Number.parseInt(value, 16) / 255);
  const linear = channels.map((value) =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

test("招待管理・AI結果の状態tokenはlight/dark/systemで4.5:1を保つ", () => {
  const light = tokenBlock(styles, ":root");
  const darkOverrides = tokenBlock(styles, 'html\\[data-theme="dark"\\]');
  const systemOverrides = tokenBlock(styles, 'html\\[data-theme="system"\\]');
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
    assert.match(source, /var\(--font-primary\)/u);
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
