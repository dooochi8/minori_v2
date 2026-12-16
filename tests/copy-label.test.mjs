import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { CopyLabel } = await import("../apps/client/dist/types/app/copy-label.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

function button(copied) {
  return renderToStaticMarkup(createElement("button", { type: "button" }, createElement(CopyLabel, { copied }, "件名をコピー")));
}

function spokenText(markup) {
  return markup.replace(/<span[^>]*aria-hidden="true"[^>]*>[\s\S]*?<\/svg>[^<]*<\/span>/u, "").replace(/<[^>]+>/gu, "");
}

test("コピーの前後で、読み上げに使う文字は元のボタン名だけ", () => {
  assert.equal(spokenText(button(false)), "件名をコピー");
  assert.equal(spokenText(button(true)), "件名をコピー");
});

test("「コピーしました」とチェックは読み上げから外し、コピーした後だけ data-copied で見せる", () => {
  for (const copied of [false, true]) {
    const markup = button(copied);
    assert.match(markup, /<span class="copy-label__done" aria-hidden="true"><svg[^>]*width="16" height="16"[^>]*>[\s\S]*<\/svg>コピーしました<\/span>/u);
    assert.equal(markup.includes("data-copied"), copied);
  }
});
