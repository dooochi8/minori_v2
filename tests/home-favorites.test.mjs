import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { AI_APPS } = await import("../apps/client/dist/types/app/app-shell-model.js");
const model = await import("../apps/client/dist/types/app/home-favorites/model.js");
const { useHomeFavorites } = await import("../apps/client/dist/types/app/home-favorites/hooks.js");

const PATH = "/api/v1/user-preferences/home-apps";
const ids = (apps) => apps.map((app) => app.id);

test("お気に入りは保存した順で先頭にまとまり、残りはいつもの順で続く", () => {
  assert.deepEqual(ids(model.orderHomeApps(AI_APPS, [])), ids(AI_APPS));
  assert.deepEqual(
    ids(model.orderHomeApps(AI_APPS, ["geki", "mail"])),
    ["geki", "mail", ...ids(AI_APPS).filter((id) => id !== "geki" && id !== "mail")],
  );
});

test("追加は末尾に足し、解除は外し、並べ替えは隣と入れ替え、端では変えない", () => {
  assert.deepEqual(model.toggleFavorite(["mail"], "nurie"), ["mail", "nurie"]);
  assert.deepEqual(model.toggleFavorite(["mail", "nurie"], "mail"), ["nurie"]);
  const favorites = ["mail", "nurie", "geki"];
  assert.deepEqual(model.moveFavorite(favorites, "geki", "earlier"), ["mail", "geki", "nurie"]);
  assert.deepEqual(model.moveFavorite(favorites, "mail", "later"), ["nurie", "mail", "geki"]);
  assert.equal(model.moveFavorite(favorites, "mail", "earlier"), favorites);
  assert.equal(model.moveFavorite(favorites, "geki", "later"), favorites);
  assert.equal(model.moveFavorite(favorites, "illust", "later"), favorites);
});

test("取得は知らないAppと重複を除いて受け取り、壊れた応答は失敗にする", async () => {
  const calls = [];
  const respond = (response) => async (input, init) => { calls.push({ input: String(input), init }); return response; };
  const signal = new AbortController().signal;

  assert.deepEqual(await model.fetchHomeFavorites(signal, respond(Response.json({ favorite_app_ids: ["youroku"], updated_at: null }))), { kind: "ready", favorites: ["youroku"] });
  assert.equal(calls[0].input, PATH);
  assert.deepEqual(await model.fetchHomeFavorites(signal, respond(Response.json({ favorite_app_ids: ["future-app", "mail", "mail"] }))), { kind: "ready", favorites: ["mail"] });
  assert.deepEqual(await model.fetchHomeFavorites(signal, respond(Response.json({ favorite_app_ids: "mail" }))), { kind: "failed" });
  assert.deepEqual(await model.fetchHomeFavorites(signal, respond(new Response("{}", { status: 401 }))), { kind: "unauthorized" });
  assert.deepEqual(await model.fetchHomeFavorites(signal, async () => { throw new TypeError("offline"); }), { kind: "failed" });

  calls.length = 0;
  const saved = await model.saveHomeFavorites(["mail", "geki"], "home-favorites-key-0001", signal, respond(Response.json({ favorite_app_ids: ["mail", "geki"], updated_at: "2026-12-12T00:00:00.000Z" })));
  assert.deepEqual(saved, { kind: "ready", favorites: ["mail", "geki"] });
  assert.equal(calls[0].init.method, "PUT");
  assert.equal(calls[0].init.headers["idempotency-key"], "home-favorites-key-0001");
  assert.deepEqual(JSON.parse(calls[0].init.body), { favorite_app_ids: ["mail", "geki"] });
  assert.deepEqual(await model.saveHomeFavorites(["mail"], "home-favorites-key-0002", signal, respond(Response.json({ code: "INVALID_HOME_APP_PREFERENCES" }, { status: 400 }))), { kind: "failed" });
});

