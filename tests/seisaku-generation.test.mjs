import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { SEISAKU_FIXTURES, SEISAKU_TEXT_MAX_LENGTH } from "../packages/contracts/dist/index.js";
import { seisakuCompose } from "../apps/client/dist/types/app/seisaku-compose/definition.js";
import { applyTextDraftEdits, blankTextDraft, blankTextInputs, editTextDraft, oversizedTextField, textComposeRunView, textDraftEdits, textInputError, textInputNames, textInputRows } from "../apps/client/dist/types/app/text-generation/compose-definition.js";
import { reconcileTextDraftHandoff, reduceTextDraftHandoff, textHandoffPlansPush, textHandoffSeed } from "../apps/client/dist/types/app/text-generation/draft-handoff.js";
import { textRunAccessDenied } from "../apps/client/dist/types/app/text-generation/hooks.js";
import { textRunNavigationDiscardsInput } from "../apps/client/dist/types/app/text-generation/navigation.js";

const reconcileAt = (handoff, { state, ...selection }) => reconcileTextDraftHandoff(handoff, selection, state);
const seisakuRunView = (state) => textComposeRunView(seisakuCompose, state);
const original = SEISAKU_FIXTURES[0].draft;
const allOf = (draft) => draft === null ? null : { draft, fields: Object.keys(draft) };
function run(overrides = {}) {
  return { runId: "run-1", organizationId: "garden-1", userId: "user-1", featureId: "seisaku", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { reference: "artifact-1", content: JSON.stringify(original) }, artifactIds: [], ...overrides };
}

test("認可済みの構造化結果を9項目へロスレス復号する", () => {
  const view = seisakuRunView({ kind: "ready", run: run() });
  assert.equal(view.kind, "draft");
  assert.deepEqual(view.draft, original);
});

test("生成前の手動入力は空欄・空白・改行を保持する", () => {
  const blank = blankTextDraft("seisaku");
  const steps = editTextDraft(blank, "steps", " \n手で直した手順\n ");
  const draft = editTextDraft(steps, "arrangement", "");
  assert.deepEqual(draft, { ...blank, steps: " \n手で直した手順\n " });
  assert.equal(blank.steps, "", "編集前の値は書き換えない");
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
  assert.equal(seisakuRunView({ kind: "error", reason: "forbidden" }).kind, "access_denied");
});

test("読み込み中・再確認待ち・同意待ち・読めない終わり方を、下書きと取り違えずに案内する", () => {
  for (const [state, kind] of [
    [{ kind: "idle" }, "idle"],
    [{ kind: "submitting" }, "pending"],
    [{ kind: "loading" }, "pending"],
    [{ kind: "observation_failed", reason: "unavailable" }, "observation_failed"],
    [{ kind: "error", reason: "invalid" }, "error"],
    [{ kind: "ready", run: run({ result: null }) }, "error"],
    [{ kind: "ready", run: run({ result: { reference: "artifact-1", kind: "image", content: "" } }) }, "error"],
    [{ kind: "ready", run: run({ status: "failed" }) }, "error"],
    [{ kind: "ready", run: run({ outcome: null }) }, "error"],
  ]) assert.equal(seisakuRunView(state).kind, kind, JSON.stringify(state));
  const consent = seisakuRunView({ kind: "error", reason: "consent_required" });
  assert.equal(consent.kind, "error");
  assert.match(consent.message, /規約/u);
});

test("生成前編集の4096 codepoint上限を検査し、空欄や改行を切り捨てない", () => {
  const value = { ...original, title: "🌱".repeat(4096), arrangement: "", steps: " \n手順\n " };
  assert.equal(oversizedTextField("seisaku", SEISAKU_TEXT_MAX_LENGTH, value), null);
  assert.equal(oversizedTextField("seisaku", SEISAKU_TEXT_MAX_LENGTH, { ...value, title: value.title + "🌱" }), "title");
  assert.equal(oversizedTextField("seisaku", SEISAKU_TEXT_MAX_LENGTH, { ...value, safety_notes: "注".repeat(4097) }), "safety_notes");
  assert.equal(value.steps, " \n手順\n ");
});

