import { decodeTextDraft, SEISAKU_OUTPUT_FIELDS, SEISAKU_TEXT_MAX_LENGTH, type SeisakuDraft, type SeisakuOutputField } from "@minori/contracts";
import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { TextRunReceipt, TextRunState, TextSubmissionResult } from "../text-generation/hooks.js";
import type { TextClient } from "../text-generation/client.js";
import { textSubmissionKeptInput } from "../text-generation/submission.js";
import type { TextEditorTarget } from "../shared-form/persistent-editor-model.js";

export interface SeisakuEditor {
  readonly draft: SeisakuDraft;
  readonly edited: boolean;
}

export function createSeisakuEditor(): SeisakuEditor {
  return {
    draft: { title: "", materials: "", preparation: "", steps: "", duration: "", aim: "", safety_notes: "", how_to_play: "", arrangement: "" },
    edited: false,
  };
}

export function editSeisakuField(state: SeisakuEditor, field: SeisakuOutputField, value: string): SeisakuEditor {
  return { ...state, draft: { ...state.draft, [field]: value }, edited: true };
}

export function seisakuDraftError(draft: Readonly<SeisakuDraft>): SeisakuOutputField | null {
  return SEISAKU_OUTPUT_FIELDS.find((field) => [...draft[field]].length > SEISAKU_TEXT_MAX_LENGTH) ?? null;
}

export type SeisakuRunView =
  | { readonly kind: "draft"; readonly runId: string; readonly draft: SeisakuDraft; readonly settlementPending: boolean; readonly message: string }
  | { readonly kind: "idle" | "pending" | "observation_failed" | "unknown" | "empty" | "refused" | "failed" | "cancelled" | "error"; readonly message: string };

const SEISAKU_ACCESS_DENIED_REASONS: readonly string[] = ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"];

export function seisakuAccessDeniedReason(reason: string): boolean {
  return SEISAKU_ACCESS_DENIED_REASONS.includes(reason);
}

export function seisakuAccessDenied(state: TextRunState): boolean {
  return state.kind === "error" && seisakuAccessDeniedReason(state.reason);
}

export function seisakuRunView(state: TextRunState): SeisakuRunView {
  if (state.kind === "idle") return { kind: "idle", message: "入力内容を確認してから生成してください。" };
  if (state.kind === "observation_failed") return { kind: "observation_failed", message: "受付済みの実行状況を取得できませんでした。編集内容はこの画面で保持しています。実行状況を再確認してください。" };
  if (state.kind === "acceptance_unknown") return { kind: "unknown", message: "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。" };
  if (state.kind === "error") {
    if (state.reason === "consent_required") return { kind: "error", message: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE };
    return { kind: "error", message: seisakuAccessDenied(state)
      ? "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。"
      : "実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。" };
  }
  if (state.kind !== "ready") return { kind: "pending", message: "製作レシピの実行状況を確認しています…" };
  const run = state.run;
  if (run.featureId !== "seisaku") return { kind: "error", message: "製作レシピの実行結果ではありません。" };
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") {
    return { kind: "unknown", message: "生成の受付状況を確認中です。再送や再生成はできません。" };
  }
  switch (run.outcome?.kind) {
    case "empty": return { kind: "empty", message: "レシピの本文が空でした。素材や条件を確認してください。" };
    case "refused": return { kind: "refused", message: "この入力ではレシピを生成できませんでした。素材や条件を見直してください。" };
    case "failed": return { kind: "failed", message: "レシピの生成に失敗しました。時間をおいて再生成してください。" };
    case "cancelled": return { kind: "cancelled", message: "レシピの生成は取り消されました。" };
  }
  if (run.status === "succeeded" && run.outcome?.kind === "completed" && run.result !== null && run.result.kind !== "image") {
    const draft = decodeTextDraft("seisaku", run.result.content);
    if (draft !== null && SEISAKU_OUTPUT_FIELDS.every((field) => draft[field].trim().length > 0)) {
      return { kind: "draft", runId: run.runId, draft, settlementPending: run.settlementStatus === "reconciliation_pending", message: "AIの下書きを取得しました。内容と安全注意を確認して編集してください。" };
    }
    return { kind: "error", message: "9項目のレシピを確認できませんでした。本文を推測して取り込むことはできません。" };
  }
  if (["succeeded", "failed", "cancelled"].includes(run.status)) return { kind: "error", message: "レシピの結果を確認できませんでした。" };
  return { kind: "pending", message: "製作レシピを生成しています…" };
}

