import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, nurieRoute, components, manifest, contract] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/nurie.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/nurie-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/nurie.ts", import.meta.url), "utf8"),
]);

test("ぬりえの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/nurie", "routes\/nurie\.tsx"\)/u);
  assert.match(home, /to=\{app\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(nurieRoute, /AppFrame/u);
  assert.match(nurieRoute, /GardenSelector/u);
});

test("ぬりえ入力はテーマと3つの年齢を受け、サーバーavailabilityに従って生成する", () => {
  for (const value of [
    "nurie-theme",
    "nurie-target-age",
    "選んでください",
    "ぬりえを生成（準備中）",
  ]) {
    assert.equal(components.includes(value), true, value);
  }
  for (const age of ["1〜2歳", "3〜4歳", "5〜6歳"]) {
    assert.equal(contract.includes(age), true, age);
  }
  assert.match(components, /NURIE_AGES\.map/u);
  assert.match(components, /disabled=\{!canGenerate\}/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /個人情報の確認/u);
  assert.match(components, /確認して続ける/u);
  assert.match(components, /この機能はまだ公開されていません/u);
  assert.match(components, /生成は始まりません/u);
  assert.match(components, /useImageGeneration/u);
  assert.match(components, /generation\.availability === "available"/u);
  assert.match(components, /RunStateSummary/u);
  assert.match(components, /generation\.regenerate\(input\)/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|indexedDB/u);
  assert.doesNotMatch(components, /<img/u);

  assert.doesNotMatch(components, /<canvas/u);
  const nurieManifest = manifest.slice(manifest.indexOf('featureId: "nurie"'), manifest.indexOf('featureId: "illust"'));
  assert.match(nurieManifest, /runnable: false/u);
  assert.doesNotMatch(nurieManifest, /runnable: true/u);
});


test("確認後の園切替だけ旧Run IDを除き、Formのscopeを更新する", () => {
  assert.match(nurieRoute, /function chooseGarden\(gardenId: string\)/u);
  assert.match(nurieRoute, /gardenId === selectedGardenId/u);
  assert.match(nurieRoute, /next\.delete\("runId"\)/u);
  assert.match(nurieRoute, /onSelectGarden=\{chooseGarden\}/u);
  assert.match(nurieRoute, /key=\{scopeKey\}/u);
});


test("再生成受付エラーでは共通の実行可否に従い、無反応な生成ボタンを残さない", () => {
  assert.match(components, /generation\.action !== null/u);
  assert.match(components, /generation\.action === "regenerate"/u);
  assert.match(components, /generation\.state\.kind === "failed" && generation\.runId !== null/u);
  assert.match(components, /状態の再確認が必要です/u);
  assert.match(components, /入力内容は保持しています/u);
});
