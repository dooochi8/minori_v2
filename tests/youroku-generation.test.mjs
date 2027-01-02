import assert from "node:assert/strict";
import test from "node:test";

import { YOUROKU_FIXTURES, YOUROKU_TEXT_MAX_LENGTH, encodeTextDraft, decodeTextDraft } from "../packages/contracts/dist/index.js";
import { createYourokuEditorState, reduceYourokuEditor, yourokuEditingDraft, yourokuInheritedDraft, presentYourokuRun } from "../apps/client/dist/types/app/youroku-compose/model.js";
import { oversizedTextField } from "../apps/client/dist/types/app/text-generation/compose-definition.js";
import { selectTextRunGarden } from "../apps/client/dist/types/app/text-generation/hooks.js";

const oversized = (draft) => oversizedTextField("youroku", YOUROKU_TEXT_MAX_LENGTH, draft);
const source = { runId: "youroku-first", artifactId: "result-first", draft: YOUROKU_FIXTURES[0].draft };
function ready(overrides = {}) {
  return { kind: "ready", run: {
    runId: source.runId, organizationId: "garden-second", userId: "user-1", featureId: "youroku",
    status: "succeeded", settlementStatus: "settled", result: { reference: source.artifactId, content: encodeTextDraft("youroku", source.draft) },
    outcome: { kind: "completed", code: null }, artifactIds: [], ...overrides,
  } };
}

test("初回生成前の編集・空欄・空白を3項目の初期引継ぎで消さない", () => {
  let state = createYourokuEditorState();
  state = reduceYourokuEditor(state, { type: "edit", field: "draft", value: "手動の文案\n末尾も保持  " });
  state = reduceYourokuEditor(state, { type: "edit", field: "cautions", value: "" });
  const inherited = yourokuInheritedDraft(source.draft, state.edits);
  assert.deepEqual(inherited, { draft: "手動の文案\n末尾も保持  ", cautions: "", revision_candidates: source.draft.revision_candidates });
  assert.deepEqual(yourokuEditingDraft(state), { draft: "手動の文案\n末尾も保持  ", cautions: "", revision_candidates: "" });
  assert.deepEqual(source.draft, YOUROKU_FIXTURES[0].draft);
  assert.deepEqual(decodeTextDraft("youroku", encodeTextDraft("youroku", inherited)), inherited);
});

test("保存済みの3欄を明示的に引き継ぐ時は、新原文と同値の編集や空欄も保持する", () => {
  const saved = { ...source.draft, cautions: "", revision_candidates: "  保育者の追記\n" };
  assert.deepEqual(yourokuInheritedDraft(YOUROKU_FIXTURES[1].draft, saved), saved);
  assert.deepEqual(yourokuInheritedDraft(YOUROKU_FIXTURES[1].draft, {}), YOUROKU_FIXTURES[1].draft);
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
  assert.equal(presentYourokuRun({ kind: "acceptance_unknown", situation: "unasked" }).kind, "acceptance_unknown");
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
    { id: "garden-first", name: "先頭園", slug: "first", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
    { id: "garden-second", name: "二番目園", slug: "second", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
  ] };
  assert.equal(selectTextRunGarden(state, new URLSearchParams("runId=youroku-first&organizationId=garden-second")).selectedGardenId, "garden-second");
  assert.equal(selectTextRunGarden(state, new URLSearchParams("runId=youroku-first&organizationId=not-member")).selectedGardenId, "garden-first");
});


test("共通下書きへの初期引継ぎは明示した空欄と空白を保持し、未編集欄だけ原文を使う", async () => {
  const { yourokuInheritedDraft } = await import("../apps/client/dist/types/app/youroku-compose/model.js");
  const edits = { draft: "", cautions: "  保育者の確認\n  " };
  const inherited = yourokuInheritedDraft(source.draft, edits);
  assert.deepEqual(inherited, { ...source.draft, ...edits });
  assert.deepEqual(source.draft, YOUROKU_FIXTURES[0].draft);
  assert.deepEqual(decodeTextDraft("youroku", encodeTextDraft("youroku", inherited)), inherited);
});


test("園・Runの切替では移動確認を行い、表示用query変更は破棄としない", async () => {
  const { textRunNavigationDiscardsInput } = await import("../apps/client/dist/types/app/text-generation/navigation.js");
  const current = { pathname: "/ai/youroku", search: "?runId=first&organizationId=garden" };
  assert.equal(textRunNavigationDiscardsInput(current, { ...current, search: "?runId=second&organizationId=garden" }), true);
  assert.equal(textRunNavigationDiscardsInput(current, { ...current, search: "?runId=first&organizationId=other" }), true);
  assert.equal(textRunNavigationDiscardsInput(current, { ...current, search: current.search + "&view=detail" }), false);
  assert.equal(textRunNavigationDiscardsInput(current, { pathname: "/runs", search: "" }), true);
});


test("生成前の手動欄は空欄・4096 codepointまで引き継ぎ、4097 codepointを項目別に拒否する", () => {
  const blank = { draft: "", cautions: "", revision_candidates: "" };
  assert.equal(oversized(blank), null);
  for (const field of Object.keys(blank)) {
    const limit = { ...blank, [field]: "👍".repeat(4096) };
    assert.equal(oversized(limit), null);
    assert.deepEqual(decodeTextDraft("youroku", encodeTextDraft("youroku", limit)), limit);
    assert.equal(oversized({ ...blank, [field]: "👍".repeat(4097) }), field);
  }
});


test("観察失敗は受付不明と区別し、同じRunのGET再確認を案内する", () => {
  const view = presentYourokuRun({ kind: "observation_failed", target: {}, reason: "unavailable" });
  assert.equal(view.kind, "observation_failed");
  assert.match(view.message, /同じ実行結果/);
});
