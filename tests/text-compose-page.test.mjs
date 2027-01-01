import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";
import { GARDEN, json, organizations, textAppServer } from "./helpers/text-app-server.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
const contracts = await import("../packages/contracts/dist/index.js");
const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const route = async (name) => (await import(`../apps/client/dist/types/app/routes/${name}.js`)).default;

const SCREENS = [
  { name: "seisaku", title: "製作レシピを整える", generated: contracts.SEISAKU_FIXTURES[0].draft },
  { name: "youroku", title: "指導要録を整える", generated: contracts.YOUROKU_FIXTURES[0].draft },
  { name: "geki", title: "劇の台本をつくる", generated: contracts.GEKI_FIXTURES[0].draft },
  { name: "kotoba", title: "言葉をモンテ流に変える", generated: contracts.KOTOBA_FIXTURES[0].draft },
  { name: "otayori", title: "お便りをつくる", generated: contracts.OTAYORI_FIXTURES[0].draft },
  { name: "denwa", title: "電話の台本をつくる", generated: contracts.DENWA_FIXTURES[0].draft },
  { name: "hiyari", title: "ヒヤリハットの報告をつくる", generated: contracts.HIYARI_FIXTURES[0].draft },
  { name: "asobi", title: "遊びの案をつくる", generated: contracts.ASOBI_FIXTURES[0].draft },
  { name: "hattatsu", title: "関わり方を考える", generated: contracts.HATTATSU_FIXTURES[0].draft },
  { name: "ehon", title: "絵本を探す", generated: { books: contracts.EHON_FIXTURES[1].books, note: "" } },
];
const shows = (text) => (container) => container.textContent.includes(text);
const compact = (text) => text.replace(/\s/gu, "");

test("共通の作成画面を使う文章の App を、ここですべて確かめる", () => {
  assert.deepEqual(SCREENS.map(({ name }) => name).sort(), [...contracts.TEXT_FEATURE_IDS].filter((id) => id !== "mail").sort());
});

async function open({ name, generated }, search, { gardens, ready, consents }) {
  const server = textAppServer(name, generated);
  const respond = async (url, init) => url.includes("/api/v1/organizations") && !url.includes("/ai-runs") && gardens !== undefined ? gardens() : server.respond(url, init);
  return { ...await renderSignedInRoute(await route(name), `/ai/${name}${search}`, organizations(), ready, { respond, consents }), server };
}

for (const screen of SCREENS) {
  test(`${screen.name}：見出し・戻る先・園の選択・免責を同じ枠に出す`, async () => {
    const view = await open(screen, "", { ready: shows("確認へ進む") });
    try {
      assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
      const [heading] = findAll(view.container, (node) => node.tagName === "H1");
      assert.ok(compact(heading.textContent).startsWith(screen.title), heading.textContent);
      assert.ok(findAll(view.container, (node) => node.tagName === "A" && node.getAttribute("class")?.includes("back-link")).length > 0);
      assert.match(view.container.textContent, /garden-1園/u);
    } finally { view.unmount(); }
  });

  for (const [state, gardens, message, role] of [
    ["園がない", () => json({ userId: "user-1", organizations: [] }), "所属している園がありません。園への招待を確認してください。", "alert"],
    ["園を取得できない", () => json({}, 500), "園情報を取得できませんでした。時間をおいて再度お試しください。", "alert"],
    ["園の接続がまだ", () => json({}, 404), "園情報の接続準備中です。現在は入力を始められません。", "status"],
  ]) {
    test(`${screen.name}：${state}ときは入力欄を出さず、理由を出す`, async () => {
      const view = await open(screen, "", { gardens, ready: shows(message) });
      try {
        assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
        assert.ok(findAll(view.container, (node) => node.getAttribute("role") === role && node.textContent === message).length > 0);
        assert.equal(findAll(view.container, (node) => node.tagName === "FORM").length, 0);
      } finally { view.unmount(); }
    });
  }

  test(`${screen.name}：外部 AI の許可がなければ、入力欄の前に許可を求める`, async () => {
    const view = await open(screen, "", { ready: shows("外部"), consents: async () => json({ consents: [] }) });
    try {
      assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
      assert.equal(findAll(view.container, (node) => node.tagName === "FORM" && node.getAttribute("class")?.includes("compose-layout")).length, 0);
    } finally { view.unmount(); }
  });
}

test("youroku：所属していない園の実行結果の URL では、入力欄を出さず、園を選び直すよう案内する", async () => {
  const message = "園と実行結果が一致しません。所属する園を選び直してください。";
  const [, youroku] = SCREENS;
  const other = await open(youroku, "?runId=run-1&organizationId=garden-9", { ready: shows(message) });
  try {
    assert.equal(other.ready, true, other.container.textContent.slice(0, 300));
    assert.equal(findAll(other.container, (node) => node.tagName === "FORM").length, 0);
  } finally { other.unmount(); }
  const own = await open(youroku, `?runId=run-1&organizationId=${GARDEN}`, { ready: shows("元AI出力") });
  try {
    assert.equal(own.ready, true, own.container.textContent.slice(0, 300));
    assert.equal(own.container.textContent.includes(message), false);
  } finally { own.unmount(); }
});
