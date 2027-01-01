import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { ComposePrivacyCheck } = await import("../apps/client/dist/types/app/compose-privacy-check.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const NOTICE_TEXT = "画面ごとの確認の文言";
const FOUND_LEAD = "入力に個人情報らしい文字があります。生成に必要なものだけ残してから続けてください。";
const NOT_GENERATE = "ここで確認するだけでは生成を開始しません。";
const noop = () => {};

function render({ whenHintsFound, inputs, disabled }) {
  return renderToStaticMarkup(createElement(ComposePrivacyCheck, {
    screen: "nurie",
    notice: { text: NOTICE_TEXT, whenHintsFound },
    inputs,
    ...(disabled === undefined ? {} : { disabled }),
    onConfirm: noop,
    onBack: noop,
  }));
}

function buttons(html) {
  return [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/gu)].map(([, attributes, label]) => ({ label, attributes }));
}

test("案内が出たとき、keep は画面の文言を残し、replace は文言を消して生成しない旨を案内の冒頭に足す", () => {
  const keep = render({ whenHintsFound: "keep", inputs: ["たろうくんの絵"] });
  assert.ok(keep.includes(`<p class="compose-privacy">${NOTICE_TEXT}</p>`));
  assert.ok(keep.includes(`<p>${FOUND_LEAD}</p>`));

  const replace = render({ whenHintsFound: "replace", inputs: ["たろうくんの絵"] });
  assert.ok(!replace.includes(NOTICE_TEXT));
  assert.ok(replace.includes(`<p>${FOUND_LEAD}${NOT_GENERATE}</p>`));
});

test("案内がないときは、どちらでも画面の文言だけを出し、確認ボタンに説明を結び付けない", () => {
  for (const whenHintsFound of ["keep", "replace"]) {
    const html = render({ whenHintsFound, inputs: ["ぞう", "3〜4歳"] });
    assert.ok(html.includes(`<p class="compose-privacy">${NOTICE_TEXT}</p>`), whenHintsFound);
    assert.ok(!html.includes("compose-privacy-hints"), whenHintsFound);
    assert.ok(!html.includes("aria-describedby"), whenHintsFound);
  }
});

test("案内があるときだけ、確認ボタンの説明が画面ごとの案内の id を指す", () => {
  const html = render({ whenHintsFound: "keep", inputs: ["090-1234-5678"] });
  assert.ok(html.includes('<div class="compose-privacy-hints" id="nurie-privacy-hints">'));
  const confirm = buttons(html).find((button) => button.label === "確認して続ける");
  assert.match(confirm.attributes, /aria-describedby="nurie-privacy-hints"/u);
  assert.doesNotMatch(buttons(html).find((button) => button.label === "入力に戻る").attributes, /aria-describedby/u);
});

test("disabled のときは確認と戻るの両方を押せなくし、既定では両方押せる", () => {
  const busy = buttons(render({ whenHintsFound: "keep", inputs: [""], disabled: true }));
  assert.deepEqual(busy.map(({ label }) => label), ["確認して続ける", "入力に戻る"]);
  for (const button of busy) assert.match(button.attributes, /disabled=""/u, button.label);
  for (const button of buttons(render({ whenHintsFound: "keep", inputs: [""] }))) assert.doesNotMatch(button.attributes, /disabled/u, button.label);
});
