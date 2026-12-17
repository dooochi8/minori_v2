import assert from "node:assert/strict";
import test from "node:test";
import { SEISAKU_FIXTURES } from "../packages/contracts/dist/index.js";
import { createSeisakuEditor, editSeisakuField, seisakuDraftError, seisakuRunView, reduceSeisakuHandoff, reconcileSeisakuHandoff, seisakuAwaitsPlannedPush, seisakuAccessDenied, seisakuAccessDeniedReason, seisakuHandoffSeed, seisakuPlannedRunPush } from "../apps/client/dist/types/app/seisaku-compose/generation-model.js";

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

test("履歴のRun・園変更を検出し、無関係な表示パラメータ変更を除く", async () => {
  const { seisakuNavigationDiscardsInput: discards } = await import("../apps/client/dist/types/app/seisaku-compose/model.js");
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
  let handoff = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value });
  handoff = reduceSeisakuHandoff(handoff, { type: "accepted", attempt, receipt });
  assert.equal(reduceSeisakuHandoff(handoff, { type: "finished", attempt, result: { kind: "accepted", receipt } }), handoff, "late Promise does not roll back accepted values");
  const editorTarget = { client, artifactId: "artifact-1", activation: Symbol("editor") };
  const failed = { kind: "observation_failed", target: receipt.target, reason: "unavailable" };
  assert.equal(seisakuRunView(failed).kind, "observation_failed");
  assert.equal(seisakuHandoffSeed(handoff, failed, editorTarget), undefined);
  const ready = { kind: "ready", target: receipt.target, run: run() };
  assert.deepEqual(seisakuHandoffSeed(handoff, ready, editorTarget), { target: editorTarget, value });
  assert.equal(seisakuHandoffSeed(handoff, { ...ready, target: { ...receipt.target, activation: Symbol("A-to-B-to-A") } }, editorTarget), undefined);
  assert.equal(seisakuHandoffSeed(handoff, ready, { ...editorTarget, artifactId: "artifact-other" }), undefined);
  assert.equal(seisakuHandoffSeed(handoff, { kind: "error", reason: "invalid" }, editorTarget), undefined);
});

test("拒否された次試行と破棄後の遅延完了は受付済み本文を復活・置換しない", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const first = Symbol("first"), second = Symbol("second");
  const receipt = { target: { client, runId: "run-1", activation: Symbol("run") }, parentRunId: null };
  const accepted = reduceSeisakuHandoff(reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt: first, source, value: original }), { type: "accepted", attempt: first, receipt });
  const submitting = reduceSeisakuHandoff(accepted, { type: "begin", attempt: second, source, value: { ...original, title: "次" } });
  assert.equal(reduceSeisakuHandoff(submitting, { type: "finished", attempt: first, result: { kind: "rejected", reason: "storage_unavailable" } }), submitting);
  assert.equal(reduceSeisakuHandoff(submitting, { type: "finished", attempt: second, result: { kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" } }), accepted, "quota/storage rejection keeps prior receipt");
  const discarded = reduceSeisakuHandoff(submitting, { type: "reset" });
  assert.equal(reduceSeisakuHandoff(discarded, { type: "accepted", attempt: second, receipt }), discarded);
});

test("handoffの照合は送信元を離れたら破棄し、結果への到達を一度だけ記録する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: "parent", pathname: "/ai/seisaku", search: "?runId=parent" };
  const attempt = Symbol("send");
  const receipt = { target: { client, runId: "child", activation: Symbol("run") }, parentRunId: "parent" };
  const atSource = { client, runId: "parent", pathname: "/ai/seisaku", state: { kind: "ready", target: { client, runId: "parent" } } };
  const pending = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value: original });
  assert.equal(reconcileSeisakuHandoff(pending, atSource), pending);
  for (const moved of [{ ...atSource, runId: "other" }, { ...atSource, pathname: "/runs" }, { ...atSource, client: {} }])
    assert.deepEqual(reconcileSeisakuHandoff(pending, moved), { kind: "idle" });
  const accepted = reduceSeisakuHandoff(pending, { type: "accepted", attempt, receipt });
  assert.equal(accepted.arrived, false);
  assert.equal(seisakuAwaitsPlannedPush(accepted), true);
  assert.equal(reconcileSeisakuHandoff(accepted, atSource), accepted, "予定遷移の前は送信元で保つ");
  const arrived = reconcileSeisakuHandoff(accepted, { ...atSource, runId: "child", state: { kind: "loading", target: receipt.target } });
  assert.deepEqual({ ...arrived }, { ...accepted, arrived: true });
  assert.equal(seisakuAwaitsPlannedPush(arrived), false);
  assert.equal(reconcileSeisakuHandoff(arrived, { ...atSource, runId: "child", state: { kind: "loading", target: receipt.target } }), arrived);
  assert.deepEqual(reconcileSeisakuHandoff(arrived, atSource), { kind: "idle" }, "到達後に送信元へ戻ったら破棄");
  assert.deepEqual(reconcileSeisakuHandoff(accepted, { ...atSource, runId: "other" }), { kind: "idle" });
  const idle = { kind: "idle" };
  assert.equal(reconcileSeisakuHandoff(idle, atSource), idle);
});

