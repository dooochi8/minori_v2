import assert from "node:assert/strict";
import test from "node:test";
import { mailEditorCanSwitch, mailEditorSeed, mailEditorNeedsSave, mailAttemptOwnsSelection, reconcileMailAttempt, mailAcceptanceNavigation, mailNavigationChangesTarget } from "../apps/client/dist/types/app/mail-compose/editor-handoff.js";
import { createTextEditorTarget, textEditorLoading, textEditorState, textEditorUnavailable, withEditBeforeReload } from "../apps/client/dist/types/app/shared-form/persistent-editor-model.js";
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

const mailScope = { featureId: "mail", organizationId: "garden", userId: "user" };
const openMailTarget = () => createTextEditorTarget({ scope: mailScope }, "artifact");
function mailState(target, value, { revision = 1, unsaved = false, operation = null } = {}) {
  const saved = JSON.stringify(unsaved ? { ...value, body: `${value.body}（保存済み）` } : value);
  const document = { id: "draft", artifact_id: "artifact", organization_id: "garden", user_id: "user", feature_id: "mail", revision, text: saved };
  return textEditorState(target, document, JSON.stringify(value), operation);
}

test("保存済みでも全editor操作が終了するまで切替を許可しない", () => {
  const target = openMailTarget();
  const value = { subject: "", body: "\n" };
  const ready = (options) => mailState(target, value, options);
  assert.equal(mailEditorCanSwitch(ready(), target, false), true);
  for (const operation of ["autosave", "save", "restore", "share", "copy", "revoke"]) assert.equal(mailEditorCanSwitch(ready({ operation }), target, false), false);
  assert.equal(mailEditorCanSwitch(ready({ unsaved: true }), target, false), false);
  assert.equal(mailEditorCanSwitch(ready(), target, true), false);
  assert.equal(mailEditorCanSwitch(ready(), { ...target }, false), false);
  for (const state of [textEditorLoading(target), textEditorUnavailable(ready())]) assert.equal(mailEditorCanSwitch(state, target, false), false);
  assert.equal(mailEditorCanSwitch(null, target, false), false);
});

test("自動保存中に値を戻しても、改訂の保存確認まで結果切替を待つ", () => {
  const target = openMailTarget();
  const ready = (value, revision = 1, unsaved = false) => mailState(target, value, { revision, unsaved });
  const original = ready({ subject: "件名", body: "本文" });
  const edited = ready({ subject: "件名", body: "変更" }, 1, true);
  assert.equal(mailEditorNeedsSave(null, original, false), false);
  assert.equal(mailEditorNeedsSave(original, edited, false), true);
  assert.equal(mailEditorNeedsSave(edited, original, true), true);
  assert.equal(mailEditorNeedsSave(original, original, true), true);
  assert.equal(mailEditorNeedsSave(original, ready({ subject: "別の件名", body: "本文" }), false), true, "改訂が同じまま件名が変わったら、保存の確認を待つ");
  const stillUnsaved = ready(original.value, 2, true);
  assert.equal(mailEditorNeedsSave(original, stillUnsaved, true), true);
  assert.equal(mailEditorNeedsSave(stillUnsaved, ready(original.value, 3), true), false);
  assert.equal(mailEditorNeedsSave(edited, textEditorUnavailable(edited), true), true);
  assert.equal(mailEditorNeedsSave(edited, textEditorUnavailable(edited), false), true);
  assert.equal(mailEditorNeedsSave(original, textEditorUnavailable(original), false), false);
  assert.equal(mailEditorNeedsSave(edited, textEditorLoading(target), true), true);
  assert.equal(mailEditorNeedsSave(edited, textEditorLoading(openMailTarget()), true), false);
});

function mailStateAfterReload() {
  const target = openMailTarget();
  const value = { subject: "件名", body: "保存済みの本文" };
  const edit = { target, text: JSON.stringify({ ...value, body: "残した編集" }) };
  return { target, edit, saved: mailState(target, value), loading: textEditorLoading(target) };
}

test("再読込の前の編集が残っている間は切替を待ち、破棄したら許可する", () => {
  const { target, edit, saved } = mailStateAfterReload();
  assert.equal(mailEditorCanSwitch(withEditBeforeReload(saved, edit), target, false), false);
  assert.equal(mailEditorCanSwitch(withEditBeforeReload(saved, null), target, false), true);
});

