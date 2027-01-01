import assert from "node:assert/strict";
import test from "node:test";

import { watchApi } from "../.agents/skills/verify/scenarios/support/api-requests.mjs";

const ORIGIN = "http://localhost:15173";

function fakeContext({ urls = ["about:blank"] } = {}) {
  let routes = [];
  return {
    pages: () => urls.map((url) => ({ url: () => url })),
    route: async (matches, handler) => { routes.push({ matches, handler }); },
    unroute: async (matches, handler) => { routes = routes.filter((route) => route.matches !== matches || route.handler !== handler); },
    send(path, { cancelled = false } = {}) {
      const registered = routes.find(({ matches }) => matches(new URL(path, ORIGIN)));
      if (registered === undefined) return { outcome: "素通り" };
      const answer = Promise.withResolvers();
      const request = { outcome: "応答待ち", answer };
      const settle = async (outcome) => {
        request.outcome = outcome;
        if (cancelled) throw new Error("要求は取り消された");
      };
      request.handled = registered.handler({
        fetch: async (options) => {
          assert.deepEqual(options, { maxRedirects: 0 });
          return answer.promise;
        },
        fulfill: ({ response }) => settle(response),
        abort: () => settle("断った"),
      });
      return request;
    },
  };
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

async function watched() {
  const context = fakeContext();
  const changeAfterAnswers = await watchApi(context);
  const seen = [];
  const change = async (...args) => {
    await turn();
    seen.push({ args, during: context.send("/api/v1/consents").outcome, screen: context.send("/settings").outcome });
    return "変えた";
  };
  return { context, changeAfterAnswers, change, seen };
}

test("送った API の要求の応答が全部返ってから変え、画面が取り消した要求も待つ", async () => {
  const { context, changeAfterAnswers, change, seen } = await watched();
  const shown = context.send("/api/v1/organizations");
  const cancelled = context.send("/api/v1/consents", { cancelled: true });
  const done = changeAfterAnswers(change, "利用者", "園");
  shown.answer.resolve("園の一覧");
  await shown.handled;
  await turn();
  assert.equal(shown.outcome, "園の一覧");
  assert.deepEqual(seen, []);
  cancelled.answer.resolve("同意");
  assert.equal(await done, "変えた");
  assert.deepEqual(seen.map(({ args }) => args), [["利用者", "園"]]);
});

test("変えると決めた時から変え終わるまで新しい API の要求だけを断り、終わると中継を外す", async () => {
  const { context, changeAfterAnswers, change, seen } = await watched();
  const before = context.send("/api/v1/organizations");
  const done = changeAfterAnswers(change);
  assert.equal(context.send("/api/v1/features").outcome, "断った");
  before.answer.resolve("園の一覧");
  await done;
  assert.deepEqual(seen, [{ args: [], during: "断った", screen: "素通り" }]);
  assert.equal(context.send("/api/v1/consents").outcome, "素通り");
});

test("応答を待つ間に要求が失敗したら、変えずに失敗を渡して中継を外す", async () => {
  const { context, changeAfterAnswers, change, seen } = await watched();
  const late = context.send("/api/v1/consents");
  const done = changeAfterAnswers(change);
  late.answer.reject(new Error("Timeout 30000ms exceeded"));
  await assert.rejects(done, /Timeout 30000ms exceeded/u);
  await late.handled;
  assert.equal(late.outcome, "断った");
  assert.deepEqual(seen, []);
  assert.equal(context.send("/api/v1/consents").outcome, "素通り");
});

test("変える前に終わった要求の失敗は持ち越さず、変える処理の失敗は渡して中継を外す", async () => {
  const { context, changeAfterAnswers } = await watched();
  const failed = context.send("/api/v1/consents");
  failed.answer.reject(new Error("前の要求の失敗"));
  await failed.handled;
  await assert.rejects(changeAfterAnswers(async () => { throw new Error("D1 の失敗"); }), /D1 の失敗/u);
  assert.equal(context.send("/api/v1/consents").outcome, "素通り");
});

test("2回目は変えずに失敗する", async () => {
  const { changeAfterAnswers, change, seen } = await watched();
  await changeAfterAnswers(change);
  await assert.rejects(changeAfterAnswers(change), /1回だけ/u);
  assert.equal(seen.length, 1);
});

test("1つでも画面を開いた後に見張り始めると失敗する", async () => {
  await assert.rejects(watchApi(fakeContext({ urls: ["about:blank", `${ORIGIN}/settings`] })), /最初の画面を開く前/u);
});
