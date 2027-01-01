import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { draftEditor, draftField, keptEdit } from "./helpers/draft-editor-screen.mjs";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";
import { savedResult } from "./helpers/text-app-server.mjs";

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
  { featureId: "kotoba", draft: contracts.KOTOBA_FIXTURES[0].draft, field: "短く伝える言い方" },
  { featureId: "otayori", draft: contracts.OTAYORI_FIXTURES[0].draft, field: "本文" },
  { featureId: "denwa", draft: contracts.DENWA_FIXTURES[0].draft, field: "話す順の台本" },
  { featureId: "hiyari", draft: contracts.HIYARI_FIXTURES[0].draft, field: "経緯" },
  { featureId: "asobi", draft: contracts.ASOBI_FIXTURES[0].draft, field: "定番の遊び" },
  { featureId: "hattatsu", draft: contracts.HATTATSU_FIXTURES[0].draft, field: "関わり方の案" },
  { featureId: "ehon", draft: { books: contracts.EHON_FIXTURES[1].books, note: "" }, field: "選んだ理由" },
];
const SAVED = "下書きを保存しました。";

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function draftServer({ featureId, draft }) {
  const document = { id: "draft-1", artifact_id: ARTIFACT, organization_id: GARDEN, user_id: USER, feature_id: featureId, revision: 1, text: JSON.stringify(draft) };
  const server = { saves: 0, runStatus: 200, saveStatus: 200, keepsRefusedSave: false, opening: null, saving: null };
  server.respond = async (url, init) => {
    const { pathname } = new URL(url, "http://screen.invalid");
    if (pathname === "/api/v1/features") return json([{ id: featureId, available: true }]);
    if (pathname === `/api/v1/ai-runs/${RUN}` && server.runStatus !== 200) return json({ error: { code: "REFUSED" } }, server.runStatus);
    if (pathname === `/api/v1/ai-runs/${RUN}`) {
      return json({
        run_id: RUN, parent_run_id: null, organization_id: GARDEN, user_id: USER, feature_id: featureId, status: "succeeded", settlement_status: "settled",
        outcome: { kind: "completed", code: null }, artifact_ids: [ARTIFACT], result: { reference: ARTIFACT, kind: "text", content: savedResult(featureId, JSON.stringify(draft)) },
      });
    }
    if (pathname === `/api/v1/artifacts/${ARTIFACT}/drafts`) {
      await server.opening;
      return json(document);
    }
    if (pathname === "/api/v1/drafts/draft-1/versions") return json({ items: [] });
    if (pathname === "/api/v1/drafts/draft-1" && init?.method === "PUT") {
      server.saves += 1;
      await server.saving;
      const refused = server.saveStatus !== 200;
      if (!refused || server.keepsRefusedSave) {
        document.revision += 1;
        document.text = JSON.parse(init.body).text;
      }
      return refused ? json({ error: { code: "REFUSED" } }, server.saveStatus) : json(document);
    }
    return undefined;
  };
  return server;
}

const messages = (container, role) => findAll(draftEditor(container) ?? container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const editorSaved = (container) => draftEditor(container) !== undefined && messages(container, "status").includes(SAVED);
const leaveDialog = (container) => findAll(container, (node) => node.tagName === "DIALOG" && node.textContent.includes("入力内容を破棄しますか？"))[0];

async function openDraft(screen) {
  const server = draftServer(screen);
  const view = await renderSignedInRoute(await route(screen.featureId), `/ai/${screen.featureId}?runId=${RUN}&organizationId=${GARDEN}`, ORGANIZATIONS, editorSaved, { respond: server.respond });
  assert.equal(view.ready, true, `${screen.featureId} の下書きが開かない: ${view.container.textContent.slice(0, 400)}`);
  return { ...view, server };
}

const ADDED = "（書き足し）";
const shownText = (field) => field.value ?? field.defaultValue;

async function writeDraft(container, screen, text) {
  const field = draftField(container, screen.field);
  assert.ok(field, `${screen.featureId} の下書きに「${screen.field}」欄がない`);
  await act(async () => {
    field.value = text;
    field.dispatchEvent(new MinEvent("input", { bubbles: true }));
  });
}

const editDraft = (container, screen, added = ADDED) => writeDraft(container, screen, `${shownText(draftField(container, screen.field))}${added}`);

const button = (container, label) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label)[0];

const click = (element) => element.dispatchEvent(new MinEvent("click", { bubbles: true }));

