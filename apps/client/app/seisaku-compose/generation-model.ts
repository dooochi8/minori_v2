import { decodeTextDraft, SEISAKU_OUTPUT_FIELDS, type SeisakuDraft, type SeisakuOutputField } from "@minori/contracts";
import type { TextRunState } from "../text-generation/hooks.js";

export interface SeisakuEditor {
  readonly draft: SeisakuDraft;
  readonly original: { readonly runId: string; readonly draft: SeisakuDraft } | null;
  readonly edited: boolean;
}

export function createSeisakuEditor(): SeisakuEditor {
  return {
    draft: { title: "", materials: "", preparation: "", steps: "", duration: "", aim: "", safety_notes: "", how_to_play: "", arrangement: "" },
    original: null,
    edited: false,
  };
}

export function editSeisakuField(state: SeisakuEditor, field: SeisakuOutputField, value: string): SeisakuEditor {
  return { ...state, draft: { ...state.draft, [field]: value }, edited: true };
}

export function receiveSeisakuDraft(state: SeisakuEditor, runId: string, draft: SeisakuDraft): SeisakuEditor {
  if (state.original?.runId === runId) return state;
  return { ...state, original: { runId, draft }, draft: state.edited ? state.draft : draft };
}

export type SeisakuRunView =
  | { readonly kind: "draft"; readonly runId: string; readonly draft: SeisakuDraft; readonly settlementPending: boolean; readonly message: string }
  | { readonly kind: "idle" | "pending" | "unknown" | "empty" | "refused" | "failed" | "cancelled" | "error"; readonly message: string };

export function seisakuAccessDenied(state: TextRunState): boolean {
  return state.kind === "error" && ["unauthorized", "forbidden", "not_found", "園と実行結果が一致しません。"].includes(state.reason);
}

export function seisakuRunView(state: TextRunState): SeisakuRunView {
  if (state.kind === "idle") return { kind: "idle", message: "入力内容を確認してから生成してください。" };
  if (state.kind === "acceptance_unknown") return { kind: "unknown", message: "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。" };
  if (state.kind === "error") {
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
