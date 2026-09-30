import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const styles = await readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8");
const garden = await readFile(new URL("../apps/client/app/garden.css", import.meta.url), "utf8");
const home = await readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8");

test("設定は44px相当、下部ナビは44px下限と列幅内の文字拡大を両立する", () => {
  const block = (selector) => [...styles.matchAll(new RegExp(`${selector}\\s*\\{([^}]+)\\}`, "gu"))].map(match => match[1]).join(" ");
  assert.match(block("\\.topbar-settings"), /min-width:\s*2\.75rem/u);
  assert.match(block("\\.topbar-settings"), /min-height:\s*2\.75rem/u);
  // At 320px / 200%, an uncapped 2.75rem width exceeds a four-column cell.
  // Keep the target floor, but cap its rem growth at the available cell width.
  assert.match(block("\\.bottom-navigation a"), /min-width:\s*max\(44px, min\(2\.75rem, 100%\)\)/u);
  assert.match(block("\\.bottom-navigation a"), /min-height:\s*2\.75rem/u);
  assert.match(block("\\.bottom-navigation__label"), /overflow-wrap:\s*anywhere/u);
  assert.match(block("\\.bottom-navigation__label"), /min-height:\s*2\.4375rem/u);
  assert.match(block("\\.app-shell"), /padding-bottom:\s*calc\(var\(--bottom-navigation-size\)[^;]+safe-area-inset-bottom/u);
  assert.match(block("\\.bottom-navigation"), /min-height:\s*calc\(var\(--bottom-navigation-size\)[^;]+safe-area-inset-bottom/u);
});

test("ホームは挨拶と名前の階層を分け、準備中の案内と機能の見出しを維持する", () => {
  assert.match(home, /className="home-hero__name"/u);
  assert.match(styles, /\.home-hero h1\s*\{[^}]*font-size:\s*clamp\(1\.5rem, 3vw, 2\.25rem\)/u);
  assert.match(styles, /\.home-hero__name\s*\{[^}]*overflow-wrap:\s*anywhere/u);
  assert.match(home, /AI Appは接続準備中です。現在は実行できません。/u);
  assert.match(home, /aria-labelledby="apps-title"/u);
});

test("補足文は13px相当以上、園選択は16px相当を保ち、長い内容を折り返す", () => {
  for (const selector of ["\\.theme-option small", "\\.settings-note", "\\.coming-soon", "\\.bottom-navigation a"]) {
    const block = [...styles.matchAll(new RegExp(`${selector}\\s*\\{([^}]+)\\}`, "gu"))].map(match => match[1]).join(" ");
    assert.match(block, /font-size:\s*0\.8125rem/u);
  }
  assert.match(garden, /\.garden-panel__field select\s*\{[^}]*font-size:\s*1rem/u);
  assert.match(garden, /overflow-wrap:\s*anywhere/u);
  assert.match(styles, /@media \(max-width: 32rem\)\s*\{\s*\.app-topbar\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/u);
});
