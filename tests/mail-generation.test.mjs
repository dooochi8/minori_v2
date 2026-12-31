import assert from "node:assert/strict";
import test from "node:test";

import { MAIL_REPLY_FIXTURES } from "../packages/contracts/dist/index.js";
import {
  attachMailSource, createMailManualEdit, editMailManualField,
  mailRunLocation, mailSubmissionChangesNotice, mailSourceLocation, mailKeptEditTargets, observeMailRun, rememberMailArtifact, selectMailGarden, mailResultScopeInvalid,
} from "../apps/client/dist/types/app/mail-compose/generation-model.js";
import { mailGenerationNotice, mailKeptEditsLead, mailNoticeAction } from "../apps/client/dist/types/app/mail-compose/copy.js";
import { textRequestRejectionNotice, textUnconfirmedMessage } from "../apps/client/dist/types/app/text-generation/copy.js";
import { textSubmissionKeptInput } from "../apps/client/dist/types/app/text-generation/submission.js";
import { classifyTextSubmissionFailure } from "../apps/client/dist/types/app/text-generation/hooks.js";
import { mailNavigationClearsResult, mailNavigationDiscardsInput } from "../apps/client/dist/types/app/mail-compose/model.js";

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
    assert.deepEqual(rememberMailArtifact([], result), []);
  }
  const unknown = observe(run("mail-one", { status: "running", result: null, outcome: null, settlementStatus: "reconciliation_pending" }));
  assert.deepEqual(unknown, { kind: "settlement_unknown", runId: "mail-one" });
  for (const kind of ["failed", "cancelled"]) {
    const pending = observe(run("mail-one", { status: kind, result: null, outcome: { kind, code: null }, settlementStatus: "reconciliation_pending" }));
    assert.deepEqual(pending, { kind: "settlement_unknown", runId: "mail-one" }, kind);
  }
  assert.equal(observeMailRun({ kind: "acceptance_unknown" }, null).kind, "acceptance_unknown");
  assert.deepEqual(observeMailRun({ kind: "acceptance_unknown" }, "mail-parent"), { kind: "acceptance_unknown", runId: "mail-parent" });
  assert.equal(observe(run("mail-one", { status: "queued", result: null, outcome: null, settlementStatus: "not_started" })).kind, "waiting");
});

test("生成後の編集値は共通Editorへ任せ、メール側にはRunとartifactだけを残す", () => {
  const first = observe(run());
  let artifacts = rememberMailArtifact([], first);
  assert.deepEqual(artifacts, [{ runId: "mail-one", artifactId: "artifact-mail-one" }]);
  assert.equal(rememberMailArtifact(artifacts, first), artifacts);
  artifacts = rememberMailArtifact(artifacts, observe(run("mail-two")));
  assert.equal(artifacts.length, 2);
  assert.equal(Object.hasOwn(artifacts[0], "text"), false);
  assert.equal(Object.hasOwn(artifacts[0], "draft"), false);
  assert.deepEqual(first.original, original);
});

test("戻る先の結果は開いた順の番号で示し、いま開いている結果を除き、番号は切り替えや追加で変わらない", () => {
  const artifacts = ["mail-one", "mail-two", "mail-three"].reduce((list, id) => rememberMailArtifact(list, observe(run(id))), []);
  const one = { runId: "mail-one", position: 1 };
  const two = { runId: "mail-two", position: 2 };
  const three = { runId: "mail-three", position: 3 };
  assert.deepEqual(mailKeptEditTargets(artifacts, "mail-three", false), { kind: "results", currentPosition: 3, results: [one, two] });
  assert.deepEqual(mailKeptEditTargets(artifacts, "mail-one", true), { kind: "results_and_manual", currentPosition: 1, results: [two, three] });
  assert.deepEqual(mailKeptEditTargets(artifacts, null, false), { kind: "results", currentPosition: null, results: [one, two, three] });
  assert.deepEqual(mailKeptEditTargets(artifacts, "mail-failed", false), { kind: "results", currentPosition: null, results: [one, two, three] });
  assert.equal(rememberMailArtifact(artifacts, observe(run("mail-two"))), artifacts);
  const grown = rememberMailArtifact(artifacts, observe(run("mail-four")));
  assert.deepEqual(mailKeptEditTargets(grown, "mail-four", false), { kind: "results", currentPosition: 4, results: [one, two, three] });
});

