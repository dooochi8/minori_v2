import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { MemoryRouter, Route, Routes } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { PassingStatus } = await import("../apps/client/dist/types/app/passing-status.js");
const { SCREEN_BACK, SCREEN_FORWARD, ScreenLink } = await import("../apps/client/dist/types/app/screen-transition.js");
const { BackLink } = await import("../apps/client/dist/types/app/back-link.js");

function reducedMotion(matches) {
  window.matchMedia = (query) => ({ media: query, matches: query === "(prefers-reduced-motion: reduce)" && matches, addEventListener() {}, removeEventListener() {} });
}

async function mount(element) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => root.render(element));
  return { container, root, render: (next) => act(async () => root.render(next)) };
}

function click(link) {
  const event = new MinEvent("click", { bubbles: true });
  event.button = 0;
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

test("App のカードから開くと、向きと押した App を記録してから画面を移る", async () => {
  reducedMotion(false);
  delete document.documentElement.dataset.screenTransition;
  delete document.documentElement.dataset.screenSource;
  const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/ai/mail", transition: { kind: "open-app", app: "mail" } }, "入力画面を開く")));
  await act(async () => { click(linkNamed(container, "入力画面を開く")); });
  assert.equal(document.documentElement.dataset.screenTransition, "open-app");
  assert.equal(document.documentElement.dataset.screenSource, "mail");
  await act(async () => root.unmount());
});

test("進む・戻るのリンクは向きだけを記録し、前に押した App の印を残さない", async () => {
  reducedMotion(false);
  document.documentElement.dataset.screenSource = "geki";
  const { container, root } = await mount(routed(createElement("div", null,
    createElement(ScreenLink, { to: "/runs/run-1", transition: SCREEN_FORWARD }, "結果を開く"),
    createElement(BackLink, { destination: "ホーム" }))));
  await act(async () => { click(linkNamed(container, "結果を開く")); });
  assert.equal(document.documentElement.dataset.screenTransition, "forward");
  assert.equal(document.documentElement.dataset.screenSource, undefined);
  await act(async () => root.unmount());

  const back = await mount(routed(createElement(BackLink, { destination: "ホーム" }), "/ai/mail"));
  await act(async () => { click(linkNamed(back.container, "← ホームへ戻る")); });
  assert.equal(document.documentElement.dataset.screenTransition, SCREEN_BACK.kind);
  await act(async () => back.root.unmount());
});

test("呼び出し元が既定の動作を止めたクリックでは、遷移の向きを書き換えない", async () => {
  reducedMotion(false);
  document.documentElement.dataset.screenTransition = "back";
  const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/usage", transition: SCREEN_FORWARD, onClick: (event) => event.preventDefault() }, "利用状況")));
  await act(async () => { click(linkNamed(container, "利用状況")); });
  assert.equal(document.documentElement.dataset.screenTransition, "back");
  await act(async () => root.unmount());
});

test("reduce の有無で、リンクの文言・行き先・見た目の class は変わらない", async () => {
  for (const reduce of [false, true]) {
    reducedMotion(reduce);
    const { container, root } = await mount(routed(createElement(ScreenLink, { to: "/settings", className: "secondary-button", transition: SCREEN_FORWARD }, "設定")));
    const link = linkNamed(container, "設定");
    assert.equal(link.getAttribute("href"), "/settings");
    assert.equal(link.getAttribute("class"), "secondary-button");
    await act(async () => root.unmount());
  }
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
