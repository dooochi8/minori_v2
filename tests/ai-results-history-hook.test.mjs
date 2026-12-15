import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useAiRunHistory } = await import("../apps/client/dist/types/app/ai-results/hooks.js");

const NO_FILTER = { feature: null, from: null, to: null, archived: false };

function item(runId, organizationId = "garden-a", featureId = "mail") {
  return {
    runId, organizationId, userId: "user-a", featureId,
    status: "succeeded", settlementStatus: "settled", resultReference: `result-${runId}`,
    summary: null, updatedAt: "2026-10-02T01:00:00.000Z",
    title: null, resultAvailable: true, pinned: false, archived: false,
  };
}

function page(organizationId, items, nextCursor = null) {
  return new Response(JSON.stringify({ organizationId, userId: "user-a", items, nextCursor }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function deferredServer() {
  const pending = [];
  const request = (input, init) => new Promise((resolve, reject) => {
    const url = new URL(String(input), "http://minori.invalid");
    pending.push({ url, resolve });
    init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
  });
  return {
    request,
    pending,
    take(predicate) {
      const index = pending.findIndex(predicate);
      assert.ok(index >= 0, "対応する要求がない");
      return pending.splice(index, 1)[0];
    },
  };
}

async function mountHistory(request, initial) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let history = null;
  const report = (next) => { history = next; };
  function Probe({ report: publish, ...props }) {
    publish(useAiRunHistory({ enabled: true, userId: "user-a", request, ...props }));
    return null;
  }
  const render = async (props) => {
    await act(async () => { root.render(createElement(Probe, { report, ...props })); });
  };
  await render(initial);
  return {
    render,
    current: () => history,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

async function settle(entry, response) {
  await act(async () => {
    entry.resolve(response);
    await new Promise((resolve) => { queueMicrotask(resolve); });
  });
}

test("機能と期間の条件をサーバーへ問い合わせ、続きの読込にも同じ条件を付ける", async () => {
  const server = deferredServer();
  const filter = { feature: "nurie", from: "2026-10-01", to: "2026-10-02", archived: false };
  const view = await mountHistory(server.request, { organizationId: "garden-a", filter });
  const first = server.take(() => true);
  assert.equal(first.url.searchParams.get("feature"), "nurie");
  assert.equal(first.url.searchParams.get("from"), "2026-09-30T15:00:00.000Z");
  assert.equal(first.url.searchParams.get("to"), "2026-10-02T15:00:00.000Z");
  assert.equal(first.url.searchParams.get("cursor"), null);
  await settle(first, page("garden-a", [item("run-1", "garden-a", "nurie")], "cursor-1"));
  assert.equal(view.current().state.kind, "ready");

  await act(async () => { view.current().loadMore(); });
  const more = server.take(() => true);
  assert.equal(more.url.searchParams.get("cursor"), "cursor-1");
  assert.equal(more.url.searchParams.get("feature"), "nurie");
  assert.equal(more.url.searchParams.get("from"), "2026-09-30T15:00:00.000Z");
  assert.equal(more.url.searchParams.get("to"), "2026-10-02T15:00:00.000Z");
  await settle(more, page("garden-a", [item("run-2", "garden-a", "nurie")]));
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-1", "run-2"]);
  await view.unmount();
});

test("条件の解除では条件なしで読み直し、0件の応答も空の一覧として扱う", async () => {
  const server = deferredServer();
  const view = await mountHistory(server.request, { organizationId: "garden-a", filter: { feature: "youroku", from: null, to: null, archived: false } });
  await settle(server.take(() => true), page("garden-a", []));
  assert.equal(view.current().state.kind, "ready");
  assert.deepEqual(view.current().state.page.items, []);

  await view.render({ organizationId: "garden-a", filter: NO_FILTER });
  assert.equal(view.current().state.kind, "loading");
  const cleared = server.take(() => true);
  assert.deepEqual([...cleared.url.searchParams.keys()], ["limit"]);
  await settle(cleared, page("garden-a", [item("run-1")]));
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-1"]);
  await view.unmount();
});

test("条件を変えたあとに前の条件の遅い応答が届いても、表示は新しい条件の結果のまま", async () => {
  const server = deferredServer();
  const view = await mountHistory(server.request, { organizationId: "garden-a", filter: { feature: "mail", from: null, to: null, archived: false } });
  const slow = server.take(() => true);

  await view.render({ organizationId: "garden-a", filter: { feature: "nurie", from: null, to: null, archived: false } });
  const fresh = server.take((entry) => entry.url.searchParams.get("feature") === "nurie");
  await settle(fresh, page("garden-a", [item("run-nurie", "garden-a", "nurie")]));
  await settle(slow, page("garden-a", [item("run-mail")]));

  assert.equal(view.current().state.kind, "ready");
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-nurie"]);
  await view.unmount();
});

test("園を切り替えたあとに前の園の遅い応答が届いても、新しい園の結果だけを表示する", async () => {
  const server = deferredServer();
  const view = await mountHistory(server.request, { organizationId: "garden-a", filter: NO_FILTER });
  const slow = server.take(() => true);

  await view.render({ organizationId: "garden-b", filter: NO_FILTER });
  const fresh = server.take((entry) => entry.url.pathname.includes("/garden-b/"));
  await settle(fresh, page("garden-b", [item("run-b", "garden-b")]));
  await settle(slow, page("garden-a", [item("run-a")]));

  assert.equal(view.current().state.page.organizationId, "garden-b");
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-b"]);
  await view.unmount();
});

test("続きの読込中に条件を変えると、前の条件の続きは新しい一覧へ混ざらない", async () => {
  const server = deferredServer();
  const view = await mountHistory(server.request, { organizationId: "garden-a", filter: { feature: "mail", from: null, to: null, archived: false } });
  await settle(server.take(() => true), page("garden-a", [item("run-mail-1")], "cursor-mail"));
  await act(async () => { view.current().loadMore(); });
  const staleMore = server.take((entry) => entry.url.searchParams.get("cursor") === "cursor-mail");

  await view.render({ organizationId: "garden-a", filter: { feature: "mail", from: "2026-10-02", to: null, archived: false } });
  const fresh = server.take((entry) => entry.url.searchParams.get("from") === "2026-10-01T15:00:00.000Z");
  await settle(fresh, page("garden-a", [item("run-mail-new")]));
  await settle(staleMore, page("garden-a", [item("run-mail-2")]));

  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-mail-new"]);
  assert.equal(view.current().state.loadingMore, false);
  await view.unmount();
});
