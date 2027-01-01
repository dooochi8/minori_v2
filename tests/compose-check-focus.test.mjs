import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { CORE6_FEATURES } from "../packages/contracts/dist/index.js";
import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderSignedInRoute, waitUntil } = await import("./helpers/garden-route.mjs");
const { OPENABLE_APPS } = await import("../apps/client/dist/types/app/app-shell-model.js");
const ROUTES = {
  geki: (await import("../apps/client/dist/types/app/routes/geki.js")).default,
  seisaku: (await import("../apps/client/dist/types/app/routes/seisaku.js")).default,
  youroku: (await import("../apps/client/dist/types/app/routes/youroku.js")).default,
  nurie: (await import("../apps/client/dist/types/app/routes/nurie.js")).default,
  mail: (await import("../apps/client/dist/types/app/routes/mail.js")).default,
  illust: (await import("../apps/client/dist/types/app/routes/illust.js")).default,
  kotoba: (await import("../apps/client/dist/types/app/routes/kotoba.js")).default,
  otayori: (await import("../apps/client/dist/types/app/routes/otayori.js")).default,
  denwa: (await import("../apps/client/dist/types/app/routes/denwa.js")).default,
  hiyari: (await import("../apps/client/dist/types/app/routes/hiyari.js")).default,
  asobi: (await import("../apps/client/dist/types/app/routes/asobi.js")).default,
  hattatsu: (await import("../apps/client/dist/types/app/routes/hattatsu.js")).default,
  ehon: (await import("../apps/client/dist/types/app/routes/ehon.js")).default,
};

const { textFieldMessage } = await import("../apps/client/dist/types/app/compose-check.js");
const { useComposeCheckFocus } = await import("../apps/client/dist/types/app/compose-check-focus.js");
const { ComposeField } = await import("../apps/client/dist/types/app/compose-field.js");
const { reduceTextInputCheck } = await import("../apps/client/dist/types/app/text-generation/input-check.js");
const { textInputError } = await import("../apps/client/dist/types/app/text-generation/compose-definition.js");
const { seisakuCompose } = await import("../apps/client/dist/types/app/seisaku-compose/definition.js");
const { kotobaCompose } = await import("../apps/client/dist/types/app/kotoba-compose/definition.js");
const { otayoriCompose } = await import("../apps/client/dist/types/app/otayori-compose/definition.js");
const { denwaCompose } = await import("../apps/client/dist/types/app/denwa-compose/definition.js");
const { hiyariCompose } = await import("../apps/client/dist/types/app/hiyari-compose/definition.js");
const { asobiCompose } = await import("../apps/client/dist/types/app/asobi-compose/definition.js");
const { hattatsuCompose } = await import("../apps/client/dist/types/app/hattatsu-compose/definition.js");
const { nurieCompose } = await import("../apps/client/dist/types/app/nurie-compose/definition.js");
const { illustCompose } = await import("../apps/client/dist/types/app/illust-compose/definition.js");
const { ehonCompose } = await import("../apps/client/dist/types/app/ehon-compose/definition.js");
const { gekiCompose } = await import("../apps/client/dist/types/app/geki-compose/compose.js");
const { reduceStructuredCheck } = await import("../apps/client/dist/types/app/text-generation/structured-definition.js");
const REDUCERS = {
  geki: (state, action) => reduceStructuredCheck(gekiCompose, state, action),
  ehon: (state, action) => reduceStructuredCheck(ehonCompose, state, action),
  seisaku: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(seisakuCompose, values)),
  youroku: (await import("../apps/client/dist/types/app/youroku-compose/phases.js")).reduceYourokuCheck,
  nurie: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(nurieCompose, values)),
  mail: (await import("../apps/client/dist/types/app/mail-compose/phases.js")).reduceMailCheck,
  illust: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(illustCompose, values)),
  kotoba: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(kotobaCompose, values)),
  otayori: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(otayoriCompose, values)),
  denwa: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(denwaCompose, values)),
  hiyari: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(hiyariCompose, values)),
  asobi: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(asobiCompose, values)),
  hattatsu: (state, action) => reduceTextInputCheck(state, action, (values) => textInputError(hattatsuCompose, values)),
};

