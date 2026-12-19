import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const recent = await import("../apps/client/dist/types/app/home-recent-runs.js");
const { runStateLabel } = await import("../apps/client/dist/types/app/ai-results/labels.js");
const { HomeFavoritesStatus } = await import("../apps/client/dist/types/app/home-favorites/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));

const ORG = "org-1";
const USER = "user-1";

function item(index, overrides = {}) {
  return {
    runId: `run-${index}`, organizationId: ORG, featureId: "mail", title: `返信 ${index}`, status: "succeeded",
    settlementStatus: "settled", resultReference: null, summary: null, updatedAt: "2026-12-19T01:00:00.000Z", pinned: false,
    ...overrides,
  };
}

const ready = (items, page = {}) => ({ kind: "ready", loadingMore: false, page: { organizationId: ORG, userId: USER, items, nextCursor: null, ...page } });

test("最近のAI結果は先頭の3件だけを出し、空・失敗・別の園の古い応答を見分ける", () => {
  const view = (state) => recent.homeRecentRunsView(state, ORG, USER);
  assert.deepEqual(view({ kind: "loading" }), { kind: "loading" });
  assert.deepEqual(view({ kind: "error", reason: "unavailable" }), { kind: "error" });
  assert.deepEqual(view(ready([])), { kind: "empty" });
  assert.deepEqual(view(ready([item(1)], { organizationId: "org-old" })), { kind: "loading" });
  assert.deepEqual(view(ready([item(1)], { userId: "user-old" })), { kind: "loading" });
  const five = [1, 2, 3, 4, 5].map((index) => item(index));
  const shown = view(ready(five));
  assert.equal(shown.kind, "ready");
  assert.deepEqual(shown.items.map((entry) => entry.runId), ["run-1", "run-2", "run-3"]);
  assert.equal(recent.HOME_RECENT_RUNS_LIMIT, 3);
});

test("結果の札は一覧・詳細と同じ文言で、完了・進行中・失敗・取り消しを色で分ける", () => {
  const cases = [
    [{ status: "succeeded", settlementStatus: "settled" }, "完了", "ok"],
    [{ status: "succeeded", settlementStatus: "not_started" }, "精算待ち", "warn"],
    [{ status: "running", settlementStatus: "reconciliation_pending" }, "精算確認待ち", "warn"],
    [{ status: "queued", settlementStatus: "not_started" }, "受付済み", "warn"],
    [{ status: "streaming", settlementStatus: "not_started" }, "生成中", "warn"],
    [{ status: "failed", settlementStatus: "not_started" }, "失敗", "error"],
    [{ status: "cancelled", settlementStatus: "not_started" }, "キャンセル", "muted"],
  ];
  for (const [run, label, tone] of cases) {
    assert.equal(runStateLabel(run), label, JSON.stringify(run));
    assert.equal(recent.recentRunTone(run), tone, JSON.stringify(run));
  }
});

test("最近のAI結果の区画は、読み込み中・失敗・空・一覧をそれぞれ読み上げられる形で出す", () => {
  const panel = (view, onRetry = () => {}) => render(createElement(recent.HomeRecentRunsPanel, { view, onRetry }));
  for (const view of [{ kind: "loading" }, { kind: "error" }, { kind: "empty" }, { kind: "ready", items: [item(1)] }]) {
    const html = panel(view);
    assert.match(html, /<section class="card home-recent" aria-labelledby="home-recent-title"><div class="home-recent__heading"><h2 id="home-recent-title">最近のAI結果<\/h2>/u);
    assert.match(html, /<a class="home-recent__all" aria-label="AI結果をすべて見る" href="\/runs"[^>]*>すべて見る<\/a>/u);
  }
  const loading = panel({ kind: "loading" });
  assert.match(loading, /<p class="sr-only" role="status">履歴を読み込んでいます…<\/p>/u);
  assert.match(loading, /<ul class="home-recent__list" aria-hidden="true">/u);
  assert.equal(loading.match(/class="skeleton"/gu)?.length, 3);
  const failed = panel({ kind: "error" });
  assert.match(failed, /role="alert"><p>AI結果を取得できません<\/p><button class="secondary-button" type="button">もう一度取得する<\/button>/u);
  assert.match(panel({ kind: "empty" }), /まだAI結果がありません/u);
  const list = panel({ kind: "ready", items: [item(1), item(2, { featureId: "seisaku", title: null, status: "failed", settlementStatus: "not_started" })] });
  assert.match(list, /<ul class="home-recent__list" aria-label="最近のAI結果">/u);
  assert.match(list, /href="\/runs\/run-1\?organizationId=org-1"/u);
  assert.match(list, /<strong>返信 1<\/strong><span class="home-recent__meta"><span>メール返信<\/span><time/u);
  assert.match(list, /<strong>製作レシピ<\/strong><span class="home-recent__meta"><time/u, "題名がないときはApp名を題名にし、2度書かない");
  assert.match(list, /<span class="chip" data-tone="error">失敗<\/span>/u);
});

test("お気に入りの読み込み失敗は注意、保存の失敗はエラーの面で知らせ、何もないときは属性を付けない", () => {
  const status = (state) => renderToStaticMarkup(createElement(HomeFavoritesStatus, { state }));
  assert.match(status({ kind: "failed" }), /data-tone="warn">お気に入りを読み込めませんでした。/u);
  assert.match(status({ kind: "ready", favorites: [], saving: false, saveFailed: true }), /data-tone="error">お気に入りを保存できませんでした。/u);
  assert.equal(status({ kind: "ready", favorites: [], saving: false, saveFailed: false }), '<p class="home-favorites__status" role="status"></p>');
  assert.equal(status({ kind: "loading" }), '<p class="home-favorites__status" role="status"></p>');
});
