import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
document.oninput = null;
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement, useState } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { decodeTextDraft, GEKI_FIXTURES } = await import("../packages/contracts/dist/index.js");
const { GekiChildrenCountContext, GekiDraftBody } = await import("../apps/client/dist/types/app/geki-compose/draft-body.js");
const { PersistentTextEditor } = await import("../apps/client/dist/types/app/shared-form/persistent-editor.js");
const { createTextEditorTarget } = await import("../apps/client/dist/types/app/shared-form/persistent-editor-model.js");

const fixture = GEKI_FIXTURES.find((item) => item.id === "nensho-kabu");
const savedText = JSON.stringify(fixture.draft);

function render({ childrenCount = 6, copyDisabled = false } = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const emitted = [];
  const copied = [];
  function Host({ restored }) {
    const [state, setState] = useState({ restored, text: savedText });
    const current = state.restored === restored ? state : { restored, text: restored };
    if (current !== state) setState(current);
    return createElement(GekiChildrenCountContext, { value: childrenCount },
      createElement(GekiDraftBody, {
        text: current.text,
        disabled: false,
        onText: (next) => { emitted.push(next); if (next !== null) setState((previous) => ({ ...previous, text: next })); },
        copyButton: (field, label) => createElement("button", { type: "button", disabled: copyDisabled, onClick: () => { copied.push(field); } }, `${label}をコピー`),
      }));
  }
  act(() => { root.render(createElement(Host, { restored: null })); });
  const restore = (text) => act(() => { root.render(createElement(Host, { restored: text })); });
  return { container, emitted, copied, restore, unmount: () => act(() => { root.unmount(); container.remove(); }) };
}

const titleInput = (container) => findAll(container, (node) => node.getAttribute("id") === "geki-title")[0];
const notices = (container) => findAll(container, (node) => node.tagName === "LI" && node.parentNode?.parentNode?.getAttribute("class") === "geki-compose-notices").map((node) => node.textContent);

function type(element, value) {
  act(() => {
    element.value = value;
    element.dispatchEvent(new MinEvent("input", { bubbles: true }));
  });
}

test("保存できる編集は契約どおりの本文で知らせ、空欄にした編集は保存せず画面の入力を保つ", () => {
  const view = render();
  try {
    assert.equal(titleInput(view.container).value, fixture.draft.title);
    assert.deepEqual(notices(view.container), []);

    type(titleInput(view.container), "直した題名");
    assert.equal(decodeTextDraft("geki", view.emitted.at(-1)).title, "直した題名");

    type(titleInput(view.container), " ");
    assert.equal(view.emitted.at(-1), null);
    assert.equal(titleInput(view.container).value, " ", "保存できない間も、打った内容を戻さない");
    assert.match(notices(view.container)[0], /直すまで保存しません/u);

    type(titleInput(view.container), "もう一度直した題名");
    assert.equal(decodeTextDraft("geki", view.emitted.at(-1)).title, "もう一度直した題名");
    assert.deepEqual(notices(view.container), []);
  } finally {
    view.unmount();
  }
});

test("版の復元など外から本文が替わると、画面の台本を新しい本文で作り直す", () => {
  const view = render();
  try {
    type(titleInput(view.container), "");
    assert.equal(view.emitted.at(-1), null);
    view.restore(JSON.stringify({ ...fixture.draft, title: "復元した題名" }));
    assert.equal(titleInput(view.container).value, "復元した題名");
    assert.deepEqual(notices(view.container), []);
  } finally {
    view.unmount();
  }
});

test("配役の合計が子どもの人数と合わないと知らせ、コピーは項目ごとに頼み、止めている間は押せない", () => {
  const view = render({ childrenCount: 7 });
  try {
    assert.deepEqual(notices(view.container), ["配役の人数の合計（6人）が、子どもの人数（7人）と合っていません。"]);
    const copyTitle = findAll(view.container, (node) => node.tagName === "BUTTON" && node.textContent === "題名をコピー")[0];
    act(() => { copyTitle.dispatchEvent(new MinEvent("click", { bubbles: true })); });
    assert.deepEqual(view.copied, ["title"]);
  } finally {
    view.unmount();
  }
  const locked = render({ copyDisabled: true });
  try {
    const copyButtons = findAll(locked.container, (node) => node.tagName === "BUTTON" && node.textContent.endsWith("をコピー"));
    assert.equal(copyButtons.length, 5);
    assert.ok(copyButtons.every((button) => button.disabled === true || button.getAttribute("disabled") !== null));
  } finally {
    locked.unmount();
  }
});

