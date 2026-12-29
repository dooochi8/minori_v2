import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";
import { GARDEN, json, organizations, textAppServer } from "./helpers/text-app-server.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
document.oninput = null;
window.Element.prototype.showModal = function showModal() { this.open = true; };
window.Element.prototype.close = function close() { this.open = false; };

const contracts = await import("../packages/contracts/dist/index.js");
const { act, renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { default: Seisaku } = await import("../apps/client/dist/types/app/routes/seisaku.js");
const { default: Youroku } = await import("../apps/client/dist/types/app/routes/youroku.js");
const { TextComposePage } = await import("../apps/client/dist/types/app/text-generation/compose-page.js");
const { TextFieldComposeForm } = await import("../apps/client/dist/types/app/text-generation/compose-form.js");

const field = (name, label, overrides = {}) => ({ name, label, placeholder: `例：${label}`, required: true, multiline: false, errorMessage: `${label}を入力してください。`, ...overrides });
const phrasing = {
  featureId: "youroku",
  inputRows: [[field("episode", "言い換えたい言葉", { multiline: true })], [field("prior_record", "対象の年齢", { required: false })]],
  toRequest: (values) => values.episode.trim() === ""
    ? { kind: "rejected", field: "episode" }
    : { kind: "accepted", input: { episode: values.episode, ...(values.prior_record === "" ? {} : { prior_record: values.prior_record }) } },
  outputs: contracts.YOUROKU_OUTPUT_FIELDS,
  outputMaxLength: contracts.YOUROKU_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "言葉を入力", privacyNotice: "確認してください。", generatedOriginal: "AIの原文", manualHeading: "言い換えを編集",
    generateHeading: "言い換えの生成", generateNote: "確認した言葉を送信します。", generateButton: "言い換えを生成", regenerateButton: "言い換えを再生成",
    leaveDiscards: "入力した言葉と未保存の編集",
    run: { checking: "確認中", running: "生成中", otherFeature: "別の機能", empty: "本文が空でした。", refused: "生成できませんでした。", failed: "失敗しました。", cancelled: "取り消されました。", draft: "言い換えを取得しました。", unreadableDraft: "読めません。", unknownEnding: "確認できません。" },
  },
};
const Phrasing = () => createElement(TextComposePage, {
  title: ["言い換え"], lede: "言葉を整えます。", notice: { summary: "下書きです", details: "確認してください。" },
  form: (props) => createElement(TextFieldComposeForm, { ...props, definition: phrasing }),
});

const APPS = {
  "製作レシピ": {
    Screen: Seisaku, featureId: "seisaku", generated: contracts.SEISAKU_FIXTURES[0].draft,
    inputs: { "seisaku-source-materials": "落ち葉、画用紙", "seisaku-target-age": "3〜4歳", "seisaku-season": "秋" },
    input: { source_materials: "落ち葉、画用紙", target_age: "3〜4歳", season: "秋" },
    markers: ["素材 必須", "対象年齢 必須", "季節 必須"], generate: "製作レシピを生成", regenerate: "製作レシピを再生成",
    manual: { id: "seisaku-aim", name: "aim", label: "ねらい" }, limit: 4096,
  },
  "別の定義（任意の項目あり）": {
    Screen: Phrasing, featureId: "youroku", generated: contracts.YOUROKU_FIXTURES[0].draft,
    inputs: { "youroku-episode": "はやくして" },
    input: { episode: "はやくして" },
    markers: ["言い換えたい言葉 必須", "対象の年齢 任意"], generate: "言い換えを生成", regenerate: "言い換えを再生成",
    manual: { id: "youroku-cautions", name: "cautions", label: "注意点" }, limit: 4096,
  },
};

