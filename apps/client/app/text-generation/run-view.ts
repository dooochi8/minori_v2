import type { TextDraftByFeature, TextFeatureId } from "@minori/contracts";

import { textUnconfirmedMessage } from "../acceptance-recovery/situation.js";
import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import { textRunAccessDenied, type TextRunState } from "./hooks.js";

export const TEXT_RUN_ERASED_MESSAGE = "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。";
const FINISHED_STATUSES: readonly string[] = ["succeeded", "failed", "cancelled"];

export interface TextRunCopy {
  readonly checking: string;
  readonly running: string;
  readonly empty: string;
  readonly refused: string;
  readonly failed: string;
  readonly cancelled: string;
  readonly draft: string;
  readonly unreadableDraft: string;
  readonly unknownEnding: string;
}

export type TextRunView<Draft> =
  | { readonly kind: "draft"; readonly runId: string; readonly draft: Draft; readonly settlementPending: boolean; readonly message: string }
  | { readonly kind: "idle" | "pending" | "observation_failed" | "unknown" | "empty" | "refused" | "failed" | "cancelled" | "access_denied" | "error"; readonly message: string };

export function textRunView<F extends TextFeatureId>(state: TextRunState<F>, { featureId, copy, readDraft }: {
  readonly featureId: F;
  readonly copy: TextRunCopy;
  readonly readDraft: (content: string) => TextDraftByFeature[F] | null;
}): TextRunView<TextDraftByFeature[F]> {
  switch (state.kind) {
    case "idle":
      return { kind: "idle", message: "入力内容を確認してから生成してください。" };
    case "observation_failed":
      return { kind: "observation_failed", message: "受付済みの実行状況を取得できませんでした。編集内容はこの画面で保持しています。実行状況を再確認してください。" };
    case "acceptance_unknown":
      return { kind: "unknown", message: textUnconfirmedMessage(featureId, state) };
    case "error":
      if (state.reason === "consent_required") return { kind: "error", message: TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE };
      return textRunAccessDenied(featureId, state.reason)
        ? { kind: "access_denied", message: TEXT_RUN_ERASED_MESSAGE }
        : { kind: "error", message: "実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。" };
    case "submitting":
    case "loading":
      return { kind: "pending", message: copy.checking };
    case "ready":
      break;
  }
  const { run } = state;
  if (run.featureId !== featureId) return { kind: "error", message: copy.unreadableDraft };
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") {
    return { kind: "unknown", message: "生成の受付状況を確認中です。再送や再生成はできません。" };
  }
  const ending = run.outcome?.kind;
  if (ending === "empty" || ending === "refused" || ending === "failed" || ending === "cancelled") return { kind: ending, message: copy[ending] };
  if (run.status === "succeeded" && ending === "completed" && run.result !== null && run.result.kind !== "image") {
    const draft = readDraft(run.result.content);
    return draft === null
      ? { kind: "error", message: copy.unreadableDraft }
      : { kind: "draft", runId: run.runId, draft, settlementPending: run.settlementStatus === "reconciliation_pending", message: copy.draft };
  }
  if (FINISHED_STATUSES.includes(run.status)) return { kind: "error", message: copy.unknownEnding };
  return { kind: "pending", message: copy.running };
}

export function textRunAllowsGeneration(state: TextRunState, view: { readonly kind: string }): boolean {
  return state.kind === "idle" || (state.kind === "ready" && view.kind !== "error" && view.kind !== "unknown"
    && FINISHED_STATUSES.includes(state.run.status) && state.run.outcome !== null);
}
