import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
document.oninput = null;
window.Element.prototype.showModal = function showModal() { this.open = true; };
window.Element.prototype.close = function close() { this.open = false; };

const contracts = await import("../packages/contracts/dist/index.js");
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const route = async (name) => (await import(`../apps/client/dist/types/app/routes/${name}.js`)).default;

const USER = "user-1";
const GARDEN = "garden-1";
const RUN = "run-1";
const ARTIFACT = "artifact-1";
const ORGANIZATIONS = { userId: USER, organizations: [{ id: GARDEN, name: "ひまわり園", slug: GARDEN, role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
const SCREENS = [
  { featureId: "mail", draft: contracts.MAIL_REPLY_FIXTURES[0].draft, field: "本文" },
  { featureId: "seisaku", draft: contracts.SEISAKU_FIXTURES[0].draft, field: "ねらい" },
  { featureId: "youroku", draft: contracts.YOUROKU_FIXTURES[0].draft, field: "文案" },
  { featureId: "geki", draft: contracts.GEKI_FIXTURES[0].draft, field: "題名" },
];
const SAVED = "下書きを保存しました。";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function draftServer({ featureId, draft }, { saveStatus }) {
  const document = { id: "draft-1", artifact_id: ARTIFACT, organization_id: GARDEN, user_id: USER, feature_id: featureId, revision: 1, text: JSON.stringify(draft) };
  const server = { saves: 0, runStatus: 200 };
  server.respond = async (url, init) => {
    const { pathname } = new URL(url, "http://screen.invalid");
    if (pathname === "/api/v1/features") return json([{ id: featureId, available: true }]);
    if (pathname === `/api/v1/ai-runs/${RUN}` && server.runStatus !== 200) return json({ error: { code: "REFUSED" } }, server.runStatus);
    if (pathname === `/api/v1/ai-runs/${RUN}`) {
      return json({
        run_id: RUN, parent_run_id: null, organization_id: GARDEN, user_id: USER, feature_id: featureId, status: "succeeded", settlement_status: "settled",
        outcome: { kind: "completed", code: null }, artifact_ids: [ARTIFACT], result: { reference: ARTIFACT, kind: "text", content: JSON.stringify(draft) },
      });
    }
    if (pathname === `/api/v1/artifacts/${ARTIFACT}/drafts`) return json(document);
    if (pathname === "/api/v1/drafts/draft-1/versions") return json({ items: [] });
    if (pathname === "/api/v1/drafts/draft-1" && init?.method === "PUT") {
      server.saves += 1;
      if (saveStatus !== 200) return json({ error: { code: "REFUSED" } }, saveStatus);
      document.revision += 1;
      document.text = JSON.parse(init.body).text;
      return json(document);
    }
    return undefined;
  };
  return server;
}

const editorRegion = (container) => findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-label") === "下書きの編集と保存")[0];
const messages = (container, role) => findAll(editorRegion(container) ?? container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const editorSaved = (container) => editorRegion(container) !== undefined && messages(container, "status").includes(SAVED);
const leaveDialog = (container) => findAll(container, (node) => node.tagName === "DIALOG" && node.textContent.includes("入力内容を破棄しますか？"))[0];

function draftField(container, label) {
  const region = editorRegion(container);
  const id = findAll(region, (node) => node.tagName === "LABEL" && node.textContent === label)[0]?.getAttribute("for");
  return findAll(region, (node) => node.getAttribute("id") === id)[0];
}

async function openDraft(screen, options) {
  const server = draftServer(screen, options);
  const view = await renderSignedInRoute(await route(screen.featureId), `/ai/${screen.featureId}?runId=${RUN}&organizationId=${GARDEN}`, ORGANIZATIONS, editorSaved, { respond: server.respond });
  assert.equal(view.ready, true, `${screen.featureId} の下書きが開かない: ${view.container.textContent.slice(0, 400)}`);
  return { ...view, server };
}

async function editDraft(container, screen) {
  const field = draftField(container, screen.field);
  assert.ok(field, `${screen.featureId} の下書きに「${screen.field}」欄がない`);
  await act(async () => {
    field.value = `${field.value ?? field.defaultValue}（書き足し）`;
    field.dispatchEvent(new MinEvent("input", { bubbles: true }));
  });
}

async function goHome({ container, router }) {
  await act(async () => { await router.navigate("/"); });
  return { asked: leaveDialog(container) !== undefined, pathname: router.state.location.pathname };
}

test("下書きを編集する作成画面は、ここですべて確かめる", () => {
  assert.deepEqual(SCREENS.map((screen) => screen.featureId).sort(), [...contracts.TEXT_FEATURE_IDS].sort());
});

for (const screen of SCREENS) {
  test(`${screen.featureId}：下書きの編集を保存できなかった後に移動しようとすると、離脱の確認が出る`, async () => {
    const view = await openDraft(screen, { saveStatus: 500 });
    try {
      await editDraft(view.container, screen);
      assert.equal(await waitUntil(() => messages(view.container, "alert").length > 0), true, "保存の失敗が下書きに出るはず");
      assert.equal(view.server.saves, 1);
      assert.deepEqual(await goHome(view), { asked: true, pathname: `/ai/${screen.featureId}` });
    } finally {
      view.unmount();
    }
  });

  test(`${screen.featureId}：下書きの編集を保存できた後は、確認なしで移動する`, async () => {
    const view = await openDraft(screen, { saveStatus: 200 });
    try {
      await editDraft(view.container, screen);
      assert.equal(await waitUntil(() => view.server.saves === 1 && editorSaved(view.container)), true, "編集が自動保存されるはず");
      assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
    } finally {
      view.unmount();
    }
  });
}

test("youroku：材料を入力した後に実行結果を見られなくなっても、確認が出ないまま移動が止まることはない", async () => {
  const [screen] = SCREENS.filter(({ featureId }) => featureId === "youroku");
  const server = draftServer(screen, { saveStatus: 200 });
  server.runStatus = 500;
  const retryButton = (container) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === "実行結果を再確認")[0];
  const view = await renderSignedInRoute(await route("youroku"), `/ai/youroku?runId=${RUN}&organizationId=${GARDEN}`, ORGANIZATIONS, (container) => retryButton(container) !== undefined, { respond: server.respond });
  try {
    assert.equal(view.ready, true, `再確認のボタンが出ない: ${view.container.textContent.slice(0, 400)}`);
    const [episode] = findAll(view.container, (node) => node.tagName === "TEXTAREA" && node.parentNode.textContent.startsWith("今年のエピソード"));
    await act(async () => {
      episode.value = "積み木で長い道を作った。";
      episode.dispatchEvent(new MinEvent("input", { bubbles: true }));
    });
    server.runStatus = 404;
    await act(async () => { retryButton(view.container).dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assert.equal(await waitUntil(() => view.container.textContent.includes("この実行結果を表示できません")), true, "表示できない案内が出るはず");
    assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
  } finally {
    view.unmount();
  }
});
