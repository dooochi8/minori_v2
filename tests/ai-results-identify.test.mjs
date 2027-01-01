import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

installMinDom();
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { HistoryList, RunDetailView } = await import("../apps/client/dist/types/app/ai-results/components.js");
const { fetchAiRun, formatAiRunDetailUpdatedAt, parseAiRunDetail, parseAiRunHistoryResponse } = await import("../apps/client/dist/types/app/ai-results/model.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const render = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const text = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
const links = (html) => [...html.matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gsu)].map(([, href, body]) => ({ href: href.replaceAll("&amp;", "&"), text: text(body).trim() }));

function historyItem(overrides = {}) {
  return {
    runId: "run-1",
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "seisaku",
    status: "succeeded",
    settlementStatus: "settled",
    resultReference: "artifact-1",
    summary: "落ち葉、画用紙、のり / 3〜4歳 / 秋",
    updatedAt: "2026-12-13T05:13:00.000Z",
    title: null,
    resultAvailable: true,
    pinned: false,
    archived: false,
    ...overrides,
  };
}

function run(overrides = {}) {
  return {
    runId: "run-1",
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "seisaku",
    status: "succeeded",
    settlementStatus: "settled",
    result: { reference: "artifact-1", content: "{}" },
    outcome: { kind: "completed", code: null },
    artifactIds: [],
    ...overrides,
  };
}

const detail = {
  updatedAt: "2026-12-13T05:13:00.000Z",
  input: { season: "秋", source_materials: "落ち葉、画用紙、のり", target_age: "3〜4歳" },
};

function renderDetail(runOverrides = {}, detailOverrides = {}) {
  return render(createElement(RunDetailView, {
    run: run(runOverrides),
    detail: { ...detail, ...detailOverrides },
    observing: false,
    refresh: { onRefresh: () => undefined, refreshing: false },
    context: null,
  }));
}

test("一覧の行は同じ App の実行を入力の見出しで見分けられ、見出しがない行は今までどおり出す", () => {
  const html = render(createElement(HistoryList, {
    items: [
      historyItem(),
      historyItem({ runId: "run-2", summary: "紙コップ、毛糸 / 5歳 / 冬" }),
      historyItem({ runId: "run-3", summary: null }),
      historyItem({ runId: "run-4", title: "秋の製作", pinned: true }),
    ],
    nextCursor: null,
    loadingMore: false,
    onLoadMore: () => undefined,
  }));
  const rows = links(html);
  assert.deepEqual(rows.map((row) => row.href), [
    "/runs/run-1?organizationId=garden-a",
    "/runs/run-2?organizationId=garden-a",
    "/runs/run-3?organizationId=garden-a",
    "/runs/run-4?organizationId=garden-a",
  ]);
  assert.match(rows[0].text, /製作レシピ 落ち葉、画用紙、のり \/ 3〜4歳 \/ 秋 完了 12\/13 14:13/u);
  assert.match(rows[1].text, /製作レシピ 紙コップ、毛糸 \/ 5歳 \/ 冬 完了/u);
  assert.match(rows[2].text, /^製作レシピ 完了 12\/13 14:13/u);
  assert.match(rows[3].text, /秋の製作 落ち葉、画用紙、のり \/ 3〜4歳 \/ 秋 ピン留め ?製作レシピ ?・ ?完了/u);
  assert.notEqual(rows[0].text, rows[1].text);
});

