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
        copyDisabled,
        onText: (next) => { emitted.push(next); if (next !== null) setState((previous) => ({ ...previous, text: next })); },
        onCopy: (field) => { copied.push(field); },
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