export interface SeisakuSubmissionOrigin {
  readonly client: TextClient<"seisaku">;
  readonly runId: string | null;
  readonly pathname: string;
  readonly search: string;
}
interface AcceptedSeisakuHandoff {
  readonly kind: "accepted";
  readonly attempt: symbol;
  readonly source: SeisakuSubmissionOrigin;
  readonly value: Readonly<SeisakuDraft> | null;
  readonly receipt: TextRunReceipt<"seisaku">;
  readonly arrived: boolean;
}
export type SeisakuHandoff =
  | { readonly kind: "idle" }
  | AcceptedSeisakuHandoff
  | { readonly kind: "pending"; readonly activity: "sending" | "unknown" | "confirming" | "blocked"; readonly attempt: symbol; readonly source: SeisakuSubmissionOrigin; readonly value: Readonly<SeisakuDraft> | null; readonly previous: AcceptedSeisakuHandoff | null };
export type SeisakuHandoffEvent =
  | { readonly type: "begin"; readonly attempt: symbol; readonly source: SeisakuSubmissionOrigin; readonly value: Readonly<SeisakuDraft> | null }
  | { readonly type: "accepted"; readonly attempt: symbol; readonly receipt: TextRunReceipt<"seisaku"> }
  | { readonly type: "confirm"; readonly attempt: symbol }
  | { readonly type: "finished"; readonly attempt: symbol; readonly result: TextSubmissionResult<"seisaku"> }
  | { readonly type: "reset" };

export function reduceSeisakuHandoff(state: SeisakuHandoff, event: SeisakuHandoffEvent): SeisakuHandoff {
  if (event.type === "reset") return { kind: "idle" };
  if (event.type === "begin") {
    if (state.kind === "pending") return state;
    return { kind: "pending", activity: "sending", attempt: event.attempt, source: event.source, value: event.value === null ? null : { ...event.value }, previous: state.kind === "accepted" ? state : null };
  }
  if (state.kind !== "pending" || state.attempt !== event.attempt) return state;
  if (event.type === "confirm") return state.activity === "unknown" ? { ...state, activity: "confirming" } : state;
  if (event.type === "finished") {
    if (event.result.kind === "acceptance_unknown" || (event.result.kind === "rejected" && event.result.reason === "busy" && state.activity === "confirming")) return { ...state, activity: "unknown" };
    if (textSubmissionKeptInput(event.result) && event.result.retry === "storage_blocked") return { ...state, activity: "blocked" };
    if (event.result.kind === "accepted") return state;
    return event.result.kind === "superseded" ? { kind: "idle" } : state.previous ?? { kind: "idle" };
  }
  if (event.receipt.target.client !== state.source.client || event.receipt.parentRunId !== state.source.runId) return state;
  return { kind: "accepted", attempt: state.attempt, source: state.source, value: state.value, receipt: event.receipt, arrived: false };
}

export interface SeisakuSelection {
  readonly client: TextClient<"seisaku">;
  readonly runId: string | null;
  readonly pathname: string;
  readonly state: TextRunState<"seisaku">;
}

function atSource(source: SeisakuSubmissionOrigin, selection: SeisakuSelection): boolean {
  return source.client === selection.client && source.runId === selection.runId && source.pathname === selection.pathname;
}

export function reconcileSeisakuHandoff(handoff: SeisakuHandoff, selection: SeisakuSelection): SeisakuHandoff {
  if (handoff.kind === "pending") return atSource(handoff.source, selection) ? handoff : { kind: "idle" };
  if (handoff.kind !== "accepted") return handoff;
  const observed = "target" in selection.state ? selection.state.target : null;
  if (observed === handoff.receipt.target) return handoff.arrived ? handoff : { ...handoff, arrived: true };
  return !handoff.arrived && atSource(handoff.source, selection) ? handoff : { kind: "idle" };
}

export function seisakuAwaitsPlannedPush(handoff: SeisakuHandoff): handoff is AcceptedSeisakuHandoff {
  return handoff.kind === "accepted" && !handoff.arrived;
}

export function seisakuPlannedRunPush(handoff: SeisakuHandoff, client: TextClient<"seisaku">, current: Readonly<{ pathname: string; search: string }>, next: Readonly<{ pathname: string; search: string }>): boolean {
  if (handoff.kind !== "accepted" || handoff.source.client !== client || handoff.receipt.target.client !== client
    || current.pathname !== handoff.source.pathname || next.pathname !== current.pathname) return false;
  const origin = new URLSearchParams(handoff.source.search);
  const present = new URLSearchParams(current.search);
  if (present.get("runId") !== origin.get("runId") || present.get("organizationId") !== origin.get("organizationId")) return false;
  const expected = new URLSearchParams(current.search);
  expected.set("runId", handoff.receipt.target.runId);
  expected.set("organizationId", client.scope.organizationId);
  return new URLSearchParams(next.search).toString() === expected.toString();
}

export function seisakuHandoffSeed(handoff: SeisakuHandoff, state: TextRunState<"seisaku">, target: TextEditorTarget<"seisaku"> | null) {
  return target !== null && handoff.kind === "accepted" && handoff.value !== null && state.kind === "ready"
    && state.target === handoff.receipt.target && target.client === handoff.receipt.target.client && state.run.result?.reference === target.artifactId
    && seisakuRunView(state).kind === "draft" ? { target, value: handoff.value } : undefined;
}
