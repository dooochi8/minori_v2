import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [runs, run, model, hooks, components, labels, css, filters] = await Promise.all([
  readFile(new URL("../apps/client/app/routes/runs.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes/run.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/model.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/hooks.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/labels.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/results.css", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/ai-results/history-filters.tsx", import.meta.url), "utf8"),
]);

test("AI結果は本人の履歴を主導線にし、手入力Run IDを要求しない", () => {
  assert.match(runs, /useAiRunHistory/u);
  assert.match(runs, /FilteredHistory/u);
  assert.match(run, /useParams/u);
  assert.match(run, /organizationId/u);
  assert.doesNotMatch(runs, /<input[^>]+run/iu);
  assert.doesNotMatch(components, /dangerouslySetInnerHTML/u);
});

test("Result本文は確定GETを正本にし、SSE本文やStorageへ保存しない", () => {
  assert.match(hooks, /observeAiRunEvents/u);
  assert.match(hooks, /fetchAiRun\(/u);
  assert.match(model, /candidate\.runId === expectedRunId/u);
  assert.doesNotMatch(model, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
  assert.doesNotMatch(hooks, /localStorage|sessionStorage|webStorage\(|indexedDB/u);
  assert.match(components, /content=\{result\.content\}/u);
});

test("画面は認証・bounded履歴のエラー状態と、狭幅・focus・reduced-motionを持つ", () => {
  for (const value of ["ログインの有効期限", "AI結果を取得", "精算待ち", "表示期限"]) {
    assert.match(`${runs}\n${run}\n${components}\n${labels}`, new RegExp(value, "u"));
  }
  assert.match(css, /@media \(max-width: 32rem\)/u);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/u);
  assert.match(css, /ai-results-history__item:has\(> \.ai-results-history__link:hover\)/u);
  assert.doesNotMatch(css, /transition:\s*all/u);
});

test("feature名は既存AI App定義を再利用し、精算未完了を失敗へ隠さない", () => {
  assert.match(labels, /AI_APPS/u);
  assert.match(labels, /reconciliation_pending/u);
  assert.match(labels, /精算確認待ち/u);
});

test("履歴の主体不一致は認証再確認へ戻し、詳細の園不一致は本文を拒否して止める", () => {
  const detail = hooks.slice(hooks.indexOf("export function useAiRunDetail("));
  assert.match(model, /kind: "identity_mismatch"/u);
  assert.match(hooks.slice(0, hooks.indexOf("export function useAiRunDetail(")), /notifySession\(session\.current, result\.kind, SIGNED_OUT_OR_MISMATCHED\)/u);
  assert.doesNotMatch(detail, /SIGNED_OUT_OR_MISMATCHED/u);
});

test("409再同期の認証更新は一層だけで行う", () => {
  const reSyncStart = hooks.indexOf("const reSync = async");
  const reSyncEnd = hooks.indexOf("const observed = await", reSyncStart);
  assert.ok(reSyncStart >= 0 && reSyncEnd > reSyncStart);
  assert.doesNotMatch(hooks.slice(reSyncStart, reSyncEnd), /onUnauthorized|notifySession/u);
  assert.match(hooks, /const synced = await reSync\(false\);\s*if \(synced !== true && synced !== false\) notifySession\(session\.current, synced, SIGNED_OUT\);/u);
});

test("履歴の絞込は機能と期間をサーバーへ渡し、処理状態だけを読込済みの範囲で絞る", () => {
  assert.match(runs, /filter: filters\.server/u);
  assert.match(runs, /isAiRunHistoryPeriodValid/u);
  assert.match(filters, /type="date"/u);
  assert.match(filters, /id="history-from"/u);
  assert.match(filters, /id="history-to"/u);
  assert.match(filters, /条件に合うAI結果がありません/u);
  assert.match(filters, /処理状態は読み込み済み/u);
  assert.doesNotMatch(filters, /item\.featureId === feature/u);
});
