import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { register } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));

const reactRouterPackage = new URL("../apps/client/node_modules/react-router/package.json", import.meta.url);
const reactRouterEntry = JSON.parse(await readFile(reactRouterPackage, "utf8")).exports["."].node["module-sync"];
const { createElement } = await import("../apps/client/node_modules/react/index.js");
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { MemoryRouter } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { CONSENT_DOCUMENTS } = await import("../packages/contracts/dist/index.js");
const contact = await import("../apps/client/dist/types/app/support/contact.js");
const { default: Support, meta } = await import("../apps/client/dist/types/app/routes/support.js");
const { default: Login } = await import("../apps/client/dist/types/app/routes/login.js");
const { default: Register } = await import("../apps/client/dist/types/app/routes/register.js");
const { default: Legal } = await import("../apps/client/dist/types/app/routes/legal.js");
const { Route, Routes } = await import(new URL(reactRouterEntry, reactRouterPackage).href);

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const CONTACT_SOURCE = "apps/client/app/support/contact.ts";

function render(Screen, path = "/") {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, createElement(Screen)));
}

function renderLegal(path) {
  return renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] },
    createElement(Routes, null, createElement(Route, { path: "/legal/:document", element: createElement(Legal) }))));
}

function decode(html) {
  return html.replace(/&amp;/gu, "&").replace(/&quot;/gu, "\"").replace(/&#x27;/gu, "'");
}

function text(html) {
  return decode(html.replace(/<[^>]+>/gu, ""));
}

function links(html) {
  return [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gu)].map(([, href, inner]) => ({ href: decode(href), name: text(inner) }));
}

function mailto(href) {
  const url = new URL(href);
  return { address: decodeURIComponent(url.pathname), subject: url.searchParams.get("subject"), body: url.searchParams.get("body") };
}

test("サポートのページは見出し・問い合わせ先・返答の目安・規約とポリシー・アカウント削除の案内を出す", () => {
  const html = render(Support, "/support");
  const shown = text(html);
  assert.deepEqual([...html.matchAll(/<h1[^>]*>(.*?)<\/h1>/gu)].map(([, inner]) => text(inner)), ["サポート"]);
  assert.deepEqual([...html.matchAll(/<h2[^>]*>(.*?)<\/h2>/gu)].map(([, inner]) => text(inner)), ["お問い合わせ先", "メールに書いてほしいこと", "アカウントの削除", "規約とポリシー"]);
  assert.ok(shown.includes("2営業日以内に返答します"), shown);
  assert.ok(shown.includes("すぐの対応はお約束できません"), shown);
  assert.ok(shown.includes(contact.CONTACT_ADDRESS));
  const found = links(html);
  assert.ok(found.some((link) => link.href === `mailto:${contact.CONTACT_ADDRESS}` && link.name === contact.CONTACT_ADDRESS));
  assert.ok(found.some((link) => link.href === CONSENT_DOCUMENTS.terms.path && link.name === CONSENT_DOCUMENTS.terms.title));
  assert.ok(found.some((link) => link.href === CONSENT_DOCUMENTS.privacy.path && link.name === CONSENT_DOCUMENTS.privacy.title));
  assert.ok(found.some((link) => link.href === "/settings" && link.name === "設定"));
  assert.ok(shown.includes("「アカウントの削除」から依頼できます"));
});

test("「メールで問い合わせる」は件名と、書いてほしい項目・個人情報の注意を本文に入れたメールを開く", () => {
  const compose = links(render(Support, "/support")).find((link) => link.name === "メールで問い合わせる");
  assert.ok(compose, "リンク「メールで問い合わせる」がない");
  const mail = mailto(compose.href);
  assert.equal(mail.address, contact.CONTACT_ADDRESS);
  assert.equal(mail.subject, contact.SUPPORT_MAIL_SUBJECT);
  assert.deepEqual(mail.body.split("\n").filter((line) => line.endsWith("：")), contact.SUPPORT_MAIL_ITEMS.map((item) => `${item.label}：`));
  assert.ok(mail.body.includes(contact.SUPPORT_PRIVACY_NOTE));
  assert.doesNotMatch(compose.href, /[\s\u3000-\u9fff]/u, "mailto の件名と本文は符号化する");
});

test("書いてほしい項目は園名・端末・いつ何をしたかを含み、ページには子どもの個人情報を書かない注意を出す", () => {
  const shown = text(render(Support, "/support"));
  for (const item of contact.SUPPORT_MAIL_ITEMS) assert.ok(shown.includes(item.label), item.label);
  assert.deepEqual(contact.SUPPORT_MAIL_ITEMS.slice(0, 3).map((item) => item.label), ["園名", "お使いの端末", "いつ・どの画面で・何をしたか"]);
  assert.match(contact.SUPPORT_PRIVACY_NOTE, /子ども/u);
  assert.ok(shown.includes(contact.SUPPORT_PRIVACY_NOTE));
});

test("ページの題名と説明はサポートのページだと分かる", () => {
  assert.deepEqual(meta()[0], { title: "サポート | minori" });
  assert.match(meta()[1].content, /お問い合わせ/u);
});

test("ログインと登録の画面は、ログイン状態の確認中から /support へのリンク「サポート」を出す", () => {
  for (const [name, Screen, path] of [["login", Login, "/login"], ["register", Register, "/register"]]) {
    const found = links(render(Screen, path)).filter((link) => link.href === contact.SUPPORT_PATH);
    assert.deepEqual(found.map((link) => link.name), ["サポート"], name);
  }
});

test("規約とポリシーのお問い合わせ先は、サポートのページと同じ宛先を指す", () => {
  for (const kind of ["terms", "privacy"]) {
    const addresses = links(renderLegal(CONSENT_DOCUMENTS[kind].path)).filter((link) => link.href.startsWith("mailto:")).map((link) => mailto(link.href).address);
    assert.ok(addresses.length >= 1, kind);
    assert.deepEqual([...new Set(addresses)], [contact.CONTACT_ADDRESS], kind);
  }
});

test("問い合わせ先のアドレスはリポジトリの中で contact.ts の1か所にだけ書く", () => {
  const files = execFileSync("git", ["grep", "--untracked", "-l", "-F", "-e", contact.CONTACT_ADDRESS, "--", "."], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\n").filter(Boolean);
  assert.deepEqual(files, [CONTACT_SOURCE]);
  const source = execFileSync("git", ["grep", "--untracked", "-c", "-F", "-e", contact.CONTACT_ADDRESS, "--", CONTACT_SOURCE], { cwd: repositoryRoot, encoding: "utf8" });
  assert.equal(source.trim(), `${CONTACT_SOURCE}:1`);
});

test("設定画面のカード「サポート」は /support へのリンクを持つ", async () => {
  installMinDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
  const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
  const gardens = { userId: "user-1", organizations: [{ id: "garden-1", name: "ひまわり園", slug: "himawari", role: "member", suspendedFeatureIds: [] }] };
  const supportCard = (container) => findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-labelledby") === "support-settings-title")[0];
  const screen = await renderSignedInRoute(Settings, "/settings", gardens, (container) => supportCard(container) !== undefined);
  try {
    assert.ok(screen.ready, "設定にカード「サポート」が出ない");
    const anchors = findAll(supportCard(screen.container), (node) => node.tagName === "A");
    assert.deepEqual(anchors.map((node) => [node.getAttribute("href"), node.textContent]), [[contact.SUPPORT_PATH, "サポートを開く"]]);
  } finally {
    screen.unmount();
  }
});
