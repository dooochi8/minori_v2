import assert from "node:assert/strict";
import test from "node:test";

import { MAIL_REPLY_FIXTURES } from "../packages/contracts/dist/index.js";
import {
  activeMailEdit, attachMailSource, createMailEditBuffers, editMailBuffer,
  mailBuffersHaveContent, mailRunLocation, observeMailRun, rememberMailResult,
} from "../apps/client/dist/types/app/mail-compose/generation-model.js";
import { mailNavigationDiscardsInput } from "../apps/client/dist/types/app/mail-compose/model.js";

const original = MAIL_REPLY_FIXTURES[0].draft;
function run(id = "mail-one", overrides = {}) {
  return { runId: id, organizationId: "garden-two", userId: "owner", featureId: "mail", status: "succeeded", settlementStatus: "settled", outcome: { kind: "completed", code: null }, result: { kind: "text", reference: `artifact-${id}`, content: JSON.stringify(original) }, artifactIds: [], ...overrides };
}
const observe = (record) => observeMailRun({ kind: "ready", run: record }, record.runId);

test("構造化メールはcompletedと本文・精算状態を確認し、原文の空白を消さない", () => {
  const draft = { subject: "  件名  ", body: "\n 本文🌱 \n" };
  for (const settlementStatus of ["settled", "reconciliation_pending"]) {
    const result = observe(run("mail-one", { settlementStatus, result: { kind: "text", reference: "a", content: JSON.stringify(draft) } }));
    assert.equal(result.kind, "completed");
    assert.deepEqual(result.original, draft);
    assert.equal(result.settlementPending, settlementStatus === "reconciliation_pending");
  }
  for (const overrides of [
    { outcome: null }, { outcome: { kind: "failed", code: null } }, { featureId: "seisaku" },
    { settlementStatus: "not_started" }, { result: null },
    { result: { kind: "text", reference: "a", content: "plain legacy text" } },
    { result: { kind: "text", reference: "a", content: '{"subject":"","body":""}' } },
  ]) assert.equal(observe(run("mail-one", overrides)).kind, "error");
});

test("empty・refused・failed・cancelled・受付不明を完成と区別する", () => {
  for (const kind of ["empty", "refused", "failed", "cancelled"]) {
    const result = observe(run("mail-one", { status: kind === "cancelled" ? "cancelled" : "failed", result: null, outcome: { kind, code: null } }));
    assert.equal(result.kind, kind);
    assert.equal(activeMailEdit(createMailEditBuffers(), result), null);
  }
  const unknown = observe(run("mail-one", { status: "running", result: null, outcome: null, settlementStatus: "reconciliation_pending" }));
  assert.equal(unknown.kind, "acceptance_unknown");
  assert.equal(observeMailRun({ kind: "acceptance_unknown" }, null).kind, "acceptance_unknown");
  assert.equal(observe(run("mail-one", { status: "queued", result: null, outcome: null, settlementStatus: "not_started" })).kind, "waiting");
});

test("生成前の手動編集と各Runの編集を独立に保ち、再取得で上書きしない", () => {
  const manual = { kind: "manual" };
  let buffers = createMailEditBuffers();
  buffers = editMailBuffer(buffers, manual, "subject", "手入力の件名");
  buffers = editMailBuffer(buffers, manual, "body", "手入力の本文");
  const first = observe(run());
  buffers = rememberMailResult(buffers, first);
  buffers = editMailBuffer(buffers, first, "body", "  編集した本文🌱\n");
  const firstEdit = activeMailEdit(buffers, first);
  assert.equal(firstEdit.revision, 1);
  assert.deepEqual(first.original, original);
  assert.equal(rememberMailResult(buffers, first), buffers);
  assert.deepEqual(activeMailEdit(buffers, manual).draft, { subject: "手入力の件名", body: "手入力の本文" });
  const second = observe(run("mail-two"));
  buffers = rememberMailResult(buffers, second);
  buffers = editMailBuffer(buffers, second, "subject", "新しい件名");
  assert.deepEqual(activeMailEdit(buffers, first), firstEdit);
  assert.equal(activeMailEdit(buffers, second).draft.subject, "新しい件名");
  assert.equal(first.original.subject, original.subject);
  buffers = editMailBuffer(buffers, second, "body", "");
  const blank = activeMailEdit(buffers, second);
  assert.equal(blank.revision, 2);
  assert.equal(blank.draft.body, "");
  assert.equal(activeMailEdit(rememberMailResult(buffers, second), second).draft.body, "");
  assert.equal(mailBuffersHaveContent(buffers), true);
});

test("未認可・読込中・旧Runの遅延結果では保持中の本文と操作を返さない", () => {
  const completed = observe(run());
  let buffers = rememberMailResult(createMailEditBuffers(), completed);
  buffers = editMailBuffer(buffers, completed, "body", "非公開の編集");
  for (const observation of [
    observeMailRun({ kind: "loading" }, "mail-one"),
    observeMailRun({ kind: "ready", run: run() }, "mail-two"),
    observeMailRun({ kind: "error", reason: "unauthorized" }, "mail-one"),
    observeMailRun({ kind: "error", reason: "forbidden" }, "mail-one"),
  ]) {
    assert.equal(activeMailEdit(buffers, observation), null);
    assert.equal(editMailBuffer(buffers, observation, "body", "上書き不可"), buffers);
  }
  assert.equal(activeMailEdit(buffers, completed).draft.body, "非公開の編集");
});

test("legacy元出力は本文が厳密に空のときだけ全体取込し、件名を推測しない", () => {
  const manual = { kind: "manual" };
  let buffers = editMailBuffer(createMailEditBuffers(), manual, "subject", "既存件名");
  buffers = attachMailSource(buffers, manual, "件名のような行\n本文のような行");
  assert.deepEqual(activeMailEdit(buffers, manual).draft, { subject: "既存件名", body: "件名のような行\n本文のような行" });
  assert.equal(attachMailSource(buffers, manual, "別の出力"), buffers);
  buffers = editMailBuffer(buffers, manual, "body", " ");
  assert.equal(attachMailSource(buffers, manual, "別の出力"), buffers);
});

test("結果の往復URLは園と他queryを保ち、初回の同園追加で入力破棄としない", () => {
  const current = { pathname: "/ai/mail", search: "?unrelated=1" };
  const accepted = { pathname: "/ai/mail", search: "?unrelated=1&runId=mail-one&organizationId=garden-two" };
  assert.equal(mailNavigationDiscardsInput(current, accepted, "garden-two"), false);
  assert.equal(mailNavigationDiscardsInput(accepted, { ...accepted, search: "?runId=mail-two&organizationId=garden-two" }, "garden-two"), false);
  assert.equal(mailNavigationDiscardsInput(accepted, { ...accepted, search: "?runId=mail-two&organizationId=other" }, "garden-two"), true);
  assert.equal(mailNavigationDiscardsInput(accepted, { ...accepted, pathname: "/runs" }, "garden-two"), true);
  const returned = new URLSearchParams(mailRunLocation(accepted.search, "mail-two").slice(1));
  assert.equal(returned.get("organizationId"), "garden-two");
  assert.equal(returned.get("runId"), "mail-two");
  assert.equal(returned.get("unrelated"), "1");
  assert.equal(new URLSearchParams(mailRunLocation(accepted.search, null).slice(1)).has("runId"), false);
});
