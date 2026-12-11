import { parseGekiOutput, type GekiDraft } from "@minori/contracts";
import { textRunAccessDenied, type TextRunState } from "../text-generation/hooks.js";
import { gekiEditorFromDraft, type GekiEditor } from "./script.js";
import type { GekiInputDraft } from "./phases.js";

export type GekiRunView =
  | { readonly kind: "draft"; readonly runId: string; readonly draft: GekiDraft; readonly settlementPending: boolean; readonly message: string }
  | { readonly kind: "idle" | "pending" | "observation_failed" | "unknown" | "empty" | "refused" | "failed" | "cancelled" | "access_denied" | "error"; readonly message: string };

export function gekiRunView(state: TextRunState<"geki">): GekiRunView {
  if (state.kind === "idle") return { kind: "idle", message: "入力内容を確認してから生成してください。" };
  if (state.kind === "observation_failed") return { kind: "observation_failed", message: "受付済みの実行状況を取得できませんでした。編集内容はこの画面で保持しています。実行状況を再確認してください。" };
  if (state.kind === "acceptance_unknown") return { kind: "unknown", message: "受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。" };
  if (state.kind === "error") {
    return textRunAccessDenied(state.reason)
      ? { kind: "access_denied", message: "この園・本人で実行結果を確認できません。入力と編集内容を破棄しました。" }
      : { kind: "error", message: "実行結果を取得できませんでした。時間をおいてページを再読み込みしてください。" };
  }
  if (state.kind !== "ready") return { kind: "pending", message: "劇脚本の実行状況を確認しています…" };
  const run = state.run;
  if (run.featureId !== "geki") return { kind: "error", message: "劇脚本の実行結果ではありません。" };
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") {
    return { kind: "unknown", message: "生成の受付状況を確認中です。再送や再生成はできません。" };
  }
  switch (run.outcome?.kind) {
    case "empty": return { kind: "empty", message: "台本が空でした。テーマや人数を確認してください。" };
    case "refused": return { kind: "refused", message: "この入力では台本を生成できませんでした。テーマや補足を見直してください。" };
    case "failed": return { kind: "failed", message: "台本の生成に失敗しました。時間をおいて再生成してください。" };
    case "cancelled": return { kind: "cancelled", message: "台本の生成は取り消されました。" };
  }
  if (run.status === "succeeded" && run.outcome?.kind === "completed" && run.result !== null && run.result.kind !== "image") {
    const output = parseGekiOutput(run.result.content);
    if (output.kind === "draft") {
      return { kind: "draft", runId: run.runId, draft: output.draft, settlementPending: run.settlementStatus === "reconciliation_pending", message: "AIの下書きを取得しました。配役と台本を確認して編集してください。" };
    }
    return { kind: "error", message: "台本の項目を確認できませんでした。本文を推測して取り込むことはできません。" };
  }
  if (["succeeded", "failed", "cancelled"].includes(run.status)) return { kind: "error", message: "台本の結果を確認できませんでした。" };
  return { kind: "pending", message: "劇脚本を生成しています…" };
}

export function gekiEditorFor(view: GekiRunView, edits: GekiEditor | null): GekiEditor | null {
  return view.kind === "draft" && edits?.runId !== view.runId ? gekiEditorFromDraft(view.runId, view.draft) : edits;
}

export function gekiHasUnsavedWork(input: GekiInputDraft, editor: GekiEditor | null, launching: boolean): boolean {
  return launching || editor?.edited === true || Object.values(input).some((value) => value.length > 0);
}
