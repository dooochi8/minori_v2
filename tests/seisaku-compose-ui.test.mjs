import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [routes, home, form, submission, manifest] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/text-generation/compose-form.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/text-generation/draft-submission.ts", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
]);

test("製作レシピの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/seisaku", "routes\/seisaku\.tsx"\)/u);
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
});

test("項目を定義で受ける作成画面は、通信と端末への保存を自分で持たず、製作レシピは本番 Provider で動かさない", () => {
  for (const source of [form, submission]) {
    assert.doesNotMatch(source, /VersionSharePanel/u);
    assert.doesNotMatch(source, /fetch\(/u);
    assert.doesNotMatch(source, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
    assert.doesNotMatch(source, /createDraft\(|\.save\(|\.share\(/u);
  }
  const seisakuManifest = manifest.slice(manifest.indexOf('featureId: "seisaku"'), manifest.indexOf('featureId: "nurie"'));
  assert.match(seisakuManifest, /runnable: false/u);
  assert.doesNotMatch(seisakuManifest, /runnable: true/u);
});
