import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const styles = await readFile(new URL("../apps/client/app/styles.css", import.meta.url), "utf8");

test("指定されたブランド・状態・グラフの色を共通tokenとして保持する", () => {
  const expected = {
    "primary-main": "#E8A87C", "primary-light": "#F5C9A8", "primary-dark": "#D4956A",
    "accent-peach": "#FCEADE", "accent-yellow": "#F9E4B7", "accent-coral": "#E07B6D", "accent-brown": "#5D4E47",
    "neutral-white": "#FFFFFF", "neutral-black": "#3D3D3D", "neutral-gray-dark": "#5D5D5D",
    "neutral-gray-medium": "#8E8E8E", "neutral-gray-light": "#E8E4E0", "neutral-gray-bg": "#FAF8F5",
    "status-success": "#7CB87C", "status-warning": "#F5C26B", "status-error": "#E07B6D",
    "chart-bar-primary": "#E8A87C", "chart-bar-light": "#F5D0A9", "chart-bar-secondary": "#F9E4B7", "chart-bar-accent": "#D4956A",
  };
  for (const [name, value] of Object.entries(expected)) {
    assert.match(styles, new RegExp(`--${name}:\\s*${value};`, "iu"), name);
  }
  assert.match(styles, /--primary-gradient:\s*linear-gradient\(135deg, #F5D0A9 0%, #E8A87C 50%, #D4956A 100%\)/iu);
});

test("本文・英字・数字の指定font stackを外部通信なしで適用する", () => {
  assert.match(styles, /--font-primary:\s*"Noto Sans JP", "Hiragino Sans", "Yu Gothic", sans-serif;/u);
  assert.match(styles, /--font-english:\s*"Montserrat", "Arial", "Helvetica Neue", sans-serif;/u);
  assert.match(styles, /--font-number:\s*"Montserrat", "Arial", sans-serif;/u);
  assert.match(styles, /font-family:\s*var\(--font-primary\)/u);
  assert.match(styles, /font-family:\s*var\(--font-english\)/u);
  assert.match(styles, /font-family:\s*var\(--font-number\)/u);
  assert.doesNotMatch(styles, /@import|@font-face|fonts\.google/u);
  assert.doesNotMatch(styles, /Mincho|Georgia|Inter,/u);
});
