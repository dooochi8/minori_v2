import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";

import { watchApi } from "../.agents/skills/verify/scenarios/support/api-requests.mjs";

const ORIGIN = "http://localhost:15173";

function fakePage({ url = "about:blank" } = {}) {
  return Object.assign(new EventEmitter(), { url: () => url });
}

function fakeContext(pages) {
  const routes = [];
  return Object.assign(new EventEmitter(), {
    pages: () => pages,
    route: async (matches, handler) => { routes.push({ matches, handler }); },
    unroute: async (matches, handler) => { routes.splice(routes.findIndex((route) => route.matches === matches && route.handler === handler), 1); },
    refuses: (path) => routes.some(({ matches }) => matches(new URL(path, ORIGIN))),
  });
}

function send(page, path, { navigation = false } = {}) {
  const request = { url: () => `${ORIGIN}${path}`, method: () => "GET", isNavigationRequest: () => navigation };
  page.emit("request", request);
  return request;
}

function watched(options) {
  const page = fakePage();
  const context = fakeContext([page]);
  return { page, context, api: watchApi(context, options) };
}

function startChange({ context, api }) {
  const seen = [];
  const done = api.changeBetweenRequests(async (...args) => {
    seen.push({ args, refused: context.refuses("/api/v1/consents"), screenRefused: context.refuses("/settings") });
    return "変えた";
  }, "利用者", "園");
  return { seen, done };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("送信済みの API の応答が全部返ってから変え、変える間だけ新しい API の要求を止める", async () => {
  const setup = watched();
  const first = send(setup.page, "/api/v1/consents");
  const second = send(setup.page, "/api/v1/organizations");
  send(setup.page, "/assets/app.js");
  const { seen, done } = startChange(setup);
  await turn();
  assert.equal(setup.context.refuses("/api/v1/consents"), true);
  setup.page.emit("requestfinished", first);
  await turn();
  assert.deepEqual(seen, []);
  setup.page.emit("requestfailed", second);
  assert.equal(await done, "変えた");
  assert.deepEqual(seen, [{ args: ["利用者", "園"], refused: true, screenRefused: false }]);
  assert.equal(setup.context.refuses("/api/v1/consents"), false);
});

test("待っている間に増えた要求と、後から開いたタブの要求も待つ", async () => {
  const setup = watched();
  const tab = fakePage();
  setup.context.emit("page", tab);
  const first = send(tab, "/api/v1/features");
  const { seen, done } = startChange(setup);
  await turn();
  const added = send(setup.page, "/api/v1/consents");
  tab.emit("requestfinished", first);
  await turn();
  assert.deepEqual(seen, []);
  setup.page.emit("requestfinished", added);
  await done;
  assert.equal(seen.length, 1);
});

test("別の文書へ移った画面と閉じたタブの、終わりの知らせが来ない要求は数えない。同じ文書の中の移動では数え続ける", async () => {
  const setup = watched();
  const tab = fakePage();
  setup.context.emit("page", tab);
  send(tab, "/api/v1/features");
  send(setup.page, "/api/v1/consents");
  const { seen, done } = startChange(setup);
  tab.emit("close");
  setup.page.emit("framenavigated");
  await turn();
  assert.deepEqual(seen, []);
  send(setup.page, "/settings", { navigation: true });
  await turn();
  assert.deepEqual(seen, []);
  setup.page.emit("framenavigated");
  await done;
  assert.equal(seen.length, 1);
});

test("応答が返らなければ、残っている要求を示して失敗し、変えずに要求の止めを外す", async () => {
  const setup = watched({ limitMs: 20 });
  send(setup.page, "/api/v1/consents?purpose=terms");
  const { seen, done } = startChange(setup);
  await assert.rejects(done, /^Error: API の応答が 20ms 以内に返らない: GET \/api\/v1\/consents$/u);
  assert.deepEqual(seen, []);
  assert.equal(setup.context.refuses("/api/v1/consents"), false);
});

test("変える処理が失敗しても要求の止めを外し、その失敗を渡す", async () => {
  const { context, api } = watched();
  await assert.rejects(api.changeBetweenRequests(async () => { throw new Error("D1 の失敗"); }), /D1 の失敗/u);
  assert.equal(context.refuses("/api/v1/consents"), false);
});

test("画面を開いた後に見張り始めると失敗する", () => {
  assert.throws(() => watchApi(fakeContext([fakePage({ url: `${ORIGIN}/settings` })])), /最初の画面を開く前/u);
});
