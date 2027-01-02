import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");
const { AiResultMessage, HistoryList, RunStatusChip, runStatusTone } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { FilteredHistory } = await import("../apps/client/dist/types/app/ai-results/history-filters.js");
const { SharedArtifactDetail } = await import("../apps/client/dist/types/app/shared-artifacts/components.js");

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const NO_FILTER = { feature: null, from: null, to: null, archived: false };

function item(runId, overrides = {}) {
  return {
    runId, organizationId: "garden-a", userId: "user-a", featureId: "mail",
    status: "succeeded", settlementStatus: "settled", resultReference: `result-${runId}`,
    summary: null, updatedAt: "2026-10-02T01:00:00.000Z", title: null, resultAvailable: true, pinned: false, archived: false,
    ...overrides,
  };
}

function filters(overrides = {}) {
  const noop = () => undefined;
  return { server: NO_FILTER, state: "all", active: false, setFeature: noop, setFrom: noop, setTo: noop, setArchived: noop, setState: noop, clear: noop, ...overrides };
}

test("状態のチップは文言を変えず、処理中だけを動く印（busy）にし、精算待ちと完了・失敗・キャンセルを色で分ける", () => {
  const cases = [
    [{ status: "queued", settlementStatus: "not_started" }, "busy", "受付済み"],
    [{ status: "running", settlementStatus: "not_started" }, "busy", "準備中"],
    [{ status: "streaming", settlementStatus: "not_started" }, "busy", "生成中"],
    [{ status: "succeeded", settlementStatus: "settled" }, "ok", "完了"],
    [{ status: "succeeded", settlementStatus: "not_started" }, "warn", "精算待ち"],
    [{ status: "succeeded", settlementStatus: "reconciliation_pending" }, "warn", "精算確認待ち"],
    [{ status: "running", settlementStatus: "reconciliation_pending" }, "warn", "精算確認待ち"],
    [{ status: "failed", settlementStatus: "not_started" }, "error", "失敗"],
    [{ status: "cancelled", settlementStatus: "not_started" }, "muted", "キャンセル"],
  ];
  for (const [run, tone, label] of cases) {
    assert.equal(runStatusTone(run), tone, JSON.stringify(run));
    assert.equal(renderToStaticMarkup(createElement(RunStatusChip, { run })), `<span class="chip ai-results-status" data-tone="${tone}">${label}</span>`);
  }
});

test("状態の表示は空・失敗・完了に飾りのアイコンを付け、読み込み中は読み上げない骨組みを出し、失敗だけを alert で読む", () => {
  const empty = render(createElement(AiResultMessage, { title: "まだ共有はありません", tone: "empty" }));
  assert.match(empty, /data-tone="empty"><span class="ai-results-message__icon" aria-hidden="true"><span[^>]*class="jelly-icon jelly-icon--ink"/u);
  assert.match(empty, /<div role="status"><h2>まだ共有はありません<\/h2><\/div>/u);

  const failed = render(createElement(AiResultMessage, { title: "AI結果に接続できません", tone: "error" }, "接続を確認してください。"));
  assert.match(failed, /data-icon="alert"/u);
  assert.match(failed, /<div role="alert"><h2>AI結果に接続できません<\/h2>/u);

  const revoked = render(createElement(AiResultMessage, { title: "共有を解除しました", tone: "success" }));
  assert.match(revoked, /data-icon="check"/u);
  assert.match(revoked, /<div role="status">/u);

  const loading = render(createElement(AiResultMessage, { title: "履歴を読み込んでいます…", tone: "loading" }));
  assert.doesNotMatch(loading, /data-icon=/u);
  assert.match(loading, /<div role="status"><h2>履歴を読み込んでいます…<\/h2><\/div><span class="ai-results-message__skeleton" aria-hidden="true">/u);
  assert.equal(loading.match(/ai-results-message__skeleton-row/gu)?.length, 3);

  const neutral = render(createElement(AiResultMessage, { title: "この実行はキャンセルされました" }));
  assert.doesNotMatch(neutral, /data-icon=|skeleton/u);
});