test("権限の拒否を示す理由は、表示の判定とイベントの判定で同じ", () => {
  for (const reason of ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"]) {
    assert.equal(seisakuAccessDeniedReason(reason), true, reason);
    assert.equal(seisakuAccessDenied({ kind: "error", reason }), true, reason);
  }
  for (const reason of ["invalid", "unavailable"]) {
    assert.equal(seisakuAccessDeniedReason(reason), false, reason);
    assert.equal(seisakuAccessDenied({ kind: "error", reason }), false, reason);
  }
});

test("予定Run遷移の例外は受付receiptの送信元・宛先・園・clientに限定する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: "old", pathname: "/ai/seisaku", search: "?runId=old&organizationId=garden-1" };
  const handoff = { kind: "accepted", source, receipt: { target: { client, runId: "new" } } };
  const next = { pathname: source.pathname, search: "?runId=new&organizationId=garden-1" };
  assert.equal(seisakuPlannedRunPush(handoff, client, source, next), true);
  for (const destination of [ { ...next, search: "?runId=other&organizationId=garden-1" }, { ...next, search: "?runId=new&organizationId=garden-2" }, { ...next, pathname: "/runs" } ]) assert.equal(seisakuPlannedRunPush(handoff, client, source, destination), false);
  assert.equal(seisakuPlannedRunPush(handoff, client, { ...source, search: "?runId=other&organizationId=garden-1" }, next), false);
  assert.equal(seisakuPlannedRunPush(handoff, { scope: client.scope }, source, next), false);
  assert.equal(seisakuPlannedRunPush(handoff, client, { ...source, search: source.search + "&display=large" }, { ...next, search: next.search + "&display=large" }), true);
});


test("初回と再生成のunknownを同じattempt・9欄snapshotで再確認し、元の受付だけへ引き継ぐ", () => {
  const client = { scope: { organizationId: "garden-1" } };
  for (const runId of [null, "parent-run"]) {
    const attempt = Symbol("original");
    const source = { client, runId, pathname: "/ai/seisaku", search: runId === null ? "" : "?runId=parent-run" };
    const value = { ...original, title: " ", steps: "\n手動\n ", arrangement: "" };
    const expected = { ...value };
    let state = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value });
    value.steps = "送信後に変えた元object";
    for (let retry = 0; retry < 2; retry++) {
      state = reduceSeisakuHandoff(state, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
      assert.equal(state.kind, "pending");
      assert.equal(state.activity, "unknown");
      assert.equal(state.attempt, attempt);
      assert.deepEqual(state.value, expected);
      assert.equal(reduceSeisakuHandoff(state, { type: "begin", attempt: Symbol("double-click"), source, value: original }), state);
      state = reduceSeisakuHandoff(state, { type: "confirm", attempt });
      assert.equal(state.activity, "confirming");
      assert.equal(reduceSeisakuHandoff(state, { type: "confirm", attempt }), state);
    }
    const receipt = { target: { client, runId: "accepted", activation: Symbol("run") }, parentRunId: runId };
    state = reduceSeisakuHandoff(state, { type: "accepted", attempt, receipt });
    assert.equal(state.kind, "accepted");
    assert.equal(state.attempt, attempt);
    assert.deepEqual(state.value, expected);
    assert.equal(reduceSeisakuHandoff(state, { type: "finished", attempt, result: { kind: "accepted", receipt } }), state);
    assert.equal(reduceSeisakuHandoff(state, { type: "accepted", attempt, receipt }), state);
    const target = { client, artifactId: "artifact-1", activation: Symbol("editor") };
    const ready = { kind: "ready", target: receipt.target, run: run({ runId: "accepted" }) };
    assert.deepEqual(seisakuHandoffSeed(state, ready, target), { target, value: expected });
    assert.equal(seisakuHandoffSeed(state, ready, { ...target, client: { scope: client.scope } }), undefined);
  }
  assert.deepEqual(original, SEISAKU_FIXTURES[0].draft);
});

