import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { HistoryList } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { FilteredHistory } = await import("../apps/client/dist/types/app/ai-results/history-filters.js");
const { SharedArtifactList } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const homeActions = (html) => [...html.matchAll(/<a\b[^>]*>ホームでAI Appを選ぶ<\/a>/gu)].map(([anchor]) => anchor);

const emptyList = { items: [], skipped: 0, nextCursor: null, loadingMore: false, onLoadMore: () => undefined };
const historyItem = {
  runId: "run-1",
  organizationId: "org-1",
  featureId: "mail",
  status: "succeeded",
  settlementStatus: "settled",
  updatedAt: "2026-12-05T13:00:00.000Z",
};
const share = {
  id: "share-1",
  organization_id: "org-1",
  feature_id: "mail",
  visibility: "organization",
  status: "active",
  file_ids: [],
  retention_expires_at: "2027-01-05T13:00:00.000Z",
  author_display: { kind: "active", name: "検証 保育士" },
  viewer_is_author: false,
  created_at: "2026-12-05T13:00:00.000Z",
  content: JSON.stringify({ subject: "園庭開放の中止について", body: "本文" }),
};
const filtersOf = (server) => ({
  server,
  state: "all",
  active: true,
  setFeature: () => undefined,
  setFrom: () => undefined,
  setTo: () => undefined,
  setState: () => undefined,
  clear: () => undefined,
});

test("AI結果が0件のとき、ホームの AI App 一覧へ進むリンクを1つ出す", () => {
  const html = render(createElement(HistoryList, emptyList));
  assert.match(html, /まだAI結果がありません/u);
  assert.deepEqual(homeActions(html).map((anchor) => /href="([^"]+)"/u.exec(anchor)?.[1]), ["/#apps-title"]);
});

test("園の共有が0件のとき、同じリンクを1つ出し、共有できる AI App を名指しする", () => {
  const html = render(createElement(SharedArtifactList, { ...emptyList, loadMoreError: null }));
  assert.match(html, /まだ共有はありません/u);
  assert.match(html, /メール返信・製作レシピ・指導要録の下書きエディタ/u);
  assert.deepEqual(homeActions(html).map((anchor) => /href="([^"]+)"/u.exec(anchor)?.[1]), ["/#apps-title"]);
});

test("リンクは読み上げ領域（status）の外に置く", () => {
  const html = render(createElement(HistoryList, emptyList));
  assert.match(html, /<section class="state-panel ai-results-message" data-tone="empty"><span class="ai-results-message__icon" aria-hidden="true"><span\b[^>]*><svg\b[^>]*>(?:(?!<\/svg>).)*<\/svg><\/span><\/span><div role="status"><h2>まだAI結果がありません<\/h2><div class="ai-results-message__body">[^<]*<\/div><\/div><a\b[^>]*>ホームでAI Appを選ぶ<\/a><\/section>/u);
});

test("1件以上あるときは、空の状態のリンクを出さない", () => {
  assert.equal(homeActions(render(createElement(HistoryList, { ...emptyList, items: [historyItem] }))).length, 0);
  assert.equal(homeActions(render(createElement(SharedArtifactList, { ...emptyList, items: [share], loadMoreError: null }))).length, 0);
});

test("AI App や期間で絞り込んだ0件には、ホームへのリンクを出さない", () => {
  const page = { organizationId: "org-1", userId: "user-1", items: [], skippedIds: [], nextCursor: null };
  for (const server of [{ feature: "seisaku", from: null, to: null }, { feature: null, from: "2026-12-06", to: null }]) {
    const html = render(createElement(FilteredHistory, { page, filters: filtersOf(server), loadingMore: false, onLoadMore: () => undefined }));
    assert.match(html, /条件に合うAI結果がありません/u);
    assert.equal(homeActions(html).length, 0);
  }
});
