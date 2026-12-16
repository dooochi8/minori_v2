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

const withoutComments = (source) => source.replace(/\/\*[\s\S]*?\*\//gu, "");

export function themeBlocks(styles) {
  const source = withoutComments(styles);
  assert.equal(source.match(/:root\s*\{/gu)?.length, 1, ":root は1つだけにする");
  return {
    light: tokenBlock(source, ":root"),
    darkOverrides: tokenBlock(source, 'html\\[data-theme="dark"\\]'),
    systemOverrides: tokenBlock(source, '@media\\s*\\(prefers-color-scheme:\\s*dark\\)\\s*\\{\\s*html\\[data-theme="system"\\]'),
  };
}

const declarations = (block) => new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map(([, name, value]) => [name, value]));

function referencedTokens(block, token, found = new Set()) {
  for (const [, name] of (declarations(block).get(token) ?? "").matchAll(/var\((--[\w-]+)/gu)) {
    if (found.has(name)) continue;
    found.add(name);
    referencedTokens(block, name, found);
  }
  return found;
}

function lightOnlyOrigins(styles, lightOnly) {
  const { light, darkOverrides } = themeBlocks(styles);
  const overridden = declarations(darkOverrides);
  const origins = new Map(Object.keys(lightOnly).map((token) => [token, token]));
  for (const token of declarations(light).keys()) {
    if (overridden.has(token) || origins.has(token)) continue;
    const origin = [...referencedTokens(light, token)].find((name) => Object.hasOwn(lightOnly, name));
    if (origin) origins.set(token, origin);
  }
  return origins;
}

export function lightOnlyUsageProblems(styles, lightOnly, sources) {
  const problems = [];
  for (const [token, origin] of lightOnlyOrigins(styles, lightOnly)) {
    const pattern = new RegExp(`${token}(?![\\w-])`, "u");
    for (const [file, source] of sources) {
      if (lightOnly[origin].places.some((place) => file.startsWith(place)) || !pattern.test(withoutComments(source))) continue;
      problems.push(`${file}: ダークの値のない ${token} を使っている（${origin} は ${lightOnly[origin].places.join("・")} だけで使う）`);
    }
  }
  return problems;
}

export function darkCoverageProblems(styles, lightOnly) {
  const { light, darkOverrides, systemOverrides } = themeBlocks(styles);
  const lightTokens = new Set([...declarations(light).keys()].filter((name) => name.startsWith("--color-")));
  const problems = [];
  for (const [theme, block] of [["dark", darkOverrides], ["system", systemOverrides]]) {
    const overridden = declarations(block);
    for (const token of lightTokens) {
      if (overridden.has(token) && Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} は上書きされているので例外の一覧から消す`);
      if (!overridden.has(token) && !Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} にダークの値がない。値を足すか、例外の一覧に理由を書く`);
    }
    for (const token of overridden.keys()) {
      const borrowed = [...referencedTokens(`${light}\n${block}`, token)].filter((name) => Object.hasOwn(lightOnly, name));
      for (const name of borrowed) problems.push(`${theme}: ${token} がダークの値のない ${name} を参照している`);
    }
  }
  for (const [token, { reason, places }] of Object.entries(lightOnly)) {
    if (!lightTokens.has(token)) problems.push(`${token} はライトにないので例外の一覧から消す`);
    if (reason.trim() === "") problems.push(`${token}: 例外の理由を書く`);
    if (places.length === 0) problems.push(`${token}: 使ってよい場所を書く`);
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