for (const [screen, reduce] of Object.entries(REDUCERS)) {
  test(`${screen}：誤りのない入力の段で編集しても同じ状態を返し、フォーカスの判定を起こさない`, () => {
    const quiet = { phase: "input", error: null };
    assert.equal(reduce(quiet, { type: "edit", field: "theme" }), quiet);
  });

  test(`${screen}：誤りは、その欄の編集で消え、ほかの欄の編集では同じ状態のまま残る`, () => {
    const failed = { phase: "input", error: { field: "theme", message: "テーマを入力してください。" } };
    assert.equal(reduce(failed, { type: "edit", field: "notes" }), failed);
    assert.deepEqual(reduce(failed, { type: "edit", field: "theme" }), { phase: "input", error: null });
  });

  test(`${screen}：どの欄の誤りか分からないときは、どの欄の編集でも消える`, () => {
    const failed = { phase: "input", error: { field: "request", message: "入力内容を確認してください。" } };
    assert.deepEqual(reduce(failed, { type: "edit", field: "theme" }), { phase: "input", error: null });
  });

  test(`${screen}：個人情報の確認と確認済みの段で編集すると、誤りのない入力の段へ戻る`, () => {
    for (const phase of ["privacy", "confirmed"]) {
      assert.deepEqual(reduce({ phase, error: null }, { type: "edit", field: "theme" }), { phase: "input", error: null });
    }
  });
}

