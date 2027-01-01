import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const { button, byId, findAll, open } = await import("./helpers/text-compose-screen.mjs");
const { default: Illust } = await import("../apps/client/dist/types/app/routes/illust.js");
const { illustCompose } = await import("../apps/client/dist/types/app/illust-compose/definition.js");

const [routes, home, illustRoute, manifest] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/home.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/illust.tsx", import.meta.url), "utf8"),
  readFile(new URL("../packages/contracts/src/feature-manifest.ts", import.meta.url), "utf8"),
]);

test("イラストの独立routeとホーム導線を持つ", () => {
  assert.match(routes, /route\("ai\/illust", "routes\/illust\.tsx"\)/u);
  assert.match(home, /to=\{action\.href\}/u);
  assert.match(home, /入力画面を開く/u);
  assert.match(illustRoute, /AppFrame/u);
  assert.match(illustRoute, /GardenSelector/u);
});

test("イラスト入力は内容と画風だけを受け、確認を終えるまで生成を押せない", async () => {
  const view = await open({ Screen: Illust, featureId: "illust", generated: {} }, { ready: (container) => button(container, "イラストを生成") !== undefined });
  try {
    const controls = findAll(view.container, (node) => ["TEXTAREA", "SELECT", "INPUT"].includes(node.tagName) && (node.getAttribute("id") ?? "").startsWith("illust-"));
    assert.deepEqual(controls.map((node) => [node.tagName, node.getAttribute("id")]), [["TEXTAREA", "illust-content"], ["TEXTAREA", "illust-style"]]);
    assert.equal(byId(view.container, "illust-input-title").textContent, "イラストの題材を入力");
    assert.equal(button(view.container, "イラストを生成").getAttribute("disabled") !== null, true);
  } finally {
    view.unmount();
  }
  const illustManifest = manifest.slice(manifest.indexOf('featureId: "illust"'), manifest.indexOf('featureId: "unlimited"'));
  assert.match(illustManifest, /runnable: false/u);
  assert.doesNotMatch(illustManifest, /runnable: true/u);
});

test("実行を読んだあとに次の操作がなければ、イラストは実行状態の確認を求める", () => {
  const needs = (kind, action) => illustCompose.needsRunCheck({ state: { kind }, runId: "run-1", action });
  assert.deepEqual([needs("failed", null), needs("ready", "regenerate"), needs("idle", null)], [true, false, false]);
});
