import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { ImageAvailabilityNotice } = await import("../apps/client/dist/types/app/image-generation/availability-notice.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

const render = (availability, featureId = "nurie") =>
  renderToStaticMarkup(createElement(ImageAvailabilityNotice, { featureId, availability, onRetry: () => undefined }));

test("公開前の機能では、入力の前にまだ生成できないことを伝える", () => {
  for (const [featureId, feature] of [["nurie", "ぬりえ"], ["illust", "イラスト"]]) {
    const html = render("unavailable", featureId);
    assert.match(html, new RegExp(`<strong>${feature}はまだ生成できません。</strong>`, "u"));
    assert.match(html, /入力と確認までは進められます/u);
    assert.match(html, /role="status"/u);
    assert.doesNotMatch(html, /<button/u);
  }
});

test("利用状態を取得できないときは、その旨と再確認のボタンを出す", () => {
  const html = render("error");
  assert.match(html, /<strong>生成できるか確認できません。<\/strong>/u);
  assert.match(html, /^<div class="image-availability-notice image-availability-notice--retry" role="status">/u);
  assert.match(html, /<button type="button" aria-disabled="false">利用状態を再確認<\/button>/u);
});

test("再確認の間も同じ枠とボタンを残し、ボタンは押せない表示にする", () => {
  const html = render("retrying");
  assert.match(html, /^<div class="image-availability-notice image-availability-notice--retry" role="status">/u);
  assert.match(html, /<strong>生成できるか確認しています…<\/strong>/u);
  assert.match(html, /<button type="button" aria-disabled="true">利用状態を再確認<\/button>/u);
});

test("公開された機能と確認中の間は、案内を出さない", () => {
  assert.equal(render("available"), "");
  assert.equal(render("loading"), "");
});