test("引き継ぐのは直した項目だけで、消した項目も空のまま引き継ぎ、直していない項目は新しい結果にする", () => {
  const regenerated = Object.fromEntries(Object.keys(original).map((field) => [field, `新しい${field}`]));
  const edits = textDraftEdits("seisaku", { ...original, title: "直した題", arrangement: "" }, original);
  assert.deepEqual(edits.fields, ["title", "arrangement"]);
  assert.deepEqual(applyTextDraftEdits(regenerated, edits), { ...regenerated, title: "直した題", arrangement: "" });
  assert.equal(textDraftEdits("seisaku", { ...original }, original), null);
  const manual = textDraftEdits("seisaku", editTextDraft(blankTextDraft("seisaku"), "steps", " \n手で直した手順\n "), blankTextDraft("seisaku"));
  assert.deepEqual(applyTextDraftEdits(regenerated, manual), { ...regenerated, steps: " \n手で直した手順\n " });
});

test("履歴のRun・園変更を検出し、無関係な表示パラメータ変更を除く", async () => {
  const discards = textRunNavigationDiscardsInput;
  const a = { pathname: "/ai/seisaku", search: "?runId=a&organizationId=garden-1" };
  const b = { pathname: "/ai/seisaku", search: "?runId=b&organizationId=garden-1" };
  assert.equal(discards(a, b), true);
  assert.equal(discards(b, a), true);
  assert.equal(discards(a, { ...b, search: "?runId=b&organizationId=garden-2" }), true);
  assert.equal(discards(a, { ...a, search: a.search + "&display=large" }), false);
  assert.equal(discards(a, { ...a, pathname: "/runs" }), true);
});


test("受付直後の9値はGET取得失敗で失わず、同じactivationの結果だけに渡す", () => {
  const client = { scope: { featureId: "seisaku", organizationId: "garden-1", userId: "user-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const attempt = Symbol("send");
  const value = { ...original, title: "  手動題  ", steps: "手順\n\n  ", arrangement: "" };
  const receipt = { target: { client, runId: "run-1", activation: Symbol("run") }, parentRunId: null };
  let handoff = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(value) });
  handoff = reduceTextDraftHandoff(handoff, { type: "accepted", attempt, receipt });
  assert.equal(reduceTextDraftHandoff(handoff, { type: "finished", attempt, result: { kind: "accepted", receipt } }), handoff, "late Promise does not roll back accepted values");
  const editorTarget = { client, artifactId: "artifact-1", activation: Symbol("editor") };
  const failed = { kind: "observation_failed", target: receipt.target, reason: "unavailable" };
  assert.equal(seisakuRunView(failed).kind, "observation_failed");
  assert.equal(textHandoffSeed(handoff, failed, editorTarget, original), undefined);
  const ready = { kind: "ready", target: receipt.target, run: run() };
  assert.deepEqual(textHandoffSeed(handoff, ready, editorTarget, original), { target: editorTarget, value });
  assert.equal(textHandoffSeed(handoff, { ...ready, target: { ...receipt.target, activation: Symbol("A-to-B-to-A") } }, editorTarget, original), undefined);
  assert.equal(textHandoffSeed(handoff, ready, { ...editorTarget, artifactId: "artifact-other" }, original), undefined);
  assert.equal(textHandoffSeed(handoff, { kind: "error", reason: "invalid" }, editorTarget, original), undefined);
});

