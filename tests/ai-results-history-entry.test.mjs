import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");
const { updateAiRunHistoryEntry } = await import("../apps/client/dist/types/app/ai-results/history-entry.js");
const { HistoryEntryActions } = await import("../apps/client/dist/types/app/ai-results/history-entry-actions.js");
const { HistoryList } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { FilteredHistory, HistoryFilterControls } = await import("../apps/client/dist/types/app/ai-results/history-filters.js");
const { useAiRunHistory } = await import("../apps/client/dist/types/app/ai-results/hooks.js");

const NO_FILTER = { feature: null, from: null, to: null, archived: false };

function item(runId, overrides = {}) {
  return {
    runId, organizationId: "garden-a", userId: "user-a", featureId: "mail",
    status: "succeeded", settlementStatus: "settled", resultReference: `result-${runId}`,
    summary: null, updatedAt: "2026-10-02T01:00:00.000Z", title: null, resultAvailable: true, pinned: false, archived: false,
    ...overrides,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function page(items, nextCursor = null) {
  return json({ organizationId: "garden-a", userId: "user-a", items, nextCursor });
}

function recordingServer(handler) {
  const calls = [];
  const request = async (input, init = {}) => {
    const url = new URL(String(input), "http://minori.invalid");
    calls.push({ url, method: init.method ?? "GET", init, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    return handler(url, init);
  };
  return { calls, request };
}

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));

test("履歴の変更は本人の Run へ PATCH し、タイトルは前後の空白を除いて送る", async () => {
  const server = recordingServer(() => json(item("run-1", { title: "運動会のお知らせ" })));
  const result = await updateAiRunHistoryEntry(server.request, item("run-1"), { title: "  運動会のお知らせ " });
  assert.equal(result.kind, "ready");
  assert.equal(result.item.title, "運動会のお知らせ");
  assert.equal(server.calls.length, 1);
  const [call] = server.calls;
  assert.equal(call.url.pathname, "/api/v1/ai-runs/run-1");
  assert.equal(call.method, "PATCH");
  assert.equal(call.init.credentials, "same-origin");
  assert.equal(call.init.headers["content-type"], "application/json");
  assert.deepEqual(call.body, { title: "運動会のお知らせ" });
});

test("空・長すぎるタイトルは送らずに止め、サーバーの拒否・404・401・503もそれぞれの失敗として返す", async () => {
  const server = recordingServer(() => json({}, 500));
  for (const title of ["", "   ", "あ".repeat(81)]) {
    assert.deepEqual(await updateAiRunHistoryEntry(server.request, item("run-1"), { title }), { kind: "invalid_title" });
  }
  assert.equal(server.calls.length, 0);

  for (const [status, change, kind] of [
    [400, { title: "正しい形" }, "invalid_title"],
    [400, { pinned: true }, "invalid"],
    [409, { title: "期限切れ" }, "title_unavailable"],
    [409, { pinned: true }, "invalid"],
    [401, { pinned: true }, "unauthorized"],
    [404, { archived: true }, "not_found"],
    [503, { archived: true }, "unavailable"],
  ]) {
    const failing = recordingServer(() => json({ code: "X" }, status));
    assert.deepEqual(await updateAiRunHistoryEntry(failing.request, item("run-1"), change), { kind }, `${status}`);
  }
  for (const body of [item("run-2"), item("run-1", { userId: "user-b" }), item("run-1", { organizationId: "garden-b" }), { runId: "run-1" }]) {
    const mismatched = recordingServer(() => json(body));
    assert.deepEqual(await updateAiRunHistoryEntry(mismatched.request, item("run-1"), { pinned: true }), { kind: "invalid" });
  }
});

async function mountHistory(request, filter = NO_FILTER) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let history = null;
  const report = (next) => { history = next; };
  function Probe({ report: publish }) {
    publish(useAiRunHistory({ enabled: true, organizationId: "garden-a", userId: "user-a", filter, request }));
    return null;
  }
  await act(async () => { root.render(createElement(Probe, { report })); });
  return {
    current: () => history,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

test("タイトルが409（保持期間切れ）で拒否されたら、その行を期限切れとして置き換え、読み直さない", async () => {
  const server = recordingServer((url, init) => (init.method === "PATCH" ? json({ code: "HISTORY_TITLE_UNAVAILABLE" }, 409) : page([item("run-1", { title: "古い名前" }), item("run-2")])));
  const view = await mountHistory(server.request);
  let result = null;
  await act(async () => { result = await view.current().updateEntry(item("run-1", { title: "古い名前" }), { title: "新しい名前" }); });
  assert.deepEqual(result, { kind: "title_unavailable" });
  assert.deepEqual(view.current().state.page.items.map(({ runId, title, resultAvailable }) => ({ runId, title, resultAvailable })), [
    { runId: "run-1", title: null, resultAvailable: false },
    { runId: "run-2", title: null, resultAvailable: true },
  ]);
  assert.equal(server.calls.filter((call) => call.method === "GET").length, 1);
  await view.unmount();
});

test("タイトルの変更はその行だけを置き換え、アーカイブは通常の一覧から外し、ピン留めは並びを読み直す", async () => {
  const listed = [item("run-1"), item("run-2"), item("run-3")];
  let patched = null;
  const server = recordingServer((url, init) => {
    if (init.method === "PATCH") return json(patched);
    return page(listed, "cursor-1");
  });
  const view = await mountHistory(server.request);
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-1", "run-2", "run-3"]);

  patched = item("run-2", { title: "保護者会" });
  await act(async () => { await view.current().updateEntry(item("run-2"), { title: "保護者会" }); });
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.title), [null, "保護者会", null]);
  assert.equal(view.current().state.page.nextCursor, "cursor-1");

  patched = item("run-1", { archived: true });
  await act(async () => { await view.current().updateEntry(item("run-1"), { archived: true }); });
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-2", "run-3"]);

  const listsBefore = server.calls.filter((call) => call.method === "GET").length;
  patched = item("run-3", { pinned: true, updatedAt: "2026-10-01T00:00:00.000Z" });
  await act(async () => { await view.current().updateEntry(item("run-3"), { pinned: true }); });
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-3", "run-2"], "ピン留めした行は先頭へ");
  assert.equal(server.calls.filter((call) => call.method === "GET").length, listsBefore, "読み込み済みのページを捨てて読み直さない");
  assert.equal(view.current().state.page.nextCursor, "cursor-1");

  patched = item("run-3", { pinned: false, updatedAt: "2026-10-01T00:00:00.000Z" });
  await act(async () => { await view.current().updateEntry(item("run-3", { pinned: true }), { pinned: false }); });
  assert.deepEqual(view.current().state.page.items.map((entry) => entry.runId), ["run-2", "run-3"], "外すと更新順の位置へ戻る");
  await view.unmount();
});

function deferred() {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
}

test("変更の応答を待つ間に表示を切り替えても、新しい一覧は読み込み中で止まらず、古い一覧の結果も混ざらない", async () => {
  const pendingPatch = deferred();
  const server = recordingServer((url, init) => {
    if (init.method === "PATCH") return pendingPatch.promise;
    return url.searchParams.get("archived") === "true"
      ? page([item("run-archived", { archived: true })])
      : page([item("run-1"), item("run-2")]);
  });
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let history = null;
  const report = (next) => { history = next; };
  function Probe({ report: publish, filter }) {
    publish(useAiRunHistory({ enabled: true, organizationId: "garden-a", userId: "user-a", filter, request: server.request }));
    return null;
  }
  await act(async () => { root.render(createElement(Probe, { report, filter: NO_FILTER })); });
  let update = null;
  await act(async () => { update = history.updateEntry(item("run-1"), { pinned: true }); });
  await act(async () => { root.render(createElement(Probe, { report, filter: { ...NO_FILTER, archived: true } })); });
  const getsBefore = server.calls.filter((call) => call.method === "GET").length;
  await act(async () => {
    pendingPatch.resolve(json(item("run-1", { pinned: true })));
    await update;
  });
  assert.equal(history.state.kind, "ready");
  assert.deepEqual(history.state.page.items.map((entry) => entry.runId), ["run-archived"]);
  assert.equal(server.calls.filter((call) => call.method === "GET").length, getsBefore, "古い条件で読み直さない");
  await act(async () => { root.unmount(); });
  container.remove();
});

test("続きの読込の応答は、待つ間に行ったアーカイブとタイトル変更を上書きしない", async () => {
  const pendingMore = deferred();
  let patched = null;
  const server = recordingServer((url, init) => {
    if (init.method === "PATCH") return json(patched);
    if (url.searchParams.get("cursor") === "cursor-1") return pendingMore.promise;
    return page([item("run-1"), item("run-2")], "cursor-1");
  });
  const view = await mountHistory(server.request);
  await act(async () => { view.current().loadMore(); });
  patched = item("run-1", { archived: true });
  await act(async () => { await view.current().updateEntry(item("run-1"), { archived: true }); });
  patched = item("run-2", { title: "保護者会" });
  await act(async () => { await view.current().updateEntry(item("run-2"), { title: "保護者会" }); });
  await act(async () => {
    pendingMore.resolve(page([item("run-3")]));
    await pendingMore.promise;
    await new Promise((resolve) => { queueMicrotask(resolve); });
  });
  const items = view.current().state.page.items;
  assert.deepEqual(items.map((entry) => [entry.runId, entry.title]), [["run-2", "保護者会"], ["run-3", null]]);
  await view.unmount();
});

test("アーカイブの表示ではarchived=trueで問い合わせ、戻した行は一覧から外す", async () => {
  let patched = null;
  const server = recordingServer((url, init) => {
    if (init.method === "PATCH") return json(patched);
    return page([item("run-9", { archived: true })]);
  });
  const view = await mountHistory(server.request, { ...NO_FILTER, archived: true });
  assert.equal(server.calls[0].url.searchParams.get("archived"), "true");
  patched = item("run-9", { archived: false });
  await act(async () => { await view.current().updateEntry(item("run-9", { archived: true }), { archived: false }); });
  assert.deepEqual(view.current().state.page.items, []);
  await view.unmount();
});

test("履歴の行は付けたタイトルとピン留めの印を出し、操作ボタンは対象の名前つきで読み上げる", () => {
  const html = render(createElement(HistoryList, {
    items: [item("run-1", { title: "運動会のお知らせ", pinned: true }), item("run-2")],
    nextCursor: null,
    loadingMore: false,
    onLoadMore: () => undefined,
    renderActions: (entry) => createElement(HistoryEntryActions, { item: entry, onChange: async () => ({ kind: "invalid" }) }),
  }));
  assert.match(html, /<strong>運動会のお知らせ<\/strong>/u);
  assert.match(html, /ai-results-history__item--pinned/u);
  assert.match(html, /<span class="chip ai-results-history__badge">ピン留め<\/span>メール返信<span class="sr-only">・<\/span><span class="chip ai-results-status" data-tone="ok">完了<\/span>/u);
  assert.match(html, /aria-label="運動会のお知らせのピン留めを外す"/u);
  assert.doesNotMatch(html, /aria-pressed/u, "ラベルを切り替えるので押下状態は重ねない");
  assert.match(html, /aria-label="メール返信をピン留め"/u);
  assert.match(html, /aria-label="メール返信をアーカイブ"/u);
  assert.match(html, /aria-label="メール返信のタイトルを変更"/u);
  assert.doesNotMatch(html, /<a\b[^>]*>(?:(?!<\/a>).)*<button/su, "ボタンはリンクの中に入れない");

  const archived = render(createElement(HistoryEntryActions, { item: item("run-3", { archived: true }), onChange: async () => ({ kind: "invalid" }) }));
  assert.match(archived, />アーカイブから戻す</u);

  const expired = render(createElement(HistoryEntryActions, { item: item("run-4", { resultAvailable: false }), onChange: async () => ({ kind: "invalid" }) }));
  assert.doesNotMatch(expired, /タイトルを変更/u, "結果の保持期間が過ぎた行にはタイトルを付けさせない");
  assert.match(expired, /保持期間が過ぎた結果です。タイトルは付けられません。/u);
  const failed = render(createElement(HistoryEntryActions, { item: item("run-5", { status: "failed", resultReference: null, settlementStatus: "not_started", resultAvailable: false }), onChange: async () => ({ kind: "invalid" }) }));
  assert.doesNotMatch(failed, /保持期間が過ぎた/u, "結果のない実行には期限の説明を出さない");
  const unsettled = render(createElement(HistoryEntryActions, { item: item("run-6", { settlementStatus: "not_started", resultAvailable: false }), onChange: async () => ({ kind: "invalid" }) }));
  assert.doesNotMatch(unsettled, /保持期間が過ぎた/u, "精算前の結果を期限切れと言わない");
  assert.match(expired, />ピン留め</u);
  assert.match(expired, />アーカイブ</u);
});

test("表示する履歴の選択でアーカイブへ切り替えられ、0件のときは通常の履歴へ戻る導線を出す", () => {
  const changes = [];
  const filters = {
    server: { ...NO_FILTER, archived: true }, state: "all", active: true,
    setFeature: () => undefined, setFrom: () => undefined, setTo: () => undefined,
    setArchived: (value) => changes.push(value), setState: () => undefined, clear: () => undefined,
  };
  const empty = { organizationId: "garden-a", userId: "user-a", items: [], skippedIds: [], nextCursor: null };
  const html = render(createElement(FilteredHistory, { page: empty, filters, loadingMore: false, onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }) }));
  assert.match(html, /アーカイブした結果はありません/u);
  assert.match(html, />通常の履歴を表示</u);

  const listed = render(createElement(FilteredHistory, {
    page: { ...empty, items: [item("run-1", { archived: true })] }, filters, loadingMore: false,
    onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }),
  }));
  assert.match(listed, /アーカイブした結果だけを、ピン留めした結果を先頭にして新しい順に表示しています。/u);

  const notExhausted = render(createElement(FilteredHistory, {
    page: { ...empty, nextCursor: "cursor-1" }, filters: { ...filters, server: NO_FILTER }, loadingMore: false,
    onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }),
  }));
  assert.match(notExhausted, /読み込み済みの結果は、すべて別の一覧へ移しました/u);
  assert.doesNotMatch(notExhausted, /まだAI結果がありません/u);
  assert.match(notExhausted, />さらに読み込む</u);

  const nothing = render(createElement(FilteredHistory, {
    page: empty, filters: { ...filters, server: NO_FILTER }, loadingMore: false,
    onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }),
  }));
  assert.match(nothing, /表示中のAI結果はありません/u);
  assert.match(nothing, /href="\/#apps-title"/u);
  assert.match(nothing, />アーカイブした結果を表示</u);

  const controls = render(createElement(HistoryFilterControls, { filters, refreshing: false, onRefresh: () => undefined }));
  assert.match(controls, /<select id="history-view">/u);
  assert.match(controls, /<option value="active">通常の履歴<\/option><option value="archived" selected="">アーカイブ<\/option>/u);
});
