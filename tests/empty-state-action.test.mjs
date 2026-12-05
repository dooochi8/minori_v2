import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { HistoryList } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { SharedArtifactList } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const homeActions = (html) => [...html.matchAll(/<a[^>]*href="\/"[^>]*>ホームで AI App を選ぶ<\/a>/gu)];

const emptyList = { items: [], nextCursor: null, loadingMore: false, onLoadMore: () => undefined };

test("AI結果が0件のとき、ホームで AI App を選ぶ主操作を1つ出す", () => {
  const html = render(createElement(HistoryList, emptyList));
  assert.match(html, /まだAI結果がありません/u);
  assert.equal(homeActions(html).length, 1);
  assert.match(homeActions(html)[0][0], /class="primary-link ai-results-message__action"/u);
});

test("園の共有が0件のとき、ホームで AI App を選ぶ主操作を1つ出す", () => {
  const html = render(createElement(SharedArtifactList, { ...emptyList, loadMoreError: null }));
  assert.match(html, /まだ共有はありません/u);
  assert.equal(homeActions(html).length, 1);
});

test("AI結果が1件以上あるときは、空の状態の主操作を出さない", () => {
  const item = {
    runId: "run-1",
    organizationId: "org-1",
    featureId: "mail",
    status: "succeeded",
    settlementStatus: "settled",
    updatedAt: "2026-12-05T13:00:00.000Z",
  };
  const html = render(createElement(HistoryList, { ...emptyList, items: [item] }));
  assert.equal(homeActions(html).length, 0);
  assert.doesNotMatch(html, /まだAI結果がありません/u);
});
