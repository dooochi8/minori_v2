import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { jellyIcon, movedFrames } from "./helpers/jelly-motion.mjs";
import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { DownloadMark, SAVED_SHOWN_MS } = await import("../apps/client/dist/types/app/download-mark.js");

function mountButton() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const mark = () => container.querySelector(".jelly-done-mark");
  const button = () => findAll(container, (node) => node.tagName === "BUTTON")[0];
  return {
    async show(saveSequence, lastSaveSucceeded) {
      await act(async () => {
        root.render(createElement("button", { type: "button" }, createElement(DownloadMark, { saveSequence, lastSaveSucceeded }), "PNGをダウンロード"));
      });
    },
    saved: () => mark()?.getAttribute("data-done") === "true",
    spokenName: () => button().childNodes.filter((node) => node.nodeType === 3).map((node) => node.textContent).join(""),
    moves: () => movedFrames(jellyIcon(container), () => {}) > 20,
    hidden: () => mark()?.getAttribute("aria-hidden") === "true",
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test("保存を始められたらチェックに変え、決めた時間で矢印に戻す。ボタンの名前は変えない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = mountButton();
  await view.show(0, false);
  assert.equal(view.saved(), false);
  assert.equal(view.hidden(), true);
  assert.equal(view.spokenName(), "PNGをダウンロード");
  assert.equal(view.moves(), false);
  await view.show(1, true);
  assert.equal(view.saved(), true);
  assert.equal(view.moves(), true);
  await act(async () => { t.mock.timers.tick(SAVED_SHOWN_MS - 1); });
  assert.equal(view.saved(), true);
  await act(async () => { t.mock.timers.tick(1); });
  assert.equal(view.saved(), false);
  await view.unmount();
});

test("続けて保存すると戻る時刻を延ばし、次の試行が始まるか失敗したらすぐ矢印に戻す", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const view = mountButton();
  await view.show(0, false);
  await view.show(1, true);
  await act(async () => { t.mock.timers.tick(SAVED_SHOWN_MS - 500); });
  assert.equal(view.moves(), true);
  await view.show(2, true);
  assert.equal(view.moves(), true, "成功のまま次の保存が成功したら、もう一度動く");
  await act(async () => { t.mock.timers.tick(SAVED_SHOWN_MS - 1); });
  assert.equal(view.saved(), true);
  await view.show(2, false);
  assert.equal(view.saved(), false, "次の試行や失敗では前の成功のチェックを残さない");
  await view.unmount();
});

test("開いたときに保存済みの回数が残っていても、チェックは出さない", async () => {
  const view = mountButton();
  await view.show(3, true);
  assert.equal(view.saved(), false);
  await view.unmount();
});
