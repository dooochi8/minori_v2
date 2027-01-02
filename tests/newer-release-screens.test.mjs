import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { decodeOrganizationUsage } from "../packages/contracts/dist/index.js";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const window = installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, waitUntil } = await import("./helpers/garden-route.mjs");
const { FilteredHistory } = await import("../apps/client/dist/types/app/ai-results/history-filters.js");
const { useAiRunHistory } = await import("../apps/client/dist/types/app/ai-results/hooks.js");
const { HomeRecentRuns } = await import("../apps/client/dist/types/app/home-recent-runs/components.js");
const { homeWeek } = await import("../apps/client/dist/types/app/home-week/model.js");
const { SharedArtifactList } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");
const { useSharedArtifactList } = await import("../apps/client/dist/types/app/shared-artifacts/hooks.js");
const { UsageRecord } = await import("../apps/client/dist/types/app/usage/record.js");
const { parseSharedArtifactPage } = await import("../apps/client/dist/types/app/shared-artifacts/model.js");
const { parseAiRunHistoryResponse } = await import("../apps/client/dist/types/app/ai-results/model.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { createRoot } = clientRequire("react-dom/client");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const FROM_A_NEWER_RELEASE = "value-from-a-newer-release";
const GARDEN = "garden-a";
const USER = "user-a";
const UPDATED = "2026-12-28T01:00:00.000Z";
const render = (component, props) => renderToStaticMarkup(createElement(MemoryRouter, null, createElement(component, props)));
const run = (runId, overrides = {}) => ({
  runId, organizationId: GARDEN, userId: USER, featureId: "mail", status: "succeeded", settlementStatus: "settled", resultReference: null, summary: null,
  updatedAt: UPDATED, resultAvailable: true, title: `返信 ${runId}`, pinned: false, archived: false, ...overrides,
});
const pageOf = (items, skipped, nextCursor = null) => ({ organizationId: GARDEN, userId: USER, items, skippedIds: Array.from({ length: skipped }, (_, index) => `skipped-${index}`), nextCursor });
const noop = () => undefined;
const filters = {
  server: { feature: null, from: null, to: null, archived: false }, state: "all", active: false,
  setFeature: noop, setFrom: noop, setTo: noop, setArchived: noop, setState: noop, clear: noop,
};
const historyHtml = (page, server = filters.server, state = filters.state) => render(FilteredHistory, { page, filters: { ...filters, server, state }, loadingMore: false, onLoadMore: noop, onChangeEntry: async () => ({ kind: "invalid" }) });
const sharedHtml = (items, skipped) => render(SharedArtifactList, { items, skipped, nextCursor: null, loadingMore: false, loadMoreError: null, onLoadMore: noop });
const share = (id, overrides = {}) => ({
  id, organization_id: GARDEN, feature_id: "mail", visibility: "organization", status: "active", content: JSON.stringify({ subject: `お知らせ ${id}`, body: "本文" }),
  file_ids: [], author_display: { kind: "active", name: "山田" }, viewer_is_author: false, created_at: UPDATED, retention_expires_at: "2027-12-28T01:00:00.000Z", ...overrides,
});

test("履歴は、表示できない結果があればその件数を伝え、残りの結果を出す", () => {
  const html = historyHtml(pageOf([run("run-1")], 2));
  assert.match(html, /返信 run-1/u);
  assert.match(html, /この画面では表示できない結果が2件あります。ページを読み込み直すと、表示できることがあります。/u);
  assert.doesNotMatch(historyHtml(pageOf([run("run-1")], 0)), /表示できない結果/u);
});

test("履歴の全部が表示できないときも、絞り込みやアーカイブでも、結果がないとは言わない", () => {
  const servers = { 通常: filters.server, 絞り込み: { ...filters.server, feature: "mail" }, アーカイブ: { ...filters.server, archived: true } };
  for (const [name, server] of Object.entries(servers)) {
    for (const nextCursor of [null, "cursor-1"]) {
      const html = historyHtml(pageOf([], 1, nextCursor), server);
      assert.match(html, /この画面では表示できない結果が1件あります/u, name);
      assert.doesNotMatch(html, /結果はありません|結果がありません|別の一覧へ移しました|新しい順に表示しています/u, name);
    }
  }
  assert.match(historyHtml(pageOf([], 0), servers["絞り込み"]), /条件に合うAI結果がありません/u);
  assert.match(historyHtml(pageOf([], 0), servers["アーカイブ"]), /アーカイブした結果はありません/u);
  const home = render(HomeRecentRuns, { organizationId: "garden-1", history: { kind: "ready", page: pageOf([], 1) }, onRetry: noop });
  assert.match(home, /この画面では表示できない結果が1件あります/u);
  assert.doesNotMatch(home, /まだAI結果がありません/u);
  const some = render(HomeRecentRuns, { organizationId: "garden-1", history: { kind: "ready", page: pageOf([run("run-1")], 2) }, onRetry: noop });
  assert.match(some, /返信 run-1.*この画面では表示できない結果が2件あります/u);
});

test("処理状態で絞り込んだとき、表示できない結果があれば、読み込んだ全部の中にないとは言わない", () => {
  const html = historyHtml(pageOf([run("run-1")], 1), filters.server, "failed");
  assert.match(html, /この画面で表示できる結果の中に該当する処理状態の結果がありません/u);
  assert.match(html, /この画面で表示できる 1 件の中から絞り込み、0 件が該当します/u);
  assert.match(html, /この画面では表示できない結果が1件あります/u);
  assert.match(historyHtml(pageOf([run("run-1")], 0), filters.server, "failed"), /読み込み済みの履歴に該当する処理状態の結果がありません/u);
  assert.match(historyHtml(pageOf([run("run-1")], 0), filters.server, "failed"), /処理状態は読み込み済み 1 件の中から絞り込み、0 件が該当します/u);
});

test("今週の件数は、表示できない結果があれば言い切らない", () => {
  const now = Date.parse("2026-12-29T03:00:00.000Z");
  assert.deepEqual(homeWeek(pageOf([run("run-1")], 0), now).total, { kind: "exact", count: 1 });
  const week = homeWeek(pageOf([run("run-1")], 1), now);
  assert.deepEqual(week.total, { kind: "atLeast", count: 1 });
  assert.deepEqual(week.today, { kind: "unknown" });
});

test("園の共有は、表示できない共有があればその件数を伝え、全部が表示できなくても「ない」とは言わない", () => {
  const html = sharedHtml([share("share-1")], 1);
  assert.match(html, /お知らせ share-1/u);
  assert.match(html, /この画面では表示できない共有が1件あります/u);
  const nothingShown = sharedHtml([], 3);
  assert.match(nothingShown, /この画面では表示できない共有が3件あります/u);
  assert.doesNotMatch(nothingShown, /まだ共有はありません|<ul/u);
  assert.match(sharedHtml([], 0), /まだ共有はありません/u);
});

test("知らない値の行でも、ほかの園・ほかの人の行や ID のない行が混ざれば、読めなかったことにする", () => {
  const unknownRun = run("run-2", { status: FROM_A_NEWER_RELEASE });
  const history = (row) => parseAiRunHistoryResponse({ organizationId: GARDEN, userId: USER, items: [run("run-1"), row], nextCursor: null }, GARDEN, USER);
  assert.deepEqual(history(unknownRun)?.skippedIds, ["run-2"]);
  for (const broken of [{ organizationId: "garden-b" }, { userId: "user-b" }, { runId: undefined }, { runId: "" }]) {
    assert.equal(history({ ...unknownRun, ...broken }), null, JSON.stringify(broken));
  }
  const unknownShare = share("share-2", { visibility: FROM_A_NEWER_RELEASE });
  const shared = (row) => parseSharedArtifactPage({ items: [share("share-1"), row], next_cursor: null }, GARDEN);
  assert.deepEqual(shared(unknownShare)?.skippedIds, ["share-2"]);
  const longId = `s${"0".repeat(199)}`;
  assert.deepEqual(shared({ ...unknownShare, id: longId })?.skippedIds, [longId], "知っている値の共有と同じ長さの ID を受ける");
  for (const broken of [{ organization_id: "garden-b" }, { id: undefined }, { id: "" }]) {
    assert.equal(shared({ ...unknownShare, ...broken }), null, JSON.stringify(broken));
  }
});

test("利用状況の記録の状態が知らない値なら、使われていないとは言わず、明細があれば出す", () => {
  const usage = {
    user_id: USER, organization_id: GARDEN, period: "2026-12", as_of: UPDATED, data_state: "not_recorded", estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null,
    balances: [], cost_lines: { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: null },
  };
  const html = (sent) => {
    const shown = decodeOrganizationUsage(sent);
    assert.ok(shown, "試験の入力は利用状況の契約を満たすこと");
    return render(UsageRecord, { usage: shown, userId: USER, memberNames: new Map(), canChangeCostLines: false, onRefresh: noop, refresh: "idle", onSessionRecheck: noop });
  };
  assert.match(html(usage), /今月まだ AI App が使われていません/u);
  const unknown = html({ ...usage, data_state: FROM_A_NEWER_RELEASE });
  assert.match(unknown, /この画面では、今月の記録を表示できません<.*ページを読み込み直すと、表示できることがあります。/u);
  assert.doesNotMatch(unknown, /使われていません|AI App を選ぶ|記録なし/u);
  assert.match(unknown, /今月の利用額（見積もり・処理中を含む）<\/dt><dd>表示できません</u);
  const balances = [{ user_id: USER, feature_id: "mail", unit: "credit", limit_amount: 100, held_amount: 2, consumed_amount: 10, remaining_amount: 88 }];
  const withBalances = html({ ...usage, data_state: FROM_A_NEWER_RELEASE, balances });
  assert.match(withBalances, /使用済み/u);
  assert.match(withBalances, /この画面では、今月の記録の一部を表示できないことがあります。/u);
  assert.doesNotMatch(withBalances, /今月の記録を表示できません|記録なし/u);
  const costOnly = html({ ...usage, data_state: FROM_A_NEWER_RELEASE, estimated_cost_jpy_micros: 1_000_000, unsettled_reservation_jpy_micros: 0, balances: [{ ...balances[0], unit: "provider_cost_jpy_micros", limit_amount: 50_000_000, held_amount: 0, consumed_amount: 1_000_000, remaining_amount: 49_000_000 }] });
  assert.match(costOnly, /この画面で表示できるクレジットの記録はありません。/u);
});

async function mountHook(useHook, props) {
  const container = window.document.createElement("div");
  let latest;
  const report = (next) => { latest = next; };
  function Probe({ report: publish }) {
    publish(useHook(props));
    return null;
  }
  const root = createRoot(container);
  await act(async () => { root.render(createElement(Probe, { report })); });
  return { latest: () => latest, unmount: () => act(async () => { root.unmount(); }) };
}

test("履歴の続きを読むと、表示できない件数を、同じ結果を二度数えずに足す", async () => {
  const request = async (path) => Response.json(new URL(path, "http://minori.invalid").searchParams.has("cursor")
    ? { organizationId: GARDEN, userId: USER, items: [run("run-2", { status: FROM_A_NEWER_RELEASE }), run("run-3"), run("run-4", { settlementStatus: FROM_A_NEWER_RELEASE })], nextCursor: null }
    : { organizationId: GARDEN, userId: USER, items: [run("run-1"), run("run-2", { status: FROM_A_NEWER_RELEASE })], nextCursor: "cursor-1" });
  const hook = await mountHook(useAiRunHistory, { enabled: true, organizationId: GARDEN, userId: USER, filter: filters.server, request });
  await waitUntil(() => hook.latest().state.kind === "ready");
  assert.equal(hook.latest().state.page.skippedIds.length, 1);
  await act(async () => { hook.latest().loadMore(); });
  await waitUntil(() => hook.latest().state.page.nextCursor === null);
  assert.deepEqual([hook.latest().state.page.items.map(({ runId }) => runId), hook.latest().state.page.skippedIds], [["run-1", "run-3"], ["run-2", "run-4"]]);
  await hook.unmount();
});

test("共有の続きを読むと、表示できない件数を、同じ共有を二度数えずに足す", async (context) => {
  const original = globalThis.fetch;
  context.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async (input) => {
    const { pathname, searchParams } = new URL(String(input), "http://minori.invalid");
    if (pathname === "/api/auth/get-session") return Response.json({ status: "authenticated", user: { id: USER, name: "職員", email: "staff@example.test" } });
    if (pathname === "/api/v1/organizations") {
      return Response.json({ userId: USER, organizations: [{ id: GARDEN, name: "ひかり園", slug: "hikari", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }] });
    }
    return Response.json(searchParams.has("cursor")
      ? { items: [share("share-2", { feature_id: FROM_A_NEWER_RELEASE }), share("share-3"), share("share-4", { visibility: FROM_A_NEWER_RELEASE })], next_cursor: null }
      : { items: [share("share-1"), share("share-2", { feature_id: FROM_A_NEWER_RELEASE })], next_cursor: "cursor-1" });
  };
  const hook = await mountHook(useSharedArtifactList, { enabled: true, organizationId: GARDEN, userId: USER });
  await waitUntil(() => hook.latest().state.kind === "ready");
  assert.equal(hook.latest().state.page.skippedIds.length, 1);
  await act(async () => { hook.latest().loadMore(); });
  await waitUntil(() => hook.latest().state.page.nextCursor === null);
  assert.deepEqual([hook.latest().state.page.items.map(({ id }) => id), hook.latest().state.page.skippedIds], [["share-1", "share-3"], ["share-2", "share-4"]]);
  await hook.unmount();
});