test("一覧の行は App の線のアイコンを出し、知らない App は書類のアイコンにする", () => {
  const html = render(createElement(HistoryList, {
    items: [historyItem(), historyItem({ runId: "run-2", featureId: "mail" }), historyItem({ runId: "run-3", featureId: "favorite" })],
    nextCursor: null,
    loadingMore: false,
    onLoadMore: () => undefined,
  }));
  assert.deepEqual([...html.matchAll(/data-icon="([^"]*)"/gu)].map(([, icon]) => icon), ["seisaku", "mail", "document"]);
  assert.doesNotMatch(html, /[✉✂◌◇✦▤☆★◎]/u);
});

test("履歴の応答は見出しをnullか上限内の文字列だけ受け付ける", () => {
  const page = (summary) => ({ organizationId: "garden-a", userId: "user-a", items: [{ ...historyItem(), summary }], nextCursor: null });
  assert.equal(parseAiRunHistoryResponse(page("うさぎ / 3〜4歳"), "garden-a", "user-a").items[0].summary, "うさぎ / 3〜4歳");
  assert.equal(parseAiRunHistoryResponse(page(null), "garden-a", "user-a").items[0].summary, null);
  for (const invalid of ["", "あ".repeat(81), 42, undefined, { text: "x" }]) {
    assert.equal(parseAiRunHistoryResponse(page(invalid), "garden-a", "user-a"), null, String(invalid));
  }
});

test("詳細は更新日時と入力内容をフォームのラベルで出す", () => {
  const html = renderDetail();
  assert.match(html, /<time dateTime="2026-12-13T05:13:00.000Z">2026年12月13日 14:13<\/time>/u);
  assert.match(text(html), /更新日時/u);
  assert.match(html, /<h2 id="ai-result-input-title">入力内容<\/h2>/u);
  assert.match(text(html), /素材 落ち葉、画用紙、のり 対象年齢 3〜4歳 季節 秋/u);
  assert.equal(formatAiRunDetailUpdatedAt("2026-12-31T15:00:00.000Z"), "2027年1月1日 00:00");
  assert.equal(formatAiRunDetailUpdatedAt("not-a-date"), "更新日時を確認できません");
});

test("詳細は入力が残っていないときと読めないときを区別して伝える", () => {
  assert.match(text(renderDetail({}, { input: null })), /入力内容は残っていません。保持期限を過ぎると表示できなくなります。/u);
  assert.match(text(renderDetail({}, { input: { unknown_field: "x" } })), /この入力内容は表示できない形式です。/u);
  assert.match(text(renderDetail({ featureId: "unlimited" }, { input: { content: "x" } })), /このアプリの入力内容の表示には対応していません。/u);
  assert.match(text(renderDetail({ status: "failed", settlementStatus: "not_started", result: null, outcome: { kind: "failed", code: "temporary_failure" } })), /素材 落ち葉、画用紙、のり/u);
});

test("詳細から下書きの編集・共有へ進めるのは、精算済みの結果がある文章の App だけ", () => {
  const followUp = (featureId, overrides = {}) => links(renderDetail({ featureId, ...overrides })).filter((link) => link.href.startsWith("/ai/"));
  assert.deepEqual(followUp("seisaku"), [{ href: "/ai/seisaku?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("youroku"), [{ href: "/ai/youroku?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("kotoba"), [{ href: "/ai/kotoba?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("otayori"), [{ href: "/ai/otayori?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("denwa"), [{ href: "/ai/denwa?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("hiyari"), [{ href: "/ai/hiyari?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("asobi"), [{ href: "/ai/asobi?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("hattatsu"), [{ href: "/ai/hattatsu?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("ehon"), [{ href: "/ai/ehon?runId=run-1&organizationId=garden-a", text: "下書きの編集・共有へ進む" }]);
  assert.deepEqual(followUp("geki"), [{ href: "/ai/geki?runId=run-1&organizationId=garden-a", text: "この結果を編集する" }]);
  assert.deepEqual(followUp("mail"), [{ href: "/ai/mail?sourceRunId=run-1&organizationId=garden-a", text: "この結果を編集する" }]);
  const image = { kind: "image", reference: "artifact-1", fileId: "file-1", contentType: "image/png", width: 1024, height: 1024, byteLength: 1024 };
  assert.deepEqual(followUp("nurie", { result: image }), []);
  assert.deepEqual(followUp("illust", { result: image }), []);
  assert.deepEqual(followUp("seisaku", { settlementStatus: "reconciliation_pending" }), []);
  assert.deepEqual(followUp("seisaku", { result: null }), []);
  assert.deepEqual(followUp("seisaku", { status: "failed", settlementStatus: "not_started", result: null, outcome: { kind: "failed", code: "temporary_failure" } }), []);
});

test("詳細の取得は include=detail を付け、更新日時と入力のない応答を受け付けない", async () => {
  const body = {
    run_id: "run-1", organization_id: "garden-a", user_id: "user-a", feature_id: "seisaku",
    status: "failed", settlement_status: "not_started", outcome: null, result: null,
  };
  const calls = [];
  const request = (extra) => async (input) => {
    calls.push(String(input));
    return new Response(JSON.stringify({ ...body, ...extra }), { status: 200 });
  };
  const ready = await fetchAiRun(request({ updated_at: detail.updatedAt, input: detail.input }), "run-1", "garden-a", "user-a");
  assert.equal(calls[0], "/api/v1/ai-runs/run-1?include=detail");
  assert.deepEqual(ready.detail, detail);
  assert.deepEqual((await fetchAiRun(request({ updated_at: detail.updatedAt, input: null }), "run-1", "garden-a", "user-a")).detail, { updatedAt: detail.updatedAt, input: null });
  for (const extra of [{}, { updated_at: detail.updatedAt }, { input: null }, { updated_at: "2026-12-13", input: null }, { updated_at: detail.updatedAt, input: ["x"] }, { updated_at: detail.updatedAt, input: "x" }]) {
    assert.deepEqual(await fetchAiRun(request(extra), "run-1", "garden-a", "user-a"), { kind: "invalid" }, JSON.stringify(extra));
  }
  assert.equal(parseAiRunDetail(null), null);
});
