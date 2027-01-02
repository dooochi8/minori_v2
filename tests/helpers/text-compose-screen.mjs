import assert from "node:assert/strict";
import { register } from "node:module";

import { MinEvent, byId, enterValue, findAll, installMinDom, textsByRole } from "./min-dom.mjs";
import { draftEditor } from "./draft-editor-screen.mjs";
import { GARDEN, USER, organizations, textAppServer } from "./text-app-server.mjs";

register(new URL("./resolve-js-extension.mjs", import.meta.url));
register(new URL("./ignore-css.mjs", import.meta.url));
const window = installMinDom();
document.oninput = null;
window.Element.prototype.showModal = function showModal() { this.open = true; };
window.Element.prototype.close = function close() { this.open = false; };

const contracts = await import("../../packages/contracts/dist/index.js");
export const { act, renderSignedInRoute, waitUntil } = await import("./garden-route.mjs");
const { createElement } = await import("../../apps/client/node_modules/react/index.js");
const { default: Seisaku } = await import("../../apps/client/dist/types/app/routes/seisaku.js");
const { default: Kotoba } = await import("../../apps/client/dist/types/app/routes/kotoba.js");
const { default: Otayori } = await import("../../apps/client/dist/types/app/routes/otayori.js");
const { default: Denwa } = await import("../../apps/client/dist/types/app/routes/denwa.js");
const { default: Hiyari } = await import("../../apps/client/dist/types/app/routes/hiyari.js");
const { default: Asobi } = await import("../../apps/client/dist/types/app/routes/asobi.js");
const { default: Hattatsu } = await import("../../apps/client/dist/types/app/routes/hattatsu.js");
const { default: Geki } = await import("../../apps/client/dist/types/app/routes/geki.js");
const { default: Ehon } = await import("../../apps/client/dist/types/app/routes/ehon.js");
const { default: Youroku } = await import("../../apps/client/dist/types/app/routes/youroku.js");
const { TextComposePage } = await import("../../apps/client/dist/types/app/text-generation/compose-page.js");
const { TextFieldComposeForm } = await import("../../apps/client/dist/types/app/text-generation/compose-form.js");

const field = (label, overrides = {}) => ({ label, placeholder: `例：${label}`, required: true, multiline: false, maxLength: contracts.YOUROKU_TEXT_MAX_LENGTH, ...overrides });
const phrasing = {
  featureId: "youroku",
  inputs: { episode: field("言い換えたい言葉", { multiline: true }), prior_record: field("対象の年齢", { required: false, maxLength: 20 }) },
  toRequest: (values) => values.episode.trim() === "" ? { kind: "rejected", field: "episode" }
    : [...values.prior_record].length > 20 ? { kind: "rejected", field: "prior_record" }
    : { kind: "accepted", input: { episode: values.episode, ...(values.prior_record === "" ? {} : { prior_record: values.prior_record }) } },
  parseOutput: contracts.parseYourokuOutput,
  outputMaxLength: contracts.YOUROKU_TEXT_MAX_LENGTH,
  copy: {
    inputHeading: "言葉を入力", inputNote: "名前は書かないでください。", privacyNotice: "確認してください。", manualHeading: "言い換えを編集",
    generateHeading: "言い換えの生成", generateNote: "確認した言葉を送信します。", generateButton: "言い換えを生成", regenerateButton: "言い換えを再生成",
    leaveDiscards: "入力した言葉と未保存の編集",
    run: { checking: "確認中", running: "生成中", empty: "本文が空でした。", refused: "生成できませんでした。", failed: "失敗しました。", cancelled: "取り消されました。", draft: "言い換えを取得しました。", unreadableDraft: "読めません。", unknownEnding: "確認できません。" },
  },
};
const Phrasing = () => createElement(TextComposePage, {
  title: ["言い換え"], lede: "言葉を整えます。", notice: { summary: "下書きです", details: "確認してください。" }, otherGardenRun: { kind: "open" },
  form: (props) => createElement(TextFieldComposeForm, { ...props, definition: phrasing }),
});