test("拒否された次試行と破棄後の遅延完了は受付済み本文を復活・置換しない", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const first = Symbol("first"), second = Symbol("second");
  const receipt = { target: { client, runId: "run-1", activation: Symbol("run") }, parentRunId: null };
  const accepted = reduceTextDraftHandoff(reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt: first, source, edits: allOf(original) }), { type: "accepted", attempt: first, receipt });
  const submitting = reduceTextDraftHandoff(accepted, { type: "begin", attempt: second, source, edits: allOf({ ...original, title: "次" }) });
  assert.equal(reduceTextDraftHandoff(submitting, { type: "finished", attempt: first, result: { kind: "rejected", reason: "storage_unavailable" } }), submitting);
  assert.equal(reduceTextDraftHandoff(submitting, { type: "finished", attempt: second, result: { kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" } }), accepted, "quota/storage rejection keeps prior receipt");
  const discarded = reduceTextDraftHandoff(submitting, { type: "reset" });
  assert.equal(reduceTextDraftHandoff(discarded, { type: "accepted", attempt: second, receipt }), discarded);
});

test("handoffの照合は送信元を離れたら破棄し、結果への到達を一度だけ記録する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: "parent", pathname: "/ai/seisaku", search: "?runId=parent" };
  const attempt = Symbol("send");
  const receipt = { target: { client, runId: "child", activation: Symbol("run") }, parentRunId: "parent" };
  const atSource = { client, runId: "parent", pathname: "/ai/seisaku", state: { kind: "ready", target: { client, runId: "parent" } } };
  const pending = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(original) });
  assert.equal(reconcileAt(pending, atSource), pending);
  for (const moved of [{ ...atSource, runId: "other" }, { ...atSource, pathname: "/runs" }, { ...atSource, client: {} }])
    assert.deepEqual(reconcileAt(pending, moved), { kind: "idle" });
  const accepted = reduceTextDraftHandoff(pending, { type: "accepted", attempt, receipt });
  assert.equal(accepted.arrived, false);
  const childPush = { pathname: source.pathname, search: "?runId=child&organizationId=garden-1" };
  assert.equal(textHandoffPlansPush(accepted, client, source, childPush), true);
  assert.equal(reconcileAt(accepted, atSource), accepted, "予定遷移の前は送信元で保つ");
  const arrived = reconcileAt(accepted, { ...atSource, runId: "child", state: { kind: "loading", target: receipt.target } });
  assert.deepEqual({ ...arrived }, { ...accepted, arrived: true });
  assert.equal(textHandoffPlansPush(arrived, client, source, childPush), false, "到達した後の移動は予定遷移ではない");
  assert.equal(reconcileAt(arrived, { ...atSource, runId: "child", state: { kind: "loading", target: receipt.target } }), arrived);
  assert.deepEqual(reconcileAt(arrived, atSource), { kind: "idle" }, "到達後に送信元へ戻ったら破棄");
  assert.deepEqual(reconcileAt(accepted, { ...atSource, runId: "other" }), { kind: "idle" });
  const idle = { kind: "idle" };
  assert.equal(reconcileAt(idle, atSource), idle);
});

test("権限の拒否を示す理由は、表示の判定とイベントの判定で同じ", () => {
  for (const reason of ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"]) {
    assert.equal(textRunAccessDenied(reason), true, reason);
    assert.equal(seisakuRunView({ kind: "error", reason }).kind, "access_denied", reason);
  }
  for (const reason of ["invalid", "unavailable"]) {
    assert.equal(textRunAccessDenied(reason), false, reason);
    assert.equal(seisakuRunView({ kind: "error", reason }).kind, "error", reason);
  }
});

test("予定Run遷移の例外は受付receiptの送信元・宛先・園・clientに限定する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: "old", pathname: "/ai/seisaku", search: "?runId=old&organizationId=garden-1" };
  const handoff = { kind: "accepted", source, receipt: { target: { client, runId: "new" } } };
  const next = { pathname: source.pathname, search: "?runId=new&organizationId=garden-1" };
  assert.equal(textHandoffPlansPush(handoff, client, source, next), true);
  for (const destination of [ { ...next, search: "?runId=other&organizationId=garden-1" }, { ...next, search: "?runId=new&organizationId=garden-2" }, { ...next, pathname: "/runs" } ]) assert.equal(textHandoffPlansPush(handoff, client, source, destination), false);
  assert.equal(textHandoffPlansPush(handoff, client, { ...source, search: "?runId=other&organizationId=garden-1" }, next), false);
  assert.equal(textHandoffPlansPush(handoff, { scope: client.scope }, source, next), false);
  assert.equal(textHandoffPlansPush(handoff, client, { ...source, search: source.search + "&display=large" }, { ...next, search: next.search + "&display=large" }), true);
});


