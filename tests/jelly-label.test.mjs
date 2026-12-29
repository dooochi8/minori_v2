import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, movedFrames, press, send } from "./helpers/jelly-motion.mjs";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { JellyLabel } = await import("../apps/client/dist/types/app/jelly-label.js");
const ICONS = ["write", "draw", "keep", "share"];

async function mount(t, icon, attributes = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const show = (next) => act(async () => { root.render(createElement("button", { type: "button", ...next }, createElement(JellyLabel, { icon }, "生成する"))); });
  await show(attributes);
  t.after(async () => { await act(async () => { root.unmount(); }); container.remove(); });
  const button = container.querySelector("button");
  return { button, icon: jellyIcon(button), show };
}

test("どのアイコンも、押すと動いて元の形へ戻り、もう一度押せばまた動く", async (t) => {
  for (const name of ICONS) {
    const { button, icon } = await mount(t, name);
    assert.ok(movedFrames(icon, () => press(button)) > 20, `${name}: 1回目`);
    movedFrames(icon, () => {});
    assert.equal(movedFrames(icon, () => {}), 0, `${name}: 動き終えたら止まる`);
    assert.ok(movedFrames(icon, () => press(button)) > 20, `${name}: 2回目`);
  }
});

test("無効なボタンは、disabled でも aria-disabled でも押して動かない", async (t) => {
  for (const attributes of [{ disabled: true }, { "aria-disabled": "true" }]) {
    for (const name of ICONS) {
      const { button, icon } = await mount(t, name, attributes);
      assert.equal(movedFrames(icon, () => press(button)), 0, `${name} ${JSON.stringify(attributes)}`);
    }
  }
});

test("無効だったボタンも、使えるようになったら押して動く", async (t) => {
  const { button, icon, show } = await mount(t, "write", { disabled: true });
  assert.equal(movedFrames(icon, () => press(button)), 0);
  await show({ disabled: false });
  assert.ok(movedFrames(icon, () => press(button)) > 20);
});

test("キーボードで押したときと、視差効果を減らす設定では動かない", async (t) => {
  const { button, icon } = await mount(t, "share");
  assert.equal(movedFrames(icon, () => send(button, "click", 0)), 0, "キーボード");
  const matchMedia = window.matchMedia;
  window.matchMedia = (query) => ({ ...matchMedia(query), matches: true });
  t.after(() => { window.matchMedia = matchMedia; });
  const reduced = await mount(t, "share");
  assert.equal(movedFrames(reduced.icon, () => press(reduced.button)), 0, "視差効果を減らす");
});

test("アイコンは読み上げに入れず、ボタンの名前を変えない", async (t) => {
  for (const name of ICONS) {
    const { button, icon } = await mount(t, name);
    assert.equal(icon.getAttribute("aria-hidden"), "true");
    assert.equal(button.textContent.trim(), "生成する");
  }
});
