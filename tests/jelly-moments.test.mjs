import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, mounter, movedFrames, movedFramesSinceShown, reduceMotion } from "./helpers/jelly-motion.mjs";
import { MinEvent, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { JellyArrival } = await import("../apps/client/dist/types/app/jelly-arrival.js");
const { JellyWaiting, WAITING_REPLAY_MS } = await import("../apps/client/dist/types/app/jelly-waiting.js");
const { ThemeOptions } = await import("../apps/client/dist/types/app/theme-options.js");
const mount = mounter({ act, createRoot });

function choose(input) {
  act(() => {
    input.checked = true;
    input.dispatchEvent(new MinEvent("click", { bubbles: true }));
  });
}

function trackReplayTimers(t) {
  const pending = new Set();
  const { setTimeout: start, clearTimeout: cancel } = globalThis;
  globalThis.setTimeout = (task, delayMs, ...rest) => {
    const id = start(() => { pending.delete(id); task(...rest); }, delayMs);
    if (delayMs === WAITING_REPLAY_MS) pending.add(id);
    return id;
  };
  globalThis.clearTimeout = (id) => { pending.delete(id); cancel(id); };
  t.after(() => { Object.assign(globalThis, { setTimeout: start, clearTimeout: cancel }); });
  return pending;
}

test("できた印と空の案内の絵は、出たときに一度動いて止まり、読み上げに入らない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  for (const icon of ["done", "empty"]) {
    const view = await mount(t, createElement(JellyArrival, { icon, size: "1em" }));
    const shown = jellyIcon(view.container);
    assert.equal(shown.getAttribute("aria-hidden"), "true");
    assert.ok(movedFramesSinceShown(shown) > 20, icon);
    await view.show(createElement(JellyArrival, { icon, size: "1em" }));
    assert.equal(movedFrames(shown, () => {}), 0, `${icon}: 描き直しではもう動かない`);
    assert.equal(movedFrames(shown, () => act(() => { t.mock.timers.tick(WAITING_REPLAY_MS * 3); })), 0, `${icon}: 時間がたっても動き直さない`);
    await view.close();
  }
});

test("生成待ちの絵は、待っている間くり返し動き、表示が消えたらくり返しも止まる", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const replayTimers = trackReplayTimers(t);
  for (const icon of ["write", "draw"]) {
    const view = await mount(t, createElement(JellyWaiting, { icon }));
    const shown = jellyIcon(view.container);
    assert.ok(movedFramesSinceShown(shown) > 20, `${icon}: 出たとき`);
    for (const round of [1, 2, 3]) {
      act(() => { t.mock.timers.tick(WAITING_REPLAY_MS - 1); });
      assert.equal(movedFrames(shown, () => {}), 0, `${icon}: ${round}回目の前は休む`);
      assert.ok(movedFrames(shown, () => act(() => { t.mock.timers.tick(1); })) > 20, `${icon}: くり返し${round}回目`);
    }
    assert.equal(replayTimers.size, 1, `${icon}: 次のくり返しを待っている`);
    await view.close();
    assert.equal(replayTimers.size, 0, `${icon}: 消えた後にタイマーを残さない`);
  }
});

test("視差効果を減らす設定では、出たときも待っている間も動かない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  reduceMotion(t);
  for (const element of [createElement(JellyArrival, { icon: "done", size: "1em" }), createElement(JellyArrival, { icon: "empty", size: "2rem" }), createElement(JellyWaiting, { icon: "write" }), createElement(JellyWaiting, { icon: "draw" })]) {
    const view = await mount(t, element);
    const shown = jellyIcon(view.container);
    assert.equal(movedFramesSinceShown(shown), 0);
    assert.equal(movedFrames(shown, () => act(() => { t.mock.timers.tick(WAITING_REPLAY_MS); })), 0);
    await view.close();
  }
});

test("表示テーマの絵は、開いただけでは動かず、選んだものだけが動く", async (t) => {
  const chosen = [];
  const element = (theme) => createElement(ThemeOptions, { theme, onChoose: (next) => chosen.push(next) });
  const view = await mount(t, element("system"));
  const options = view.container.querySelectorAll(".theme-option").map((label) => ({ input: label.querySelector("input"), icon: jellyIcon(label), name: label.textContent.trim() }));
  assert.deepEqual(options.map(({ name }) => name), ["ライト明るい背景で表示", "ダーク暗い背景で表示", "システム端末の設定に合わせる"]);
  for (const { icon, name } of options) assert.equal(movedFramesSinceShown(icon), 0, `${name}: 開いただけ`);

  const [light, dark] = options;
  assert.equal(movedFrames(light.icon, () => choose(dark.input)), 0, "選んでいないライト");
  await view.show(element("system"));
  assert.ok(movedFrames(dark.icon, () => choose(dark.input)) > 20, "選んだダーク");
  assert.deepEqual(chosen, ["dark", "dark"]);
  await view.show(element("dark"));
  assert.equal(movedFrames(dark.icon, () => {}), 0, "選んだ後の描き直し");
});
