import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { usePrefersReducedMotion } = await import("../apps/client/dist/types/app/platform/use-prefers-reduced-motion.js");

function mediaQuery(initial) {
  const listeners = new Set();
  const media = {
    matches: initial,
    queries: [],
    addEventListener(type, listener) { assert.equal(type, "change"); listeners.add(listener); },
    removeEventListener(type, listener) { listeners.delete(listener); },
  };
  window.matchMedia = (query) => { media.queries.push(query); return media; };
  return {
    media,
    listeners,
    change(matches) { media.matches = matches; for (const listener of listeners) listener(); },
  };
}

function Probe() {
  return createElement("output", null, usePrefersReducedMotion() ? "reduce" : "motion");
}

test("reduced-motion の設定を開いている間に切り替えても、次の描画から従い、外すと購読をやめる", async () => {
  const query = mediaQuery(false);
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(createElement(Probe)));
  assert.equal(container.textContent, "motion");
  assert.ok(query.media.queries.every((entry) => entry === "(prefers-reduced-motion: reduce)"));
  await act(async () => query.change(true));
  assert.equal(container.textContent, "reduce");
  await act(async () => query.change(false));
  assert.equal(container.textContent, "motion");
  await act(async () => root.unmount());
  assert.equal(query.listeners.size, 0);
});

test("サーバーの描画では動きを止めない側で描く", () => {
  delete window.matchMedia;
  assert.equal(renderToStaticMarkup(createElement(Probe)), "<output>motion</output>");
});
