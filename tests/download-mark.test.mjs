import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { DownloadMark } = await import("../apps/client/dist/types/app/download-mark.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

test("ダウンロードの印は読み上げから外し、保存の前は矢印だけを見せる", () => {
  for (const savedCount of [0, 3]) {
    const markup = renderToStaticMarkup(createElement("button", { type: "button" }, createElement(DownloadMark, { savedCount }), "PNGをダウンロード"));
    assert.match(markup, /^<button type="button"><span class="download-mark" aria-hidden="true">/u);
    assert.doesNotMatch(markup, /data-saved/u, `開いたときの保存回数 ${savedCount} ではチェックを出さない`);
    assert.equal(markup.replace(/<span class="download-mark"[\s\S]*?<\/span>/u, "").replace(/<[^>]+>/gu, ""), "PNGをダウンロード");
  }
});
