import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { button, byId, open } = await import("./helpers/text-compose-screen.mjs");
const { findAll } = await import("./helpers/min-dom.mjs");
const { default: Nurie } = await import("../apps/client/dist/types/app/routes/nurie.js");
const { nurieCompose } = await import("../apps/client/dist/types/app/nurie-compose/definition.js");

const [routes, home, nurieRoute, form, manifest] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/nurie.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/image-generation/compose-form.tsx", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
]);

test("ぬりえの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/nurie", "routes\/nurie\.tsx"\)/u);
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(nurieRoute, /AppFrame/u);
  assert.match(nurieRoute, /GardenSelector/u);
});

test("ぬりえ入力はテーマと3つの年齢を受け、確認を終えるまで生成を押せない", async () => {
  const view = await open({ Screen: Nurie, featureId: "nurie", generated: {} }, { ready: (container) => button(container, "ぬりえを生成") !== undefined });
  try {
    const age = byId(view.container, "nurie-target-age");
    assert.deepEqual(findAll(age, (node) => node.nodeName === "OPTION").map(({ textContent }) => textContent), ["選んでください", "1〜2歳", "3〜4歳", "5〜6歳"]);
    assert.equal(byId(view.container, "nurie-theme").nodeName, "TEXTAREA");
    assert.equal(byId(view.container, "nurie-input-title").textContent, "ぬりえの題材を入力");
    assert.equal(button(view.container, "ぬりえを生成").getAttribute("disabled") !== null, true);
  } finally {
    view.unmount();
  }
  const nurieManifest = manifest.slice(manifest.indexOf('featureId: "nurie"'), manifest.indexOf('featureId: "illust"'));
  assert.match(nurieManifest, /runnable: false/u);
  assert.doesNotMatch(nurieManifest, /runnable: true/u);
});

test("ぬりえとイラストの共通フォームは、自分では通信も端末への保存も画像の描画もしない", () => {
  assert.doesNotMatch(form, /fetch\(/u);
  assert.doesNotMatch(form, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
  assert.doesNotMatch(form, /<img|<canvas/u);
});


test("確認後の園切替だけ旧Run IDを除き、Formのscopeを更新する", () => {
  assert.match(nurieRoute, /function chooseGarden\(gardenId: string\)/u);
  assert.match(nurieRoute, /gardenId === selectedGardenId/u);
  assert.match(nurieRoute, /next\.delete\("runId"\)/u);
  assert.match(nurieRoute, /onSelectGarden=\{chooseGarden\}/u);
  assert.match(nurieRoute, /key=\{scopeKey\}/u);
});


test("再生成の受付が失敗したときだけ、ぬりえは状態の再確認を先に求める", () => {
  const needs = (kind, runId) => nurieCompose.needsRunCheck({ state: { kind }, runId, action: null });
  assert.deepEqual([needs("failed", "run-1"), needs("failed", null), needs("idle", null), needs("ready", "run-1")], [true, false, false, false]);
});
