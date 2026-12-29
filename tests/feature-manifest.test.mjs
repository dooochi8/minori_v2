import assert from "node:assert/strict";
import test from "node:test";

import {
  CORE6_FEATURE_IDS,
  CORE6_MANIFEST,
  FEATURE_AI_KEY_PROVIDERS,
  featureAccess,
  publicFeatures,
  publishFeatures,
} from "../packages/contracts/dist/index.js";

test("Manifestは14機能をrouteと未公開で登録する", () => {
  assert.deepEqual(
    CORE6_MANIFEST.map((entry) => [entry.featureId, entry.route, entry.uiType, entry.runnable]),
    [
      ["mail", "/ai/mail", "form", false],
      ["seisaku", "/ai/seisaku", "form", false],
      ["nurie", "/ai/nurie", "form", false],
      ["illust", "/ai/illust", "form", false],
      ["unlimited", "/ai/unlimited", "chat", false],
      ["youroku", "/ai/youroku", "form", false],
      ["geki", "/ai/geki", "form", false],
      ["otayori", "/ai/otayori", "form", false],
      ["denwa", "/ai/denwa", "form", false],
      ["hiyari", "/ai/hiyari", "form", false],
      ["asobi", "/ai/asobi", "form", false],
      ["hattatsu", "/ai/hattatsu", "form", false],
      ["ehon", "/ai/ehon", "form", false],
      ["kotoba", "/ai/kotoba", "form", false],
    ],
  );
  assert.deepEqual(CORE6_MANIFEST.map((entry) => entry.featureId), [...CORE6_FEATURE_IDS]);
  for (const entry of CORE6_MANIFEST) {
    assert.equal(entry.inputSchema.document, "pending");
    assert.equal(entry.outputSchema.document, "pending");
    assert.equal(entry.providerPolicy.status, "pending");
    assert.equal(entry.inputSchema.fields.length > 0, true);
    assert.equal(entry.outputSchema.fields.length > 0, true);
  }
  assert.deepEqual(CORE6_MANIFEST.find((entry) => entry.featureId === "mail")?.outputSchema.fields, ["subject", "body"]);
});

test("HIRANO-851で足した7機能は、どれも園のClaudeのキーで動かす", () => {
  for (const id of ["otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "kotoba"]) assert.equal(FEATURE_AI_KEY_PROVIDERS[id], "anthropic", id);
});

test("公開APIのavailableはManifestのrunnableだけで、内部方針は出さない", () => {
  const published = publicFeatures();
  assert.deepEqual(published, [
    { id: "mail", name: "メール返信", available: false, ui_type: "form" },
    { id: "seisaku", name: "製作レシピ", available: false, ui_type: "form" },
    { id: "nurie", name: "ぬりえ", available: false, ui_type: "form" },
    { id: "illust", name: "イラスト", available: false, ui_type: "form" },
    { id: "unlimited", name: "minori AI", available: false, ui_type: "chat" },
    { id: "youroku", name: "指導要録", available: false, ui_type: "form" },
    { id: "geki", name: "劇脚本メーカー", available: false, ui_type: "form" },
    { id: "otayori", name: "お便り", available: false, ui_type: "form" },
    { id: "denwa", name: "保護者電話対応", available: false, ui_type: "form" },
    { id: "hiyari", name: "ヒヤリハット報告", available: false, ui_type: "form" },
    { id: "asobi", name: "保育あそび提案", available: false, ui_type: "form" },
    { id: "hattatsu", name: "発達特性サポート", available: false, ui_type: "form" },
    { id: "ehon", name: "絵本ソムリエ", available: false, ui_type: "form" },
    { id: "kotoba", name: "モンテ流言葉変換", available: false, ui_type: "form" },
  ]);
  assert.deepEqual(Object.keys(published[0]).sort(), ["available", "id", "name", "ui_type"]);

  const opened = publicFeatures(publishFeatures(["nurie"]));
  assert.equal(opened.find((entry) => entry.id === "nurie")?.available, true);
  assert.equal(opened.find((entry) => entry.id === "mail")?.available, false);
});

test("未登録とrunnableでない機能は実行も遷移もできない", () => {
  assert.deepEqual(featureAccess("mail"), { registered: true, runnable: false, allowed: false });
  assert.deepEqual(featureAccess("not-registered"), { registered: false, runnable: false, allowed: false });
  assert.deepEqual(featureAccess("mail", publishFeatures(["mail"])), {
    registered: true,
    runnable: true,
    allowed: true,
  });
  assert.equal(featureAccess("seisaku", publishFeatures(["mail"])).allowed, false);
  assert.equal(featureAccess("unknown", publishFeatures(["mail"])).allowed, false);
});
