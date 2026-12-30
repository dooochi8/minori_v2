import assert from "node:assert/strict";
import test from "node:test";

import { GARDEN, json } from "./helpers/text-app-server.mjs";

const { APPS, GEKI, YOUROKU, button, byId, contracts, editor, editorSaved, findAll, messages, open, press, sent, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { default: Mail } = await import("../apps/client/dist/types/app/routes/mail.js");

const YOUROKU_FORM = { ...YOUROKU, inputs: { "youroku-grade": "年長", "youroku-episode": "積み木で長い道を作った。" }, regenerate: "指導要録を再生成", manual: { name: "cautions", label: "注意点" } };
const INHERITING = [...Object.values(APPS), YOUROKU_FORM];
const SAVING_FIRST = [
  { ...GEKI, regenerate: "劇脚本を再生成", manual: { label: "題名" } },
  {
    Screen: Mail, featureId: "mail", generated: contracts.MAIL_REPLY_FIXTURES[0].draft,
    inputs: { "mail-original-email": "園庭開放は中止です。", "mail-reply-points": "了解した。" }, regenerate: "返信文面を再生成", manual: { label: "本文" },
  },
];
const OPENED = `?runId=run-1&organizationId=${GARDEN}`;
const KEPT = "保存できなかった編集";

const disabled = (element) => element.getAttribute("disabled") !== null;
const keptEdit = (container) => findAll(container, (node) => node.getAttribute("aria-label") === "再読込前の未保存の編集")[0];
const regenerations = (server) => sent(server, /regenerations$/u);
const refuseSave = ({ method, path }) => method === "PUT" && path.startsWith("/drafts/") ? json({}, 500) : undefined;

function draftField(container, label) {
  const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === label)[0].getAttribute("for");
  return byId(container, id);
}

async function keepUnsavedEdit({ container, server }, app) {
  server.intercept = refuseSave;
  await type(draftField(container, app.manual.label), KEPT);
  assert.equal(await waitUntil(() => messages(editor(container), "alert").length > 0), true, "保存の失敗が下書きに出るはず");
  server.intercept = null;
  await press(button(container, "保存内容を再読込"));
  assert.equal(await waitUntil(() => keptEdit(container) !== undefined && editorSaved(container)), true, "再読込前の未保存の編集が残るはず");
}

async function confirm(container, app) {
  for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
}

function onOpenedDraft(name, app, run) {
  test(name, async () => {
    const view = await open(app, { search: OPENED, ready: editorSaved, prepare: (server) => { server.runs = 1; } });
    try { await run(view); } finally { view.unmount(); }
  });
}

const pressRegenerate = (container, app) => app.regenerate === YOUROKU_FORM.regenerate ? press(button(container, app.regenerate)) : submitForm(container);

test("再生成のある文章の作成画面は、ここですべて確かめる", () => {
  const covered = new Set([...INHERITING, ...SAVING_FIRST].map(({ featureId }) => featureId));
  assert.deepEqual([...covered].sort(), [...contracts.TEXT_FEATURE_IDS].sort());
});

for (const app of [...INHERITING, ...SAVING_FIRST]) {
  onOpenedDraft(`${app.regenerate}：再読込の前に残した編集があるうちは押せず、破棄すると押せる`, app, async ({ container, server, router }) => {
    await keepUnsavedEdit({ container, server }, app);
    await confirm(container, app);
    assert.equal(disabled(button(container, app.regenerate)), true, "反映か破棄を選ぶまで押せないはず");
    await pressRegenerate(container, app);
    assert.deepEqual(regenerations(server), []);
    assert.match(router.state.location.search, /runId=run-1/u);
    assert.ok(keptEdit(container).textContent.includes(KEPT), "残した編集が画面に出たままのはず");
    await press(button(container, "破棄"));
    assert.equal(disabled(button(container, app.regenerate)), false, "破棄したら押せるはず");
  });
}

for (const app of INHERITING) {
  onOpenedDraft(`${app.regenerate}：残した編集で上書きしたら、保存の前でも押せて、新しい下書きへ引き継ぐ`, app, async ({ container, server }) => {
    await keepUnsavedEdit({ container, server }, app);
    await confirm(container, app);
    await press(button(container, "この編集で上書き"));
    assert.equal(messages(editor(container), "status").includes("下書きを保存します…"), true, "まだ保存していないはず");
    await pressRegenerate(container, app);
    assert.equal(regenerations(server).length, 1);
    assert.equal(await waitUntil(() => server.drafts.has("draft-artifact-run-2") && editorSaved(container)), true, container.textContent.slice(0, 600));
    assert.equal(JSON.parse(server.drafts.get("draft-artifact-run-2").text)[app.manual.name], KEPT);
  });
}

onOpenedDraft("指導要録：受付が分からない間に残した編集があるうちは、受付を確認できない", YOUROKU_FORM, async ({ container, server }) => {
  const recheck = () => button(container, "同じ内容で受付を確認");
  await confirm(container, YOUROKU_FORM);
  server.acceptRun = () => { throw new TypeError("network"); };
  await pressRegenerate(container, YOUROKU_FORM);
  assert.equal(await waitUntil(() => recheck() !== undefined), true, container.textContent.slice(0, 600));
  server.acceptRun = null;
  await keepUnsavedEdit({ container, server }, YOUROKU_FORM);
  assert.equal(disabled(recheck()), true);
  await press(recheck());
  assert.equal(regenerations(server).length, 1);
  assert.ok(keptEdit(container).textContent.includes(KEPT));
  await press(button(container, "破棄"));
  await press(recheck());
  assert.equal(regenerations(server).length, 2);
});

onOpenedDraft("指導要録：再生成した結果を取れない間に残した編集があるうちは、結果を再確認できない", YOUROKU_FORM, async ({ container, server }) => {
  const recheck = () => button(container, "実行結果を再確認");
  const newRun = ({ method, path }) => method === "GET" && path === "/ai-runs/run-2" ? json({}, 503) : undefined;
  await confirm(container, YOUROKU_FORM);
  server.intercept = newRun;
  await pressRegenerate(container, YOUROKU_FORM);
  assert.equal(await waitUntil(() => recheck() !== undefined), true, container.textContent.slice(0, 600));
  await keepUnsavedEdit({ container, server }, YOUROKU_FORM);
  assert.equal(disabled(recheck()), true);
  await press(recheck());
  assert.ok(keptEdit(container).textContent.includes(KEPT));
  assert.equal(server.drafts.has("draft-artifact-run-2"), false);
  await press(button(container, "この編集で上書き"));
  await press(recheck());
  assert.equal(await waitUntil(() => server.drafts.has("draft-artifact-run-2")), true, container.textContent.slice(0, 600));
  assert.equal(JSON.parse(server.drafts.get("draft-artifact-run-2").text).cautions, KEPT);
});
