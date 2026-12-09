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
const { ComposeHeading } = await import("../apps/client/dist/types/app/compose-heading.js");

function renderElement(element) {
  return renderToStaticMarkup(createElement(MemoryRouter, null, element));
}

function render(props) {
  return renderElement(createElement(BackLink, props));
}

test("戻るリンクは行き先の名前から「← 〇〇へ戻る」を作り、行き先のパスは部品の表で決める", () => {
  for (const [destination, path] of [["ホーム", "/"], ["設定", "/settings"], ["AI結果の一覧", "/runs"], ["園の共有", "/shared"]]) {
    const html = render({ destination });
    assert.match(html, /^<a [^>]*class="back-link"/u, destination);
    assert.match(html, new RegExp(`href="${path}"`, "u"), destination);
    assert.match(html, new RegExp(`>← ${destination}へ戻る</a>$`, "u"), destination);
  }
});

test("AI結果の詳細へ戻るリンクだけは受け取ったURLをそのまま href に出す", () => {
  const html = render({ destination: "AI結果の詳細", to: "/runs/run%2F1?organizationId=garden%261" });
  assert.match(html, /href="\/runs\/run%2F1\?organizationId=garden%261"/u);
  assert.match(html, />← AI結果の詳細へ戻る</u);
});

test("AI App の見出しは戻るリンクを共通の部品で見出しの前に描く", () => {
  const html = renderElement(createElement(ComposeHeading, {
    back: { destination: "AI結果の詳細", to: "/runs/run-1" },
    title: ["メール返信を", "整える"],
    lede: "説明",
    notice: { summary: "注意", details: "詳細" },
  }));
  assert.match(html, /^<header class="compose-heading"><a [^>]*class="back-link"[^>]*href="\/runs\/run-1"[^>]*>← AI結果の詳細へ戻る<\/a><h1>/u);
  assert.equal(html.match(/<a /gu)?.length, 1);
});

const BACK_LINK_SOURCE = /(^|\/)back-link\.(tsx|css)$/u;

function backLinkViolations(file, source) {
  const violations = [];
  if (BACK_LINK_SOURCE.test(file)) return violations;
  if (source.includes("←")) violations.push("「←」の戻るリンクを自前で書いている");
  for (const match of source.matchAll(/[\w-](?:-|__)back\b(?![-\w])/gu)) violations.push(`画面ごとの戻るリンクのクラス: ${match[0]}`);
  return violations;
}

test("ガードは古い戻るリンクの書き方を捕まえる", () => {
  const badExamples = [
    ["routes/usage.tsx", '<Link to="/settings" className="usage-back">設定に戻る</Link>'],
    ["compose-heading.tsx", '<Link className="compose-heading__back" to={back.to}>{back.label}</Link>'],
    ["routes/illust.tsx", 'back={{ to: "/", label: "← ホームへ戻る" }}'],
    ["ai-results/components.tsx", '<Link to="/runs">← AI結果の一覧へ</Link>'],
    ["usage/styles.css", ".usage-back { color: var(--app-link); }"],
  ];
  for (const [file, source] of badExamples) assert.notDeepEqual(backLinkViolations(file, source), [], source);
  for (const [file, source] of [
    ["back-link.tsx", '<Link className="back-link" to={to}>← {destination}へ戻る</Link>'],
    ["shared-form/components.tsx", 'dispatch({ type: "back" })'],
    ["routes/usage.tsx", '<BackLink destination="設定" />'],
  ]) assert.deepEqual(backLinkViolations(file, source), [], source);
});

test("画面のコードは「←」の戻るリンクを自前で書かず、画面ごとの戻るリンクのクラスを持たない", async () => {
  const files = await readdir(new URL("../apps/client/app/", import.meta.url), { recursive: true });
  const sources = files.filter((name) => /\.(tsx?|css)$/u.test(name));
  for (const file of sources) {
    const source = await readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8");
    assert.deepEqual(backLinkViolations(file, source), [], file);
  }
});