async function press(container, label) {
  const target = button(container, label);
  assert.ok(target, `「${label}」が画面にない: ${container.textContent.slice(0, 400)}`);
  await act(async () => { click(target); });
}

async function failSave(view, screen, saveStatus = 500) {
  view.server.saveStatus = saveStatus;
  await editDraft(view.container, screen);
  assert.equal(await waitUntil(() => messages(view.container, "alert").length > 0), true, "保存の失敗が下書きに出るはず");
  view.server.saveStatus = 200;
}

async function reloadKeepingEdit(screen, saveStatus = 500) {
  const view = await openDraft(screen);
  await failSave(view, screen, saveStatus);
  await press(view.container, "保存内容を再読込");
  assert.equal(await waitUntil(() => keptEdit(view.container) !== undefined), true, "再読込前の未保存の編集が残るはず");
  assert.equal(editorSaved(view.container), true, "画面の下書きは保存済みに戻るはず");
  return view;
}

async function waitSaved(view, saves) {
  assert.equal(await waitUntil(() => view.server.saves === saves && editorSaved(view.container)), true, `${saves} 回目の自動保存が終わるはず`);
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
    const view = await openDraft(screen);
    try {
      await failSave(view, screen);
      assert.equal(view.server.saves, 1);
      assert.deepEqual(await goHome(view), { asked: true, pathname: `/ai/${screen.featureId}` });
    } finally {
      view.unmount();
    }
  });

  test(`${screen.featureId}：下書きの編集を保存できた後は、確認なしで移動する`, async () => {
    const view = await openDraft(screen);
    try {
      await editDraft(view.container, screen);
      assert.equal(await waitUntil(() => view.server.saves === 1 && editorSaved(view.container)), true, "編集が自動保存されるはず");
      assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
    } finally {
      view.unmount();
    }
  });

  test(`${screen.featureId}：保存に失敗して再読込した後、残した編集があるまま移動しようとすると、離脱の確認が出る`, async () => {
    const view = await reloadKeepingEdit(screen);
    try {
      assert.deepEqual(await goHome(view), { asked: true, pathname: `/ai/${screen.featureId}` });
    } finally {
      view.unmount();
    }
  });

  test(`${screen.featureId}：再読込の途中で移動しようとしても、残した編集があれば離脱の確認が出る`, async () => {
    const view = await openDraft(screen);
    const opened = Promise.withResolvers();
    try {
      await failSave(view, screen);
      view.server.opening = opened.promise;
      await press(view.container, "保存内容を再読込");
      assert.equal(messages(view.container, "status").includes("下書きを取得しています…"), true, "再読込の途中のはず");
      assert.deepEqual(await goHome(view), { asked: true, pathname: `/ai/${screen.featureId}` });
    } finally {
      await act(async () => { opened.resolve(); });
      view.unmount();
    }
  });

  test(`${screen.featureId}：下書きの保存を待つ間は、離脱の確認で破棄を選べず、保存できたら選べる`, async () => {
    const view = await openDraft(screen);
    const saved = Promise.withResolvers();
    const discardable = () => button(leaveDialog(view.container), "破棄して移動").getAttribute("disabled") === null;
    try {
      view.server.saving = saved.promise;
      await editDraft(view.container, screen);
      assert.equal(await waitUntil(() => view.server.saves === 1), true, "保存を送っている途中のはず");
      assert.deepEqual(await goHome(view), { asked: true, pathname: `/ai/${screen.featureId}` });
      assert.equal(discardable(), false);
      await act(async () => { saved.resolve(); });
      await waitSaved(view, 1);
      assert.equal(discardable(), true);
      await press(view.container, "破棄して移動");
      assert.equal(view.router.state.location.pathname, "/");
    } finally {
      saved.resolve();
      view.unmount();
    }
  });

  test(`${screen.featureId}：残した編集で上書きして保存できた後は、確認なしで移動する`, async () => {
    const view = await reloadKeepingEdit(screen);
    try {
      await press(view.container, "この編集で上書き");
      await waitSaved(view, 2);
      assert.equal(shownText(draftField(view.container, screen.field)).endsWith(ADDED), true, "残した編集が画面に戻るはず");
      assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
    } finally {
      view.unmount();
    }
  });

  test(`${screen.featureId}：残した編集を破棄した後は、確認なしで移動する`, async () => {
    const view = await reloadKeepingEdit(screen);
    try {
      await press(view.container, "破棄");
      assert.equal(keptEdit(view.container) === undefined, true, "残した編集の欄は出ないはず");
      assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
    } finally {
      view.unmount();
    }
  });
}

