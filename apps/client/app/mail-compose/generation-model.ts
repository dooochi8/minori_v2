import { decodeTextDraft, type MailReplyDraft } from "@minori/contracts";

import { aiRunDetailPath } from "../ai-results/paths.js";
import { selectGarden, type GardenState } from "../garden-model.js";
import type { TextRequestRejection, TextRunState, TextSubmissionRejection, TextSubmissionResult } from "../text-generation/hooks";

export type MailRunObservation =
  | Readonly<{ kind: "manual" }>
  | Readonly<{ kind: "waiting"; runId: string | null }>
  | Readonly<{ kind: "observation_failed"; runId: string }>
  | Readonly<{ kind: "completed"; runId: string; reference: string; original: MailReplyDraft; settlementPending: boolean }>
  | Readonly<{ kind: "empty" | "refused" | "failed" | "cancelled"; runId: string }>
  | Readonly<{ kind: "acceptance_unknown"; runId: string | null }>
  | Readonly<{ kind: "settlement_unknown"; runId: string }>
  | Readonly<{ kind: "error"; reason: string }>;

export function observeMailRun(state: TextRunState<"mail">, runId: string | null): MailRunObservation {
  if (state.kind === "observation_failed") return { kind: "observation_failed", runId: state.target.runId };
  if (state.kind === "error") return state;
  if (state.kind === "acceptance_unknown") return { kind: "acceptance_unknown", runId };
  if (state.kind === "idle" && runId === null) return { kind: "manual" };
  if (state.kind !== "ready" || state.run.runId !== runId) return { kind: "waiting", runId };
  const run = state.run;
  if (run.featureId !== "mail") return { kind: "error", reason: "invalid" };
  if (run.status === "succeeded") {
    const result = run.result;
    if (result === null || result.kind === "image") return { kind: "error", reason: "invalid" };
    const original = decodeTextDraft("mail", result.content);
    if (run.outcome?.kind !== "completed" || original === null || original.subject.trim().length === 0 || original.body.trim().length === 0 || !["settled", "reconciliation_pending"].includes(run.settlementStatus)) return { kind: "error", reason: "invalid" };
    return { kind: "completed", runId: run.runId, reference: result.reference, original, settlementPending: run.settlementStatus === "reconciliation_pending" };
  }
  if (run.settlementStatus === "reconciliation_pending") return { kind: "settlement_unknown", runId: run.runId };
  if (run.outcome !== null && ["failed", "cancelled"].includes(run.status) && run.outcome.kind !== "completed") return { kind: run.outcome.kind, runId: run.runId };
  if (["queued", "running", "streaming"].includes(run.status)) return { kind: "waiting", runId };
  return { kind: "error", reason: "invalid" };
}

export interface MailGenerationNotice {
  readonly title: string;
  readonly message: string;
  readonly needsAttention: boolean;
}

const RETRY_AFTER_SETTLED = "材料を確認して、生成ボタンからもう一度生成してください。";

const errorMessages: Readonly<Record<string, string>> = {
  unauthorized: "ログイン状態を確認できません。ログインし直してください。",
  forbidden: "現在の本人・園ではこの結果を表示できません。",
  not_found: "この結果は見つからないか、保持期限が過ぎています。",
  conflict: "同じ操作の受付状態と一致しません。結果を確認してから開き直してください。",
  invalid: "件名と本文を確認できるメール結果ではありません。",
};

export function mailGenerationNotice(observation: MailRunObservation): MailGenerationNotice | null {
  switch (observation.kind) {
    case "manual":
    case "completed":
      return null;
    case "waiting":
      return { title: "返信文面の結果を確認しています…", message: "同じ操作を送り直さず、この結果を確認します。以前の編集は結果ごとに保持しています。", needsAttention: false };
    case "observation_failed":
      return { title: "受付済みの返信文面を確認できません", message: "生成は受け付けられています。同じ結果の取得だけを再確認し、新しい生成は行いません。", needsAttention: true };
    case "acceptance_unknown":
      return { title: "受付されたか確認できません", message: "正しい応答を受け取れなかったため、生成が受け付けられたか分かりません。二重に作らないよう、生成ボタンを止めています。", needsAttention: true };
    case "settlement_unknown":
      return { title: "受付済みの処理結果を確認できません", message: "生成は受け付けられています。結果の確定を待つあいだ、二重に作らないよう生成ボタンを止めています。しばらくしてから画面を開き直してください。", needsAttention: true };
    case "empty":
      return { title: "返信文面は空の結果でした", message: RETRY_AFTER_SETTLED, needsAttention: true };
    case "refused":
      return { title: "返信文面の作成が拒否されました", message: `材料の書き方を見直してください。${RETRY_AFTER_SETTLED}`, needsAttention: true };
    case "cancelled":
      return { title: "返信文面の作成は中止されました", message: RETRY_AFTER_SETTLED, needsAttention: true };
    case "failed":
      return { title: "返信文面を作成できませんでした", message: `処理が途中で失敗しました。${RETRY_AFTER_SETTLED}`, needsAttention: true };
    case "error":
      return { title: "メール結果を表示できません", message: errorMessages[observation.reason] ?? "接続または利用権限を確認できません。前の編集はこの画面内に保持しています。", needsAttention: true };
  }
}

export type MailUnknownRecovery = "confirm" | "discard";

export type MailNoticeAction =
  | Readonly<{ kind: "retry_observation"; label: string }>
  | Readonly<{ kind: "confirm_unknown" | "discard_unknown"; guide: string; label: string }>;

