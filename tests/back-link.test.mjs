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
  for (const [destination, path] of [["ホーム", "/"], ["設定", "/settings"], ["園の共有", "/shared"]]) {
    const html = render({ destination });
    assert.match(html, /^<a [^>]*class="back-link"/u, destination);
    assert.match(html, new RegExp(`href="${path}"`, "u"), destination);
    assert.match(html, new RegExp(`>← ${destination}へ戻る</a>$`, "u"), destination);
  }
});

test("AI結果の一覧と詳細へ戻るリンクは、園の指定が要るので、受け取ったURLをそのまま href に出す", () => {
  assert.match(render({ destination: "AI結果の一覧", to: "/runs?organizationId=garden%261" }), /href="\/runs\?organizationId=garden%261"[^>]*>← AI結果の一覧へ戻る</u);
  const html = render({ destination: "AI結果の詳細", to: "/runs/run%2F1?organizationId=garden%261" });
  assert.match(html, /href="\/runs\/run%2F1\?organizationId=garden%261"/u);
  assert.match(html, />← AI結果の詳細へ戻る</u);
});

test("AI App の見出しは戻るリンクを共通の部品で見出しの前に描く", () => {
  const html = renderElement(createElement(ComposeHeading, {
    featureId: "mail",
    back: { destination: "AI結果の詳細", to: "/runs/run-1" },
    title: ["メール返信を", "整える"],
    lede: "説明",
    notice: { summary: "注意", details: "詳細" },
  }));
  assert.match(html, /^<header class="compose-heading"><a [^>]*class="back-link"[^>]*href="\/runs\/run-1"[^>]*>← AI結果の詳細へ戻る<\/a><h1>/u);
  assert.equal(html.match(/<a /gu)?.length, 1);
});

test("AI App の見出しには、読み上げない App の絵が付く", () => {
  const html = renderElement(createElement(ComposeHeading, { featureId: "mail", back: { destination: "AI結果の一覧", to: "/runs" }, title: ["メール返信"], lede: "説明", notice: { summary: "注意", details: "詳細" } }));
  assert.match(html, /<\/h1><span class="compose-heading__mark" data-ai-app="mail"><svg[^>]* aria-hidden="true"/u);
});

const BACK_LINK_SOURCE = /(^|\/)back-link\.(tsx|css)$/u;
const JSX_ATTRIBUTES = String.raw`(?:[^>{}]|\{(?:[^{}]|\{[^{}]*\})*\})*`;
const LINK_ELEMENT = new RegExp(String.raw`<(Link|a)\b${JSX_ATTRIBUTES}>([\s\S]*?)</\1>`, "gu");
const RETURN_LABEL = /[へに]戻る/u;
const HAND_WRITTEN_ARROW = /["'`>]\s*←/gu;
const SCREEN_BACK_CLASS_IN_CSS = /\.[\w-]+(?:-|__)back(?![\w-])/gu;
const SCREEN_BACK_CLASS_IN_TSX = /className=(?:"[^"]*|\{[^}]*)\b([\w-]+(?:-|__)back)(?![\w-])/gu;

const NOT_BACK_LINKS = Object.freeze([
  { file: "render-error.tsx", match: "ホームへ戻る" },
  { file: "route-fallback.tsx", match: "ホームへ戻る" },
  { file: "mail-compose/components.tsx", match: "{position}つ目の結果の編集へ戻る" },
  { file: "mail-compose/components.tsx", match: "生成前の手動編集へ戻る" },
]);

function linkLabel(inner) {
  return inner.replace(/<[^>]*>/gu, "").replace(/\s+/gu, " ").trim();
}

function backLinkFindings(file, source) {
  if (BACK_LINK_SOURCE.test(file)) return [];
  const findings = [];
  for (const [, , inner] of source.matchAll(LINK_ELEMENT)) {
    const label = linkLabel(inner);
    if (RETURN_LABEL.test(label)) findings.push({ match: label, reason: `「${label}」のリンクを自前で書いている` });
  }
  for (const [match] of source.matchAll(HAND_WRITTEN_ARROW)) findings.push({ match: match.trim(), reason: "「←」を自前で書いている" });
  const classPattern = file.endsWith(".css") ? SCREEN_BACK_CLASS_IN_CSS : SCREEN_BACK_CLASS_IN_TSX;
  for (const found of source.matchAll(classPattern)) {
    const name = found[1] ?? found[0];
    findings.push({ match: name, reason: `画面ごとの戻るリンクのクラス ${name} を持っている` });
  }
  return findings;
}

