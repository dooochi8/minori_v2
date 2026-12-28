import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { MemoryRouter, Route, Routes } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { PassingStatus } = await import("../apps/client/dist/types/app/passing-status.js");
const { ScreenLink } = await import("../apps/client/dist/types/app/screen-transition.js");
const { BackLink } = await import("../apps/client/dist/types/app/back-link.js");

async function mount(element) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, root, render: (next) => act(async () => root.render(next)) };
}

function click(link, modifiers = {}) {
  const event = new MinEvent("click", { bubbles: true });
  Object.assign(event, { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false }, modifiers);
  link.dispatchEvent(event);
  return event;
}

function linkNamed(container, text) {
  const [link] = findAll(container, (node) => node.tagName === "A" && node.textContent === text);
  assert.ok(link, `リンク「${text}」がない`);
  return link;
}

function routed(element, path = "/") {
  return createElement(MemoryRouter, { initialEntries: [path] },
    createElement(Routes, null,
      createElement(Route, { path: "*", element })));
}

test("App のカードから開くと、カードから開いた印を付けてから画面を移る", async () => {
  delete document.documentElement.dataset.screenTransition;
  const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/ai/mail", className: "ai-app-card__action", transition: "open-app" }, "入力画面を開く")));
  await act(async () => { click(linkNamed(container, "入力画面を開く")); });
  assert.equal(document.documentElement.dataset.screenTransition, "open-app");
  await act(async () => root.unmount());
});

test("進む・戻るのリンクは、それぞれの向きを記録する", async () => {
  const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/runs/run-1", className: "ai-results-row", transition: "forward" }, "結果を開く")));
  await act(async () => { click(linkNamed(container, "結果を開く")); });
  assert.equal(document.documentElement.dataset.screenTransition, "forward");
  await act(async () => root.unmount());

  const back = await mount(routed(createElement(BackLink, { destination: "ホーム" }), "/ai/mail"));
  await act(async () => { click(linkNamed(back.container, "← ホームへ戻る")); });
  assert.equal(document.documentElement.dataset.screenTransition, "back");
  await act(async () => back.root.unmount());
});

test("呼び出し元が既定の動作を止めたクリックと、新しいタブで開く修飾キー付きのクリックでは、遷移の向きを書き換えない", async () => {
  for (const [name, onClick, modifiers] of [
    ["preventDefault", (event) => event.preventDefault(), {}],
    ["meta", undefined, { metaKey: true }],
    ["ctrl", undefined, { ctrlKey: true }],
    ["shift", undefined, { shiftKey: true }],
    ["alt", undefined, { altKey: true }],
    ["中ボタン", undefined, { button: 1 }],
  ]) {
    document.documentElement.dataset.screenTransition = "back";
    const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/usage", className: "secondary-button", transition: "forward", ...(onClick ? { onClick } : {}) }, "利用状況")));
    await act(async () => { click(linkNamed(container, "利用状況"), modifiers); });
    assert.equal(document.documentElement.dataset.screenTransition, "back", `${name} のクリックで向きを書き換えた`);
    await act(async () => root.unmount());
  }
});

test("遷移していないときのリンクは、渡した class と行き先だけを持つ", async () => {
  const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/ai/mail", className: "ai-app-card__action", transition: "open-app" }, "入力画面を開く")));
  const link = linkNamed(container, "入力画面を開く");
  assert.equal(link.getAttribute("href"), "/ai/mail");
  assert.equal(link.getAttribute("class"), "ai-app-card__action");
  await act(async () => root.unmount());
});

test("成功のお知らせは、出るたびに入りと消える動きを最初からやり直す", async () => {
  const first = { kind: "copied" };
  const view = (occurrence, passing = true) => createElement("p", { role: "status" }, createElement(PassingStatus, { occurrence, passing }, "コピーしました"));
  const { container, root, render } = await mount(view(first));
  const span = () => findAll(container, (node) => node.tagName === "SPAN")[0];
  const shown = span();
  assert.equal(shown.getAttribute("class"), "passing-status");
  assert.equal(shown.textContent, "コピーしました");
  await render(view(first));
  assert.equal(span(), shown, "同じお知らせの再描画で動きをやり直した");
  await render(view({ kind: "copied" }));
  assert.notEqual(span(), shown, "2回目のコピーで動きをやり直さない");
  assert.equal(span().textContent, "コピーしました");
  await act(async () => root.unmount());
});

test("失敗のお知らせは消える動きを付けず、文言だけをそのまま出す", async () => {
  const { container, root } = await mount(createElement("p", { role: "status" }, createElement(PassingStatus, { occurrence: { kind: "failed" }, passing: false }, "コピーできませんでした。")));
  assert.deepEqual(findAll(container, (node) => node.tagName === "SPAN"), []);
  assert.equal(container.textContent, "コピーできませんでした。");
  await act(async () => root.unmount());
});
