import assert from "node:assert/strict";
import test from "node:test";
import { mailAcceptedRunNavigation, mailEditorSeed, mailEditorNeedsSave } from "../apps/client/dist/types/app/mail-compose/editor-handoff.js";
const location = (search, pathname = "/ai/mail") => ({ pathname, search });
test("メール生成自身の同園PUSHだけを引継ぎ先へ束縛する", () => {
  assert.equal(mailAcceptedRunNavigation(location("?keep=a"), location("?keep=a&runId=new&organizationId=garden"), "PUSH", null, "garden"), "new");
  const before = location("?runId=old&organizationId=garden&keep=a");
  const after = location("?runId=new&organizationId=garden&keep=a");
  assert.equal(mailAcceptedRunNavigation(before, after, "PUSH", "old", "garden"), "new");
  for (const action of ["POP", "REPLACE"]) assert.equal(mailAcceptedRunNavigation(before, after, action, "old", "garden"), null);
  for (const next of [location("?runId=new&organizationId=other&keep=a"), location("?runId=old&organizationId=garden&keep=a"), location("?runId=new&organizationId=garden&keep=b"), location(after.search, "/runs")]) assert.equal(mailAcceptedRunNavigation(before, next, "PUSH", "old", "garden"), null);
  assert.equal(mailAcceptedRunNavigation(before, after, "PUSH", "another-source", "garden"), null);
});
test("引継ぎは確認済みの対応Runとtargetへ結び、空欄と空白を保持する", () => {
  const target = { artifactId: "artifact", activation: Symbol("mail") };
  const value = { subject: "", body: " \n🌱\n " };
  const attempt = { fromRunId: "old", acceptedRunId: "new", value };
  assert.deepEqual(mailEditorSeed(attempt, "new", target), { target, value });
  assert.equal(mailEditorSeed(attempt, "other", target), undefined);
  assert.equal(mailEditorSeed({ ...attempt, value: null }, "new", target), undefined);
  assert.equal(mailEditorSeed(null, "new", target), undefined);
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
  assert.equal(mailEditorNeedsSave(edited, { kind: "unavailable", target }, true), false);
});