test("戻る先がいま開いている結果だけなら、手動編集の有無で手動編集だけを示すか何も出さない", () => {
  const only = rememberMailArtifact([], observe(run("mail-one")));
  assert.deepEqual(mailKeptEditTargets(only, "mail-one", true), { kind: "manual" });
  assert.equal(mailKeptEditTargets(only, "mail-one", false), null);
  assert.deepEqual(mailKeptEditTargets([], null, true), { kind: "manual" });
  assert.equal(mailKeptEditTargets([], null, false), null);
});

test("保持している編集の説明は、出すリンクの種類に合わせて戻り先といま開いている結果の番号を示す", () => {
  const results = [{ runId: "mail-one", position: 1 }];
  assert.equal(mailKeptEditsLead({ kind: "results", currentPosition: 2, results }), "ほかの結果の下書きへ戻れます。結果の番号は、この画面で開いた順です。いまは2つ目の結果です。");
  assert.equal(mailKeptEditsLead({ kind: "results_and_manual", currentPosition: 2, results }), "ほかの結果の下書きと生成前の手動編集へ戻れます。結果の番号は、この画面で開いた順です。いまは2つ目の結果です。");
  assert.equal(mailKeptEditsLead({ kind: "results_and_manual", currentPosition: null, results }), "ほかの結果の下書きと生成前の手動編集へ戻れます。結果の番号は、この画面で開いた順です。");
  assert.equal(mailKeptEditsLead({ kind: "manual" }), "生成前の手動編集へ戻れます。");
});

test("未認可・読込中・旧Runの遅延結果を新しい編集対象として登録しない", () => {
  const artifacts = rememberMailArtifact([], observe(run()));
  for (const observation of [
    observeMailRun({ kind: "loading" }, "mail-one"),
    observeMailRun({ kind: "ready", run: run() }, "mail-two"),
    observeMailRun({ kind: "error", reason: "unauthorized" }, "mail-one"),
    observeMailRun({ kind: "error", reason: "forbidden" }, "mail-one"),
  ]) assert.equal(rememberMailArtifact(artifacts, observation), artifacts);
});