test("受付不明の再確認で確定拒否・storage閉鎖・旧応答を区別する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const attempt = Symbol("pending");
  const pending = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value: original });
  const unknown = reduceSeisakuHandoff(pending, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
  const confirming = reduceSeisakuHandoff(unknown, { type: "confirm", attempt });
  assert.equal(reduceSeisakuHandoff(confirming, { type: "finished", attempt, result: { kind: "rejected", reason: "busy" } }).activity, "unknown");
  const blocked = reduceSeisakuHandoff(confirming, { type: "finished", attempt, result: { kind: "quota_rejected", reason: "quota_exceeded", retry: "storage_blocked" } });
  assert.equal(blocked.kind, "pending");
  assert.equal(blocked.activity, "blocked");
  assert.equal(reduceSeisakuHandoff(confirming, { type: "finished", attempt, result: { kind: "suspended_rejected", cause: "feature_suspended", retry: "storage_blocked" } }).activity, "blocked", "止めた App の拒否でも、送信情報を消せないときは再送を止める");
  assert.deepEqual(blocked.value, original);
  assert.equal(reduceSeisakuHandoff(blocked, { type: "begin", attempt: Symbol(), source, value: null }), blocked);
  for (const result of [{ kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" }, { kind: "rejected", reason: "storage_unavailable" }]) {
    assert.deepEqual(reduceSeisakuHandoff(confirming, { type: "finished", attempt, result }), { kind: "idle" });
  }
  const reset = reduceSeisakuHandoff(unknown, { type: "reset" });
  const receipt = { target: { client, runId: "old", activation: Symbol() }, parentRunId: null };
  assert.equal(reduceSeisakuHandoff(reset, { type: "accepted", attempt, receipt }), reset);
  assert.equal(reduceSeisakuHandoff(reset, { type: "finished", attempt, result: { kind: "acceptance_unknown" } }), reset);
  assert.equal(reduceSeisakuHandoff(confirming, { type: "accepted", attempt, receipt: { ...receipt, parentRunId: "wrong-parent" } }), confirming);
  assert.equal(reduceSeisakuHandoff(confirming, { type: "accepted", attempt, receipt: { ...receipt, target: { ...receipt.target, client: {} } } }), confirming);
  assert.deepEqual(reduceSeisakuHandoff(confirming, { type: "finished", attempt, result: { kind: "superseded" } }), { kind: "idle" });
});

test("生成の依頼が受付されなかったときは、送信情報を消せれば次の生成を開き、消せなければ再送を止める", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  for (const reason of ["invalid", "conflict", "not_found", "unavailable"]) {
    const attempt = Symbol(reason);
    const pending = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value: original });
    assert.deepEqual(reduceSeisakuHandoff(pending, { type: "finished", attempt, result: { kind: "request_rejected", reason, retry: "explicit" } }), { kind: "idle" }, reason);
    const blocked = reduceSeisakuHandoff(pending, { type: "finished", attempt, result: { kind: "request_rejected", reason, retry: "storage_blocked" } });
    assert.equal(blocked.activity, "blocked", reason);
    assert.deepEqual(blocked.value, original, reason);
  }
});

test("手動未編集nullと9欄すべて空文字を受付不明中も区別する", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  for (const value of [null, createSeisakuEditor().draft]) {
    const attempt = Symbol();
    const pending = reduceSeisakuHandoff({ kind: "idle" }, { type: "begin", attempt, source, value });
    const unknown = reduceSeisakuHandoff(pending, { type: "finished", attempt, result: { kind: "acceptance_unknown" } });
    assert.deepEqual(unknown.value, value);
  }
});
