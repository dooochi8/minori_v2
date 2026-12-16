import assert from "node:assert/strict";

export function tokenBlock(source, selector) {
  return source.match(new RegExp(`${selector}\\s*\\{(?<block>[^}]+)\\}`, "u"))?.groups?.block ?? "";
}

export function tokenValue(block, token, visited = new Set()) {
  assert.equal(visited.has(token), false, `cyclic token ${token}`);
  visited.add(token);
  const raw = [...block.matchAll(new RegExp(`${token}:\\s*([^;]+);`, "gu"))].at(-1)?.[1];
  assert.ok(raw, `missing token ${token}`);
  const alias = raw.match(/^var\((--[\w-]+)\)$/u)?.[1];
  return alias ? tokenValue(block, alias, visited) : raw;
}

export function themeBlocks(styles) {
  const light = tokenBlock(styles, ":root");
  return {
    light,
    darkOverrides: tokenBlock(styles, 'html\\[data-theme="dark"\\]'),
    systemOverrides: tokenBlock(styles, 'html\\[data-theme="system"\\]'),
  };
}

const colorTokenNames = (block) => new Set([...block.matchAll(/(--color-[\w-]+)\s*:/gu)].map(([, name]) => name));

export function darkCoverageProblems(styles, lightOnly) {
  const { light, darkOverrides, systemOverrides } = themeBlocks(styles);
  const lightTokens = colorTokenNames(light);
  const problems = [];
  for (const [theme, block] of [["dark", darkOverrides], ["system", systemOverrides]]) {
    const overridden = colorTokenNames(block);
    for (const token of lightTokens) {
      if (overridden.has(token) && Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} は上書きされているので例外の一覧から消す`);
      if (!overridden.has(token) && !Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} にダークの値がない。値を足すか、例外の一覧に理由を書く`);
    }
  }
  for (const [token, reason] of Object.entries(lightOnly)) {
    if (!lightTokens.has(token)) problems.push(`${token} はライトにないので例外の一覧から消す`);
    if (reason.trim() === "") problems.push(`${token}: 例外の理由を書く`);
  }
  return problems;
}

function relativeLuminance(hex) {
  const channels = hex.match(/[0-9a-f]{2}/giu).map((value) => Number.parseInt(value, 16) / 255);
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

export function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
