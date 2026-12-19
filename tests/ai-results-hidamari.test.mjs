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
const { AiResultMessage, HistoryList, RunStatusChip, runStatusTone, statusLabel } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { useArrivals } = await import("../apps/client/dist/types/app/arriving-rows.js");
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
  return { server: NO_FILTER, state: "all", active: false, refetched: false, setFeature: noop, setFrom: noop, setTo: noop, setArchived: noop, setState: noop, clear: noop, ...overrides };
}

test("状態のチップは文言を変えず、処理中だけを動く印（busy）にし、精算待ちと完了・失敗・キャンセルを色で分ける", () => {
  const cases = [
    [{ status: "queued", settlementStatus: "not_started" }, "busy", statusLabel("queued")],
    [{ status: "running", settlementStatus: "not_started" }, "busy", statusLabel("running")],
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
  assert.match(empty, /data-tone="empty"><span class="ai-results-message__icon" aria-hidden="true"><svg[^>]*data-icon="inbox"/u);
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

test("サーバー側の絞り込みを変える前の一覧は入りの印（motion-rise）だけを持ち、変えた後の一覧には入れ替わりの印が付く", () => {
  const page = { organizationId: "garden-a", userId: "user-a", items: [item("run-1")], nextCursor: null };
  const props = { page, loadingMore: false, onLoadMore: () => undefined, onChangeEntry: async () => ({ kind: "invalid" }) };
  assert.match(render(createElement(FilteredHistory, { ...props, filters: filters() })), /<ul class="ai-results-history" aria-label="AI実行履歴">/u);
  assert.match(render(createElement(FilteredHistory, { ...props, filters: filters({ refetched: true, server: { ...NO_FILTER, feature: "mail" }, active: true }) })), /<ul class="ai-results-history ai-results-history--swapped" aria-label="AI実行履歴">/u);
});

test("一覧を描いた後に増えた行だけを「現れる行」にし、最初の行と並べ替えた行は対象にしない", async () => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let arriving = null;
  const report = (next) => { arriving = next; };
  function Probe({ keys, publish }) {
    publish(useArrivals(keys));
    return null;
  }
  await act(async () => { root.render(createElement(Probe, { keys: ["a", "b"], publish: report })); });
  assert.deepEqual(["a", "b"].map((key) => arriving(key)), [false, false]);
  await act(async () => { root.render(createElement(Probe, { keys: ["b", "a", "c", "d"], publish: report })); });
  assert.deepEqual(["b", "a", "c", "d"].map((key) => arriving(key)), [false, false, true, true]);
  await act(async () => { root.render(createElement(Probe, { keys: ["c", "a"], publish: report })); });
  assert.deepEqual(["c", "a"].map((key) => arriving(key)), [true, false]);
  await act(async () => { root.unmount(); });
  container.remove();
});

test("最初に描いた履歴の行は動きの初期値を持たず、静的な li のまま出る", () => {
  const html = render(createElement(HistoryList, { items: [item("run-1"), item("run-2")], nextCursor: null, loadingMore: false, onLoadMore: () => undefined }));
  assert.equal(html.match(/<li class="ai-results-history__item">/gu)?.length, 2);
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

test("絞り込みの入れ替わりの印は、サーバーへ送る条件が実際に変わったときだけ立ち、処理状態だけの切り替えや何もない解除では立たない", async () => {
  const { useHistoryFilters } = await import("../apps/client/dist/types/app/ai-results/history-filters.js");
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let current = null;
  const report = (next) => { current = next; };
  function Probe({ publish }) {
    publish(useHistoryFilters());
    return null;
  }
  await act(async () => { root.render(createElement(Probe, { publish: report })); });
  await act(async () => { current.clear(); });
  assert.equal(current.refetched, false, "何も絞り込んでいない解除");
  await act(async () => { current.setFrom(""); });
  assert.equal(current.refetched, false, "空の開始日を空のまま");
  await act(async () => { current.setState("completed"); });
  assert.equal(current.refetched, false, "処理状態は読み込み済みの中で絞るだけ");
  await act(async () => { current.setFeature("mail"); });
  assert.equal(current.refetched, true);
  await act(async () => { current.clear(); });
  assert.equal(current.refetched, true, "一度変えた後は戻しても入れ替わりで出す");
  assert.equal(current.state, "all");
  await act(async () => { root.unmount(); });
  container.remove();
});