const byId = (container, id) => findAll(container, (node) => node.getAttribute("id") === id)[0];
const COPIED_MARK = "コピーしました";
const button = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && [name, `${name}${COPIED_MARK}`].includes(node.textContent.trim()))[0];
const messages = (container, role) => findAll(container, (node) => node.getAttribute("role") === role).map((node) => node.textContent);
const press = (element) => act(async () => { element.dispatchEvent(new MinEvent("click", { bubbles: true })); });
const submitForm = (container) => act(async () => { findAll(container, (node) => node.tagName === "FORM")[0].dispatchEvent(new MinEvent("submit", { bubbles: true, cancelable: true })); });
const type = (element, value) => act(async () => {
  element.value = value;
  element.dispatchEvent(new MinEvent("input", { bubbles: true }));
});

async function open(app, options) {
  const { sessionStorage } = window;
  sessionStorage.clear();
  const storedValues = [];
  const { setItem } = sessionStorage;
  sessionStorage.setItem = (key, value) => {
    storedValues.push(`${key}=${value}`);
    setItem(key, value);
  };
  const server = textAppServer(app.featureId, app.generated, options);
  const view = await renderSignedInRoute(app.Screen, `/ai/${app.featureId}`, organizations(), (container) => button(container, "確認へ進む") !== undefined, { respond: server.respond });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  const unmount = () => {
    view.unmount();
    sessionStorage.setItem = setItem;
  };
  return { ...view, unmount, server, storedValues };
}

async function confirmInputs({ container }, app) {
  for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
  assert.ok(byId(container, `${app.featureId}-confirmed-title`), "確認済みの段が出る");
}

const editor = (container) => findAll(container, (node) => node.getAttribute("aria-label") === "下書きの編集と保存")[0];
const editorSaved = (container) => editor(container) !== undefined && messages(editor(container), "status").includes("下書きを保存しました。");
const sent = (server, pattern) => server.requests.filter(({ path }) => pattern.test(path));

async function copyOutcomes(container, { id, label }) {
  const copied = async (clipboard) => {
    Object.defineProperty(globalThis.navigator, "clipboard", { value: clipboard, configurable: true });
    await press(button(container, `${label}をコピー`));
    return findAll(container, (node) => node.getAttribute("class") === "compose-copy-status").map((node) => node.textContent);
  };
  try {
    const written = [];
    assert.deepEqual(await copied({ writeText: async (text) => { written.push(text); } }), [`${label}にコピーする内容がありません。`]);
    await type(byId(container, id), "写す内容");
    assert.deepEqual(await copied(undefined), ["このブラウザではコピー機能を利用できません。内容を選択してコピーしてください。"]);
    assert.deepEqual(await copied({ writeText: async () => { throw new Error("denied"); } }), ["コピーできませんでした。ブラウザの権限を確認してください。"]);
    assert.deepEqual(written, []);
    assert.deepEqual(await copied({ writeText: async (text) => { written.push(text); } }), [`${label}をコピーしました。`]);
    assert.deepEqual(written, ["写す内容"]);
    await type(byId(container, id), "書き直し");
    assert.equal(findAll(container, (node) => node.getAttribute("class") === "compose-copy-status").length, 0, "書き直したら前のコピーの案内を消す");
  } finally {
    delete globalThis.navigator.clipboard;
  }
}