test("絞り込みを変える前の一覧は入りの印だけを持ち、変えた後（swapped）の一覧には入れ替わりの印が付く", () => {
  const page = { organizationId: "garden-a", userId: "user-a", items: [item("run-1")], skippedIds: [], nextCursor: null };
  const props = { page, loadingMore: false, onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }) };
  assert.match(render(createElement(FilteredHistory, { ...props, filters: filters() })), /<ul class="ai-results-history" aria-label="AI実行履歴">/u);
  assert.match(render(createElement(FilteredHistory, { ...props, filters: filters({ server: { ...NO_FILTER, feature: "mail" }, active: true }), swapped: true })), /<ul class="ai-results-history ai-results-history--swapped" aria-label="AI実行履歴">/u);
});

function mountHistory(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const rows = () => findAll(container, (node) => node.tagName === "LI").map((node) => ({ text: node.textContent, moving: Object.keys(node.style).some((property) => property === "transform" || property === "opacity") }));
  return {
    async show(next) { await act(async () => { root.render(createElement(MemoryRouter, null, createElement(FilteredHistory, { ...props, ...next }))); }); },
    rows,
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test("読み込み済みの行は処理状態を広げて再び見えても現れる動きをせず、さらに読み込むで増えた行だけが現れる", async () => {
  const loaded = [item("run-1", { title: "一つ目" }), item("run-2", { title: "失敗した実行", status: "failed", settlementStatus: "not_started", resultAvailable: false }), item("run-3", { title: "三つ目" })];
  const base = { loadingMore: false, onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }) };
  const view = mountHistory(base);
  await view.show({ page: { organizationId: "garden-a", userId: "user-a", items: loaded, skippedIds: [], nextCursor: "next" }, filters: filters({ state: "failed", active: true }) });
  assert.deepEqual(view.rows().map((row) => row.moving), [false]);
  await view.show({ page: { organizationId: "garden-a", userId: "user-a", items: loaded, skippedIds: [], nextCursor: "next" }, filters: filters() });
  assert.equal(view.rows().length, 3);
  assert.deepEqual(view.rows().map((row) => row.moving), [false, false, false], "読み込み済みの行は動かない");
  await view.show({ page: { organizationId: "garden-a", userId: "user-a", items: [...loaded, item("run-4", { title: "追加の実行" })], skippedIds: [], nextCursor: null }, filters: filters() });
  assert.deepEqual(view.rows().map((row) => row.moving), [false, false, false, true], "さらに読み込むで増えた行だけが現れる");
  await view.unmount();
});

test("最初に描いた履歴の行は動きの初期値を持たず、静的な li のまま出る", () => {
  const html = render(createElement(HistoryList, { items: [item("run-1"), item("run-2")], nextCursor: null, loadingMore: false, onLoadMore: () => undefined }));
  assert.equal(html.match(/<li class="ai-results-history__item"[^>]*>/gu)?.length, 2);
  assert.doesNotMatch(html, /style=/u);
});

test("共有の公開範囲と自分の共有は共通のチップで出し、文言は変えない", () => {
  const share = {
    id: "share-1", organization_id: "garden-a", feature_id: "mail", visibility: "organization", status: "active",
    content: JSON.stringify({ subject: "園庭開放の中止について", body: "本日は中止です。" }), file_ids: [], author_display: { kind: "active", name: "山田" }, viewer_is_author: true,
    created_at: "2026-12-01T03:00:00.000Z", retention_expires_at: "2027-12-01T03:00:00.000Z",
  };
  const html = render(createElement(SharedArtifactDetail, { share, revoking: false, revokeError: null, onRevoke: () => undefined }));
  assert.match(html, /<span class="chip">園全員<\/span><span>山田<\/span><span class="chip" data-tone="muted">自分の共有<\/span>/u);
  const administrators = render(createElement(SharedArtifactDetail, { share: { ...share, visibility: "administrators", viewer_is_author: false }, revoking: false, revokeError: null, onRevoke: () => undefined }));
  assert.match(administrators, /<span class="chip" data-tone="warn">[^<]+<\/span><span>山田<\/span><\/span>/u);
});
