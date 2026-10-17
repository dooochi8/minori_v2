import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, illustRoute, components, manifest] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/illust.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/illust-compose/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
]);

test("イラストの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/illust", "routes\/illust\.tsx"\)/u);
  assert.match(home, /to=\{app\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(illustRoute, /AppFrame/u);
  assert.match(illustRoute, /GardenSelector/u);
});

test("イラスト入力は内容と画風を受け、共通clientの利用可否と個人情報確認に従う", () => {
  for (const value of [
    "illust-content",
    "illust-style",
    "イラストを生成（準備中）",
  ]) {
    assert.equal(components.includes(value), true, value);
  }
  assert.match(components, /disabled=\{!canGenerate\}/u);
  assert.match(components, /確認へ進む/u);
  assert.match(components, /個人情報の確認/u);
  assert.match(components, /確認して続ける/u);
  assert.match(components, /この機能はまだ公開されていません/u);
  assert.match(components, /生成は始まりません/u);
  assert.match(components, /useImageGeneration/u);
  assert.match(components, /RunStateSummary/u);
  assert.match(components, /generation\.action !== null/u);
  assert.doesNotMatch(components, /fetch\(/u);
  assert.doesNotMatch(components, /localStorage|sessionStorage|indexedDB/u);
  assert.doesNotMatch(components, /<img/u);
  assert.doesNotMatch(components, /<canvas/u);
  assert.doesNotMatch(components, /<select/u);
  const illustManifest = manifest.slice(manifest.indexOf('featureId: "illust"'), manifest.indexOf('featureId: "unlimited"'));
  assert.match(illustManifest, /runnable: false/u);
  assert.doesNotMatch(illustManifest, /runnable: true/u);
});
