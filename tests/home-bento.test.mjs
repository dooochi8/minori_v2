import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const recent = await import("../apps/client/dist/types/app/home-recent-runs/components.js");
const { homeHistoryView } = await import("../apps/client/dist/types/app/home-history.js");
const { runStateChip, runStateLabel } = await import("../apps/client/dist/types/app/ai-results/labels.js");
const { HOME_AI_NOTICE_TONE, homeAppAction } = await import("../apps/client/dist/types/app/home-ai-status.js");
const { HomeFavoritesStatus } = await import("../apps/client/dist/types/app/home-favorites/components.js");
const { HomeNotice } = await import("../apps/client/dist/types/app/home-notice/components.js");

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

const ready = (items) => ({ kind: "ready", loadingMore: false, page: { organizationId: ORG, userId: USER, items, skippedIds: [], nextCursor: null } });
const at = (minute) => `2026-12-19T01:${String(minute).padStart(2, "0")}:00.000Z`;

test("最近のAI結果は新しい順に3件だけを出し、ピン留めした古い結果を先頭にしない", () => {
  const view = (state) => recent.homeRecentRunsView(homeHistoryView(state));
  assert.deepEqual(view({ kind: "loading" }), { kind: "loading" });
  assert.deepEqual(view(ready([])), { kind: "empty" });
  const items = [
    item(1, { updatedAt: at(1), pinned: true }),
    item(2, { updatedAt: at(5) }),
    item(3, { updatedAt: at(3) }),
    item(4, { updatedAt: at(9) }),
    item(5, { updatedAt: at(5) }),
  ];
  const shown = view(ready(items));
  assert.equal(shown.kind, "ready");
  assert.deepEqual(shown.items.map((entry) => entry.runId), ["run-4", "run-5", "run-2"]);
  assert.deepEqual(items.map((entry) => entry.runId), ["run-1", "run-2", "run-3", "run-4", "run-5"], "元の配列を並べ替えない");
  assert.equal(recent.HOME_RECENT_RUNS_LIMIT, 3);
});

test("最近のAI結果の失敗は一覧と同じ題名を出し、もう一度取得できる失敗だけに再取得を出す", () => {
  const view = (reason) => recent.homeRecentRunsView(homeHistoryView({ kind: "error", reason }));
  assert.deepEqual(view("unavailable"), { kind: "error", title: "AI結果に接続できません", retry: true });
  assert.deepEqual(view("invalid"), { kind: "error", title: "AI結果を取得できません", retry: true });
  assert.deepEqual(view("not_found"), { kind: "error", title: "AI結果を取得できません", retry: true });
  assert.deepEqual(view("forbidden"), { kind: "error", title: "この園のAI結果を表示できません", retry: false });
  assert.deepEqual(view("identity_unavailable"), { kind: "error", title: "AI結果を取得できません", retry: false });
  assert.deepEqual(view("unauthorized"), { kind: "loading" }, "ログイン切れはログイン画面へ移るので失敗を出さない");
  assert.deepEqual(view("identity_mismatch"), { kind: "loading" }, "園の切り替え中は読み込み中のまま");
  assert.deepEqual(view("consent_required"), { kind: "error", title: "利用規約とプライバシーポリシーへの同意が必要です", retry: true }, "同意の画面へ移らなかったときに読み込み中のまま止まらない");
});

test("結果の札は一覧・詳細と同じ文言で、完了・進行中・失敗・取り消しを色で分ける", () => {
  const cases = [
    [{ status: "succeeded", settlementStatus: "settled" }, "完了", "ok"],
    [{ status: "succeeded", settlementStatus: "not_started" }, "精算待ち", "warn"],
    [{ status: "running", settlementStatus: "reconciliation_pending" }, "精算確認待ち", "warn"],
    [{ status: "queued", settlementStatus: "not_started" }, "受付済み", "warn"],
    [{ status: "running", settlementStatus: "not_started" }, "準備中", "warn"],
    [{ status: "streaming", settlementStatus: "not_started" }, "生成中", "warn"],
    [{ status: "failed", settlementStatus: "not_started" }, "失敗", "error"],
    [{ status: "cancelled", settlementStatus: "not_started" }, "キャンセル", "muted"],
  ];
  for (const [run, label, tone] of cases) {
    assert.deepEqual(runStateChip(run), { label, tone }, JSON.stringify(run));
    assert.equal(runStateLabel(run), label, JSON.stringify(run));
  }
});

test("ホームのAppカードは、入口のないAppを準備中、止めたAppを一時停止中として押せなくする", () => {
  const open = { id: "mail", name: "メール返信", href: "/ai/mail" };
  const soon = { id: "geki", name: "劇の台本", href: null };
  for (const readiness of ["generatable", "input_only", "input_open", "garden_required"]) {
    assert.deepEqual(homeAppAction(open, readiness), { kind: "open", href: "/ai/mail" }, readiness);
  }
  assert.deepEqual(homeAppAction(open, "suspended"), { kind: "closed", label: "一時停止中" });
  assert.deepEqual(homeAppAction(soon, "coming_soon"), { kind: "closed", label: "準備中" });
  assert.deepEqual(homeAppAction(soon, "suspended"), { kind: "closed", label: "準備中" }, "入口がなければ停止中でも準備中");
});

