import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, mounter, movedFrames, press, reduceMotion, send } from "./helpers/jelly-motion.mjs";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { JellyLabel } = await import("../apps/client/dist/types/app/jelly-label.js");
const ICONS = ["write", "draw", "keep", "share"];

const mountElement = mounter({ act, createRoot });

async function mount(t, icon, attributes = {}) {
  const element = (next) => createElement("button", { type: "button", ...next }, createElement(JellyLabel, { icon }, "生成する"));
  const { container, show } = await mountElement(t, element(attributes));
  const button = container.querySelector("button");
  return { button, icon: jellyIcon(button), show: (next) => show(element(next)) };
}

test("どのアイコンも、押すと動いて元の形へ戻り、もう一度押せばまた動く", async (t) => {
  for (const name of ICONS) {
    const { button, icon } = await mount(t, name);
    assert.ok(movedFrames(icon, () => press(button)) > 20, `${name}: 1回目`);
    assert.equal(movedFrames(icon, () => {}), 0, `${name}: 動き終えたら止まる`);
    assert.ok(movedFrames(icon, () => press(button)) > 20, `${name}: 2回目`);
  }
});

test("無効なボタンは押しても動かない", async (t) => {
  for (const name of ICONS) {
    const { button, icon } = await mount(t, name, { disabled: true });
    assert.equal(movedFrames(icon, () => press(button)), 0, name);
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
  reduceMotion(t);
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