test("再読込の前の編集が残っていても、破棄した後も、版の保存を求めない", () => {
  const { edit, saved, loading } = mailStateAfterReload();
  const keeping = withEditBeforeReload(saved, edit);
  assert.equal(mailEditorNeedsSave(withEditBeforeReload(loading, edit), keeping, false), false);
  assert.equal(mailEditorNeedsSave(keeping, withEditBeforeReload(saved, null), false), false);
});

test("別の対象の再読込の前の編集は、切替を待たせない", () => {
  const { target, edit, saved } = mailStateAfterReload();
  assert.equal(mailEditorCanSwitch(withEditBeforeReload(saved, { ...edit, target: openMailTarget() }), target, false), true);
});

test("受付後に元の手動画面や親Runへ戻ったら次の生成を妨げるattemptを失効する", () => {
  const owner = { scope: { organizationId: "garden" } };
  for (const parentRunId of [null, "parent"]) {
    const attempt = { owner, parentRunId, receipt: null, enteredResult: false };
    assert.equal(mailAttemptOwnsSelection(attempt, owner, parentRunId), true);
    attempt.receipt = { target: { client: owner, runId: "child" }, parentRunId };
    assert.equal(mailAttemptOwnsSelection(attempt, owner, parentRunId), true, "予定遷移の前は元選択を保持");
    assert.equal(mailAttemptOwnsSelection(attempt, owner, "child"), true);
    attempt.enteredResult = true;
    assert.equal(mailAttemptOwnsSelection(attempt, owner, parentRunId), false, "結果到達後の戻り操作では旧attemptを採用しない");
    assert.equal(mailAttemptOwnsSelection(attempt, owner, "other"), false);
    assert.equal(mailAttemptOwnsSelection(attempt, {}, "child"), false);
  }
});

test("attemptの照合は結果到達を一度だけ記録し、選択外・終了した観測では失効させ、変化がなければ同じ値を返す", () => {
  const owner = { scope: { organizationId: "garden" } };
  const target = { client: owner, runId: "child" };
  const accepted = { id: Symbol("attempt"), owner, parentRunId: "parent", receipt: { target, parentRunId: "parent" }, enteredResult: false, value: null };
  const waiting = { kind: "loading", target: { client: owner, runId: "parent" } };
  assert.equal(reconcileMailAttempt(null, owner, "parent", waiting, "waiting"), null);
  assert.equal(reconcileMailAttempt(accepted, owner, "parent", waiting, "waiting"), accepted, "予定遷移の前は同じattemptを保つ");
  const entered = reconcileMailAttempt(accepted, owner, "child", { kind: "loading", target }, "waiting");
  assert.notEqual(entered, accepted);
  assert.deepEqual({ ...entered }, { ...accepted, enteredResult: true });
  assert.equal(accepted.enteredResult, false, "元のattemptは書き換えない");
  assert.equal(reconcileMailAttempt(entered, owner, "child", { kind: "loading", target }, "completed"), entered);
  assert.equal(reconcileMailAttempt(entered, owner, "parent", waiting, "completed"), null, "結果到達後に親Runへ戻ったら失効");
  assert.equal(reconcileMailAttempt(accepted, owner, "other", waiting, "waiting"), null);
  assert.equal(reconcileMailAttempt(accepted, {}, "parent", waiting, "waiting"), null);
  for (const kind of ["error", "empty", "refused", "failed", "cancelled"])
    assert.equal(reconcileMailAttempt(accepted, owner, "parent", waiting, kind), null, kind);
  const manual = { ...accepted, parentRunId: null, receipt: null };
  assert.equal(reconcileMailAttempt(manual, owner, null, { kind: "idle" }, "manual"), manual);
});

test("受付の予定遷移はqueryを同じ方法で正規化し、Routerのhash解除を許す", () => {
  const owner = { scope: { organizationId: "garden" } };
  const attempt = { owner, sourceSearch: "note=a+b&tag=1&tag=2", receipt: { target: { client: owner, runId: "child" } } };
  const current = { pathname: "/ai/mail", search: "?note=a%20b&tag=1&tag=2", hash: "#mail-input-title" };
  const next = { pathname: "/ai/mail", search: "?note=a+b&tag=1&tag=2&runId=child&organizationId=garden", hash: "" };
  assert.equal(mailAcceptanceNavigation(attempt, owner, current, next), true);
  for (const changed of [{ ...next, pathname: "/runs" }, { ...next, search: next.search + "&extra=1" }, { ...next, search: next.search.replace("runId=child", "runId=other") }, { ...next, search: next.search.replace("organizationId=garden", "organizationId=other") }, { ...next, hash: "#other" }])
    assert.equal(mailAcceptanceNavigation(attempt, owner, current, changed), false);
  assert.equal(mailAcceptanceNavigation(attempt, {}, current, next), false);
  assert.equal(mailAcceptanceNavigation({ ...attempt, receipt: null }, owner, current, next), false);
});

