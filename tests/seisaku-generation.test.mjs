import assert from "node:assert/strict";
import test from "node:test";
import { SEISAKU_FIXTURES } from "../packages/contracts/dist/index.js";
import { createSeisakuEditor, editSeisakuField, seisakuDraftError, seisakuRunView } from "../apps/client/dist/types/app/seisaku-compose/generation-model.js";

const original = SEISAKU_FIXTURES[0].draft;
function run(overrides = {}) {
  return { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "seisaku", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(original) }, artifactIds: [], ...overrides };
}

test("認可済みの構造化結果を9項目へロスレス復号する", () => {
  const view = seisakuRunView({ kind: "ready", run: run() });
  assert.equal(view.kind, "draft");
  assert.deepEqual(view.draft, original);
});

test("生成前の手動入力は空欄・空白・改行を保持する", () => {
  let state = editSeisakuField(createSeisakuEditor(), "steps", " \n手で直した手順\n ");
  state = editSeisakuField(state, "arrangement", "");
  assert.equal(state.draft.steps, " \n手で直した手順\n ");
  assert.equal(state.draft.arrangement, "");
  assert.equal(state.edited, true);
  assert.equal(original.title, SEISAKU_FIXTURES[0].draft.title);
});

test("空・拒否・失敗・取消・受付不明を成功本文と区別する", () => {
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    assert.equal(seisakuRunView({ kind: "ready", run: run({ status: "failed", outcome: { kind, code: kind === "cancelled" ? null : "test" }, result: null }) }).kind, kind);
  }
  assert.equal(seisakuRunView({ kind: "acceptance_unknown" }).kind, "unknown");
  assert.equal(seisakuRunView({ kind: "ready", run: run({ status: "running", outcome: null, result: null, settlementStatus: "reconciliation_pending" }) }).kind, "unknown");
  assert.equal(seisakuRunView({ kind: "ready", run: run({ status: "queued", outcome: null, result: null }) }).kind, "pending");
  const pendingSettlement = seisakuRunView({ kind: "ready", run: run({ settlementStatus: "reconciliation_pending" }) });
  assert.equal(pendingSettlement.kind, "draft");
  assert.equal(pendingSettlement.settlementPending, true);
});

test("別機能・自由文・欠けた項目・空の生成結果を9項目へ推測分割しない", () => {
  assert.equal(seisakuRunView({ kind: "ready", run: run({ featureId: "mail" }) }).kind, "error");
  for (const content of ["自由な本文", '{"title":"ひとつだけ"}', JSON.stringify({ ...original, safety_notes: " " })]) {
    assert.equal(seisakuRunView({ kind: "ready", run: run({ result: { reference: "artifact-1", content } }) }).kind, "error");
  }
  assert.equal(seisakuRunView({ kind: "error", reason: "forbidden" }).kind, "error");
});

test("生成前編集の4096 codepoint上限を検査し、空欄や改行を切り捨てない", () => {
  const value = { ...original, title: "🌱".repeat(4096), arrangement: "", steps: " \n手順\n " };
  assert.equal(seisakuDraftError(value), null);
  assert.equal(seisakuDraftError({ ...value, title: value.title + "🌱" }), "title");
  assert.equal(seisakuDraftError({ ...value, safety_notes: "注".repeat(4097) }), "safety_notes");
  assert.equal(value.steps, " \n手順\n ");
});

test("履歴のRun・園変更は確認対象、認可済み生成PUSHだけを除く", async () => {
  const { seisakuNavigationDiscardsInput: discards } = await import("../apps/client/dist/types/app/seisaku-compose/model.js");
  const a = { pathname: "/ai/seisaku", search: "?runId=a&organizationId=garden-1" };
  const b = { pathname: "/ai/seisaku", search: "?runId=b&organizationId=garden-1" };
  assert.equal(discards(a, b), true);
  assert.equal(discards(b, a), true);
  assert.equal(discards(a, b, true), false);
  assert.equal(discards(a, { ...b, search: "?runId=b&organizationId=garden-2" }, true), true);
  assert.equal(discards(a, { ...a, search: a.search + "&display=large" }), false);
  assert.equal(discards(a, { ...a, pathname: "/runs" }, true), true);
});
