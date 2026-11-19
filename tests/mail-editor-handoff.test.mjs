import assert from "node:assert/strict";
import test from "node:test";
import { mailEditorCanSwitch, mailEditorSeed, mailEditorNeedsSave, mailAttemptOwnsSelection, reconcileMailAttempt, mailAcceptanceNavigation, mailNavigationChangesTarget } from "../apps/client/dist/types/app/mail-compose/editor-handoff.js";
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