export const APPS = {
  "製作レシピ": {
    Screen: Seisaku, featureId: "seisaku", generated: contracts.SEISAKU_FIXTURES[0].draft,
    inputs: { "seisaku-source-materials": "落ち葉、画用紙", "seisaku-target-age": "3〜4歳", "seisaku-season": "秋" },
    input: { source_materials: "落ち葉、画用紙", target_age: "3〜4歳", season: "秋" },
    markers: ["素材 必須", "対象年齢 必須", "季節 必須"], generate: "製作レシピを生成", regenerate: "製作レシピを再生成",
    manual: { id: "seisaku-aim", name: "aim", label: "ねらい" }, limit: 4096,
  },
  "モンテ流言葉変換": {
    Screen: Kotoba, featureId: "kotoba", generated: contracts.KOTOBA_FIXTURES[0].draft,
    inputs: { "kotoba-situation": "早く靴をはいて！", "kotoba-age": "3歳" },
    input: { situation: "早く靴をはいて！", age: "3歳" },
    markers: ["言いたくなった言葉や困っている状況 必須", "年齢 任意"], generate: "言い方を生成", regenerate: "言い方を再生成",
    manual: { id: "kotoba-points", name: "points", label: "声をかけるときのポイント" }, limit: 4096,
  },
  "お便り": {
    Screen: Otayori, featureId: "otayori", generated: contracts.OTAYORI_FIXTURES[0].draft,
    inputs: { "otayori-letter-type": "行事・事務の案内", "otayori-message": "秋の遠足", "otayori-date-time": "10月16日", "otayori-place": "ひだまり公園", "otayori-belongings": "お弁当", "otayori-audience": "園全体", "otayori-season": "10月" },
    input: { letter_type: "行事・事務の案内", message: "秋の遠足", audience: "園全体", season: "10月", date_time: "10月16日", place: "ひだまり公園", belongings: "お弁当" },
    markers: ["種類 必須", "伝えたいこと 必須", "宛先 任意", "月や季節 任意"], generate: "お便りを生成", regenerate: "お便りを再生成",
    manual: { id: "otayori-body", name: "body", label: "本文" }, limit: 4096,
  },
  "保護者電話対応": {
    Screen: Denwa, featureId: "denwa", generated: contracts.DENWA_FIXTURES[0].draft,
    inputs: { "denwa-purpose": "ひざをすりむいたことの報告", "denwa-facts": "園庭で転んだ", "denwa-parent-state": "心配している", "denwa-avoid": "長い説明" },
    input: { purpose: "ひざをすりむいたことの報告", facts: "園庭で転んだ", parent_state: "心配している", avoid: "長い説明" },
    markers: ["電話の用件 必須", "伝える事実 必須", "保護者の様子 任意", "避けたいこと 任意"], generate: "電話の台本を生成", regenerate: "電話の台本を再生成",
    manual: { id: "denwa-script", name: "script", label: "話す順の台本" }, limit: 4096,
  },
  "ヒヤリハット報告": {
    Screen: Hiyari, featureId: "hiyari", generated: contracts.HIYARI_FIXTURES[0].draft,
    inputs: { "hiyari-occurred-at": "6月12日 10時", "hiyari-place": "園庭", "hiyari-situation": "ぶつかりそうになった", "hiyari-injury": "けがなし", "hiyari-children": "4歳児2人", "hiyari-response": "声をかけて止めた" },
    input: { occurred_at: "6月12日 10時", place: "園庭", situation: "ぶつかりそうになった", injury: "けがなし", children: "4歳児2人", response: "声をかけて止めた" },
    markers: ["起きた日時 必須", "起きた場所 必須", "何が起きそうだったか、そのときの状況 必須", "けがの有無 必須", "子どもの年齢と人数 任意", "その場でしたこと 任意"], generate: "報告の下書きを生成", regenerate: "報告の下書きを再生成",
    manual: { id: "hiyari-course", name: "course", label: "経緯" }, limit: 4096,
  },
  "保育あそび提案": {
    Screen: Asobi, featureId: "asobi", generated: contracts.ASOBI_FIXTURES[0].draft,
    inputs: { "asobi-age": "3歳児", "asobi-place": "保育室", "asobi-group-size": "20人", "asobi-tools": "新聞紙", "asobi-aim": "体を動かしたい" },
    input: { age: "3歳児", place: "保育室", group_size: "20人", tools: "新聞紙", aim: "体を動かしたい" },
    markers: ["年齢 必須", "場所 必須", "人数 必須", "使える道具 任意", "ねらいや今の様子 任意"], generate: "遊びの案を生成", regenerate: "遊びの案を再生成",
    manual: { id: "asobi-classic_play", name: "classic_play", label: "定番の遊び" }, limit: 4096,
  },
  "発達特性サポート": {
    Screen: Hattatsu, featureId: "hattatsu", generated: contracts.HATTATSU_FIXTURES[0].draft,
    inputs: { "hattatsu-age": "4歳児", "hattatsu-scene": "片づけの時間に泣く", "hattatsu-usual": "積み木が好き", "hattatsu-tried": "何度も声をかけた" },
    input: { age: "4歳児", scene: "片づけの時間に泣く", usual: "積み木が好き", tried: "何度も声をかけた" },
    markers: ["年齢 必須", "困っている場面 必須", "ふだんの様子 任意", "これまでに試したこと 任意"], generate: "関わり方の案を生成", regenerate: "関わり方の案を再生成", confirmsEverySend: true,
    manual: { id: "hattatsu-approaches", name: "approaches", label: "関わり方の案" }, limit: 4096,
  },
  "別の定義（任意の項目あり）": {
    Screen: Phrasing, featureId: "youroku", generated: contracts.YOUROKU_FIXTURES[0].draft,
    inputs: { "youroku-episode": "はやくして" },
    input: { episode: "はやくして" },
    markers: ["言い換えたい言葉 必須", "対象の年齢 任意"], generate: "言い換えを生成", regenerate: "言い換えを再生成",
    manual: { id: "youroku-cautions", name: "cautions", label: "注意点" }, limit: 4096,
  },
};

