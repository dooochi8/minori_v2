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
  for (const [to, destination] of [["/", "ホーム"], ["/settings", "設定"], ["/runs", "履歴"], ["/shared", "園の共有"]]) {
    const html = render({ to, destination });
    assert.match(html, /^<a [^>]*class="back-link"/u, destination);
    assert.match(html, new RegExp(`href="${to}"`, "u"), destination);
    assert.match(html, new RegExp(`>← ${destination}へ戻る</a>$`, "u"), destination);
  }
});

test("戻るリンクの行き先のURLはそのまま href に出る", () => {
  const html = render({ to: "/runs/run%2F1?organizationId=garden%261", destination: "AI結果の詳細" });
  assert.match(html, /href="\/runs\/run%2F1\?organizationId=garden%261"/u);
  assert.match(html, />← AI結果の詳細へ戻る</u);
});

const RETIRED_BACK_CLASSES = [
  "ai-results-back", "mail-compose-back", "nurie-compose-back", "illust-compose-back", "seisaku-compose-back",
  "youroku-compose-back", "usage-back", "shared-form-back",
];

test("画面のコードは「← 〇〇へ戻る」を自前で書かず、画面ごとの戻るリンクのクラスを持たない", async () => {
  const files = await readdir(new URL("../apps/client/app/", import.meta.url), { recursive: true });
  const sources = files.filter((name) => /\.(tsx?|css)$/u.test(name) && !/(^|\/)back-link\.(tsx|css)$/u.test(name));
  for (const file of sources) {
    const source = await readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /←[^\n<]*戻る/u, file);
    for (const retired of RETIRED_BACK_CLASSES) assert.doesNotMatch(source, new RegExp(`\\b${retired}\\b`, "u"), `${file}: ${retired}`);
  }
});