const seisaku = SCREENS.find(({ featureId }) => featureId === "seisaku");

test("別の端末の更新とぶつかって再読込した後も、残した編集があるまま移動しようとすると、離脱の確認が出る", async () => {
  const view = await reloadKeepingEdit(seisaku, 409);
  try {
    assert.deepEqual(await goHome(view), { asked: true, pathname: "/ai/seisaku" });
  } finally {
    view.unmount();
  }
});

test("残した編集と同じ本文を書いて、保存される前に元へ戻したら、残した編集を出し直し、離脱の確認が出る", async () => {
  const view = await reloadKeepingEdit(seisaku);
  try {
    const saved = shownText(draftField(view.container, seisaku.field));
    await editDraft(view.container, seisaku);
    assert.equal(keptEdit(view.container) === undefined, true, "同じ本文が画面にある間は、残した編集の欄は出ないはず");
    await writeDraft(view.container, seisaku, saved);
    assert.equal(keptEdit(view.container) !== undefined, true, "反映も破棄もしていない編集は残るはず");
    assert.deepEqual(await goHome(view), { asked: true, pathname: "/ai/seisaku" });
  } finally {
    view.unmount();
  }
});

test("残した編集と同じ本文を書いて保存した後は、続きを書いて保存しても確認なしで移動する", async () => {
  const view = await reloadKeepingEdit(seisaku);
  try {
    await editDraft(view.container, seisaku);
    await waitSaved(view, 2);
    await editDraft(view.container, seisaku, "（続き）");
    await waitSaved(view, 3);
    assert.equal(keptEdit(view.container) === undefined, true, "保存済みの本文を、未保存の編集として出し直さないはず");
    assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
  } finally {
    view.unmount();
  }
});

for (const label of ["この編集で上書き", "破棄"]) {
  test(`「${label}」を画面が変わる前に2回押しても、1回だけ効き、確認なしで移動する`, async () => {
    const view = await reloadKeepingEdit(seisaku);
    try {
      const saved = shownText(draftField(view.container, seisaku.field));
      const target = button(view.container, label);
      await act(async () => { for (let count = 0; count < 2; count += 1) click(target); });
      assert.equal(keptEdit(view.container) === undefined, true, "残した編集の欄は出ないはず");
      const applied = label === "この編集で上書き";
      await waitSaved(view, applied ? 2 : 1);
      assert.equal(shownText(draftField(view.container, seisaku.field)), applied ? `${saved}${ADDED}` : saved);
      assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
    } finally {
      view.unmount();
    }
  });
}

test("版の保存を始めてから画面が変わる前に「破棄」を押しても、残した編集を捨てない", async () => {
  const view = await reloadKeepingEdit(seisaku);
  try {
    const save = button(view.container, "版を保存");
    const discard = button(view.container, "破棄");
    await act(async () => { click(save); click(discard); });
    await waitSaved(view, 2);
    assert.equal(keptEdit(view.container) !== undefined, true, "残した編集の欄が出たままのはず");
    assert.deepEqual(await goHome(view), { asked: true, pathname: "/ai/seisaku" });
  } finally {
    view.unmount();
  }
});

test("失敗と出た保存が届いていたら、再読込の後は確認なしで移動する", async () => {
  const view = await openDraft(seisaku);
  try {
    view.server.keepsRefusedSave = true;
    await failSave(view, seisaku);
    await press(view.container, "保存内容を再読込");
    assert.equal(await waitUntil(() => editorSaved(view.container)), true, "再読込が終わるはず");
    assert.equal(keptEdit(view.container) === undefined, true, "残した編集の欄は出ないはず");
    await editDraft(view.container, seisaku, "（続き）");
    await waitSaved(view, 2);
    assert.equal(keptEdit(view.container) === undefined, true, "保存済みの本文を、未保存の編集として出し直さないはず");
    assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
  } finally {
    view.unmount();
  }
});

test("youroku：材料を入力した後に実行結果を見られなくなっても、確認が出ないまま移動が止まることはない", async () => {
  const [screen] = SCREENS.filter(({ featureId }) => featureId === "youroku");
  const server = draftServer(screen);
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
    assert.equal(await waitUntil(() => view.container.textContent.includes("入力と編集内容を破棄しました。")), true, "表示できない案内が出るはず");
    assert.deepEqual(await goHome(view), { asked: false, pathname: "/" });
  } finally {
    view.unmount();
  }
});
