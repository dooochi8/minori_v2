import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { ImageGenerationPlaceholder, SavedImageResult } = await import("../apps/client/dist/types/app/image-generation/components.js");

const RESULT = { kind: "image", reference: "ref-1", fileId: "file-1", contentType: "image/png", width: 1024, height: 1024, byteLength: 10 };

const classes = (node) => (node.getAttribute("class") ?? "").split(" ").filter(Boolean);

async function mount() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(SavedImageResult, { result: RESULT, label: "ぬりえの生成結果" })); });
  const frame = () => findAll(container, (node) => classes(node).includes("image-generation-frame"))[0] ?? null;
  const image = () => findAll(container, (node) => node.tagName === "IMG")[0] ?? null;
  return {
    frame,
    image,
    text: () => container.textContent,
    async fire(type) { await act(async () => { image().dispatchEvent(new MinEvent(type)); }); },
    async click(name) { await act(async () => { findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === name)[0].dispatchEvent(new MinEvent("click", { bubbles: true })); }); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test("生成中の仮の枠は、画像と同じ枠の部品を使い、読み上げから外す", () => {
  const markup = renderToStaticMarkup(createElement(ImageGenerationPlaceholder));
  const [, attributes, body] = markup.match(/^<div ([^>]*)>(.*)<\/div>$/u) ?? [];
  const names = attributes?.match(/class="([^"]*)"/u)?.[1].split(" ") ?? [];
  assert.ok(names.includes("image-generation-frame") && names.includes("skeleton"), markup);
  assert.match(attributes ?? "", /aria-hidden="true"/u);
  assert.equal(body, "");
});

test("保存画像は読み込みが終わるまで同じ枠に仮の枠を出し、読み込めたら画像に入れ替える", async () => {
  const view = await mount();
  assert.deepEqual(classes(view.frame()), ["image-generation-frame", "skeleton"]);
  assert.equal(view.image().getAttribute("alt"), "ぬりえの生成結果");
  assert.equal(view.image().parentNode, view.frame());
  await view.fire("load");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame"]);
  await view.unmount();
});

test("読み込みに失敗したら仮の枠を消して案内を出し、再読込では読み込めるまで仮の枠に戻す", async () => {
  const view = await mount();
  await view.fire("error");
  assert.equal(view.frame(), null);
  assert.match(view.text(), /保存画像を読み込めませんでした/u);
  await view.click("画像を再読込");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame", "skeleton"]);
  await view.fire("load");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame"]);
  await view.unmount();
});

test("一度読み込めた後の再読込でも、新しい画像が読み込めるまでは仮の枠を出す", async () => {
  const view = await mount();
  await view.fire("load");
  await view.fire("error");
  await view.click("画像を再読込");
  assert.deepEqual(classes(view.frame()), ["image-generation-frame", "skeleton"]);
  await view.unmount();
});