function fakeGekiClient() {
  const scope = { featureId: "geki", organizationId: "org-1", userId: "user-1" };
  const base = { id: "draft-1", artifact_id: "artifact-1", organization_id: "org-1", user_id: "user-1", feature_id: "geki" };
  const restoredText = JSON.stringify({ ...fixture.draft, title: "版1の題名" });
  const saved = [];
  const copies = [];
  const restoring = Promise.withResolvers();
  const client = {
    scope,
    async createDraft() { return { ...base, revision: 1, text: savedText }; },
    async versions() { return [{ version: 1, text: restoredText, saved_at: "2026-12-16T00:00:00.000Z" }]; },
    async restore(document) { await restoring.promise; return { ...base, revision: document.revision + 1, text: restoredText }; },
    async save(document, text) { saved.push(text); return { ...base, revision: document.revision + 1, text }; },
    async draft() { return { ...base, revision: 1, text: savedText }; },
    async recordCopy(artifactId) { copies.push(artifactId); },
  };
  return { client, saved, copies, restoring };
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
const statusTexts = (container) => findAll(container, (node) => node.getAttribute("role") === "status").map((node) => node.textContent);
const buttonNamed = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name)[0];

test("版を戻している間に保存できない編集をしても、戻した後に画面の入力を残し、保存できない表示のまま自動保存しない", async () => {
  const fake = fakeGekiClient();
  const target = createTextEditorTarget(fake.client, "artifact-1");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => {
      root.render(createElement(GekiChildrenCountContext, { value: 6 },
        createElement(PersistentTextEditor, { target, body: GekiDraftBody })));
    });
    await settle();
    assert.equal(titleInput(container).value, fixture.draft.title);
    act(() => { buttonNamed(container, "この版に戻す").dispatchEvent(new MinEvent("click", { bubbles: true })); });
    type(titleInput(container), "");
    fake.restoring.resolve();
    await settle();
    assert.equal(titleInput(container).value, "", "戻している間に打った内容を、戻した本文で消さない");
    assert.ok(statusTexts(container).includes("保存できない内容があるため、まだ保存していません。"));
    const saveButton = buttonNamed(container, "版を保存");
    assert.ok(saveButton.disabled === true || saveButton.getAttribute("disabled") !== null);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    assert.deepEqual(fake.saved, [], "保存できない間は自動保存しない");

    type(titleInput(container), "直した題名");
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 600)); });
    assert.equal(fake.saved.length, 1);
    assert.equal(decodeTextDraft("geki", fake.saved[0]).title, "直した題名");
    assert.ok(statusTexts(container).includes("下書きを保存しました。"));
  } finally {
    act(() => { root.unmount(); });
    container.remove();
  }
});

const copyButtonNamed = (container, name) => findAll(container, (node) => node.tagName === "BUTTON" && node.textContent.startsWith(name))[0];
const shownCopied = (button) => findAll(button, (node) => node.getAttribute("data-copied") !== null).length > 0;

test("項目をコピーすると、そのボタンだけ「コピーしました」になり、本文を編集すると元の表示に戻る", async () => {
  const fake = fakeGekiClient();
  const target = createTextEditorTarget(fake.client, "artifact-1");
  const writes = [];
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async (text) => { writes.push(text); } } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => {
      root.render(createElement(GekiChildrenCountContext, { value: 6 },
        createElement(PersistentTextEditor, { target, body: GekiDraftBody })));
    });
    await settle();
    act(() => { copyButtonNamed(container, "題名をコピー").dispatchEvent(new MinEvent("click", { bubbles: true })); });
    await settle();
    assert.deepEqual(writes, [fixture.draft.title]);
    assert.deepEqual(fake.copies, ["artifact-1"], "コピーできたら成果物 ID だけを記録に送る");
    assert.equal(shownCopied(copyButtonNamed(container, "題名をコピー")), true);
    assert.equal(shownCopied(copyButtonNamed(container, "あらすじをコピー")), false);
    assert.equal(shownCopied(copyButtonNamed(container, "コピー")), false, "本文全体のコピーは押していない");

    type(titleInput(container), "直した題名");
    assert.equal(shownCopied(copyButtonNamed(container, "題名をコピー")), false, "編集した後はコピー済みと見せない");
  } finally {
    act(() => { root.unmount(); });
    container.remove();
    delete globalThis.navigator.clipboard;
  }
});

test("クリップボードへ書けなかったコピーは記録に送らない", async () => {
  const fake = fakeGekiClient();
  const target = createTextEditorTarget(fake.client, "artifact-1");
  Object.defineProperty(globalThis.navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("denied"); } } });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    act(() => {
      root.render(createElement(GekiChildrenCountContext, { value: 6 },
        createElement(PersistentTextEditor, { target, body: GekiDraftBody })));
    });
    await settle();
    act(() => { copyButtonNamed(container, "題名をコピー").dispatchEvent(new MinEvent("click", { bubbles: true })); });
    await settle();
    assert.deepEqual(fake.copies, []);
    assert.equal(shownCopied(copyButtonNamed(container, "題名をコピー")), false);
  } finally {
    act(() => { root.unmount(); });
    container.remove();
    delete globalThis.navigator.clipboard;
  }
});
