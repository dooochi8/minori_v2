import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

installMinDom();
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
const { RunDetailView, RunStateSummary } = await import("../apps/client/dist/types/app/ai-results/components.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const textResult = { reference: "result-1", content: JSON.stringify({ subject: "園庭開放のお知らせ", body: "本文" }) };
const imageResult = {
  kind: "image", reference: "result-2", fileId: "file-1", contentType: "image/png", width: 1024, height: 1024, byteLength: 10,
};
const settledText = {
  runId: "run-1",
  organizationId: "org-1",
  userId: "user-1",
  featureId: "mail",
  status: "succeeded",
  settlementStatus: "settled",
  result: textResult,
  outcome: { kind: "completed", code: null },
  artifactIds: [],
};
const unfinished = (status, settlementStatus = "not_started") => ({ ...settledText, status, settlementStatus, result: null, outcome: null });
const idleRefresh = { onRefresh: () => undefined, refreshing: false };

const runDetail = { updatedAt: "2026-12-13T03:00:00.000Z", input: null };

const wrap = (element) => renderToStaticMarkup(createElement(MemoryRouter, null, element));
const detail = (run, { observing = false, refresh = idleRefresh } = {}) =>
  wrap(createElement(RunDetailView, { run, detail: runDetail, observing, refresh, context: null }));
const summary = (run) => wrap(createElement(RunStateSummary, { run }));

const REFRESH_BUTTON = /<button[^>]*>最新の状態を取得する<\/button>/u;

test("成功して精算確認待ちのテキスト結果は、確認待ちの案内と一緒に本文を表示する", () => {
  const html = detail({ ...settledText, settlementStatus: "reconciliation_pending" });
  assert.match(html, /精算確認待ち/u);
  assert.match(html, /結果本文/u);
  assert.match(html, /園庭開放のお知らせ/u);
  assert.doesNotMatch(html, /実行の成否が確認できていません/u);
});

test("成功前の精算確認待ちは本文を出さず、成否の確認待ちを伝える", () => {
  const html = detail(unfinished("running", "reconciliation_pending"));
  assert.match(html, /実行の成否が確認できていません/u);
  assert.doesNotMatch(html, /結果本文/u);
});

test("成功して精算確認待ちでも本文の保持期限を過ぎたら、成否不明ではなく表示期限切れを伝える", () => {
  const html = detail({ ...settledText, settlementStatus: "reconciliation_pending", result: null });
  assert.match(html, /結果の表示期限が過ぎています/u);
  assert.doesNotMatch(html, /実行の成否が確認できていません/u);
  assert.doesNotMatch(html, /精算済み/u);
  assert.match(html, REFRESH_BUTTON);
  assert.doesNotMatch(detail({ ...settledText, result: null }), REFRESH_BUTTON);
});

test("自動の状態確認を続けている間は再取得の操作を出さない", () => {
  for (const run of [unfinished("running"), unfinished("running", "reconciliation_pending")]) {
    const html = detail(run, { observing: true });
    assert.doesNotMatch(html, REFRESH_BUTTON);
    assert.doesNotMatch(html, /自動の確認を終えました/u);
  }
  assert.match(detail(unfinished("running"), { observing: true }), /結果が確定すると自動で表示します/u);
});

for (const status of ["queued", "running", "streaming"]) {
  test(`自動の状態確認が終わった ${status} の実行は、自動表示をうたわず再取得の操作を出す`, () => {
    const html = detail(unfinished(status));
    assert.match(html, REFRESH_BUTTON);
    assert.match(html, /自動の確認を終えました/u);
    assert.doesNotMatch(html, /自動で表示します/u);
  });
}

const terminalRuns = {
  "精算済みの成功": settledText,
  "失敗": { ...unfinished("failed"), outcome: { kind: "failed", code: "provider_error" } },
  "キャンセル": { ...unfinished("cancelled"), outcome: { kind: "cancelled", code: null } },
};
for (const [label, run] of Object.entries(terminalRuns)) {
  test(`${label}の実行には、自動の確認を終えた案内も再取得の操作も出さない`, () => {
    const html = detail(run);
    assert.doesNotMatch(html, REFRESH_BUTTON);
    assert.doesNotMatch(html, /自動の確認を終えました/u);
  });
}

test("精算確認待ちの実行は、自動の確認を終えたあと再取得の操作を出す", () => {
  assert.match(detail(unfinished("running", "reconciliation_pending")), REFRESH_BUTTON);
  assert.match(detail({ ...settledText, settlementStatus: "reconciliation_pending" }), REFRESH_BUTTON);
});

test("再取得の操作は読み上げの領域の外に置く", () => {
  const html = detail(unfinished("running"));
  const liveRegion = /<div role="status">([\s\S]*?)<\/div><\/section>/u.exec(html)?.[1] ?? "";
  assert.doesNotMatch(liveRegion, /<button/u);
  assert.match(html, /<\/div><button[^>]*class="secondary-button ai-results-message__action"/u);
});

test("取得中は操作を押せない状態にして残す", () => {
  const html = detail({ ...settledText, settlementStatus: "reconciliation_pending" }, { refresh: { onRefresh: () => undefined, refreshing: true } });
  assert.match(html, /<button[^>]*disabled=""[^>]*>取得しています…<\/button>/u);
  assert.match(html, /園庭開放のお知らせ/u);
});

test("nurie・illust と同じく再取得を渡さない呼び方では、精算確認待ちでも操作を出さない", () => {
  for (const run of [
    { ...settledText, settlementStatus: "reconciliation_pending" },
    { ...settledText, featureId: "nurie", settlementStatus: "reconciliation_pending", result: imageResult },
    unfinished("running", "reconciliation_pending"),
    unfinished("running"),
  ]) {
    const html = summary(run);
    assert.doesNotMatch(html, /最新の状態を取得する|取得しています…/u);
    assert.doesNotMatch(html, /自動の確認を終えました/u);
  }
});
