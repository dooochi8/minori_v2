import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";

import { OTAYORI_DAILY, OTAYORI_FIXTURES, OTAYORI_NOTICE } from "../packages/contracts/dist/index.js";
import { otayoriCompose } from "../apps/client/dist/types/app/otayori-compose/definition.js";
import { blankTextInputs, shownTextInputNames, shownTextInputRows, textComposeRequest, textComposeRunView, textInputError, textInputNames } from "../apps/client/dist/types/app/text-generation/compose-definition.js";

const { APPS, act, button, byId, editor, editorSaved, findAll, messages, open, press, sent, submitForm, type, waitUntil } = await import("./helpers/text-compose-screen.mjs");
const { GARDEN, json } = await import("./helpers/text-app-server.mjs");

const OTAYORI = APPS["お便り"];
const EVENT_NAMES = ["date_time", "place", "belongings"];
const EVENT_IDS = ["otayori-date-time", "otayori-place", "otayori-belongings"];
const { inputs } = otayoriCompose;
const filled = { ...blankTextInputs(inputs), letter_type: OTAYORI_NOTICE, message: "遠足", date_time: "10月16日", place: "ひだまり公園", belongings: "水筒" };

const [{ draft }] = OTAYORI_FIXTURES;
const completed = { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "otayori", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(draft) }, artifactIds: [] };
const view = (overrides) => textComposeRunView(otayoriCompose, { kind: "ready", run: { ...completed, ...overrides } });

async function confirm(container) {
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
}

test("お便りの画面：空・拒否・失敗・取消を、下書きができたときと別の文で伝える", () => {
  const ready = view({});
  assert.deepEqual([ready.kind, ready.draft], ["draft", draft]);
  const said = { draft: /下書きを取得しました。/u, empty: /空でした。/u, refused: /生成できませんでした。/u, failed: /失敗しました。/u, cancelled: /取り消されました。/u };
  const messages = { draft: ready.message };
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    const ended = view({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null });
    assert.equal(ended.kind, kind);
    messages[kind] = ended.message;
  }
  for (const [kind, message] of Object.entries(messages)) {
    for (const [other, pattern] of Object.entries(said)) assert.equal(pattern.test(message), other === kind, `${kind}: ${message}`);
  }
});

test("お便りの画面：入力欄で、子どもの名前を書かないように案内する", () => {
  assert.match(inputs.message.hint, /子どもの名前は書かないでください。/u);
});

test("お便りの画面：日時・場所・持ち物は「行事・事務の案内」のときだけ出し、隠れた値は送らない", () => {
  for (const letterType of ["", OTAYORI_DAILY]) {
    assert.deepEqual(shownTextInputNames(inputs, { ...filled, letter_type: letterType }), ["letter_type", "message", "audience", "season"]);
  }
  assert.deepEqual(shownTextInputNames(inputs, filled), ["letter_type", "message", ...EVENT_NAMES, "audience", "season"]);
  assert.deepEqual(shownTextInputRows(inputs, filled), [["letter_type"], ["message"], ["date_time", "place"], ["belongings"], ["audience", "season"]]);
  assert.deepEqual(textComposeRequest(otayoriCompose, filled), { kind: "accepted", input: { letter_type: OTAYORI_NOTICE, message: "遠足", date_time: "10月16日", place: "ひだまり公園", belongings: "水筒" } });
  assert.deepEqual(textComposeRequest(otayoriCompose, { ...filled, letter_type: OTAYORI_DAILY }), { kind: "accepted", input: { letter_type: OTAYORI_DAILY, message: "遠足" } });
});

test("条件つきの欄を隠しても、残った欄を別の行の隣へ寄せない", () => {
  const layout = { kind: { choices: ["甲", "乙"] }, topic: {}, left: { shownWhen: { input: "kind", is: "甲" } }, right: { besidePrevious: true } };
  assert.deepEqual(shownTextInputRows(layout, { kind: "甲", topic: "", left: "", right: "" }), [["kind"], ["topic"], ["left", "right"]]);
  assert.deepEqual(shownTextInputRows(layout, { kind: "乙", topic: "", left: "", right: "" }), [["kind"], ["topic"], ["right"]]);
});