test("生成前の手動編集は保持し、legacyの全体取込は本文が厳密に空の場合に限る", () => {
  let edit = editMailManualField(createMailManualEdit(), "subject", "既存件名");
  edit = attachMailSource(edit, "件名のような行\n本文のような行");
  assert.deepEqual(edit.draft, { subject: "既存件名", body: "件名のような行\n本文のような行" });
  assert.equal(attachMailSource(edit, "別の出力"), edit);
  edit = editMailManualField(edit, "body", " ");
  assert.equal(attachMailSource(edit, "別の出力"), edit);
  edit = editMailManualField(edit, "body", "");
  assert.equal(edit.revision, 4);
  assert.equal(edit.draft.body, "");
  assert.equal(edit.draft.subject, "既存件名");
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

test("構造化された履歴結果はsourceを外して同じ本人・園の保存下書きを開く", () => {
  const next = new URLSearchParams(mailSourceLocation("?sourceRunId=mail-one&organizationId=garden-two&keep=1", "mail-one", "garden-two").slice(1));
  assert.equal(next.has("sourceRunId"), false);
  assert.equal(next.get("runId"), "mail-one");
  assert.equal(next.get("organizationId"), "garden-two");
  assert.equal(next.get("keep"), "1");
});

test("履歴source URLも非先頭の所属園へ復元し、園欠落・非所属は拒否する", () => {
  const state = { kind: "ready", gardens: [{ id: "garden-one", name: "園1", slug: "one", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }, { id: "garden-two", name: "園2", slug: "two", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }], selectedGardenId: "garden-one" };
  for (const key of ["sourceRunId", "runId"]) {
    const params = new URLSearchParams({ [key]: "mail-one", organizationId: "garden-two" });
    assert.equal(selectMailGarden(state, params).selectedGardenId, "garden-two");
    assert.equal(mailResultScopeInvalid(state, params), false);
    params.set("organizationId", "not-a-member");
    assert.equal(mailResultScopeInvalid(state, params), true);
    params.delete("organizationId");
    assert.equal(mailResultScopeInvalid(state, params), true);
  }
  assert.equal(selectMailGarden(state, new URLSearchParams()), state);
  assert.equal(mailResultScopeInvalid(state, new URLSearchParams()), false);
});

test("園切替で承認したquery解除だけを一回の確認対象とし、別の移動を許可しない", () => {
  const current = { pathname: "/ai/mail", search: "?sourceRunId=old&organizationId=garden-two&keep=1" };
  assert.equal(mailNavigationClearsResult(current, { pathname: "/ai/mail", search: "?keep=1" }), true);
  for (const next of [
    { pathname: "/runs", search: "?keep=1" },
    { pathname: "/ai/mail", search: "?keep=changed" },
    { pathname: "/ai/mail", search: "?runId=new&organizationId=garden-one&keep=1" },
    { pathname: "/ai/mail", search: "?sourceRunId=other&keep=1" },
  ]) assert.equal(mailNavigationClearsResult(current, next), false);
});


test("受付済み結果の一時取得失敗は受付不明と分け、手動生成へ戻さない", () => {
  const target = { runId: "accepted-run", activation: Symbol("run") };
  const state = { kind: "observation_failed", target, reason: "unavailable" };
  assert.deepEqual(observeMailRun(state, "accepted-run"), { kind: "observation_failed", runId: "accepted-run" });
  assert.deepEqual(rememberMailArtifact([], observeMailRun(state, "accepted-run")), []);
});

test("生成の通知は、処理の失敗と受付不明を別の見出しと次の操作で伝え、結果待ちだけを控えめにする", () => {
  const unknown = mailGenerationNotice({ kind: "acceptance_unknown", runId: null });
  const failed = mailGenerationNotice({ kind: "failed", runId: "mail-one" });
  assert.equal(unknown.title, "受付されたか確認できません");
  assert.equal(failed.title, "返信文面を作成できませんでした");
  assert.match(unknown.message, /二重/u);
  assert.match(failed.message, /もう一度生成/u);
  assert.doesNotMatch(failed.message, /受付|二重/u);
  for (const kind of ["empty", "refused", "cancelled"]) {
    const notice = mailGenerationNotice({ kind, runId: "mail-one" });
    assert.equal(notice.needsAttention, true, kind);
    assert.match(notice.message, /もう一度生成/u, kind);
  }
  assert.equal(unknown.needsAttention, true);
  assert.equal(failed.needsAttention, true);
  assert.equal(mailGenerationNotice({ kind: "observation_failed", runId: "mail-one" }).needsAttention, true);
  assert.equal(mailGenerationNotice({ kind: "error", reason: "forbidden" }).needsAttention, true);
  assert.equal(mailGenerationNotice({ kind: "waiting", runId: null }).needsAttention, false);
  const settlement = mailGenerationNotice({ kind: "settlement_unknown", runId: "mail-one" });
  assert.equal(settlement.title, "受付済みの処理結果を確認できません");
  assert.match(settlement.message, /受け付けられています/u);
  assert.equal(settlement.needsAttention, true);
  assert.equal(mailGenerationNotice({ kind: "manual" }), null);
  assert.equal(mailGenerationNotice(observe(run())), null);
});

test("通知の操作は、受付済みの再確認と受付不明の確認・解除を状態ごとに分け、それ以外の通知には付けない", () => {
  assert.deepEqual(mailNoticeAction({ kind: "observation_failed", runId: "mail-one" }, null), { kind: "retry_observation", button: "実行結果を再確認" });
  const confirm = mailNoticeAction({ kind: "acceptance_unknown", runId: null }, "confirm");
  assert.equal(confirm.recovery, "confirm");
  assert.equal(confirm.button, "同じ内容で受付を確認");
  assert.match(confirm.guide, /新しくは生成しません/u);
  const discard = mailNoticeAction({ kind: "acceptance_unknown", runId: null }, "discard");
  assert.equal(discard.recovery, "discard");
  assert.equal(discard.button, "重複の可能性を確認して受付不明を解除");
  assert.match(discard.guide, /前の依頼と重なる/u);
  assert.equal(mailNoticeAction({ kind: "acceptance_unknown", runId: "mail-one" }, null), null);
  for (const observation of [{ kind: "waiting", runId: null }, { kind: "failed", runId: "mail-one" }, { kind: "settlement_unknown", runId: "mail-one" }]) {
    assert.equal(mailNoticeAction(observation, "confirm"), null, observation.kind);
  }
});

test("生成の依頼が送信前に止まったときだけ、通知は変わらないと判定する", () => {
  for (const reason of ["busy", "feature_unavailable", "invalid_parent", "run_selected", "not_ready", "storage_unavailable"]) {
    assert.equal(mailSubmissionChangesNotice({ kind: "rejected", reason }), false, reason);
  }
  for (const reason of ["unauthorized", "forbidden", "conflict", "not_found", "invalid", "unavailable"]) {
    assert.equal(mailSubmissionChangesNotice({ kind: "rejected", reason }), true, reason);
  }
  assert.equal(mailSubmissionChangesNotice({ kind: "acceptance_unknown" }), true);
  assert.equal(mailSubmissionChangesNotice({ kind: "accepted", receipt: {} }), true);
  assert.equal(mailSubmissionChangesNotice({ kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" }), false);
  assert.equal(mailSubmissionChangesNotice({ kind: "suspended_rejected", cause: "feature_suspended", retry: "explicit" }), false, "止めた App の拒否も入力と下書きを残す");
  assert.equal(mailSubmissionChangesNotice({ kind: "superseded" }), false);
  assert.equal(mailSubmissionChangesNotice({ kind: "request_rejected", reason: "invalid", retry: "explicit" }), false);
});

test("生成の依頼が受付されなかったときは、閲覧の失敗・受付不明と別の見出しで、生成していないことと次の操作を伝える", () => {
  const viewing = mailGenerationNotice({ kind: "error", reason: "invalid" });
  const unknown = mailGenerationNotice({ kind: "acceptance_unknown", runId: null });
  for (const reason of ["invalid", "conflict", "not_found", "unavailable"]) {
    const notice = textRequestRejectionNotice({ kind: "request_rejected", reason, retry: "explicit" });
    assert.equal(notice.title, "生成の依頼は受け付けられませんでした", reason);
    assert.notEqual(notice.title, viewing.title, reason);
    assert.notEqual(notice.title, unknown.title, reason);
    assert.match(notice.message, /生成していません/u, reason);
    assert.match(notice.message, /入力はそのまま残っています/u, reason);
    assert.match(notice.message, /もう一度生成/u, reason);
    assert.doesNotMatch(notice.message, /表示できません|二重/u, reason);
  }
  const blocked = textRequestRejectionNotice({ kind: "request_rejected", reason: "invalid", retry: "storage_blocked" });
  assert.match(blocked.message, /生成していません/u);
  assert.doesNotMatch(blocked.message, /もう一度生成/u);
  assert.match(blocked.message, /再試行を停止/u);
});

test("入力を保つ拒否だけを、生成中・受付・受付不明・ほかの拒否と区別する", () => {
  for (const kept of [{ kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" }, { kind: "suspended_rejected", cause: "feature_suspended", retry: "storage_blocked" }, { kind: "request_rejected", reason: "invalid", retry: "explicit" }]) {
    assert.equal(textSubmissionKeptInput(kept), true, kept.kind);
  }
  for (const other of [undefined, { kind: "submitting" }, { kind: "acceptance_unknown" }, { kind: "rejected", reason: "busy" }, { kind: "superseded" }]) {
    assert.equal(textSubmissionKeptInput(other), false, other?.kind ?? "undefined");
  }
});

test("受付されなかった失敗だけを入力を保つ通知にし、受付不明・権限の失敗・受付の再確認・他画面の既定は変えない", () => {
  const classify = (reason, overrides = {}) => classifyTextSubmissionFailure({ reason, mutationMayHaveCommitted: false, delivery: "first", target: "new_run", handling: "keep_input", ...overrides });
  for (const reason of ["invalid", "conflict", "not_found", "unavailable"]) {
    assert.deepEqual(classify(reason), { kind: "request_rejected", reason }, reason);
    assert.deepEqual(classify(reason, { delivery: "confirmation" }), { kind: "error", reason }, `${reason}: 受付不明の再確認では再送を開かない`);
    assert.deepEqual(classify(reason, { handling: "error" }), { kind: "error", reason }, `${reason}: 既定の画面は従来どおり`);
    assert.deepEqual(classify(reason, { mutationMayHaveCommitted: true }), { kind: "acceptance_unknown" }, `${reason}: 受付済みの可能性があれば受付不明`);
  }
  for (const reason of ["invalid", "conflict", "unavailable"]) assert.deepEqual(classify(reason, { target: "regeneration" }), { kind: "request_rejected", reason }, `${reason}: 再生成でも入力を保つ`);
  assert.deepEqual(classify("not_found", { target: "regeneration" }), { kind: "error", reason: "not_found" }, "元の結果がない再生成は、押し直しても通らないので再送を開かない");
  const keepUnknown = { delivery: "confirmation", handling: "keep_input_and_unknown" };
  for (const reason of ["invalid", "conflict", "not_found", "unavailable", "consent_required"]) {
    assert.deepEqual(classify(reason, keepUnknown), { kind: "acceptance_unknown", unconfirmed: reason }, `${reason}: 断られた理由を持ったまま受付不明にとどまる`);
    assert.deepEqual(classify(reason, { ...keepUnknown, delivery: "first" }), { kind: "request_rejected", reason }, `${reason}: 最初の送信が断られたときは、すぐに押し直せる`);
  }
  assert.deepEqual(classify("not_found", { ...keepUnknown, target: "regeneration" }), { kind: "error", reason: "not_found" }, "元の結果がなければ、確かめ直しでも閉じる");
  for (const reason of ["unauthorized", "forbidden"]) assert.deepEqual(classify(reason, keepUnknown), { kind: "error", reason }, `${reason}: 権限の失敗では何も残さない`);
  assert.deepEqual(classify("unknown", keepUnknown), { kind: "acceptance_unknown", unconfirmed: "no_answer" }, "確かめても返事がなければ、返事がないと伝えられるようにする");
  assert.deepEqual(classify("unavailable", { ...keepUnknown, mutationMayHaveCommitted: true }), { kind: "acceptance_unknown", unconfirmed: "no_answer" }, "受付済みの可能性があれば、断られたとは言わない");
  assert.deepEqual(classify("unknown", { ...keepUnknown, delivery: "first" }), { kind: "acceptance_unknown" }, "最初の送信の応答が切れただけでは、確かめたことにしない");
});

test("受付の確かめ直しで分からなかった理由ごとに、原因と次の操作を伝える", () => {
  for (const [reason, cause, next] of [
    ["invalid", "依頼の内容を受け付けられなかったため、受付状況を確認できませんでした。", "「受付不明を解除」を押し、入力を見直してから、もう一度生成してください。"],
    ["conflict", "同じ依頼の受付状態と食い違ったため、受付状況を確認できませんでした。", "「受付不明を解除」を押すと、もう一度生成できます。"],
    ["not_found", "園が見つからないため、受付状況を確認できませんでした。", "「受付不明を解除」を押すと、もう一度生成できます。"],
    ["unavailable", "ログイン状態と園を確認できなかったため、受付状況を確認できませんでした。", "接続を確認して、もう一度「受付状況を確認」を押してください。"],
    ["consent_required", "利用規約とプライバシーポリシーの更新への同意が必要なため、受付状況を確認できませんでした。", "この画面を閉じずに、ブラウザの別の画面で minori を開いて同意してから、もう一度「受付状況を確認」を押してください。"],
    ["no_answer", "受付状況の返事がまだ届きません。時間をおいて、もう一度「受付状況を確認」を押してください。", "待てないときは「受付不明を解除」を押すと、もう一度生成できます。"],
  ]) assert.equal(textUnconfirmedMessage(reason), `${cause}${next}`, reason);
});
