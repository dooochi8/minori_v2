import assert from "node:assert/strict";
import test from "node:test";

import { YOUROKU_FIXTURES } from "../packages/contracts/dist/index.js";
import {
  acceptYourokuInheritance, beginYourokuInheritance, cancelYourokuInheritance, keepYourokuInheritanceOnNavigation, rememberYourokuEditorValue,
  yourokuInheritanceReachedRun, yourokuInheritanceSeed, yourokuInheritsManual, yourokuRunChangeAllowed,
} from "../apps/client/dist/types/app/youroku-compose/inheritance.js";

const client = { scope: { featureId: "youroku", organizationId: "garden-1", userId: "user-1" } };
const generated = YOUROKU_FIXTURES[0].draft;
const fromTarget = { client, artifactId: "artifact-parent", activation: Symbol("parent-editor") };
const parentSource = { runId: "parent", artifactId: "artifact-parent", draft: generated };
const edited = { ...generated, draft: "編集した文案" };
const readyEditor = (target, value, extra = {}) => ({ kind: "ready", target, value, dirty: false, operation: null, ...extra });
const receipt = { target: { client, runId: "child", activation: Symbol("child") }, parentRunId: "parent" };
const childTarget = { client, artifactId: "artifact-child", activation: Symbol("child-editor") };
const childReady = { kind: "ready", target: receipt.target, run: { result: { reference: "artifact-child" } } };
const live = (overrides = {}) => ({ client, runId: "parent", target: fromTarget, editor: readyEditor(fromTarget, edited), manualEdits: {}, ...overrides });

test("引き継ぎの開始は編集中の値を写し、受付前の準備が残っている間は次を始めない", () => {
  const attempt = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: readyEditor(fromTarget, edited) });
  assert.equal(attempt.value, edited);
  assert.equal(attempt.receipt, null);
  assert.equal(attempt.previous, null);
  assert.equal(beginYourokuInheritance(attempt, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null }), null);
  const other = { ...fromTarget, activation: Symbol("other") };
  assert.equal(beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: readyEditor(other, edited) }).value, null);
  assert.equal(beginYourokuInheritance(null, { keepEditing: false, runId: "parent", source: parentSource, target: fromTarget, editor: readyEditor(fromTarget, edited) }).value, null);
});

