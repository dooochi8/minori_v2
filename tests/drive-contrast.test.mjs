import assert from "node:assert/strict";
import test from "node:test";

import { contrastRatio } from "../.agents/skills/verify/scenarios/support/contrast.mjs";

const WHITE = "rgb(255, 255, 255)";

test("同じ色は、rgb() でも color(srgb) でも同じコントラストになる", () => {
  assert.equal(contrastRatio("rgb(0, 0, 0)", WHITE), 21);
  const mixed = contrastRatio("color(srgb 0.964706 0.825098 0.719216)", "rgb(102, 67, 48)");
  assert.equal(mixed.toFixed(2), contrastRatio("rgb(246, 210.4, 183.4)", "rgb(102, 67, 48)").toFixed(2));
  assert.ok(mixed > 3, `color(srgb) の 0〜1 の値を 0〜255 と読むと、明るい色が黒になる: ${mixed}`);
  assert.equal(contrastRatio("color(srgb 1 1 1)", "rgba(0, 0, 0, 1)"), 21);
});

test("読めない書き方の色と透ける色は、間違った比を返さずに止める", () => {
  for (const color of ["#fff", "oklch(0.7 0.1 50)", "transparent", "rgba(0, 0, 0, 0)", "color(srgb 1 1 1 / 0.5)", ""]) assert.throws(() => contrastRatio(color, WHITE), /計算できない色の書き方/u, color);
});
