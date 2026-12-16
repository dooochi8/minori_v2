import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import test from "node:test";

import { IDBFactory } from "fake-indexeddb";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.indexedDB = new IDBFactory();
const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { createMemoryRouter, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");

const USER = { id: "user-1", name: "みのり先生", email: "minori@example.com" };
const GARDEN = { id: "garden-1", name: "ひまわり園", slug: "himawari", role: "owner", suspendedFeatureIds: [] };
const CARD_TITLES = ["園の利用状況", "会話の保持期間", "プロフィール", "表示テーマ", "2段階認証", "利用規約とプライバシー", "ログアウト"];
const SETTLE_ATTEMPTS = 200;
const SHORT_MARK = /^\S{1,2}$/u;

function json(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function ownerFetch(input) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.includes("/api/auth/get-session")) return Promise.resolve(json({ status: "authenticated", user: USER }));
  if (url.includes("/api/v1/organizations")) return Promise.resolve(json({ userId: USER.id, organizations: [GARDEN] }));
  return Promise.resolve(new Response("missing", { status: 404 }));
}

function settingsCards(container) {
  return findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("class")?.split(" ").includes("settings-card"));
}

function cardHeadings(container) {
  return settingsCards(container).map((card) => findAll(card, (node) => node.tagName === "H2")[0]?.textContent ?? "");
}

async function renderOwnerSettings() {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ownerFetch;
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const router = createMemoryRouter([{ path: "*", Component: Settings }], { initialEntries: ["/settings"] });
  await act(async () => { root.render(createElement(RouterProvider, { router })); });
  for (let attempt = 0; attempt < SETTLE_ATTEMPTS && cardHeadings(container).length < CARD_TITLES.length; attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 5)); });
  }
  return {
    container,
    unmount() {
      act(() => { root.unmount(); });
      container.remove();
      router.dispose();
      globalThis.fetch = originalFetch;
    },
  };
}

test("設定画面のカードに、意味の伝わらない1〜2文字の飾りの印を出さない", async () => {
  const screen = await renderOwnerSettings();
  try {
    assert.deepEqual(cardHeadings(screen.container), CARD_TITLES);
    const marks = settingsCards(screen.container).flatMap((card) => findAll(card, (node) => node.getAttribute("aria-hidden") === "true" && SHORT_MARK.test(node.textContent.trim())))
      .map((node) => node.textContent.trim());
    assert.deepEqual(marks, []);
  } finally {
    screen.unmount();
  }
});
