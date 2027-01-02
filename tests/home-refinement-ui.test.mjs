import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const styles = await readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8");
const garden = await readFile(new URL("../apps/client/app/garden.css", import.meta.url), "utf8");
const tokens = await readFile(new URL("../apps/client/app/tokens.css", import.meta.url), "utf8");
const noteSize = tokens.match(/--font-size-note:\s*([^;]+);/u)?.[1];
const home = await readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8");

test("設定と下部ナビは文字拡大に追従する44px相当の最小操作領域を持つ", () => {
  const block = (selector) => [...styles.matchAll(new RegExp(`${selector}\\s*\\{([^}]+)\\}`, "gu"))].map(match => match[1]).join(" ");
  assert.match(block("\\.topbar-settings"), /min-width:\s*2\.75rem/u);
  assert.match(block("\\.topbar-settings"), /min-height:\s*2\.75rem/u);
  assert.match(block("\\.bottom-navigation a"), /min-width:\s*max\(44px, min\(2\.75rem, 100%\)\)/u);
  assert.match(block("\\.bottom-navigation a"), /min-height:\s*2\.75rem/u);
});

test("ホームは挨拶と名前の階層を分け、機能の見出しを維持する", () => {
  assert.match(home, /className="home-hero__name"/u);
  assert.match(styles, /\.home-hero h1\s*\{[^}]*font-size:\s*clamp\(1\.5rem, 3vw, 2\.25rem\)/u);
  assert.match(styles, /\.home-hero__name\s*\{[^}]*overflow-wrap:\s*anywhere/u);
  assert.match(home, /aria-labelledby="apps-title"/u);
});

test("補足文は13px相当以上、園選択は16px相当を保ち、長い内容を折り返す", () => {
  for (const selector of ["\\.theme-option small", "\\.settings-note", "\\.ai-app-card__status", "\\.bottom-navigation a"]) {
    const block = [...styles.matchAll(new RegExp(`${selector}\\s*\\{([^}]+)\\}`, "gu"))].map(match => match[1]).join(" ");
    assert.match(block.replace(/var\(--font-size-note\)/gu, noteSize), /font-size:\s*0\.8125rem/u, selector);
  }
  assert.match(garden, /\.garden-panel__field select\s*\{[^}]*font-size:\s*1rem/u);
  assert.match(garden, /overflow-wrap:\s*anywhere/u);
  assert.match(styles, /@media \(max-width: 32rem\)\s*\{\s*\.app-topbar\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/u);
});

test("ホームの告知に、意味の伝わらない漢字の飾りの印を出さない", () => {
  const start = home.indexOf('className="home-notice"');
  const note = home.slice(start, home.indexOf("<section", start));
  assert.match(note, /home-ai-notice-title/u);
  assert.doesNotMatch(note, /<(\w+)[^>]*aria-hidden="true"[^>]*>\s*\p{Script=Han}{1,2}\s*<\/\1>/u);
  assert.doesNotMatch(styles, /\.home-notice__body > /u);
});
