import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, movedFrames, press } from "./helpers/jelly-motion.mjs";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { flushSync } = await import("../apps/client/node_modules/react-dom/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { CopyLabel } = await import("../apps/client/dist/types/app/copy-label.js");

async function mount(t) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const show = (copied) => act(() => { flushSync(() => root.render(createElement("button", { type: "button" }, createElement(CopyLabel, { copied }, "件名をコピー")))); });
  await show(false);
  t.after(async () => { await act(async () => { root.unmount(); }); container.remove(); });
  const layer = (name) => container.querySelector(`[class="copy-label__${name}"]`);
  return { container, show, idle: () => layer("idle"), done: () => layer("done") };
}

function spokenText(node) {
  if (node.nodeType === 3) return node.nodeValue;
  if (node.getAttribute("aria-hidden") === "true") return "";
  return node.childNodes.map(spokenText).join("");
}

test("コピーの前後で、読み上げに使う文字は元のボタン名だけ", async (t) => {
  const view = await mount(t);
  assert.equal(spokenText(view.container), "件名をコピー");
  await view.show(true);
  assert.equal(spokenText(view.container), "件名をコピー");
});

test("「コピーしました」は読み上げから外し、コピーした後だけ data-copied で見せる", async (t) => {
  const view = await mount(t);
  for (const copied of [false, true, false]) {
    await view.show(copied);
    assert.equal(view.done().getAttribute("aria-hidden"), "true");
    assert.equal(view.done().textContent.trim(), "コピーしました");
    assert.equal(view.container.querySelector("[data-copied]") !== null, copied);
  }
});

test("チェックの動きはコピーできたときだけ始まり、押しただけの絵は動かさない", async (t) => {
  const view = await mount(t);
  const pressButton = () => press(view.container.querySelector("button"));
  assert.equal(movedFrames(jellyIcon(view.done()), pressButton), 0, "コピーする前の✓側の絵");
  assert.equal(movedFrames(jellyIcon(view.idle()), pressButton), 0, "コピーする前の元の絵");
  assert.ok(movedFrames(jellyIcon(view.done()), () => { void view.show(true); }) > 20, "コピーできたとき");
});

test("視差効果を減らす設定では、動かさずに静止したチェックを出す", async (t) => {
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ ...matchMedia(query), matches: true });
  t.after(() => { window.matchMedia = matchMedia; });
  const view = await mount(t);
  assert.equal(view.done().querySelector("[data-drawn]"), null);
  await view.show(true);
  assert.notEqual(view.done().querySelector("[data-drawn]"), null);
  assert.equal(view.done().querySelector('[class="jelly-icon"]'), null);
});
