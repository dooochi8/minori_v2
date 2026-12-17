import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { GenerationProgress } = await import("../apps/client/dist/types/app/generation-progress.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");

test("生成中の表示は、文字と0秒からの経過秒を出し、毎秒変わる秒は読み上げから外す", () => {
  const markup = renderToStaticMarkup(createElement(GenerationProgress, { label: "下書きを作っています" }));
  assert.equal(
    markup,
    '<p class="generation-progress"><span class="generation-progress__label">下書きを作っています</span><span class="generation-progress__elapsed" aria-hidden="true">0秒</span></p>',
  );
  assert.doesNotMatch(markup, /role=|aria-live/u);
});
