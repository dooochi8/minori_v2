import assert from "node:assert/strict";
import test from "node:test";
import { SEISAKU_FIXTURES } from "../packages/contracts/dist/index.js";
import { createSeisakuEditor, editSeisakuField, receiveSeisakuDraft, seisakuRunView } from "../apps/client/dist/types/app/seisaku-compose/generation-model.js";

const original = SEISAKU_FIXTURES[0].draft;
const next = { ...original, title: "次のレシピ" };
function run(overrides = {}) {
  return { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "seisaku", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(original) }, artifactIds: [], ...overrides };
}

test("初回の構造化結果を9項目へ復号し、再観察は編集を消さない", () => {
  const view = seisakuRunView({ kind: "ready", run: run() });
  assert.equal(view.kind, "draft");
  assert.deepEqual(view.draft, original);
  let state = receiveSeisakuDraft(createSeisakuEditor(), "run-1", view.draft);
  assert.deepEqual(state.draft, original);
  state = editSeisakuField(state, "steps", " \n手で直した手順\n ");
  state = editSeisakuField(state, "arrangement", "");
  const observed = receiveSeisakuDraft(state, "run-1", original);
  assert.equal(observed, state);
  const regenerated = receiveSeisakuDraft(state, "run-2", next);
  assert.equal(regenerated.draft.steps, " \n手で直した手順\n ");
  assert.equal(regenerated.draft.arrangement, "");
  assert.deepEqual(regenerated.original, { runId: "run-2", draft: next });
  assert.equal(original.title, SEISAKU_FIXTURES[0].draft.title);
});

test("生成前に入力した編集も保持し、編集していなければ次の結果へ進む", () => {
  const manual = editSeisakuField(createSeisakuEditor(), "safety_notes", "先生が確認する");
  assert.equal(receiveSeisakuDraft(manual, "run-1", original).draft.safety_notes, "先生が確認する");
  const first = receiveSeisakuDraft(createSeisakuEditor(), "run-1", original);
  assert.deepEqual(receiveSeisakuDraft(first, "run-2", next).draft, next);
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