for (const [name, app] of Object.entries(APPS)) {
  const withScreen = (title, run, options) => test(`${name}：${title}`, async () => {
    const view = await open(app, options);
    try { await run(view); } finally { view.unmount(); }
  });

  withScreen("入力、確認、生成、編集、版の保存、共有まで進み、生成前の編集を下書きへ引き継ぐ", async (view) => {
    const { container, server } = view;
    const labels = findAll(container, (node) => node.tagName === "LABEL").map((node) => findAll(node, (child) => child.tagName === "SPAN")[0]?.textContent);
    for (const marker of app.markers) assert.ok(labels.includes(marker), `${marker}: ${labels.join(" / ")}`);
    await type(byId(container, app.manual.id), "手で書いた内容");
    assert.equal(button(container, app.generate).getAttribute("disabled") !== null, true, "確認の前は生成できない");
    await confirmInputs(view, app);
    assert.equal(button(container, app.generate).getAttribute("disabled"), null);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true, container.textContent.slice(0, 600));

    const [run] = sent(server, /\/ai-runs$/u);
    assert.deepEqual(run.body, { feature_id: app.featureId, input: app.input, file_ids: [] });
    const [created] = sent(server, /\/drafts$/u);
    const initial = JSON.parse(created.body.initial_text);
    assert.equal(initial[app.manual.name], "手で書いた内容");
    assert.deepEqual(Object.keys(initial).sort(), Object.keys(app.generated).sort());
    assert.equal(byId(container, app.manual.id), undefined, "生成後は保存される下書きだけを編集する");
    const original = findAll(container, (node) => node.tagName === "PRE").map((node) => node.textContent);
    assert.deepEqual(original.slice(0, Object.keys(app.generated).length).sort(), Object.values(app.generated).sort(), "AI の原文は編集と分けて残す");

    const id = findAll(editor(container), (node) => node.tagName === "LABEL" && node.textContent === app.manual.label)[0].getAttribute("for");
    await type(byId(container, id), "直した内容");
    await waitUntil(() => sent(server, /^\/drafts\//u).length === 1 && editorSaved(container));
    const [saved] = sent(server, /^\/drafts\//u);
    assert.equal(JSON.parse(saved.body.text)[app.manual.name], "直した内容");
    await press(button(container, "版を保存"));
    assert.equal(await waitUntil(() => container.textContent.includes("保存版 1")), true);
    await press(button(container, "園内に共有"));
    assert.equal(await waitUntil(() => container.textContent.includes("共有しました。")), true);
    assert.equal(sent(server, /\/shares$/u)[0].body.visibility, "organization");

    const kept = view.storedValues.join("\n");
    assert.match(kept, new RegExp(run.key, "u"), "依頼の印だけを端末に置く");
    for (const value of [...Object.values(app.inputs), "手で書いた内容", "直した内容"]) assert.equal(kept.includes(value), false, "入力した本文を端末に残さない");
  });

  withScreen("再生成は今の下書きを次の下書きへ引き継ぐ", async (view) => {
    const { container, server } = view;
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    assert.equal(sent(server, /\/drafts$/u)[0].body, undefined, "手で書いていなければ AI の本文から始める");
    await submitForm(container);
    assert.equal(await waitUntil(() => sent(server, /\/drafts$/u).length === 2 && editorSaved(container)), true);
    assert.equal(sent(server, /regenerations$/u)[0].path, "/ai-runs/run-1/regenerations");
    assert.deepEqual(JSON.parse(sent(server, /\/drafts$/u)[1].body.initial_text), app.generated);
    assert.ok(button(container, app.regenerate));
  });

  withScreen("未公開なら、確認しても生成できず、理由を出す", async (view) => {
    await confirmInputs(view, app);
    assert.match(byId(view.container, `${app.featureId}-confirmed-title`).parentNode.textContent, /この機能はまだ公開されていません。生成は始まりません。/u);
    await submitForm(view.container);
    assert.deepEqual(sent(view.server, /ai-runs/u), []);
  }, { available: false });

  withScreen("生成前の編集が長すぎたら送信せず、その欄へフォーカスを移す", async (view) => {
    const { container, server } = view;
    await type(byId(container, app.manual.id), "🌱".repeat(app.limit + 1));
    await confirmInputs(view, app);
    await submitForm(container);
    assert.ok(messages(container, "alert").includes(`${app.manual.label}は${app.limit}文字以内で入力してください。編集内容は保持しています。`));
    assert.equal(document.activeElement.getAttribute("id"), app.manual.id);
    assert.deepEqual(sent(server, /ai-runs/u), []);
    await type(byId(container, app.manual.id), "🌱".repeat(app.limit));
    await submitForm(container);
    assert.equal(sent(server, /ai-runs$/u).length, 1);
  });

  withScreen("受付が分からないときは入力欄を閉じ、同じ依頼として確かめ直す", async (view) => {
    const { container, server } = view;
    server.acceptRun = () => { throw new TypeError("network"); };
    await type(byId(container, app.manual.id), "残す編集");
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => button(container, "受付状況を確認") !== undefined), true, container.textContent.slice(0, 600));
    assert.equal(byId(container, app.manual.id).value, "残す編集");
    assert.notEqual(byId(container, app.manual.id).getAttribute("disabled"), null);
    server.acceptRun = null;
    await press(button(container, "受付状況を確認"));
    assert.equal(await waitUntil(() => editorSaved(container)), true);
    const [first, again] = sent(server, /\/ai-runs$/u);
    assert.equal(first.key, again.key, "同じ依頼の印で送り直す");
    assert.deepEqual(first.body, again.body);
    assert.equal(JSON.parse(sent(server, /\/drafts$/u)[0].body.initial_text)[app.manual.name], "残す編集");
  });

  withScreen("断られたら入力と編集を残し、もう一度生成できる", async (view) => {
    const { container, server } = view;
    server.acceptRun = () => json({ code: "QUOTA_EXCEEDED", message: "利用枠を超えています。" }, 429);
    await type(byId(container, app.manual.id), "残す編集");
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => messages(container, "alert").some((message) => message.startsWith("利用枠を超えています。"))), true);
    assert.equal(byId(container, app.manual.id).value, "残す編集");
    for (const [id, value] of Object.entries(app.inputs)) assert.equal(byId(container, id).value, value);
    assert.equal(button(container, app.generate).getAttribute("disabled"), null);
  });

  withScreen("生成前の編集のコピーは、結果どおりの案内を出す", ({ container }) => copyOutcomes(container, app.manual));
}

