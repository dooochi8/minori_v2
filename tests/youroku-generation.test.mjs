import assert from "node:assert/strict";
import test from "node:test";

import { YOUROKU_FIXTURES, encodeTextDraft, decodeTextDraft } from "../packages/contracts/dist/index.js";
import { createYourokuEditorState, reduceYourokuEditor, yourokuEditingDraft, presentYourokuRun } from "../apps/client/dist/types/app/youroku-compose/model.js";
import { selectTextRunGarden } from "../apps/client/dist/types/app/text-generation/hooks.js";

const source = { runId: "youroku-first", artifactId: "result-first", draft: YOUROKU_FIXTURES[0].draft };
function ready(overrides = {}) {
  return { kind: "ready", run: {
    runId: source.runId, organizationId: "garden-second", userId: "user-1", featureId: "youroku",
    status: "succeeded", settlementStatus: "settled", result: { reference: source.artifactId, content: encodeTextDraft("youroku", source.draft) },
    outcome: { kind: "completed", code: null }, artifactIds: [], ...overrides,
  } };
}

test("初回生成前の編集・空欄・空白を3項目の結果受信で消さない", () => {
  let state = createYourokuEditorState();
  state = reduceYourokuEditor(state, { type: "edit", field: "draft", value: "手動の文案\n末尾も保持  " });
  state = reduceYourokuEditor(state, { type: "edit", field: "cautions", value: "" });
  state = reduceYourokuEditor(state, { type: "receive", source });
  assert.deepEqual(yourokuEditingDraft(state), { draft: "手動の文案\n末尾も保持  ", cautions: "", revision_candidates: source.draft.revision_candidates });
  assert.deepEqual(state.source.draft, YOUROKU_FIXTURES[0].draft);
  assert.deepEqual(decodeTextDraft("youroku", encodeTextDraft("youroku", yourokuEditingDraft(state))), yourokuEditingDraft(state));
});

test("再生成では編集済み欄を保持し、未編集欄とAI原文だけが新結果になる", () => {
  let state = reduceYourokuEditor(createYourokuEditorState(), { type: "receive", source });
  state = reduceYourokuEditor(state, { type: "edit", field: "draft", value: source.draft.draft });
  state = reduceYourokuEditor(state, { type: "edit", field: "cautions", value: "  保育者が確認\n" });
  const next = { runId: "youroku-next", artifactId: "result-next", draft: YOUROKU_FIXTURES[1].draft };
  const previous = state;
  state = reduceYourokuEditor(state, { type: "receive", source: next });
  assert.equal(yourokuEditingDraft(state).draft, source.draft.draft);
  assert.equal(yourokuEditingDraft(state).cautions, "  保育者が確認\n");
  assert.equal(yourokuEditingDraft(state).revision_candidates, next.draft.revision_candidates);
  assert.deepEqual(state.source, next);
  assert.deepEqual(previous.source, source);
  assert.equal(reduceYourokuEditor(state, { type: "receive", source: next }), state);
  state = reduceYourokuEditor(state, { type: "use_source" });
  assert.deepEqual(yourokuEditingDraft(state), next.draft);
});

test("成功と精算確認中の成功は3項目の下書きとして読み取る", () => {
  assert.deepEqual(presentYourokuRun(ready()), { kind: "completed", source, settlementPending: false });
  assert.equal(presentYourokuRun(ready({ settlementStatus: "reconciliation_pending" })).settlementPending, true);
});

test("empty・refused・failed・中止・受付不明・処理中を文案と区別する", () => {
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    const view = presentYourokuRun(ready({ status: kind === "cancelled" ? "cancelled" : "failed", result: null, outcome: { kind, code: null } }));
    assert.equal(view.kind, kind);
    assert.equal("source" in view, false);
  }
  assert.equal(presentYourokuRun({ kind: "acceptance_unknown" }).kind, "acceptance_unknown");
  assert.equal(presentYourokuRun(ready({ status: "running", result: null, outcome: null, settlementStatus: "reconciliation_pending" })).kind, "acceptance_unknown");
  assert.equal(presentYourokuRun(ready({ status: "queued", result: null, outcome: null, settlementStatus: "not_started" })).kind, "running");
  assert.equal(presentYourokuRun({ kind: "error", reason: "forbidden" }).kind, "error");
});

test("成功名義でも壊れたJSON・空の原文・画像を指導要録にしない", () => {
  for (const result of [
    { reference: "bad", content: "not-json" },
    { reference: "blank", content: JSON.stringify({ draft: "", cautions: "", revision_candidates: "" }) },
    { kind: "image", reference: "image", fileId: "image" },
  ]) assert.equal(presentYourokuRun(ready({ result })).kind, "failed");
});

test("Run URLは所属する非先頭園を選び、非所属園へは切り替えない", () => {
  const state = { kind: "ready", selectedGardenId: "garden-first", gardens: [
    { id: "garden-first", name: "先頭園", slug: "first", role: "owner" },
    { id: "garden-second", name: "二番目園", slug: "second", role: "owner" },
  ] };
  assert.equal(selectTextRunGarden(state, new URLSearchParams("runId=youroku-first&organizationId=garden-second")).selectedGardenId, "garden-second");
  assert.equal(selectTextRunGarden(state, new URLSearchParams("runId=youroku-first&organizationId=not-member")).selectedGardenId, "garden-first");
});