function isAllowed(file, finding) {
  return NOT_BACK_LINKS.some((entry) => entry.file === file && entry.match === finding.match);
}

function backLinkViolations(file, source) {
  return backLinkFindings(file, source)
    .filter((finding) => !isAllowed(file, finding))
    .map(({ reason }) => `${file}: 戻るリンクの書き方が共通の部品と違う（${reason}）。戻るリンクは BackLink を使う。戻るリンクでなければ tests/back-link.test.mjs の NOT_BACK_LINKS に足す`);
}

test("ガードは共通の部品を使わない戻るリンクの書き方を捕まえる", () => {
  const badExamples = [
    ["routes/usage.tsx", '<Link to="/settings" className="usage-back">設定に戻る</Link>'],
    ["routes/usage.tsx", '<Link to="/settings">設定に戻る</Link>'],
    ["routes/run.tsx", '<a href="/runs">AI結果の一覧へ戻る</a>'],
    ["routes/run.tsx", '<Link\n  to={aiRunsPath(organizationId)}\n  onClick={() => record()}\n>\n  AI結果の一覧へ戻る\n</Link>'],
    ["render-error.tsx", '<Link to="/settings">設定に戻る</Link>'],
    ["compose-heading.tsx", '<Link className="compose-heading__back" to={back.to}>{back.label}</Link>'],
    ["routes/illust.tsx", 'back={{ to: "/", label: "← ホームへ戻る" }}'],
    ["ai-results/components.tsx", '<Link to="/runs">← AI結果の一覧へ</Link>'],
    ["usage/styles.css", ".usage-back { color: var(--app-link); }"],
  ];
  for (const [file, source] of badExamples) {
    const violations = backLinkViolations(file, source);
    assert.notDeepEqual(violations, [], source);
    for (const message of violations) assert.match(message, /戻るリンクの書き方が共通の部品と違う.*BackLink を使う/u, source);
  }
  for (const [file, source] of [
    ["back-link.tsx", '<Link className="back-link" to={to}>← {destination}へ戻る</Link>'],
    ["shared-form/components.tsx", 'dispatch({ type: "back" })'],
    ["shared-form/components.tsx", '<button className="secondary-button" type="button" onClick={() => dispatch({ type: "back" })}>入力に戻る</button>'],
    ["routes/usage.tsx", '<BackLink destination="設定" />'],
    ["render-error.tsx", '<a className="secondary-link" href="/">ホームへ戻る</a>'],
    ["routes/runs.tsx", '<Link to={aiRunDetailPath(run.runId)}>結果を開く</Link>'],
    ["routes/home.tsx", "const next = items.map((item) => item.feedback);"],
  ]) assert.deepEqual(backLinkViolations(file, source), [], source);
});

async function clientSources() {
  const files = await readdir(new URL("../apps/client/app/", import.meta.url), { recursive: true });
  return Promise.all(files.filter((name) => /\.(tsx?|css)$/u.test(name)).map(async (file) => [file, await readFile(new URL(`../apps/client/app/${file}`, import.meta.url), "utf8")]));
}

test("画面のコードは戻るリンクを自前で書かず、共通の部品 BackLink を使う", async () => {
  for (const [file, source] of await clientSources()) assert.deepEqual(backLinkViolations(file, source), [], file);
});

test("戻るリンクの対象外の許可リストは実際にあるリンクだけを持つ", async () => {
  const sources = new Map(await clientSources());
  for (const entry of NOT_BACK_LINKS) {
    const source = sources.get(entry.file) ?? "";
    assert.ok(backLinkFindings(entry.file, source).some((finding) => finding.match === entry.match), `${entry.file}: 「${entry.match}」は見つからない`);
  }
});
