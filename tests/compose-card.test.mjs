import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { ComposeConfirmedCard, ComposeInputCard, ComposeSubmitCard } = await import("../apps/client/dist/types/app/compose-card.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const noop = () => {};
const titleRef = { current: null };
const draw = (card, props, children) => renderToStaticMarkup(createElement(card, props, children));
const buttonTypes = (html) => [...html.matchAll(/<button[^>]* type="([a-z]+)"/gu)].map(([, type]) => type);
const idsIn = (html) => [...html.matchAll(/ id="([^"]+)"/gu)].map(([, id]) => id);
const referencesIn = (html) => [...html.matchAll(/ aria-(?:labelledby|describedby)="([^"]+)"/gu)].flatMap(([, ids]) => ids.split(" "));
const headingOf = (html) => /<h2[^>]*>/u.exec(html)[0];

const input = (props = {}) => draw(ComposeInputCard, { featureId: "mail", heading: "材料を入力", privacyNote: "注意", onContinue: noop, ...props }, "欄");
const confirmed = (props = {}) => draw(ComposeConfirmedCard, { titleId: "mail-confirmed", heading: "確認しました", headingRef: titleRef, message: "送信します。", onBack: noop, ...props });
const submit = (props = {}) => draw(ComposeSubmitCard, { featureId: "mail", heading: "生成", note: "説明", icon: "write", buttonLabel: "生成する", canGenerate: true, trigger: { type: "submit" }, ...props });

test("カードの名前と説明の参照先は、そのカードの中に必ずある", () => {
  for (const html of [input(), confirmed(), confirmed({ headingWidth: "card" }), submit()]) {
    const ids = idsIn(html);
    assert.notEqual(referencesIn(html).length, 0);
    for (const reference of referencesIn(html)) assert.equal(ids.includes(reference), true, `${reference}: ${html}`);
  }
});

test("確認済みのカードは role=status で知らせ、見出しはどちらの幅でもフォーカスを受ける", () => {
  for (const html of [confirmed(), confirmed({ headingWidth: "card" })]) {
    assert.match(html, /^<section class="compose-card" role="status"/u);
    assert.match(headingOf(html), /tabindex="-1"/u);
  }
});

test("「確認へ進む」と「入力に戻る」はフォームを送信せず、「確認へ進む」は渡さなければ出さない", () => {
  assert.deepEqual([buttonTypes(input()), buttonTypes(confirmed())], [["button"], ["button"]]);
  assert.deepEqual(buttonTypes(input({ onContinue: null })), []);
});

test("生成ボタンは trigger のとおりの type で出て、生成できないあいだは押せない", () => {
  assert.deepEqual([buttonTypes(submit()), buttonTypes(submit({ trigger: { type: "button", onPress: noop } }))], [["submit"], ["button"]]);
  assert.match(submit({ canGenerate: false }), /<button[^>]* disabled="" aria-disabled="true"/u);
  assert.match(submit(), /<button[^>]* aria-disabled="false"/u);
});

test("生成カードの濃い面の印は、生成ボタンを押せる間だけ付く", () => {
  assert.match(submit(), /^<section class="compose-submit-card" data-ready="true"/u);
  assert.doesNotMatch(submit({ canGenerate: false }), /data-ready/u);
});

test("生成の見出しは、フォーカスの移り先になるときだけ tabindex を持つ", () => {
  assert.doesNotMatch(headingOf(submit()), /tabindex/u);
  assert.match(headingOf(submit({ headingRef: titleRef })), /tabindex="-1"/u);
  assert.match(headingOf(submit({ headingFocusable: true })), /tabindex="-1"/u);
});