const misconfiguredConditions = (inputs) => textInputNames(inputs).filter((name) => {
  const { shownWhen } = inputs[name];
  if (shownWhen === undefined) return false;
  const condition = inputs[shownWhen.input];
  return condition?.choices?.includes(shownWhen.is) !== true || condition.shownWhen !== undefined;
});

test("すべての文章の App で、条件つきの欄は、いつも出ている選ぶ欄の実在する候補を条件にする", async () => {
  const app = new URL("../apps/client/dist/types/app/", import.meta.url);
  const definitions = (await readdir(app, { recursive: true })).filter((path) => path.endsWith("-compose/definition.js"));
  assert.ok(definitions.includes("otayori-compose/definition.js"), definitions.join());
  for (const path of definitions) {
    for (const [name, definition] of Object.entries(await import(new URL(path, app)))) assert.deepEqual(misconfiguredConditions(definition.inputs), [], `${path}: ${name}`);
  }
  const kind = { choices: ["甲"] };
  for (const [reason, broken] of [
    ["候補にない値", { kind, detail: { shownWhen: { input: "kind", is: "丙" } } }],
    ["書く欄が条件", { kind: {}, detail: { shownWhen: { input: "kind", is: "甲" } } }],
    ["ない欄が条件", { kind, detail: { shownWhen: { input: "kinds", is: "甲" } } }],
  ]) assert.deepEqual(misconfiguredConditions(broken), ["detail"], reason);
  assert.deepEqual(misconfiguredConditions({ kind, middle: { ...kind, shownWhen: { input: "kind", is: "甲" } }, detail: { shownWhen: { input: "middle", is: "甲" } } }), ["detail"], "隠れることのある欄が条件");
});

test("お便りの画面：選ぶ欄は「選んでください」、書く欄は「入力してください」と案内し、隠れた欄の誤りで止めない", () => {
  assert.deepEqual(textInputError(otayoriCompose, blankTextInputs(inputs)), { field: "letter_type", message: "種類を選んでください。" });
  assert.deepEqual(textInputError(otayoriCompose, { ...filled, message: " " }), { field: "message", message: "伝えたいことを入力してください。" });
  assert.deepEqual(textInputError(otayoriCompose, { ...filled, audience: "ひまわり組" }), { field: "audience", message: "宛先を選んでください。" });
  const tooLong = { ...filled, place: "あ".repeat(501) };
  assert.deepEqual(textInputError(otayoriCompose, tooLong), { field: "place", message: "場所は500文字までです。" });
  assert.equal(textInputError(otayoriCompose, { ...tooLong, letter_type: OTAYORI_DAILY }), null);
});

test("お便りの画面：選択欄は、選んでいないことを示す項目と候補だけを順に出す", async () => {
  const { container, unmount } = await open(OTAYORI);
  try {
    const choices = (id) => findAll(byId(container, id), (node) => node.tagName === "OPTION").map((option) => [option.value, option.textContent]);
    assert.deepEqual(choices("otayori-letter-type"), [["", "選んでください"], ["日々の様子", "日々の様子"], ["行事・事務の案内", "行事・事務の案内"]]);
    assert.deepEqual(choices("otayori-audience"), [["", "指定なし"], ["園全体", "園全体"], ["クラス", "クラス"]]);
  } finally {
    unmount();
  }
});

test("お便りの画面：種類を変えると欄が出入りし、戻すと書いた値が残り、隠れている間は個人情報の確認にも送信にも入らない", async () => {
  const { container, server, unmount } = await open(OTAYORI);
  const shownEventIds = () => EVENT_IDS.filter((id) => byId(container, id) !== undefined);
  try {
    assert.deepEqual(shownEventIds(), []);
    await type(byId(container, "otayori-letter-type"), OTAYORI_NOTICE);
    await type(byId(container, "otayori-message"), "どろんこで遊んだ");
    await type(byId(container, "otayori-place"), "山田花子ちゃんの家の前");
    assert.deepEqual(shownEventIds(), EVENT_IDS);
    await press(button(container, "確認へ進む"));
    assert.equal(byId(container, "otayori-privacy-hints") === undefined, false, "出ている欄の名前は知らせる");
    await press(button(container, "入力に戻る"));

    await type(byId(container, "otayori-letter-type"), OTAYORI_DAILY);
    assert.deepEqual(shownEventIds(), []);
    await press(button(container, "確認へ進む"));
    assert.equal(byId(container, "otayori-privacy-hints") === undefined, true, "送らない欄の名前は知らせない");
    await press(button(container, "入力に戻る"));

    await type(byId(container, "otayori-letter-type"), OTAYORI_NOTICE);
    assert.equal(byId(container, "otayori-place").value, "山田花子ちゃんの家の前");
    await type(byId(container, "otayori-letter-type"), OTAYORI_DAILY);
    await confirm(container);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));
    assert.deepEqual(sent(server, /ai-runs$/u).map(({ body }) => body.input), [{ letter_type: OTAYORI_DAILY, message: "どろんこで遊んだ" }]);
  } finally {
    unmount();
  }
});