test("初回と再生成のunknownを同じattempt・9欄snapshotで再確認し、元の受付だけへ引き継ぐ", () => {
  const client = { scope: { organizationId: "garden-1" } };
  for (const runId of [null, "parent-run"]) {
    const attempt = Symbol("original");
    const source = { client, runId, pathname: "/ai/seisaku", search: runId === null ? "" : "?runId=parent-run" };
    const value = { ...original, title: " ", steps: "\n手動\n ", arrangement: "" };
    const expected = { ...value };
    let state = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(value) });
    value.steps = "送信後に変えた元object";
    for (let retry = 0; retry < 2; retry++) {
      state = reduceTextDraftHandoff(state, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
      assert.equal(state.kind, "pending");
      assert.equal(state.activity, "unknown");
      assert.equal(state.attempt, attempt);
      assert.deepEqual(state.edits.draft, expected);
      assert.equal(reduceTextDraftHandoff(state, { type: "begin", attempt: Symbol("double-click"), source, edits: allOf(original) }), state);
      state = reduceTextDraftHandoff(state, { type: "confirm", attempt });
      assert.equal(state.activity, "confirming");
      assert.equal(reduceTextDraftHandoff(state, { type: "confirm", attempt }), state);
    }
    const receipt = { target: { client, runId: "accepted", activation: Symbol("run") }, parentRunId: runId };
    state = reduceTextDraftHandoff(state, { type: "accepted", attempt, receipt });
    assert.equal(state.kind, "accepted");
    assert.equal(state.attempt, attempt);
    assert.deepEqual(state.edits.draft, expected);
    assert.equal(reduceTextDraftHandoff(state, { type: "finished", attempt, result: { kind: "accepted", receipt } }), state);
    assert.equal(reduceTextDraftHandoff(state, { type: "accepted", attempt, receipt }), state);
    const target = { client, artifactId: "artifact-1", activation: Symbol("editor") };
    const ready = { kind: "ready", target: receipt.target, run: run({ runId: "accepted" }) };
    assert.deepEqual(textHandoffSeed(state, ready, target, original), { target, value: expected });
    assert.equal(textHandoffSeed(state, ready, { ...target, client: { scope: client.scope } }, original), undefined);
  }
  assert.deepEqual(original, SEISAKU_FIXTURES[0].draft);
});

test("受付不明の再確認で確定拒否・storage閉鎖・旧応答を区別する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const attempt = Symbol("pending");
  const pending = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(original) });
  const unknown = reduceTextDraftHandoff(pending, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
  const confirming = reduceTextDraftHandoff(unknown, { type: "confirm", attempt });
  assert.equal(reduceTextDraftHandoff(confirming, { type: "finished", attempt, result: { kind: "rejected", reason: "busy" } }).activity, "unknown");
  const blocked = reduceTextDraftHandoff(confirming, { type: "finished", attempt, result: { kind: "quota_rejected", reason: "quota_exceeded", retry: "storage_blocked" } });
  assert.equal(blocked.kind, "pending");
  assert.equal(blocked.activity, "blocked");
  assert.equal(reduceTextDraftHandoff(confirming, { type: "finished", attempt, result: { kind: "suspended_rejected", cause: "feature_suspended", retry: "storage_blocked" } }).activity, "blocked", "止めた App の拒否でも、送信情報を消せないときは再送を止める");
  assert.deepEqual(blocked.edits.draft, original);
  assert.equal(reduceTextDraftHandoff(blocked, { type: "begin", attempt: Symbol(), source, edits: null }), blocked);
  for (const result of [{ kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" }, { kind: "rejected", reason: "storage_unavailable" }]) {
    assert.deepEqual(reduceTextDraftHandoff(confirming, { type: "finished", attempt, result }), { kind: "idle" });
  }
  const reset = reduceTextDraftHandoff(unknown, { type: "reset" });
  const receipt = { target: { client, runId: "old", activation: Symbol() }, parentRunId: null };
  assert.equal(reduceTextDraftHandoff(reset, { type: "accepted", attempt, receipt }), reset);
  assert.equal(reduceTextDraftHandoff(reset, { type: "finished", attempt, result: { kind: "acceptance_unknown" } }), reset);
  assert.equal(reduceTextDraftHandoff(confirming, { type: "accepted", attempt, receipt: { ...receipt, parentRunId: "wrong-parent" } }), confirming);
  assert.equal(reduceTextDraftHandoff(confirming, { type: "accepted", attempt, receipt: { ...receipt, target: { ...receipt.target, client: {} } } }), confirming);
  assert.deepEqual(reduceTextDraftHandoff(confirming, { type: "finished", attempt, result: { kind: "superseded" } }), { kind: "idle" });
});

test("生成の依頼が受付されなかったときは、送信情報を消せれば次の生成を開き、消せなければ再送を止める", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  for (const reason of ["invalid", "conflict", "not_found", "unavailable"]) {
    const attempt = Symbol(reason);
    const pending = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(original) });
    assert.deepEqual(reduceTextDraftHandoff(pending, { type: "finished", attempt, result: { kind: "request_rejected", reason, retry: "explicit" } }), { kind: "idle" }, reason);
    const blocked = reduceTextDraftHandoff(pending, { type: "finished", attempt, result: { kind: "request_rejected", reason, retry: "storage_blocked" } });
    assert.equal(blocked.activity, "blocked", reason);
    assert.deepEqual(blocked.edits.draft, original, reason);
  }
});

