import assert from "node:assert/strict";
import { register } from "node:module";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];

const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { MemoryRouter } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { BackLink } = await import("../apps/client/dist/types/app/back-link.js");

function render(props) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(BackLink, props)));
}

test("戻るリンクは行き先の名前から「← 〇〇へ戻る」を作り、共通のクラスで描く", () => {
  assert.equal(render({ to: "/", destination: "ホーム" }), '<a class="back-link" href="/" data-discover="true">← ホームへ戻る</a>');
  assert.equal(render({ to: "/settings", destination: "設定" }), '<a class="back-link" href="/settings" data-discover="true">← 設定へ戻る</a>');
});

test("戻るリンクの行き先のURLはそのまま href に出る", () => {
  assert.match(render({ to: "/runs/run%2F1?organizationId=garden%261", destination: "AI結果の詳細" }), /href="\/runs\/run%2F1\?organizationId=garden%261"[^>]*>← AI結果の詳細へ戻る</u);
});

const BACK_LINK_SCREENS = [
  "routes/mail.tsx", "routes/nurie.tsx", "routes/illust.tsx", "routes/seisaku.tsx", "routes/youroku.tsx",
  "routes/usage.tsx", "routes/image-prep.tsx", "routes/shared-form.tsx", "routes/shared-artifact.tsx",
  "ai-results/components.tsx", "shared-artifacts/components.tsx",
];

test("戻るリンクのある画面は共通の部品を使い、画面ごとの戻るリンクを持たない", async () => {
  for (const screen of BACK_LINK_SCREENS) {
    const source = await readFile(new URL(`../apps/client/app/${screen}`, import.meta.url), "utf8");
    assert.match(source, /<BackLink /u, screen);
  }
  const files = await readdir(new URL("../apps/client/app/", import.meta.url), { recursive: true });
  for (const file of files.filter((name) => /\.(tsx|css)$/u.test(name) && !name.endsWith("back-link.tsx") && !name.endsWith("back-link.css"))) {
    const source = await readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /<Link[^>]*>\s*←/u, file);
    assert.doesNotMatch(source, /[\w-]+-back\b(?![\w-])/u, file);
  }
});
