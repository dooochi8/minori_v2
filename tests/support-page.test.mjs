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
const { MemoryRouter, Route, Routes } = await import(new URL(reactRouterEntry, reactRouterPackage).href);
const { CONSENT_DOCUMENTS } = await import("../packages/contracts/dist/index.js");
const { CONTACT_ADDRESS } = await import("../apps/client/dist/types/app/support/contact.js");
const { default: Support, meta } = await import("../apps/client/dist/types/app/routes/support.js");
const { default: Login } = await import("../apps/client/dist/types/app/routes/login.js");
const { default: Register } = await import("../apps/client/dist/types/app/routes/register.js");
const { default: Legal } = await import("../apps/client/dist/types/app/routes/legal.js");

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const CONTACT_SOURCE = "apps/client/app/support/contact.ts";

function render(Screen, path) {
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

function headings(html, level) {
  return [...html.matchAll(new RegExp(`<h${level}[^>]*>(.*?)</h${level}>`, "gu"))].map(([, inner]) => text(inner));
}

function mailto(href) {
  const match = /^mailto:([^?]+)(?:\?(.*))?$/u.exec(href);
  assert.ok(match, `mailto の形でない: ${href}`);
  const fields = Object.fromEntries((match[2] ?? "").split("&").filter(Boolean).map((pair) => {
    const [key, value] = pair.split("=");
    return [key, decodeURIComponent(value)];
  }));
  return { address: decodeURIComponent(match[1]), query: match[2] ?? "", subject: fields.subject ?? null, body: fields.body ?? null };
}

const supportHtml = render(Support, "/support");

test("サポートのページは見出し・問い合わせ先・返答の目安・規約とポリシー・アカウント削除の案内を出す", () => {
  const shown = text(supportHtml);
  assert.deepEqual(headings(supportHtml, 1), ["サポート"]);
  assert.deepEqual(headings(supportHtml, 2), ["お問い合わせ先", "メールに書いてほしいこと", "アカウントの削除", "規約とポリシー"]);
  assert.ok(shown.includes("2営業日以内（土日祝日を除く）を目安にお返事します"), shown);
  assert.ok(shown.includes("即時の対応はお約束できません"), shown);
  const found = links(supportHtml);
  assert.ok(found.some((link) => link.href === `mailto:${CONTACT_ADDRESS}` && link.name === CONTACT_ADDRESS));
  assert.ok(found.some((link) => link.href === "/legal/terms" && link.name === "利用規約"));
  assert.ok(found.some((link) => link.href === "/legal/privacy" && link.name === "プライバシーポリシー"));
  assert.ok(found.some((link) => link.href === "/settings" && link.name === "設定"));
  assert.ok(shown.includes("「アカウントの削除」から依頼できます"));
  assert.ok(found.some((link) => link.href === "/login" && link.name === "ログイン画面へ"));
  assert.ok(found.some((link) => link.href === "/" && link.name === "ホームへ"));
});

test("「メールで問い合わせる」は件名と、書いてほしい項目・個人情報の注意を本文に入れたメールを開く", () => {
  const compose = links(supportHtml).find((link) => link.name === "メールで問い合わせる");
  assert.ok(compose, "リンク「メールで問い合わせる」がない");
  const mail = mailto(compose.href);
  assert.equal(mail.address, CONTACT_ADDRESS);
  assert.equal(mail.subject, "minori へのお問い合わせ");
  const lines = mail.body.split("\r\n");
  assert.deepEqual(lines.slice(0, 4), ["園名：", "お使いの端末：", "いつ・どの画面で・何をしたか：", "表示されたメッセージ："]);
  assert.ok(lines.some((line) => line.startsWith("※子どもや保護者の名前・写真など、個人が分かる情報は書かないでください。")), mail.body);
  assert.doesNotMatch(mail.body, /(?<!\r)\n/u, "本文の改行は CRLF（RFC 6068）");
  assert.match(mail.query, /^[\x21-\x7e]+$/u, "件名と本文は ASCII だけに符号化する");
  assert.doesNotMatch(mail.query, /\+/u, "mailto では + は空白にならないので、空白は %20 にする");
});

test("ページには、メールに書いてほしい項目と、子どもの個人情報を書かない注意を出す", () => {
  const shown = text(supportHtml);
  for (const item of ["園名", "お使いの端末", "いつ・どの画面で・何をしたか", "表示されたメッセージ"]) assert.ok(shown.includes(item), item);
  assert.ok(shown.includes("「返信文面を生成」を押した"), "例は実際のボタン名で書く");
  assert.ok(shown.includes("子どもや保護者の名前・写真など、個人が分かる情報は書かないでください。"));
  assert.ok(shown.includes("スクリーンショットを添えるときも、個人が分かる部分が写らないようにしてください。"));
});

test("ページの返答の目安は docs/recovery.md の「通常の問い合わせ」の目標と同じ日数", async () => {
  const recovery = await readFile(new URL("../docs/recovery.md", import.meta.url), "utf8");
  const row = recovery.split("\n").find((line) => line.startsWith("| 通常の問い合わせ |"));
  assert.ok(row, "docs/recovery.md に「通常の問い合わせ」の行がない");
  const days = /(\d+)営業日以内/u.exec(row)?.[1];
  assert.ok(days, row);
  assert.ok(text(supportHtml).includes(`通常は${days}営業日以内`), `ページの目安が recovery.md の ${days}営業日と違う`);
});

test("ページの題名と説明はサポートのページだと分かる", () => {
  assert.deepEqual(meta()[0], { title: "サポート | minori" });
  assert.match(meta()[1].content, /お問い合わせ/u);
});

test("ログインと登録の画面は、ログイン状態の確認中から /support へのリンク「サポート」を出す", () => {
  for (const [Screen, path] of [[Login, "/login"], [Register, "/register"]]) {
    const found = links(render(Screen, path)).filter((link) => link.href === "/support");
    assert.deepEqual(found.map((link) => link.name), ["サポート"], path);
  }
});

test("規約とポリシーのお問い合わせ先は、サポートのページと同じ宛先を指す", () => {
  for (const kind of ["terms", "privacy"]) {
    const addresses = links(renderLegal(CONSENT_DOCUMENTS[kind].path)).filter((link) => link.href.startsWith("mailto:")).map((link) => mailto(link.href).address);
    assert.ok(addresses.length >= 1, kind);
    assert.deepEqual([...new Set(addresses)], [CONTACT_ADDRESS], kind);
  }
});

test("問い合わせ先のアドレスは、Git で管理するファイルの中で contact.ts の1か所にだけ書く", () => {
  const files = execFileSync("git", ["grep", "-i", "-l", "-F", "-e", CONTACT_ADDRESS, "--", "."], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\n").filter(Boolean);
  assert.deepEqual(files, [CONTACT_SOURCE]);
  const count = execFileSync("git", ["grep", "-i", "-c", "-F", "-e", CONTACT_ADDRESS, "--", CONTACT_SOURCE], { cwd: repositoryRoot, encoding: "utf8" });
  assert.equal(count.trim(), `${CONTACT_SOURCE}:1`);
});

test("設定画面のカード「サポート」は /support へのリンクを持つ", async () => {
  installMinDom();
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
  const { default: Settings } = await import("../apps/client/dist/types/app/routes/settings.js");
  const gardens = { userId: "user-1", organizations: [{ id: "garden-1", name: "ひまわり園", slug: "himawari", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] };
  const supportCard = (container) => findAll(container, (node) => node.tagName === "SECTION" && node.getAttribute("aria-labelledby") === "support-settings-title")[0];
  const screen = await renderSignedInRoute(Settings, "/settings", gardens, (container) => supportCard(container) !== undefined);
  try {
    assert.ok(screen.ready, "設定にカード「サポート」が出ない");
    const anchors = findAll(supportCard(screen.container), (node) => node.tagName === "A");
    assert.deepEqual(anchors.map((node) => [node.getAttribute("href"), node.textContent]), [["/support", "サポートを開く"]]);
  } finally {
    screen.unmount();
  }
});