test("受付は同じ試行・同じ選択・同じ編集元のときだけ記録し、元の値を書き換えない", () => {
  const attempt = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  const later = { ...edited, cautions: "受付直前の注意点" };
  const accepted = acceptYourokuInheritance(attempt, attempt, receipt, live({ editor: readyEditor(fromTarget, later), manualEdits: { draft: "手動" } }), client);
  assert.equal(accepted.receipt, receipt);
  assert.equal(accepted.value, later);
  assert.deepEqual(accepted.manualEdits, { draft: "手動" });
  assert.equal(attempt.receipt, null, "元の試行は書き換えない");
  for (const changed of [live({ runId: "other" }), live({ client: {} }), live({ target: childTarget })])
    assert.equal(acceptYourokuInheritance(attempt, attempt, receipt, changed, client), attempt);
  assert.equal(acceptYourokuInheritance(attempt, attempt, { ...receipt, parentRunId: "other" }, live(), client), attempt);
  const replaced = { ...attempt, id: Symbol("replaced") };
  assert.equal(acceptYourokuInheritance(replaced, attempt, receipt, live(), client), replaced);
  const dropped = beginYourokuInheritance(null, { keepEditing: false, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  assert.deepEqual(acceptYourokuInheritance(dropped, dropped, receipt, live({ manualEdits: { draft: "手動" } }), client).manualEdits, {});
});

test("取り消しは受付前の試行だけを前の引き継ぎへ戻す", () => {
  const first = acceptYourokuInheritance(...(() => {
    const begun = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
    return [begun, begun, receipt, live(), client];
  })());
  const second = beginYourokuInheritance(first, { keepEditing: true, runId: "child", source: null, target: childTarget, editor: null });
  assert.equal(second.previous, first);
  assert.equal(cancelYourokuInheritance(second, second), first);
  assert.equal(cancelYourokuInheritance(first, second), first);
  assert.equal(cancelYourokuInheritance(first, first), first, "受付済みは取り消さない");
});

test("画面移動では送信元か予定どおりの結果の run でだけ引き継ぎを残す", () => {
  const begun = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  const accepted = acceptYourokuInheritance(begun, begun, receipt, live(), client);
  assert.equal(keepYourokuInheritanceOnNavigation(null, { client, runId: "parent", runState: { kind: "idle" } }), null);
  assert.equal(keepYourokuInheritanceOnNavigation(accepted, { client, runId: "parent", runState: { kind: "idle" } }), accepted);
  assert.equal(keepYourokuInheritanceOnNavigation(accepted, { client, runId: "child", runState: { kind: "loading", target: receipt.target } }), accepted);
  assert.equal(keepYourokuInheritanceOnNavigation(accepted, { client, runId: "child", runState: { kind: "loading", target: { ...receipt.target, activation: Symbol("other") } } }), null);
  assert.equal(keepYourokuInheritanceOnNavigation(accepted, { client, runId: "other", runState: { kind: "idle" } }), null);
});

test("下書きの種は受付した結果の run と Artifact にだけ渡し、手動入力からの引き継ぎは今の手動編集を使う", () => {
  const manualStart = beginYourokuInheritance(null, { keepEditing: true, runId: null, source: null, target: null, editor: null });
  const manualAccepted = acceptYourokuInheritance(manualStart, manualStart, { ...receipt, parentRunId: null }, live({ runId: null, target: null, editor: null, manualEdits: { draft: "受付時" } }), client);
  const childSource = { runId: "child", artifactId: "artifact-child", draft: generated };
  assert.equal(yourokuInheritanceReachedRun(manualAccepted, childReady), true);
  assert.equal(yourokuInheritsManual(manualAccepted, childReady), true);
  assert.deepEqual(yourokuInheritanceSeed(manualAccepted, childReady, childTarget, childSource, { draft: "今の手動" }), { target: childTarget, value: { ...generated, draft: "今の手動" } });
  assert.equal(yourokuInheritanceSeed(manualAccepted, childReady, { ...childTarget, artifactId: "other" }, childSource, {}), undefined);
  assert.equal(yourokuInheritanceSeed(manualAccepted, { kind: "loading", target: receipt.target }, childTarget, childSource, {}), undefined);
  assert.equal(yourokuInheritanceSeed({ ...manualAccepted, keepEditing: false }, childReady, childTarget, childSource, {}), undefined);
  const editorStart = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  const editorAccepted = acceptYourokuInheritance(editorStart, editorStart, receipt, live(), client);
  assert.equal(yourokuInheritsManual(editorAccepted, childReady), false);
  assert.deepEqual(yourokuInheritanceSeed(editorAccepted, childReady, childTarget, childSource, { draft: "無関係" }), { target: childTarget, value: edited });
});

test("編集元のエディタの値だけを記憶し、変化がなければ同じ値を返す", () => {
  const begun = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  const remembered = rememberYourokuEditorValue(begun, readyEditor(fromTarget, edited));
  assert.equal(remembered.value, edited);
  assert.equal(rememberYourokuEditorValue(remembered, readyEditor(fromTarget, edited)), remembered);
  assert.equal(rememberYourokuEditorValue(begun, readyEditor(childTarget, edited)), begun);
  assert.equal(rememberYourokuEditorValue(begun, { kind: "loading", target: fromTarget }), begun);
  assert.equal(rememberYourokuEditorValue(null, readyEditor(fromTarget, edited)), null);
});

test("予定どおりの run への PUSH だけを許す", () => {
  const begun = beginYourokuInheritance(null, { keepEditing: true, runId: "parent", source: parentSource, target: fromTarget, editor: null });
  const accepted = acceptYourokuInheritance(begun, begun, receipt, live(), client);
  assert.equal(yourokuRunChangeAllowed(accepted, "?runId=parent", "?runId=child", "PUSH"), true);
  assert.equal(yourokuRunChangeAllowed(accepted, "?runId=parent", "?runId=child", "POP"), false);
  assert.equal(yourokuRunChangeAllowed(accepted, "?runId=parent", "?runId=other", "PUSH"), false);
  assert.equal(yourokuRunChangeAllowed(begun, "?runId=parent", "?runId=child", "PUSH"), false);
  assert.equal(yourokuRunChangeAllowed(null, "?runId=parent", "?runId=child", "PUSH"), false);
});