const unknownRecoveryActions = {
  confirm: { kind: "confirm_unknown", guide: "下のボタンで、同じ内容の依頼が受け付けられたかを確かめます。新しくは生成しません。", label: "同じ内容で受付を確認" },
  discard: { kind: "discard_unknown", guide: "再読み込みなどで依頼の内容が消えたため、ここでは確かめられません。AI結果の一覧で確認してください。解除すると生成ボタンが使えますが、前の依頼と重なることがあります。", label: "重複の可能性を確認して受付不明を解除" },
} as const satisfies Record<MailUnknownRecovery, MailNoticeAction>;

export function mailNoticeAction(observation: MailRunObservation, unknownRecovery: MailUnknownRecovery | null): MailNoticeAction | null {
  if (observation.kind === "observation_failed") return { kind: "retry_observation", label: "実行結果を再確認" };
  if (observation.kind === "acceptance_unknown" && unknownRecovery !== null) return unknownRecoveryActions[unknownRecovery];
  return null;
}

export const MAIL_RETRY_STORAGE_BLOCKED = "受付情報を消去できないため、再試行を停止しています。";

const requestRejectionGuides: Readonly<Record<TextRequestRejection["reason"], Readonly<{ cause: string; next: string }>>> = {
  invalid: { cause: "依頼の内容を受け付けられなかったため、", next: "材料を見直して、生成ボタンからもう一度生成してください。" },
  conflict: { cause: "同じ依頼の受付状態と食い違ったため、", next: "生成ボタンからもう一度生成してください。" },
  not_found: { cause: "園または元の結果が見つからないため、", next: "園を確認して、生成ボタンからもう一度生成してください。" },
  unavailable: { cause: "ログイン状態と園を確認できなかったため、", next: "接続を確認して、生成ボタンからもう一度生成してください。" },
};

export interface MailRequestRejectionNotice {
  readonly title: string;
  readonly message: string;
}

export function mailRequestRejectionNotice(rejection: TextRequestRejection): MailRequestRejectionNotice {
  const guide = requestRejectionGuides[rejection.reason];
  const next = rejection.retry === "explicit" ? guide.next : MAIL_RETRY_STORAGE_BLOCKED;
  return { title: "生成の依頼は受け付けられませんでした", message: `${guide.cause}生成していません。入力はそのまま残っています。${next}` };
}

const REJECTIONS_BEFORE_REQUEST: ReadonlySet<TextSubmissionRejection> = new Set(["busy", "feature_unavailable", "invalid_parent", "run_selected", "not_ready", "storage_unavailable"]);

export function mailSubmissionChangesNotice(result: TextSubmissionResult<"mail">): boolean {
  switch (result.kind) {
    case "accepted":
    case "acceptance_unknown":
      return true;
    case "rejected":
      return !REJECTIONS_BEFORE_REQUEST.has(result.reason);
    case "quota_rejected":
    case "request_rejected":
    case "superseded":
      return false;
  }
}

export interface MailManualEdit {
  readonly draft: MailReplyDraft;
  readonly revision: number;
}

export function createMailManualEdit(): MailManualEdit {
  return { draft: { subject: "", body: "" }, revision: 0 };
}

export function editMailManualField(edit: MailManualEdit, field: keyof MailReplyDraft, value: string): MailManualEdit {
  return { draft: { ...edit.draft, [field]: value }, revision: edit.revision + 1 };
}

export function attachMailSource(edit: MailManualEdit, content: string): MailManualEdit {
  return edit.draft.body.length === 0 ? editMailManualField(edit, "body", content) : edit;
}

export type MailManualToggle = "hidden" | "available" | "locked";

export interface MailManualEditor {
  readonly visible: boolean;
  readonly toggle: MailManualToggle;
}

export function mailManualEditor(state: Readonly<{ active: boolean; open: boolean; hasContent: boolean }>): MailManualEditor {
  if (!state.active) return { visible: false, toggle: "hidden" };
  if (state.hasContent) return { visible: true, toggle: "locked" };
  return { visible: state.open, toggle: "available" };
}

export interface MailArtifact {
  readonly runId: string;
  readonly artifactId: string;
}

export function rememberMailArtifact(artifacts: readonly MailArtifact[], observation: MailRunObservation): readonly MailArtifact[] {
  if (observation.kind !== "completed" || artifacts.some((entry) => entry.runId === observation.runId)) return artifacts;
  return [...artifacts, { runId: observation.runId, artifactId: observation.reference }];
}

export function mailSourceLocation(search: string, runId: string, organizationId: string): string {
  const next = new URLSearchParams(search);
  next.delete("sourceRunId");
  next.set("runId", runId);
  next.set("organizationId", organizationId);
  return `?${next.toString()}`;
}

export function mailRunLocation(search: string, runId: string | null): string {
  const next = new URLSearchParams(search);
  if (runId === null) next.delete("runId");
  else next.set("runId", runId);
  return `?${next.toString()}`;
}

export function selectMailGarden(state: GardenState, params: URLSearchParams): GardenState {
  const organizationId = params.get("organizationId");
  return (params.get("runId") || params.get("sourceRunId")) && organizationId ? selectGarden(state, organizationId) : state;
}

export function mailResultScopeInvalid(state: GardenState, params: URLSearchParams): boolean {
  if ((!params.has("runId") && !params.has("sourceRunId")) || state.kind !== "ready") return false;
  const organizationId = params.get("organizationId");
  return !organizationId || !state.gardens.some((garden) => garden.id === organizationId);
}

export type MailComposeReturn =
  | Readonly<{ navigation: "home" }>
  | Readonly<{ navigation: "runs"; to: string }>;

export function mailComposeReturn(state: GardenState, params: URLSearchParams): MailComposeReturn {
  const runId = params.get("sourceRunId") ?? "";
  if (runId.length === 0 || state.kind !== "ready" || mailResultScopeInvalid(state, params)) return { navigation: "home" };
  return { navigation: "runs", to: aiRunDetailPath(runId, params.get("organizationId") ?? "") };
}