const SHARE_BUTTONS = { organization: "園内に共有", administrators: "管理者に共有" };
export const shareChoices = ({ featureId }) => contracts.TEXT_SHARE_VISIBILITIES[featureId].map((visibility) => ({ visibility, label: SHARE_BUTTONS[visibility] }));

const COPIED_MARK = "コピーしました";
export const button = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && [name, `${name}${COPIED_MARK}`].includes(node.textContent.trim()))[0];
export const messages = textsByRole;
export const gardenSelect = (container) => findAll(container, (node) => node.tagName === "SELECT" && node.parentNode.textContent.startsWith("利用する園を選択"))[0];
export const press = (element, times = 1) => act(async () => {
  element.focus();
  for (let count = 0; count < times; count += 1) element.dispatchEvent(new MinEvent("click", { bubbles: true }));
});
const sendForm = (container) => findAll(container, (node) => node.tagName === "FORM")[0].dispatchEvent(new MinEvent("submit", { bubbles: true, cancelable: true }));
export const submitForm = (container) => act(async () => { sendForm(container); });
export const submitFormTwiceBeforeRender = (container) => act(async () => { sendForm(container); sendForm(container); });
export const type = (element, value) => act(async () => { enterValue(element, value); });

export async function open(app, { search = "", gardens, pendingKey, prepare, ready = (container) => button(container, "確認へ進む") !== undefined, ...options } = {}) {
  const { sessionStorage } = window;
  sessionStorage.clear();
  if (pendingKey !== undefined) sessionStorage.setItem(JSON.stringify(["text-pending", app.featureId, GARDEN, USER]), pendingKey);
  const storedValues = [];
  const { setItem } = sessionStorage;
  sessionStorage.setItem = (key, value) => {
    storedValues.push(`${key}=${value}`);
    setItem(key, value);
  };
  const server = textAppServer(app.featureId, app.generated, options);
  prepare?.(server);
  const view = await renderSignedInRoute(app.Screen, `/ai/${app.featureId}${search}`, organizations(gardens), ready, { respond: server.respond });
  assert.equal(view.ready, true, view.container.textContent.slice(0, 300));
  const unmount = () => {
    view.unmount();
    sessionStorage.setItem = setItem;
  };
  return { ...view, unmount, server, storedValues };
}

export async function passInputCheck({ container }, app) {
  for (const [id, value] of Object.entries(app.inputs)) await type(byId(container, id), value);
  await press(button(container, "確認へ進む"));
  await press(button(container, "確認して続ける"));
}

export async function confirmInputs({ container }, app) {
  await passInputCheck({ container }, app);
  assert.ok(byId(container, `${app.featureId}-confirmed-title`), "確認済みの段が出る");
}

export async function sendAgain(view, app) {
  if (app.confirmsEverySend) {
    await press(button(view.container, "確認へ進む"));
    await press(button(view.container, "確認して続ける"));
  }
  await submitForm(view.container);
}

export { draftEditor as editor };
export const editorSaved = (container) => draftEditor(container) !== undefined && messages(draftEditor(container), "status").includes("下書きを保存しました。");
export const sent = (server, pattern) => server.requests.filter(({ path }) => pattern.test(path));

export const GEKI = {
  Screen: Geki, featureId: "geki", generated: contracts.GEKI_FIXTURES[0].draft,
  inputs: { "geki-grade": "年長（5歳児）", "geki-children-count": "12", "geki-script-length": "5分程度", "geki-theme": "森のどうぶつのおまつり" },
  generate: "劇脚本を生成",
};
export const EHON = {
  Screen: Ehon, featureId: "ehon", generated: { books: contracts.EHON_FIXTURES[1].books, note: "" },
  inputs: { "ehon-looking-for": "仲直りの絵本", "ehon-age": "3歳児", "ehon-scene": "午睡の前" },
  input: { looking_for: "仲直りの絵本", age: "3歳児", scene: "午睡の前" },
  generate: "絵本を探す", regenerate: "絵本をもう一度探す",
};
export const YOUROKU = { Screen: Youroku, featureId: "youroku", generated: contracts.YOUROKU_FIXTURES[0].draft };

export function brokenStorage(method, broken = (key) => key.includes("text-pending")) {
  const { sessionStorage } = window;
  const original = sessionStorage[method];
  sessionStorage[method] = (key, ...rest) => {
    if (broken(key)) throw new Error("storage denied");
    return original(key, ...rest);
  };
  return () => { sessionStorage[method] = original; };
}

export { byId, contracts, findAll, window };
