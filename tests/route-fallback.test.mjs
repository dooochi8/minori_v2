import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { RenderErrorScreen, UnmatchedScreen, unmatchedPage } = await import("../apps/client/dist/types/app/route-fallback.js");
const { meta } = await import("../apps/client/dist/types/app/routes/not-found.js");

const [routes, root, fallback] = await Promise.all([
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/root.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/route-fallback.tsx", import.meta.url), "utf8"),
]);

function render(element) {
  return renderToStaticMarkup(element);
}

test("一致しないURLは最後の catch-all で受け、root はエラー境界を持つ", () => {
  assert.match(routes, /route\("\*", "routes\/not-found\.tsx"\),\s*\] satisfies RouteConfig/u);
  assert.match(root, /export function ErrorBoundary\(\)/u);
});

test("一致しないURLはアプリの見た目で「ページが見つかりません」とホームへのリンクを出す", () => {
  for (const pathname of ["/does-not-exist", "/ai/unknown", "/runs/x/y", "/ai/unlimited-extra"]) {
    assert.deepEqual(unmatchedPage(pathname), { kind: "not_found" });
    assert.deepEqual(meta({ location: { pathname } }), [{ title: "ページが見つかりません | minori" }]);
  }
  const html = render(createElement(UnmatchedScreen, { page: unmatchedPage("/does-not-exist") }));
  assert.match(html, /<main class="session-entry"/u);
  assert.match(html, /<h1 id="fallback-title">ページが見つかりません<\/h1>/u);
  assert.match(html, /<a class="primary-link" href="\/">ホームへ戻る<\/a>/u);
  assert.doesNotMatch(html, /404 Not Found/u);
});

test("準備中の機能のURLは404ではなく準備中と表示する", () => {
  for (const pathname of ["/ai/unlimited", "/ai/unlimited/"]) {
    assert.deepEqual(unmatchedPage(pathname), { kind: "coming_soon", featureName: "minori AI" });
    assert.deepEqual(meta({ location: { pathname } }), [{ title: "minori AIは準備中です | minori" }]);
  }
  const html = render(createElement(UnmatchedScreen, { page: unmatchedPage("/ai/unlimited") }));
  assert.match(html, /<h1 id="fallback-title">minori AIは準備中です<\/h1>/u);
  assert.match(html, /href="\/">ホームへ戻る/u);
  assert.doesNotMatch(html, /ページが見つかりません/u);
});

test("入力画面のある機能のURLは準備中扱いにしない", () => {
  for (const pathname of ["/ai/mail", "/ai/seisaku", "/ai/nurie", "/ai/illust", "/ai/youroku"]) {
    assert.deepEqual(unmatchedPage(pathname), { kind: "not_found" });
  }
});

test("一致しないURLの画面は Session や利用者の情報に触れない", () => {
  assert.doesNotMatch(fallback, /useSession|fetch\(|AppFrame|user\./u);
  const html = render(createElement(UnmatchedScreen, { page: unmatchedPage("/members") }));
  assert.doesNotMatch(html, /@|SIGNED IN|園の管理/u);
});

test("描画の例外では本文やスタックトレースを出さず、再読み込みとホームへ戻る操作を出す", () => {
  const html = render(createElement(RenderErrorScreen));
  assert.match(html, /<h1 id="fallback-title">問題が発生しました<\/h1>/u);
  assert.match(html, /<button type="button" class="primary-link">再読み込み<\/button>/u);
  assert.match(html, /<a class="secondary-link" href="\/">ホームへ戻る<\/a>/u);
  assert.doesNotMatch(root, /ErrorBoundary\(\{/u);
  assert.doesNotMatch(fallback.slice(fallback.indexOf("export function RenderErrorScreen")), /\buse[A-Z]/u);
  assert.doesNotMatch(html, /stack|Error:|at /u);
});

const { createMemoryRouter, Outlet, RouterProvider } = await import("../apps/client/node_modules/react-router/dist/development/index.mjs");
const { default: NotFound } = await import("../apps/client/dist/types/app/routes/not-found.js");
installMinDom();
document.documentElement.dataset = {};
const { act } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");

const SECRET = "下書き本文: たろうくんの連絡帳";

function Thrower() {
  throw new Error(`render failed with ${SECRET}`);
}

async function mountAt(pathname) {
  const router = createMemoryRouter([
    {
      path: "/",
      Component: Outlet,
      ErrorBoundary: RenderErrorScreen,
      children: [
        { index: true, Component: () => createElement("h1", null, "ホーム") },
        { path: "ai/mail", Component: Thrower },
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
  const text = container.textContent;
  act(() => root.unmount());
  container.remove();
  return text;
}

test("ルーターを通すと、一致しないURLは catch-all の画面になる", async () => {
  const text = await mountAt("/does-not-exist");
  assert.match(text, /ページが見つかりません/u);
  assert.match(text, /ホームへ戻る/u);
  assert.doesNotMatch(text, /404|Not Found/u);
  assert.match(await mountAt("/ai/unlimited"), /minori AIは準備中です/u);
});

test("ルーターを通すと、描画中の例外はエラー境界の画面になり、例外の内容を出さない", async () => {
  const text = await mountAt("/ai/mail");
  assert.match(text, /問題が発生しました/u);
  assert.match(text, /再読み込み/u);
  assert.doesNotMatch(text, new RegExp(SECRET, "u"));
  assert.doesNotMatch(text, /render failed|Unexpected Application Error/u);
});
