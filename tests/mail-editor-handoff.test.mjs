import assert from "node:assert/strict";
import test from "node:test";
import { mailEditorCanSwitch, mailEditorSeed, mailEditorNeedsSave } from "../apps/client/dist/types/app/mail-compose/editor-handoff.js";
test("引継ぎは同期receiptのactivationと成功artifactへ束縛し、空欄と空白を保持する", () => {
  const client = {};
  const target = { client, artifactId: "artifact", activation: Symbol("editor") };
  const runTarget = { client, runId: "new", activation: Symbol("run") };
  const value = { subject: "", body: " \n🌱\n " };
  const attempt = { receipt: { target: runTarget, parentRunId: "old" }, value };
  const state = { kind: "ready", target: runTarget, run: { status: "succeeded", outcome: { kind: "completed" }, result: { kind: "text", reference: "artifact" } } };
  assert.deepEqual(mailEditorSeed(attempt, state, target), { target, value });
  const { kind: _kind, ...parsedTextResult } = state.run.result;
  assert.deepEqual(mailEditorSeed(attempt, { ...state, run: { ...state.run, result: parsedTextResult } }, target), { target, value });
  assert.equal(mailEditorSeed(attempt, { ...state, run: { ...state.run, result: null } }, target), undefined);
  assert.equal(mailEditorSeed(attempt, { ...state, run: { ...state.run, result: { ...parsedTextResult, kind: "image" } } }, target), undefined);
  assert.equal(mailEditorSeed(attempt, { ...state, target: { ...runTarget, activation: Symbol("returned-A") } }, target), undefined);
  assert.equal(mailEditorSeed(attempt, state, { ...target, artifactId: "other" }), undefined);
  assert.equal(mailEditorSeed(attempt, state, { ...target, client: {} }), undefined);
  for (const kind of ["idle", "loading", "observation_failed", "error", "acceptance_unknown"]) assert.equal(mailEditorSeed(attempt, { ...state, kind }, target), undefined);
  assert.equal(mailEditorSeed({ ...attempt, receipt: null }, state, target), undefined);
  assert.equal(mailEditorSeed({ ...attempt, value: null }, state, target), undefined);
  assert.equal(mailEditorSeed(null, state, target), undefined);
});

test("dirty:falseでも全editor操作が終了するまで切替を許可しない", () => {
  const target = { activation: Symbol("editor") };
  const ready = { kind: "ready", target, value: { subject: "", body: "\n" }, revision: 2, dirty: false, operation: null };
  assert.equal(mailEditorCanSwitch(ready, target, false), true);
  for (const operation of ["autosave", "save", "restore", "share", "copy", "revoke"]) assert.equal(mailEditorCanSwitch({ ...ready, operation }, target, false), false);
  assert.equal(mailEditorCanSwitch({ ...ready, dirty: true }, target, false), false);
  assert.equal(mailEditorCanSwitch(ready, target, true), false);
  assert.equal(mailEditorCanSwitch(ready, { ...target }, false), false);
  for (const kind of ["loading", "unavailable"]) assert.equal(mailEditorCanSwitch({ kind, target }, target, false), false);
  assert.equal(mailEditorCanSwitch(null, target, false), false);
});

test("自動保存中に値を戻しても、改訂の保存確認まで結果切替を待つ", () => {
  const target = { activation: Symbol("mail") };
  const ready = (value, revision = 1, dirty = false) => ({ kind: "ready", target, value, revision, draftId: "d", dirty });
  const original = ready({ subject: "件名", body: "本文" });
  const edited = ready({ subject: "件名", body: "変更" }, 1, true);
  assert.equal(mailEditorNeedsSave(null, original, false), false);
  assert.equal(mailEditorNeedsSave(original, edited, false), true);
  assert.equal(mailEditorNeedsSave(edited, original, true), true);
  assert.equal(mailEditorNeedsSave(original, original, true), true);
  const stillDirty = ready(original.value, 2, true);
  assert.equal(mailEditorNeedsSave(original, stillDirty, true), true);
  assert.equal(mailEditorNeedsSave(stillDirty, ready(original.value, 3), true), false);
  assert.equal(mailEditorNeedsSave(edited, { kind: "unavailable", target }, true), true);
  assert.equal(mailEditorNeedsSave(edited, { kind: "loading", target }, true), true);
  assert.equal(mailEditorNeedsSave(edited, { kind: "unavailable", target: {} }, true), false);
});
