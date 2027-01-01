import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];

const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { createMemoryRouter, Outlet, RouterProvider } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { UnmatchedScreen, unmatchedPage, unmatchedPageHeading } = await import("../apps/client/dist/types/app/route-fallback.js");
const { AI_APPS } = await import("../apps/client/dist/types/app/app-shell-model.js");
const { RenderErrorScreen } = await import("../apps/client/dist/types/app/render-error.js");
const { default: NotFound, meta: notFoundMeta } = await import("../apps/client/dist/types/app/routes/not-found.js");
const { ErrorBoundary } = await import("../apps/client/dist/types/app/root.js");

const routes = await readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8");

const SECRET = "下書き本文: たろうくんの連絡帳";
const USER_EMAIL = "hoikushi@example.invalid";

function headingText(html, id) {
  const heading = new RegExp(`<h1 id="${id}">(.*?)</h1>`, "u").exec(html);
  return heading ? heading[1].replace(/<[^>]*>/gu, "") : null;
}

function Thrower() {
  throw new Error(`render failed with ${SECRET}`);
}

function SignedInLayout() {
  return createElement("div", null, createElement("p", null, USER_EMAIL), createElement(Outlet));
}

async function mountAt(pathname) {
  const router = createMemoryRouter([
    {
      path: "/",
      Component: Outlet,
      ErrorBoundary,
      children: [
        { index: true, Component: () => createElement("h1", null, "ホーム") },
        { id: "routes/mail", path: "ai/mail", Component: Thrower },
        {
          Component: SignedInLayout,
          children: [{ path: "members", Component: () => createElement("h1", null, "園の管理") }],
        },
        { path: "*", Component: NotFound },
      ],
    },
  ], { initialEntries: [pathname] });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container, { onCaughtError() {}, onUncaughtError() {} });
  const originalError = console.error;
  console.error = () => {};
  try {
    await act(async () => {
      root.render(createElement(RouterProvider, { router }));
    });
  } finally {
    console.error = originalError;
  }
  const rendered = { text: container.textContent, title: document.title };
  act(() => root.unmount());
  container.remove();
  return rendered;
}

test("一致しないURLは最後の catch-all で受ける", () => {
  assert.match(routes, /route\("\*", "routes\/not-found\.tsx"\),\s*\] satisfies RouteConfig/u);
});

test("一致しないURLはアプリの見た目で「ページが見つかりません」とホームへのリンクを出す", () => {
  for (const pathname of ["/does-not-exist", "/ai/unknown", "/runs/x/y", "/ai/unlimited-extra"]) {
    assert.deepEqual(unmatchedPage(pathname), { kind: "not_found" });
    assert.deepEqual(notFoundMeta({ location: { pathname } }), [{ title: "ページが見つかりません | minori" }]);
  }
  const html = renderToStaticMarkup(createElement(UnmatchedScreen, { page: unmatchedPage("/does-not-exist") }));
  assert.match(html, /<main class="session-entry"/u);
  assert.equal(headingText(html, "fallback-title"), "ページが見つかりません");
  assert.match(html, /<a class="primary-link" href="\/">ホームへ戻る<\/a>/u);
  assert.doesNotMatch(html, /404 Not Found/u);
});

test("T-APP-02: 準備中の機能のURLは、どれも404ではなく準備中と表示する", () => {
  const comingSoon = AI_APPS.filter(({ href }) => href === null);
  assert.ok(comingSoon.length > 0);
  for (const { id, name } of comingSoon) {
    for (const pathname of [`/ai/${id}`, `/ai/${id}/`]) {
      assert.deepEqual(unmatchedPage(pathname), { kind: "coming_soon", featureName: name });
      assert.deepEqual(notFoundMeta({ location: { pathname } }), [{ title: `${name}は準備中です | minori` }]);
    }
    const html = renderToStaticMarkup(createElement(UnmatchedScreen, { page: unmatchedPage(`/ai/${id}`) }));
    assert.equal(headingText(html, "fallback-title"), `${name}は準備中です`);
    assert.match(html, /href="\/">ホームへ戻る/u);
    assert.doesNotMatch(html, /ページが見つかりません/u);
  }
});

test("タブのタイトルは画面の見出しと同じ文言にする", () => {
  for (const pathname of ["/does-not-exist", "/ai/unlimited"]) {
    const page = unmatchedPage(pathname);
    const html = renderToStaticMarkup(createElement(UnmatchedScreen, { page }));
    assert.deepEqual(notFoundMeta({ location: { pathname } }), [{ title: `${unmatchedPageHeading(page)} | minori` }]);
    assert.equal(headingText(html, "fallback-title"), unmatchedPageHeading(page));
  }
});

test("入力画面のある機能のURLは準備中扱いにしない", () => {
  for (const pathname of ["/ai/mail", "/ai/seisaku", "/ai/nurie", "/ai/illust", "/ai/youroku", "/ai/geki", "/ai/kotoba", "/ai/otayori", "/ai/denwa", "/ai/hiyari", "/ai/asobi", "/ai/hattatsu", "/ai/ehon"]) {
    assert.deepEqual(unmatchedPage(pathname), { kind: "not_found" });
  }
});

test("描画の例外の画面は再読み込みとホームへ戻る操作を出し、タイトルを「問題が発生しました」にする", () => {
  const html = renderToStaticMarkup(createElement(RenderErrorScreen));
  assert.equal(headingText(html, "render-error-title"), "問題が発生しました");
  assert.match(html, /<button type="button" class="primary-link session-entry__reload">再読み込み<\/button>/u);
  assert.match(html, /<a class="secondary-link" href="\/">ホームへ戻る<\/a>/u);
  assert.match(html, /<title>問題が発生しました \| minori<\/title>/u);
});

test("ルーターを通すと、一致しないURLは catch-all の画面になり、利用者の情報を出さない", async () => {
  assert.match((await mountAt("/members")).text, new RegExp(USER_EMAIL, "u"));
  const { text } = await mountAt("/does-not-exist");
  assert.match(text, /ページが見つかりません/u);
  assert.match(text, /ホームへ戻る/u);
  assert.doesNotMatch(text, /404|Not Found/u);
  assert.doesNotMatch(text, new RegExp(USER_EMAIL, "u"));
  assert.match((await mountAt("/ai/unlimited")).text, /minori AIは準備中です/u);
});

test("ルーターを通すと、描画中の例外は root のエラー境界の画面になり、例外の内容を出さない", async (t) => {
  const reports = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    reports.push({ url, method: init.method, body: init.body });
    return new Response(null, { status: 204 });
  });
  const { text, title } = await mountAt("/ai/mail");
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(reports, [{
    url: "/api/v1/client-errors",
    method: "POST",
    body: JSON.stringify({ source: "render", kind: "Error", screen: "mail" }),
  }], "例外の文面・URL・利用者の情報を送らず、種類と画面だけを1回送る");
  assert.match(text, /問題が発生しました/u);
  assert.equal(title, "問題が発生しました | minori");
  assert.match(text, /再読み込み/u);
  assert.doesNotMatch(text, new RegExp(SECRET, "u"));
  assert.doesNotMatch(text, /render failed|Unexpected Application Error/u);
});
