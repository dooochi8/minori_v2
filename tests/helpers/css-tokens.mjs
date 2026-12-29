import assert from "node:assert/strict";

function tokenBlocks(source, selector) {
  return [...source.matchAll(new RegExp(`${selector}\\s*\\{(?<block>[^}]+)\\}`, "gu"))].map((match) => match.groups.block);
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

const SELECTORS = {
  light: ":root",
  dark: 'html\\[data-theme="dark"\\]',
  system: '@media\\s*\\(prefers-color-scheme:\\s*dark\\)\\s*\\{\\s*html\\[data-theme="system"\\]',
};

export function themeStructureProblems(styles) {
  const source = withoutComments(styles);
  return Object.entries(SELECTORS)
    .map(([theme, selector]) => [theme, tokenBlocks(source, selector).length])
    .filter(([, count]) => count !== 1)
    .map(([theme, count]) => `${theme} のブロックが ${count} 個ある。1つにまとめる`);
}

export function themeBlocks(styles) {
  const source = withoutComments(styles);
  const [light = "", darkOverrides = "", systemOverrides = ""] = Object.values(SELECTORS).map((selector) => tokenBlocks(source, selector)[0]);
  return { light, darkOverrides, systemOverrides };
}

const declarations = (block) => new Map([...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/gu)].map(([, name, value]) => [name, value]));

function parseThemes(styles) {
  const { light, darkOverrides, systemOverrides } = themeBlocks(styles);
  const dark = declarations(darkOverrides);
  const system = declarations(systemOverrides);
  return {
    light: declarations(light),
    overrides: [["dark", dark], ["system", system]],
    hasDarkValue: (token) => dark.has(token) && system.has(token),
  };
}

function referencedTokens(declared, token, stopAt, found = new Set()) {
  for (const [, name] of (declared.get(token) ?? "").matchAll(/var\((--[\w-]+)/gu)) {
    if (found.has(name) || stopAt(name)) continue;
    found.add(name);
    referencedTokens(declared, name, stopAt, found);
  }
  return found;
}

function lightOnlyOrigins({ light, hasDarkValue }, lightOnly) {
  const origins = new Map(Object.keys(lightOnly).map((token) => [token, token]));
  for (const token of light.keys()) {
    if (hasDarkValue(token) || origins.has(token)) continue;
    const origin = [...referencedTokens(light, token, hasDarkValue)].find((name) => Object.hasOwn(lightOnly, name));
    if (origin) origins.set(token, origin);
  }
  return origins;
}

export function lightOnlyUsageProblems(styles, lightOnly, sources) {
  const problems = [];
  for (const [token, { places }] of Object.entries(lightOnly)) {
    for (const place of places) {
      if (![...sources.keys()].some((file) => file.startsWith(place))) problems.push(`${token}: 使ってよい場所 ${place} にファイルがない`);
    }
  }
  for (const [token, origin] of lightOnlyOrigins(parseThemes(styles), lightOnly)) {
    const pattern = new RegExp(`${token}(?![\\w-])`, "u");
    for (const [file, source] of sources) {
      if (lightOnly[origin].places.some((place) => file.startsWith(place)) || !pattern.test(withoutComments(source))) continue;
      problems.push(`${file}: ダークの値のない ${token} を使っている（${origin} は ${lightOnly[origin].places.join("・")} だけで使う）`);
    }
  }
  return problems;
}

export function darkCoverageProblems(styles, lightOnly) {
  const problems = themeStructureProblems(styles);
  const { light, overrides } = parseThemes(styles);
  const colors = [...light.keys()].filter((name) => name.startsWith("--color-"));
  for (const [theme, overridden] of overrides) {
    for (const token of colors) {
      if (overridden.has(token) && Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} は上書きされているので例外の一覧から消す`);
      if (!overridden.has(token) && !Object.hasOwn(lightOnly, token)) problems.push(`${theme}: ${token} にダークの値がない。値を足すか、例外の一覧に理由を書く`);
    }
    const themed = new Map([...light, ...overridden]);
    for (const token of overridden.keys()) {
      for (const name of referencedTokens(themed, token, () => false)) {
        if (Object.hasOwn(lightOnly, name)) problems.push(`${theme}: ${token} がダークの値のない ${name} を参照している`);
      }
    }
  }
  const [, dark] = overrides[0];
  const [, system] = overrides[1];
  for (const token of new Set([...dark.keys(), ...system.keys()])) {
    if (dark.get(token) !== system.get(token)) problems.push(`${token} の値が dark と system で違う`);
  }
  for (const [token, { reason, places }] of Object.entries(lightOnly)) {
    if (!colors.includes(token)) problems.push(`${token} はライトにないので例外の一覧から消す`);
    if (reason.trim() === "") problems.push(`${token}: 例外の理由を書く`);
    if (places.length === 0) problems.push(`${token}: 使ってよい場所を書く`);
  }
  return problems;
}

function linearChannels(hex) {
  return hex.match(/[0-9a-f]{2}/giu)
    .map((value) => Number.parseInt(value, 16) / 255)
    .map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
}

function relativeLuminance(hex) {
  const [red, green, blue] = linearChannels(hex);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function oklab(hex) {
  const [red, green, blue] = linearChannels(hex);
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

export function colorDistance(first, second) {
  const other = oklab(second);
  return Math.hypot(...oklab(first).map((value, index) => value - other[index]));
}

export function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}