const ORGANIZATIONS = { userId: "user-1", organizations: [{ id: "garden-1", name: "ひまわり園", slug: "garden-1", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };

const SCREENS = {
  geki: {
    fields: { "geki-grade": "年長（5歳児）", "geki-children-count": "12", "geki-script-length": "5分程度", "geki-theme": "森のどうぶつのおまつり" },
    firstField: "geki-grade", emptied: "geki-theme", confirmed: "geki-confirmed-title",
    tooLong: {
      "geki-theme": "物語のテーマを1〜4096文字で入力してください。",
      "geki-cast-request": "配役の希望は4096文字以内で入力してください。",
      "geki-notes": "補足は4096文字以内で入力してください。",
    },
    numbers: ["geki-children-count"],
  },
  seisaku: {
    fields: { "seisaku-source-materials": "落ち葉、画用紙", "seisaku-target-age": "3〜4歳", "seisaku-season": "秋" },
    firstField: "seisaku-source-materials", emptied: "seisaku-season", confirmed: "seisaku-confirmed-title",
    tooLong: {
      "seisaku-source-materials": "素材は4096文字までです。",
      "seisaku-target-age": "対象年齢は4096文字までです。",
      "seisaku-season": "季節は4096文字までです。",
    },
  },
  youroku: {
    fields: { "youroku-grade": "年中", "youroku-episode": "積み木で長い道を作った。", "youroku-prior-record": "去年は一人で積んでいた。" },
    firstField: "youroku-grade", emptied: "youroku-episode", confirmed: "youroku-unpublished-title",
    tooLong: {
      "youroku-episode": "今年のエピソードは4096文字までです。",
      "youroku-prior-record": "前年度記録は4096文字までです。",
    },
  },
  nurie: {
    fields: { "nurie-theme": "ぞう", "nurie-target-age": "3〜4歳" },
    firstField: "nurie-theme", emptied: "nurie-target-age", confirmed: "nurie-confirmed-title", confirmedHasBack: false,
    tooLong: { "nurie-theme": "テーマは4096文字までです。" },
  },
  mail: {
    fields: { "mail-original-email": "来週の遠足の持ち物を教えてください。", "mail-reply-points": "水筒とお弁当" },
    firstField: "mail-original-email", emptied: "mail-reply-points", confirmed: "mail-unpublished-title",
    tooLong: {
      "mail-original-email": "受信したメールは4096文字までです。",
      "mail-reply-points": "返信で伝える要点は4096文字までです。",
    },
  },
  illust: {
    fields: { "illust-content": "園庭の大きな木", "illust-style": "やわらかい水彩" },
    firstField: "illust-content", emptied: "illust-style", confirmed: "illust-confirmed-title",
    tooLong: {
      "illust-content": "内容は4096文字までです。",
      "illust-style": "画風は4096文字までです。",
    },
  },
  kotoba: {
    fields: { "kotoba-situation": "早く靴をはいて！", "kotoba-age": "3歳" },
    firstField: "kotoba-situation", emptied: "kotoba-situation", confirmed: "kotoba-confirmed-title",
    tooLong: {
      "kotoba-situation": "言いたくなった言葉や困っている状況は4096文字までです。",
      "kotoba-age": "年齢は4096文字までです。",
    },
  },
  otayori: {
    fields: {
      "otayori-letter-type": "行事・事務の案内", "otayori-message": "秋の遠足でどんぐり拾いをする", "otayori-date-time": "10月16日 9時集合",
      "otayori-place": "ひだまり公園", "otayori-belongings": "お弁当、水筒", "otayori-audience": "クラス", "otayori-season": "10月",
    },
    firstField: "otayori-letter-type", emptied: "otayori-message", confirmed: "otayori-confirmed-title",
    tooLong: {
      "otayori-message": "伝えたいことは4096文字までです。",
      "otayori-date-time": "日時は500文字までです。",
      "otayori-place": "場所は500文字までです。",
      "otayori-belongings": "持ち物は500文字までです。",
      "otayori-season": "月や季節は500文字までです。",
    },
  },
  denwa: {
    fields: { "denwa-purpose": "ひざをすりむいたことの報告", "denwa-facts": "園庭で転んだ", "denwa-parent-state": "忙しい", "denwa-avoid": "長い説明" },
    firstField: "denwa-purpose", emptied: "denwa-facts", confirmed: "denwa-confirmed-title",
    tooLong: {
      "denwa-purpose": "電話の用件は500文字までです。",
      "denwa-facts": "伝える事実は4096文字までです。",
      "denwa-avoid": "避けたいことは500文字までです。",
    },
  },
  hiyari: {
    fields: {
      "hiyari-occurred-at": "6月12日 10時20分ごろ", "hiyari-place": "園庭のブランコの前", "hiyari-situation": "ぶつかりそうになった",
      "hiyari-injury": "けがなし", "hiyari-children": "4歳児2人", "hiyari-response": "声をかけて止めた",
    },
    firstField: "hiyari-occurred-at", emptied: "hiyari-situation", confirmed: "hiyari-confirmed-title",
    tooLong: {
      "hiyari-occurred-at": "起きた日時は500文字までです。",
      "hiyari-place": "起きた場所は500文字までです。",
      "hiyari-situation": "何が起きそうだったか、そのときの状況は4096文字までです。",
      "hiyari-children": "子どもの年齢と人数は500文字までです。",
      "hiyari-response": "その場でしたことは500文字までです。",
    },
  },
  asobi: {
    fields: { "asobi-age": "3歳児", "asobi-place": "保育室", "asobi-group-size": "20人", "asobi-tools": "新聞紙", "asobi-aim": "発散したい" },
    firstField: "asobi-age", emptied: "asobi-place", confirmed: "asobi-confirmed-title",
    tooLong: {
      "asobi-age": "年齢は500文字までです。",
      "asobi-place": "場所は500文字までです。",
      "asobi-group-size": "人数は500文字までです。",
      "asobi-tools": "使える道具は500文字までです。",
      "asobi-aim": "ねらいや今の様子は500文字までです。",
    },
  },
  hattatsu: {
    fields: { "hattatsu-age": "4歳児", "hattatsu-scene": "片づけの時間に泣く", "hattatsu-usual": "積み木が好き", "hattatsu-tried": "何度も声をかけた" },
    firstField: "hattatsu-age", emptied: "hattatsu-scene", confirmed: "hattatsu-confirmed-title",
    tooLong: {
      "hattatsu-age": "年齢は1000文字までです。",
      "hattatsu-scene": "困っている場面は4096文字までです。",
      "hattatsu-usual": "ふだんの様子は1000文字までです。",
      "hattatsu-tried": "これまでに試したことは1000文字までです。",
    },
  },
  ehon: {
    fields: { "ehon-looking-for": "雨の日の絵本", "ehon-age": "3歳児", "ehon-scene": "午睡の前" },
    firstField: "ehon-looking-for", emptied: "ehon-looking-for", confirmed: "ehon-confirmed-title",
    tooLong: {
      "ehon-looking-for": "どんな絵本を探しているかは4096文字までです。",
      "ehon-age": "年齢は500文字までです。",
      "ehon-scene": "使う場面は500文字までです。",
    },
  },
};

function byId(container, id) {
  return findAll(container, (node) => node.getAttribute("id") === id)[0];
}

function buttonsNamed(container, name) {
  return findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name);
}

async function click(element) {
  await act(async () => { element.dispatchEvent(new MinEvent("click", { bubbles: true })); });
}

async function fill(element, value) {
  await act(async () => {
    element.value = value;
    element.dispatchEvent(new MinEvent(element.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}

function focusedId() {
  return document.activeElement?.getAttribute?.("id") ?? document.activeElement?.tagName ?? null;
}

async function openScreen(screen) {
  document.body.focus();
  const view = await renderSignedInRoute(ROUTES[screen], `/ai/${screen}`, ORGANIZATIONS, (container) => buttonsNamed(container, "確認へ進む").length === 1);
  assert.equal(view.ready, true, `${screen}: ${view.container.textContent.slice(0, 300)}`);
  return view;
}

function statedLimit(message) {
  const [, limit] = /(\d+)文字/u.exec(message) ?? [];
  assert.notEqual(limit, undefined, `上限の文字数が文にない: ${message}`);
  return Number(limit);
}

function fieldLabel(container, id) {
  const [label] = findAll(container, (node) => node.tagName === "LABEL" && node.getAttribute("for") === id);
  const [name] = findAll(label, (node) => node.tagName === "SPAN");
  return name.firstChild.textContent.trim();
}

function inputControls(container, screen) {
  const [card] = findAll(container, (node) => node.getAttribute("aria-labelledby") === `${screen}-input-title`);
  return findAll(card, (node) => ["TEXTAREA", "INPUT", "SELECT"].includes(node.tagName));
}

function freeTextIds(container, screen) {
  return inputControls(container, screen).filter((node) => node.tagName !== "SELECT").map((node) => node.getAttribute("id"));
}

function rejectedValues(container, screen, { tooLong }) {
  return new Map(inputControls(container, screen).flatMap((node) => {
    const id = node.getAttribute("id");
    if (node.getAttribute("required") !== null) return [[id, ""]];
    return tooLong[id] === undefined ? [] : [[id, "👍".repeat(statedLimit(tooLong[id]) + 1)]];
  }));
}

function anotherValue(control, value) {
  if (control.tagName !== "SELECT") return `${value}。`;
  return findAll(control, (node) => node.tagName === "OPTION").map((option) => option.getAttribute("value")).find((option) => option !== "" && option !== value);
}

function alertNodes(container) {
  return findAll(container, (node) => node.getAttribute("role") === "alert");
}

function alerts(container) {
  return alertNodes(container).map((node) => node.textContent);
}

function markedInvalid(container) {
  return findAll(container, (node) => node.getAttribute("aria-invalid") === "true").map((node) => node.getAttribute("id"));
}

function assertErrorBelowField(container, id) {
  const field = byId(container, id);
  const shown = alertNodes(container);
  assert.equal(shown.length, 1, `${id}: 誤りの文が1つではない: ${JSON.stringify(shown.map((node) => node.textContent))}`);
  const [message] = shown;
  const [label] = findAll(container, (node) => node.tagName === "LABEL" && node.getAttribute("for") === id);
  assert.equal(label.nextSibling === message, true, `${id}: 誤りの文が欄のすぐ下にない`);
  assert.deepEqual(markedInvalid(container), [id], `${id}: aria-invalid の付いた欄が違う`);
  const described = (field.getAttribute("aria-describedby") ?? "").split(" ").map((describedId) => byId(container, describedId));
  assert.equal(described.includes(message), true, `${id}: aria-describedby が誤りの文を指していない`);
  const [frame, last, ...rest] = document.scrolledIntoView;
  assert.equal(frame?.element.contains(field) && frame.element.contains(message), true, `${id}: 欄と文をまとめて画面に入れていない`);
  assert.equal(last?.element === message && rest.length === 0, true, `${id}: 枠が画面より高いときのために、最後に文を画面に入れていない`);
  assert.deepEqual([frame.options, last.options], [{ block: "nearest" }, { block: "nearest" }]);
}

function assertNoFieldError(container, id) {
  assert.deepEqual(alerts(container), [], `${id}: 直したあとも誤りの文が残る`);
  assert.deepEqual(markedInvalid(container), [], `${id}: 直したあとも aria-invalid が残る`);
  const dangling = findAll(container, (node) => node.getAttribute("aria-describedby") !== null)
    .flatMap((node) => node.getAttribute("aria-describedby").split(" ")).filter((describedId) => byId(container, describedId) === undefined);
  assert.deepEqual(dangling, [], `${id}: aria-describedby が画面にない文を指す`);
}

test("ホームから開けるフォーム型の App の作成画面を、すべてこの試験で確かめる", () => {
  const forms = new Set(CORE6_FEATURES.filter(({ ui_type }) => ui_type === "form").map(({ id }) => id));
  assert.deepEqual(OPENABLE_APPS.map(({ id }) => id).filter((id) => forms.has(id)).sort(), Object.keys(SCREENS).sort());
});

for (const [value, message] of [
  ["", "素材を入力してください。"],
  [" ".repeat(20), "素材を入力してください。"],
  ["👍".repeat(20), "素材を入力してください。"],
  ["👍".repeat(21), "素材は20文字までです。"],
  [" ".repeat(21), "素材は20文字までです。"],
]) {
  test(`上限20の欄で断られた「${value.slice(0, 2)}」${[...value].length}文字の案内は「${message}」`, () => {
    assert.equal(textFieldMessage("素材", value, 20), message);
  });
}

test("どの欄の誤りか分からないときは、フォーカスの移る最初の欄に文を出し、その欄を誤りとはしない", async () => {
  const fieldIds = { theme: "nurie-theme", target_age: "nurie-target-age" };
  function Screen({ check }) {
    const { inputField } = useComposeCheckFocus(check, { fieldIds, firstField: "theme", back: () => {} });
    return Object.keys(fieldIds).map((name) => createElement(ComposeField, { ...inputField(name), key: name, label: name }, (control) => createElement("textarea", control)));
  }
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const show = (check) => act(async () => { root.render(createElement(Screen, { check })); });
  try {
    await show({ phase: "input", error: null });
    document.body.focus();
    await show({ phase: "input", error: { field: "request", message: "入力内容を確認してください。" } });
    assert.deepEqual(alerts(container), ["入力内容を確認してください。"]);
    assert.equal(focusedId(), "nurie-theme");
    assert.deepEqual(markedInvalid(container), []);
    assert.equal(byId(container, "nurie-theme").getAttribute("aria-describedby"), "nurie-theme-error");
    assert.equal(byId(container, "nurie-target-age").getAttribute("aria-describedby"), null);

    await show({ phase: "input", error: { field: "target_age", message: "対象年齢を選んでください。" } });
    assert.equal(focusedId(), "nurie-target-age");
    assert.deepEqual(markedInvalid(container), ["nurie-target-age"]);
    assert.equal(byId(container, "nurie-theme").getAttribute("aria-describedby"), null);
  } finally {
    await act(async () => { root.unmount(); });
    container.remove();
  }
});

test("イラストの欄は、誤りがあってもなくても個人情報の注意書きと結び付く", async () => {
  const view = await openScreen("illust");
  try {
    const notes = () => ["illust-content", "illust-style"].map((id) => byId(view.container, id).getAttribute("aria-describedby"));
    assert.deepEqual(notes(), ["illust-privacy-note", "illust-privacy-note"]);
    await click(buttonsNamed(view.container, "確認へ進む")[0]);
    assert.deepEqual(notes(), ["illust-privacy-note illust-content-error", "illust-privacy-note"]);
  } finally {
    view.unmount();
  }
});

for (const [screen, spec] of Object.entries(SCREENS)) {
  test(`${screen}：文字の欄は上限ちょうどなら進み、1文字超えると上限を伝えてその欄へ移り、入力を残す`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), value);
      const textFields = freeTextIds(view.container, screen);
      assert.deepEqual([...textFields].sort(), [...Object.keys(spec.tooLong), ...spec.numbers ?? []].sort(), `${screen}: 上限の文を確かめていない文字の欄がある`);
      const cutByBrowser = textFields.filter((id) => byId(view.container, id).getAttribute("maxLength") !== null);
      assert.deepEqual(cutByBrowser, [], `${screen}: maxLength を付けた欄は、超えた分をブラウザが黙って切り、上限の文が出ない`);
      for (const [id, message] of Object.entries(spec.tooLong)) {
        const limit = statedLimit(message);
        assert.match(message, new RegExp(`^${fieldLabel(view.container, id)}[はを]\\d`, "u"), `${id}: 文の項目名が画面の項目名と違う`);
        const tooLong = "👍".repeat(limit + 1);
        await fill(byId(view.container, id), tooLong);
        document.scrolledIntoView = [];
        await click(buttonsNamed(view.container, "確認へ進む")[0]);
        assert.deepEqual(alerts(view.container), [message]);
        assert.equal(focusedId(), id);
        assert.equal(byId(view.container, id).value === tooLong, true, `${id}: 入力した内容が消えた`);
        assertErrorBelowField(view.container, id);

        await fill(byId(view.container, id), "👍".repeat(limit));
        assertNoFieldError(view.container, id);
        await click(buttonsNamed(view.container, "確認へ進む")[0]);
        assert.equal(focusedId(), `${screen}-privacy-title`, `${id}: 上限ちょうどで進めない`);
        await click(buttonsNamed(view.container, "入力に戻る")[0]);
      }
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：確認へ進むと「個人情報の確認」の見出しへ、確認すると確認済みの見出しへ、戻ると最初の入力欄へフォーカスが移る`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), value);
      await click(buttonsNamed(view.container, "確認へ進む")[0]);
      assert.equal(await waitUntil(() => byId(view.container, `${screen}-privacy-title`) !== undefined), true);
      assert.equal(focusedId(), `${screen}-privacy-title`);
      assert.equal(byId(view.container, `${screen}-privacy-title`).getAttribute("tabindex"), "-1");

      await click(buttonsNamed(view.container, "入力に戻る")[0]);
      assert.equal(focusedId(), spec.firstField, "個人情報の確認から戻ると最初の入力欄");

      await click(buttonsNamed(view.container, "確認へ進む")[0]);
      await click(buttonsNamed(view.container, "確認して続ける")[0]);
      assert.equal(await waitUntil(() => byId(view.container, spec.confirmed) !== undefined), true, `${screen}: 確認済みの段が出ない`);
      assert.equal(focusedId(), spec.confirmed);
      assert.equal(byId(view.container, spec.confirmed).getAttribute("tabindex"), "-1");

      if (spec.confirmedHasBack === false) {
        assert.equal(buttonsNamed(view.container, "入力に戻る").length, 0);
        return;
      }
      await click(buttonsNamed(view.container, "入力に戻る")[0]);
      assert.equal(focusedId(), spec.firstField, "確認済みから戻ると最初の入力欄");
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：入力が足りないまま確認へ進むと、足りない欄へフォーカスが移る`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), id === spec.emptied ? "" : value);
      await click(buttonsNamed(view.container, "確認へ進む")[0]);
      assert.equal(byId(view.container, `${screen}-privacy-title`), undefined);
      assert.equal(focusedId(), spec.emptied);
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：必須の欄はどれも、空のまま確認へ進むと文がその欄のすぐ下に出て、直すと消える`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), value);
      const required = Object.keys(spec.fields).filter((id) => byId(view.container, id).getAttribute("required") !== null);
      assert.notEqual(required.length, 0, `${screen}: 必須の欄が見つからない`);
      for (const id of required) {
        await fill(byId(view.container, id), "");
        document.scrolledIntoView = [];
        await click(buttonsNamed(view.container, "確認へ進む")[0]);
        assert.equal(focusedId(), id);
        assertErrorBelowField(view.container, id);
        await fill(byId(view.container, id), spec.fields[id]);
        assertNoFieldError(view.container, id);
      }
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：誤りの文は、ほかのどの欄を変えても残り、その欄を変えると消える`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), value);
      for (const [id, rejected] of rejectedValues(view.container, screen, spec)) {
        await fill(byId(view.container, id), rejected);
        await click(buttonsNamed(view.container, "確認へ進む")[0]);
        const shown = alerts(view.container);
        assert.equal(shown.length, 1, `${id}: 誤りの文が出ない`);
        const others = inputControls(view.container, screen).map((node) => node.getAttribute("id")).filter((control) => control !== id);
        for (const other of others) {
          const control = byId(view.container, other);
          const before = spec.fields[other] ?? "";
          control.focus();
          for (const value of [anotherValue(control, before), before]) await fill(control, value);
          assert.deepEqual(alerts(view.container), shown, `${id} を直していないのに、${other} を変えると誤りの文が消える`);
          assert.deepEqual(markedInvalid(view.container), [id], `${id} を直していないのに、${other} を変えると aria-invalid が外れる`);
          assert.equal(focusedId(), other, `${other} を変えているあいだに ${id} へ引き戻した`);
        }
        await fill(byId(view.container, id), spec.fields[id] ?? "");
        assertNoFieldError(view.container, id);
      }
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：どの欄も誤っているとき、画面の並びの順に1つずつ伝える`, async () => {
    const view = await openScreen(screen);
    try {
      for (const [id, value] of Object.entries(spec.fields)) await fill(byId(view.container, id), value);
      const rejected = rejectedValues(view.container, screen, spec);
      for (const [id, value] of [...rejected].reverse()) await fill(byId(view.container, id), value);
      const told = [];
      for (const _ of rejected) {
        await click(buttonsNamed(view.container, "確認へ進む")[0]);
        const id = focusedId();
        told.push(id);
        await fill(byId(view.container, id), spec.fields[id] ?? "");
      }
      assert.deepEqual(told, [...rejected.keys()]);
      await click(buttonsNamed(view.container, "確認へ進む")[0]);
      assert.equal(focusedId(), `${screen}-privacy-title`);
    } finally {
      view.unmount();
    }
  });

  test(`${screen}：開いた直後と入力の途中ではフォーカスを動かさない`, async () => {
    const view = await openScreen(screen);
    try {
      assert.equal(focusedId(), "BODY", "開いた直後に入力欄へフォーカスを奪わない");
      for (const [id, value] of Object.entries(spec.fields)) {
        const field = byId(view.container, id);
        field.focus();
        await fill(field, value);
        assert.equal(focusedId(), id);
      }
    } finally {
      view.unmount();
    }
  });
}