test("お便りの画面：確認したあとに種類を変えると、確認からやり直す", async () => {
  const { container, server, unmount } = await open(OTAYORI);
  try {
    await type(byId(container, "otayori-letter-type"), OTAYORI_DAILY);
    await type(byId(container, "otayori-message"), "どろんこで遊んだ");
    await confirm(container);
    assert.equal(byId(container, "otayori-confirmed-title") === undefined, false);
    await type(byId(container, "otayori-letter-type"), OTAYORI_NOTICE);
    assert.equal(byId(container, "otayori-confirmed-title") === undefined, true);
    await submitForm(container);
    assert.deepEqual(sent(server, /ai-runs$/u), []);
  } finally {
    unmount();
  }
});

test("お便りの画面：まとめが空の結果も下書きにし、原文の欄では空だったことを言葉で示す", async () => {
  const { container, unmount } = await open({ ...OTAYORI, generated: { ...draft, event_details: " " } });
  try {
    await type(byId(container, "otayori-letter-type"), OTAYORI_DAILY);
    await type(byId(container, "otayori-message"), "どろんこで遊んだ");
    await confirm(container);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));
    assert.equal(container.textContent.split("AIはこの項目を空のままにしました。").length, 2);
  } finally {
    await act(async () => {});
    unmount();
  }
});

const eventless = { ...OTAYORI, generated: { ...draft, event_details: "" } };

async function openEventlessDraft(run) {
  const view = await open(eventless, { search: `?runId=run-9&organizationId=${GARDEN}`, ready: editorSaved });
  const writes = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { writes.push(text); } } });
  try {
    await run(view, writes);
  } finally {
    delete globalThis.navigator.clipboard;
    view.unmount();
  }
}

test("お便りの画面：空の「まとめ」をコピーしても、編集欄を止めずに空を写す", () => openEventlessDraft(async ({ container }, writes) => {
  await press(button(container, "日時・場所・持ち物のまとめをコピー"));
  assert.deepEqual(writes, [""]);
  assert.deepEqual(messages(container, "alert"), []);
  assert.equal(button(container, "保存内容を再読込") === undefined, true);
}));

test("お便りの画面：保存が競合したら、残した編集に「出す前に確かめること」も出して比べられる", () => openEventlessDraft(async ({ container, server }) => {
  const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === "出す前に確かめること")[0].getAttribute("for");
  server.intercept = ({ method, path }) => method === "PUT" && path.startsWith("/drafts/") ? json({ error: { code: "CONFLICT" } }, 409) : undefined;
  const detailsId = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === "日時・場所・持ち物のまとめ")[0].getAttribute("for");
  await type(byId(container, id), "クラス名を確かめる");
  await type(byId(container, detailsId), " ");
  assert.equal(await waitUntil(() => button(container, "保存内容を再読込") !== undefined), true);
  server.intercept = null;
  await press(button(container, "保存内容を再読込"));
  const kept = () => findAll(container, (node) => node.getAttribute("aria-label") === "再読込前の未保存の編集")[0];
  assert.equal(await waitUntil(() => kept() !== undefined), true, container.textContent.slice(0, 600));
  const [terms, values] = ["DT", "DD"].map((tag) => findAll(kept(), (node) => node.tagName === tag).map((node) => node.textContent));
  assert.deepEqual(terms, ["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"]);
  assert.deepEqual(values.slice(2), ["（空）", "クラス名を確かめる"], "消した項目も、消したと分かる形で出す");
}));
