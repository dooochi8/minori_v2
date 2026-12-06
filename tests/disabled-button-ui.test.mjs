import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const appFile = (path) => readFile(new URL(`../apps/client/app/${path}`, import.meta.url), "utf8");

const composeApps = ["mail", "nurie", "illust", "seisaku", "youroku"];
const appDirectory = new URL("../apps/client/app/", import.meta.url);
const cssPaths = (await readdir(appDirectory, { recursive: true })).filter((path) => path.endsWith(".css"));
const cssSources = new Map(await Promise.all(cssPaths.map(async (path) => [path, await appFile(path)])));
const styles = cssSources.get("styles.css");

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
  const linear = channels.map((value) => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(foreground, background) {
  const first = relativeLuminance(foreground);
  const second = relativeLuminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function ruleBody(source, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return source.match(new RegExp(`(?:^|[,}\\s])${escaped}\\s*(?:,[^{]*)?\\{(?<body>[^}]*)\\}`, "u"))?.groups?.body ?? "";
}

const themes = () => {
  const light = tokenBlock(styles, ":root");
  return [
    ["light", light],
    ["dark", `${light}\n${tokenBlock(styles, 'html\\[data-theme="dark"\\]')}`],
    ["system", `${light}\n${tokenBlock(styles, 'html\\[data-theme="system"\\]')}`],
  ];
};

test("無効なボタンの文字はlight/dark/systemで4.5:1、輪郭は周りの面と3:1を保つ", () => {
  for (const [name, theme] of themes()) {
    const surface = tokenValue(theme, "--app-disabled-surface");
    const ink = tokenValue(theme, "--app-disabled-ink");
    const line = tokenValue(theme, "--app-disabled-line");
    const textRatio = contrastRatio(ink, surface);
    assert.ok(textRatio >= 4.5, `${name}: --app-disabled-ink on --app-disabled-surface ${textRatio.toFixed(2)}:1`);
    for (const around of ["--app-bg", "--app-surface", "--app-surface-soft"]) {
      const ratio = contrastRatio(line, tokenValue(theme, around));
      assert.ok(ratio >= 3, `${name}: --app-disabled-line on ${around} ${ratio.toFixed(2)}:1`);
    }
  }
});

test("無効なボタンは主ボタンの色と違う面になり、押せるボタンと見分けられる", () => {
  for (const [name, theme] of themes()) {
    assert.notEqual(tokenValue(theme, "--app-disabled-surface").toUpperCase(), tokenValue(theme, "--app-accent").toUpperCase(), name);
    assert.notEqual(tokenValue(theme, "--app-disabled-ink").toUpperCase(), tokenValue(theme, "--app-on-accent").toUpperCase(), name);
  }
});

test("共通の button:disabled は無効状態のtokenで、部品ごとの色指定より優先して描き、透明度で薄めない", () => {
  const body = ruleBody(styles, "button:disabled");
  assert.match(body, /color:\s*var\(--app-disabled-ink\) !important/u);
  assert.match(body, /background:\s*var\(--app-disabled-surface\) !important/u);
  assert.match(body, /border-color:\s*transparent !important/u);
  assert.match(body, /box-shadow:\s*inset 0 0 0 1px var\(--app-disabled-line\) !important/u);
  assert.match(body, /cursor:\s*not-allowed !important/u);
  assert.doesNotMatch(body, /opacity/u);
});

test("部品ごとの無効なボタンの指定は、透明度・カーソル・色・面で共通の無効表示を変えない", () => {
  const overrides = [];
  for (const [path, source] of cssSources) {
    for (const match of source.replace(/\/\*[\s\S]*?\*\//gu, "").matchAll(/(?<selector>[^{}]+)\{(?<body>[^{}]*)\}/gu)) {
      const selectors = match.groups.selector.split(",").map((selector) => selector.trim());
      const disabledButtons = selectors.filter((selector) => /:disabled/u.test(selector.replace(/:not\(:disabled\)/gu, "")) && !/\b(?:textarea|select|input):disabled/u.test(selector));
      if (disabledButtons.length === 0 || (path === "styles.css" && disabledButtons.includes("button:disabled"))) continue;
      if (/(?:^|[;\s])(?:opacity|cursor|color|background(?:-color)?|border-color|box-shadow)\s*:/u.test(match.groups.body)) overrides.push(`${path}: ${disabledButtons.join(", ")}`);
    }
  }
  assert.deepEqual(overrides, []);
});

test("AI App の生成・コピー・副ボタンは、無効なときに押し込みの動きを出さない", () => {
  for (const app of composeApps) {
    const source = cssSources.get(`${app}-compose/styles.css`);
    for (const part of ["generate", "copy", "secondary"]) {
      assert.doesNotMatch(source, new RegExp(`\\.${app}-compose-${part}:active\\s*[,{]`, "u"), `${app}-compose-${part}:active に :not(:disabled) がない`);
    }
  }
});