test("AIの案内は、園の確認・生成待ち・規約の同意待ちを注意、状態の取得失敗をエラーの面で出す", () => {
  assert.deepEqual(HOME_AI_NOTICE_TONE, { garden_required: "warn", generation_pending: "warn", garden_attention: "warn", status_failed: "error", consent_required: "warn" });
});

test("最近のAI結果の区画は、読み込み中・失敗・空・一覧をそれぞれ読み上げられる形で出す", () => {
  const panel = (view, onRetry = () => {}) => render(createElement(recent.HomeRecentRunsPanel, { organizationId: "garden-1", view, onRetry }));
  const views = [
    { kind: "loading" },
    { kind: "error", title: "AI結果に接続できません", retry: true },
    { kind: "empty" },
    { kind: "ready", items: [item(1)], skipped: 0 },
  ];
  for (const view of views) {
    const html = panel(view);
    assert.match(html, /<section[^>]*aria-labelledby="home-recent-title"[^>]*>/u, view.kind);
    assert.match(html, /<h2 id="home-recent-title">最近のAI結果<\/h2>/u, view.kind);
    assert.match(html, /<a[^>]*aria-label="AI結果をすべて見る"[^>]*href="\/runs\?organizationId=garden-1"[^>]*>すべて見る<\/a>/u, view.kind);
    assert.match(html, /<p class="sr-only" role="status">/u, "読み上げ用の status は常に置いておく");
  }
  const loading = panel({ kind: "loading" });
  assert.match(loading, /role="status">履歴を読み込んでいます…<\/p>/u);
  assert.match(loading, /<ul[^>]*aria-hidden="true"/u);
  assert.equal(loading.match(/class="skeleton"/gu)?.length, 3);
  assert.match(panel({ kind: "empty" }), /role="status"><\/p>/u);
  const failed = panel({ kind: "error", title: "AI結果に接続できません", retry: true });
  assert.match(failed, /role="alert"><p>AI結果に接続できません<\/p><button[^>]*type="button"[^>]*>もう一度取得する<\/button>/u);
  const forbidden = panel({ kind: "error", title: "この園のAI結果を表示できません", retry: false });
  assert.match(forbidden, /role="alert"><p>この園のAI結果を表示できません<\/p><\/div>/u);
  assert.doesNotMatch(forbidden, /もう一度取得する/u);
  assert.match(panel({ kind: "empty" }), /まだAI結果がありません/u);
  const list = panel({ kind: "ready", items: [item(1), item(2, { featureId: "seisaku", title: null, status: "failed", settlementStatus: "not_started" })], skipped: 0 });
  assert.match(list, /href="\/runs\/run-1\?organizationId=org-1"/u);
  assert.match(list, /<strong>返信 1<\/strong><span[^>]*><span>メール返信<\/span><time/u);
  assert.match(list, /<strong>製作レシピ<\/strong><span[^>]*><time/u, "題名がないときはApp名を題名にし、2度書かない");
  assert.match(list, /data-tone="error">失敗<\/span>/u);
});

test("お気に入りの読み込み失敗は注意、保存の失敗はエラーの面で知らせ、何もないときは属性を付けない", () => {
  const status = (state) => renderToStaticMarkup(createElement(HomeFavoritesStatus, { state }));
  assert.match(status({ kind: "failed" }), /data-tone="warn">お気に入りを読み込めませんでした。/u);
  assert.match(status({ kind: "ready", favorites: [], saving: false, saveFailed: true }), /data-tone="error">お気に入りを保存できませんでした。/u);
  assert.equal(status({ kind: "ready", favorites: [], saving: false, saveFailed: false }), '<p class="home-favorites__status" role="status"></p>');
  assert.equal(status({ kind: "loading" }), '<p class="home-favorites__status" role="status"></p>');
});

test("ホームの告知は role=status の箱を常に置いて中身だけを入れ、飾りの漢字の印を出さない", () => {
  const notice = (kind, links = []) => render(createElement(HomeNotice, { notice: { kind, title: "題", body: "本文", links }, retrying: false, onRetry: () => {} }));
  assert.equal(render(createElement(HomeNotice, { notice: null, retrying: false, onRetry: () => {} })), '<div class="home-notice" role="status"></div>');
  const failed = notice("status_failed");
  assert.match(failed, /^<div class="home-notice" role="status"><div class="home-notice__body" data-tone="error"><strong id="home-ai-notice-title" tabindex="-1">題</u);
  assert.match(failed, /<button[^>]*>もう一度確認する<\/button>/u);
  const attention = notice("garden_attention", [{ label: "設定を開く", path: "/settings" }]);
  assert.match(attention, /href="\/settings"[^>]*>設定を開く</u);
  for (const html of [failed, attention]) assert.doesNotMatch(html, /<button[^>]*>確認しています|aria-hidden/u);
});