test("受付確認は最新committedの無関係queryを保持し、元Runとscopeの境界を維持する", () => {
  const owner = { scope: { organizationId: "garden" } };
  for (const parentRunId of [null, "parent"]) {
    const source = new URLSearchParams("display=small&remove=obsolete&tag=old-one&tag=old-two&untouched=%20keep%20");
    if (parentRunId) { source.set("runId", parentRunId); source.set("organizationId", "garden"); }
    const attempt = { owner, parentRunId, sourceSearch: source.toString(), receipt: { target: { client: owner, runId: "child" }, parentRunId } };
    const latest = new URLSearchParams(source);
    latest.set("display", "large"); latest.delete("remove"); latest.set("added", "panel"); latest.delete("tag"); latest.append("tag", "new-one"); latest.append("tag", "new-two");
    const current = { pathname: "/ai/mail", search: "?" + latest, hash: "#mail-input-title" };
    const accepted = new URLSearchParams(latest); accepted.set("runId", "child"); accepted.set("organizationId", "garden");
    const next = { pathname: "/ai/mail", search: "?" + accepted, hash: "" };
    assert.equal(mailAcceptanceNavigation(attempt, owner, current, next), true, "開始時ではなく現在のqueryを保つ予定遷移");
    const stale = new URLSearchParams(source); stale.set("runId", "child"); stale.set("organizationId", "garden");
    assert.equal(mailAcceptanceNavigation(attempt, owner, current, { ...next, search: "?" + stale }), false, "古い表示queryへ巻き戻さない");
    for (const [key, value] of [["runId", "different"], ["organizationId", "other-garden"], ["sourceRunId", "other-source"]]) {
      const changed = new URLSearchParams(latest); changed.set(key, value);
      assert.equal(mailAcceptanceNavigation(attempt, owner, { ...current, search: "?" + changed }, next), false, "別targetを旧receiptで許可しない");
    }
    assert.equal(mailAcceptanceNavigation({ ...attempt, receipt: null }, owner, current, next), false);
    assert.equal(mailAcceptanceNavigation(attempt, {}, current, next), false);
    assert.equal(mailAcceptanceNavigation(attempt, owner, current, { ...next, search: next.search + "&extra=uncommitted" }), false);
  }
});


test("処理中のtarget判定は表示queryとhashを許し、保護キーの値列変更を拒む", () => {
  const current = { pathname: "/ai/mail", search: "?runId=parent&organizationId=garden&sourceRunId=source&tag=old&tag=two", hash: "#old" };
  assert.equal(mailNavigationChangesTarget(current, { ...current, search: "?runId=parent&organizationId=garden&sourceRunId=source&display=large&tag=new&tag=two", hash: "#new" }), false);
  assert.equal(mailNavigationChangesTarget(current, { ...current, pathname: "/runs" }), true);
  for (const key of ["runId", "organizationId", "sourceRunId"]) {
    for (const change of [p => p.delete(key), p => p.set(key, ""), p => p.set(key, "other"), p => p.append(key, p.get(key))]) {
      const changed = new URLSearchParams(current.search); change(changed);
      assert.equal(mailNavigationChangesTarget(current, { ...current, search: "?" + changed }), true, key);
    }
    const duplicate = new URLSearchParams(current.search); duplicate.append(key, "other");
    const reversed = new URLSearchParams(duplicate); reversed.delete(key); reversed.append(key, "other"); reversed.append(key, new URLSearchParams(current.search).get(key));
    assert.equal(mailNavigationChangesTarget({ ...current, search: "?" + duplicate }, { ...current, search: "?" + reversed }), true);
  }
  const absent = { pathname: "/ai/mail", search: "?tag=old" };
  for (const key of ["runId", "organizationId", "sourceRunId"]) assert.equal(mailNavigationChangesTarget(absent, { ...absent, search: "?tag=old&" + key + "=" }), true);
});