test("手動未編集nullと9欄すべて空文字を受付不明中も区別する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  for (const value of [null, blankTextDraft("seisaku")]) {
    const attempt = Symbol();
    const pending = reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt, source, edits: allOf(value) });
    const unknown = reduceTextDraftHandoff(pending, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
    assert.deepEqual(unknown.edits, allOf(value));
  }
});

test("項目のない定義は、入力欄のない画面を出さずに止まる", () => {
  assert.throws(() => textInputNames({}), /TEXT_COMPOSE_INPUTS_EMPTY/u);
});

test("入力の並びは書いた順で、前の項目の隣に置く指定があるものだけを同じ行にまとめる", () => {
  assert.deepEqual(textInputRows(seisakuCompose.inputs), [["source_materials"], ["target_age", "season"]]);
  assert.deepEqual(textInputRows({ first: { besidePrevious: true }, second: {} }), [["first"], ["second"]]);
});

test("項目を名指ししない入力の誤りは、どの欄のものとも言わずに案内する", () => {
  assert.deepEqual(textInputError({ ...seisakuCompose, toRequest: () => ({ kind: "rejected", field: "request" }) }, blankTextInputs(seisakuCompose.inputs)), { field: "request", message: "入力内容を確認してください。" });
});

test("受付不明の間に何度確かめ直しても、解除すれば前の結果に結び付いた編集へ戻る", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const receipt = { target: { client, runId: "run-1", activation: Symbol("run-1") }, parentRunId: null };
  const [first, second, stale] = [Symbol("first"), Symbol("second"), Symbol("stale")];
  const accepted = reduceTextDraftHandoff(reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt: first, source, edits: allOf(original) }), { type: "accepted", attempt: first, receipt });
  const refusal = fc.constantFrom("invalid", "conflict", "not_found", "unavailable", "consent_required");
  const event = fc.oneof(
    fc.constantFrom(second, stale).map((attempt) => ({ type: "confirm", attempt })),
    fc.record({ type: fc.constant("finished"), attempt: fc.constantFrom(second, stale), result: fc.oneof(refusal.map((reason) => ({ kind: "acceptance_unknown", refusal: reason })), fc.constant({ kind: "acceptance_unknown" })) }),
    fc.constant({ type: "begin", attempt: stale, source, edits: null }),
  );
  fc.assert(fc.property(fc.array(event, { maxLength: 12 }), fc.boolean(), (events, hasPrevious) => {
    const before = hasPrevious ? accepted : { kind: "idle" };
    let state = reduceTextDraftHandoff(before, { type: "begin", attempt: second, source, edits: allOf(original) });
    for (const next of events) {
      state = reduceTextDraftHandoff(state, next);
      assert.equal(state.kind, "pending");
      assert.deepEqual(state.edits.draft, original);
    }
    assert.deepEqual(reduceTextDraftHandoff(state, { type: "released" }), before);
  }), fuzzOptions({ numRuns: 200 }));
  assert.equal(reduceTextDraftHandoff(accepted, { type: "released" }), accepted, "待っていなければ、解除は何も変えない");
});