test("指導要録：生成前の編集のコピーは、結果どおりの案内を出す", async () => {
  const view = await open({ Screen: Youroku, featureId: "youroku", generated: contracts.YOUROKU_FIXTURES[0].draft });
  try { await copyOutcomes(view.container, { id: "youroku-cautions", label: "注意点" }); } finally { view.unmount(); }
});

test("製作レシピ：送信した本文が残っていない受付不明は、重複の警告を読んでから解除する", async () => {
  const app = APPS["製作レシピ"];
  window.sessionStorage.clear();
  window.sessionStorage.setItem(JSON.stringify(["text-pending", "seisaku", GARDEN, "user-1"]), "前の依頼");
  const server = textAppServer(app.featureId, app.generated);
  const view = await renderSignedInRoute(app.Screen, "/ai/seisaku", organizations(), (container) => button(container, "受付不明を解除") !== undefined, { respond: server.respond });
  const { container } = view;
  const dialog = () => findAll(container, (node) => node.tagName === "DIALOG")[0];
  try {
    assert.equal(view.ready, true);
    await press(button(container, "受付不明を解除"));
    assert.match(dialog().textContent, /前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります/u);
    await press(button(container, "解除せず戻る"));
    assert.equal(dialog(), undefined);
    assert.ok(button(container, "受付不明を解除"));
    await press(button(container, "受付不明を解除"));
    await press(button(container, "解除する"));
    assert.equal(dialog(), undefined);
    assert.equal(button(container, "受付不明を解除"), undefined);
    await confirmInputs(view, app);
    await submitForm(container);
    assert.equal(await waitUntil(() => editorSaved(container)), true);
  } finally {
    view.unmount();
  }
});

test("出力の項目が契約と合わない定義は、画面を出す前に止まる", async () => {
  const { blankTextDraft } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
  assert.throws(() => blankTextDraft({ ...phrasing, outputs: ["draft"] }), /TEXT_COMPOSE_OUTPUTS_MISMATCH: youroku/u);
});