function server() {
  const pending = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (input, init) => new Promise((resolve, reject) => {
    pending.push({ url: String(input), init, resolve });
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  return { pending, restore: () => { globalThis.fetch = realFetch; } };
}

async function mount(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let latest = null;
  const report = (next) => { latest = next; };
  function Probe({ report: publish, ...next }) {
    publish(useHomeFavorites(next));
    return null;
  }
  const render = async (next) => { await act(async () => { root.render(createElement(Probe, { report, ...next })); }); };
  await render(props);
  return { render, current: () => latest, unmount: () => act(async () => root.unmount()) };
}

const settle = async (entry, response) => { await act(async () => { entry.resolve(response); }); };
const body = (favorites) => Response.json({ favorite_app_ids: favorites, updated_at: "2026-12-12T00:00:00.000Z" });

test("保存中は画面にすぐ反映し、次の操作は保存が終わるまで受け付けない", async (t) => {
  const fake = server();
  t.after(fake.restore);
  const view = await mount({ enabled: true, identityKey: "user-a", onUnauthorized: () => {} });
  assert.deepEqual(view.current().state, { kind: "loading" });
  await settle(fake.pending.shift(), body(["mail"]));
  assert.deepEqual(view.current().favorites, ["mail"]);

  await act(async () => { view.current().toggle("geki"); });
  assert.deepEqual(view.current().favorites, ["mail", "geki"]);
  assert.equal(view.current().state.saving, true);
  const put = fake.pending.shift();
  assert.equal(put.init.method, "PUT");
  assert.deepEqual(JSON.parse(put.init.body), { favorite_app_ids: ["mail", "geki"] });

  await act(async () => { view.current().move("geki", "earlier"); });
  assert.equal(fake.pending.length, 0);
  assert.deepEqual(view.current().favorites, ["mail", "geki"]);

  await settle(put, body(["mail", "geki"]));
  assert.equal(view.current().state.saving, false);
  await act(async () => { view.current().move("geki", "earlier"); });
  const reorder = fake.pending.shift();
  assert.deepEqual(JSON.parse(reorder.init.body), { favorite_app_ids: ["geki", "mail"] });
  await settle(reorder, body(["geki", "mail"]));
  assert.deepEqual(view.current().favorites, ["geki", "mail"]);
  await view.unmount();
});

test("保存に失敗したら元の並びに戻して知らせ、ログインが切れたら知らせる", async (t) => {
  const fake = server();
  t.after(fake.restore);
  let unauthorized = 0;
  const view = await mount({ enabled: true, identityKey: "user-b", onUnauthorized: () => { unauthorized += 1; } });
  await settle(fake.pending.shift(), body(["nurie", "mail"]));

  await act(async () => { view.current().toggle("nurie"); });
  assert.deepEqual(view.current().favorites, ["mail"]);
  await settle(fake.pending.shift(), new Response("{}", { status: 503 }));
  assert.deepEqual(view.current().favorites, ["nurie", "mail"]);
  assert.equal(view.current().state.saveFailed, true);

  await act(async () => { view.current().toggle("illust"); });
  assert.equal(view.current().state.saveFailed, false);
  await settle(fake.pending.shift(), new Response("{}", { status: 401 }));
  assert.equal(unauthorized, 1);
  assert.deepEqual(view.current().favorites, ["nurie", "mail"]);
  await view.unmount();
});

test("保存中に利用者が替わったら保存を打ち切り、古い応答で新しい利用者の並びを書き換えない", async (t) => {
  const fake = server();
  t.after(fake.restore);
  const view = await mount({ enabled: true, identityKey: "user-d", onUnauthorized: () => {} });
  await settle(fake.pending.shift(), body(["mail"]));
  await act(async () => { view.current().toggle("geki"); });
  const put = fake.pending.shift();
  assert.equal(put.init.signal.aborted, false);

  await view.render({ enabled: true, identityKey: "user-e", onUnauthorized: () => {} });
  assert.equal(put.init.signal.aborted, true);
  assert.deepEqual(view.current().state, { kind: "loading" });
  await settle(fake.pending.shift(), body(["illust"]));
  assert.deepEqual(view.current().favorites, ["illust"]);
  await view.unmount();
});

test("読み込みに失敗したら、お気に入りなしのいつもの並びで操作を出さない", async (t) => {
  const fake = server();
  t.after(fake.restore);
  const view = await mount({ enabled: true, identityKey: "user-c", onUnauthorized: () => {} });
  await settle(fake.pending.shift(), new Response("{}", { status: 500 }));
  assert.deepEqual(view.current().state, { kind: "failed" });
  assert.deepEqual(view.current().favorites, []);
  await act(async () => { view.current().toggle("mail"); });
  assert.equal(fake.pending.length, 0);
  await view.unmount();
});

const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");
const { FavoriteControls, HomeFavoritesStatus } = await import("../apps/client/dist/types/app/home-favorites/components.js");

const controls = (app, favorites, state = { kind: "ready", favorites, saving: false, saveFailed: false }) =>
  renderToStaticMarkup(createElement(FavoriteControls, { app, favorites, state, onToggle: () => {}, onMove: () => {} }));

test("お気に入りの切り替えは見える文言を名前に含めて押下状態を読み上げ、読み込み中・保存中・端では押せない表示にする", () => {
  const mail = { id: "mail", name: "メール返信" };
  const geki = { id: "geki", name: "劇脚本メーカー" };
  const off = controls(mail, []);
  assert.match(off, /aria-pressed="false" aria-disabled="false" aria-label="メール返信をお気に入り"/u);
  const star = (html) => html.match(/<svg\b[^>]*data-icon="favorite"[^>]*>/u)?.[0] ?? "";
  assert.match(star(off), /fill="none"/u);
  assert.match(star(controls(mail, ["mail"])), /fill="currentColor"/u);
  assert.match(off, /<\/svg>お気に入り<\/button>/u);
  assert.doesNotMatch(off, /並び順/u);

  const first = controls(mail, ["mail", "geki"]);
  assert.match(first, /aria-pressed="true"/u);
  assert.match(first, /aria-disabled="true" aria-label="メール返信を前へ移動"/u);
  assert.match(first, /aria-disabled="false" aria-label="メール返信を後ろへ移動"/u);
  const last = controls(geki, ["mail", "geki"]);
  assert.match(last, /aria-disabled="false" aria-label="劇脚本メーカーを前へ移動"/u);
  assert.match(last, /aria-disabled="true" aria-label="劇脚本メーカーを後ろへ移動"/u);

  const saving = controls(geki, ["mail", "geki"], { kind: "ready", favorites: ["mail", "geki"], saving: true, saveFailed: false });
  assert.doesNotMatch(saving, /aria-disabled="false"/u);
  assert.match(controls(mail, [], { kind: "loading" }), /aria-pressed="false" aria-disabled="true" aria-label="メール返信をお気に入り"/u);
  assert.equal(controls(mail, [], { kind: "failed" }), "");
});

test("読み込み・保存の失敗だけを状態の行で知らせる", () => {
  const status = (state) => renderToStaticMarkup(createElement(HomeFavoritesStatus, { state }));
  assert.match(status({ kind: "failed" }), /お気に入りを読み込めませんでした。/u);
  assert.match(status({ kind: "ready", favorites: [], saving: false, saveFailed: true }), /お気に入りを保存できませんでした。/u);
  assert.match(status({ kind: "ready", favorites: [], saving: false, saveFailed: false }), /<p class="home-favorites__status" role="status"><\/p>/u);
});
