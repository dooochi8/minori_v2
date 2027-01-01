import { decodeTextDraft, parseYourokuOutput, type YourokuDraft, type YourokuOutputField } from "@minori/contracts";

import { textUnconfirmedMessage } from "../acceptance-recovery/situation.js";
import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import { textRunErasedOnRefusal, type TextRunState } from "../text-generation/hooks.js";

export interface YourokuSource {
  readonly runId: string;
  readonly artifactId: string;
  readonly draft: YourokuDraft;
}

export interface YourokuEditorState {
  readonly edits: Partial<Record<YourokuOutputField, string>>;
}

export function createYourokuEditorState(): YourokuEditorState {
  return { edits: {} };
}

export function reduceYourokuEditor(state: YourokuEditorState, action: { readonly type: "edit"; readonly field: YourokuOutputField; readonly value: string }): YourokuEditorState {
  return { edits: { ...state.edits, [action.field]: action.value } };
}

export function yourokuInheritedDraft(source: YourokuDraft, edits: Partial<YourokuDraft>): YourokuDraft {
  return { draft: edits.draft ?? source.draft, cautions: edits.cautions ?? source.cautions, revision_candidates: edits.revision_candidates ?? source.revision_candidates };
}

export function yourokuEditingDraft(state: YourokuEditorState): YourokuDraft {
  return yourokuInheritedDraft({ draft: "", cautions: "", revision_candidates: "" }, state.edits);
}

export type YourokuResultView =
  | { readonly kind: "idle" }
  | { readonly kind: "completed"; readonly source: YourokuSource; readonly settlementPending: boolean }
  | { readonly kind: "running" | "observation_failed" | "acceptance_unknown" | "empty" | "refused" | "failed" | "cancelled" | "error"; readonly message: string };

export function yourokuAccessDenied(state: TextRunState): boolean {
  return state.kind === "error" && (state.reason === "unauthorized" || state.reason === "invalid" || textRunErasedOnRefusal("youroku", state.reason));
}

export function presentYourokuRun(state: TextRunState): YourokuResultView {
  if (state.kind !== "ready") {
    if (state.kind === "idle") return { kind: "idle" };
    if (state.kind === "acceptance_unknown") return { kind: "acceptance_unknown", message: textUnconfirmedMessage("youroku", state) };
    if (state.kind === "observation_failed") return { kind: "observation_failed", message: "実行結果を取得できませんでした。再確認すると、同じ実行結果を読み直します。" };
    if (state.kind === "error") return { kind: "error", message: state.reason === "consent_required" ? TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE : "実行結果を取得できませんでした。園とログイン状態を確認してください。" };
    return { kind: "running", message: "実行結果を確認しています…" };
  }
  const run = state.run;
  if (run.status === "succeeded" && run.outcome?.kind === "completed" && run.result !== null && run.result.kind !== "image") {
    const draft = decodeTextDraft("youroku", run.result.content);
    if (draft !== null && parseYourokuOutput(run.result.content).kind === "draft") return { kind: "completed", source: { runId: run.runId, artifactId: run.result.reference, draft }, settlementPending: run.settlementStatus === "reconciliation_pending" };
  }
  switch (run.outcome?.kind) {
    case "empty": return { kind: "empty", message: "生成結果が空でした。文案は作成されていません。材料を確認してください。" };
    case "refused": return { kind: "refused", message: "この内容では生成できませんでした。入力した材料を確認してください。" };
    case "failed": return { kind: "failed", message: "生成に失敗しました。現在の編集内容は保持しています。" };
    case "cancelled": return { kind: "cancelled", message: "生成は中止されました。現在の編集内容は保持しています。" };
  }
  if (run.outcome === null && run.settlementStatus === "reconciliation_pending") return { kind: "acceptance_unknown", message: "実行状況を確認中です。二重実行を避けるため、再送・再生成せずお待ちください。" };
  if (["queued", "running", "streaming"].includes(run.status)) return { kind: "running", message: "指導要録を生成しています…" };
  return { kind: "failed", message: "生成結果の形式を確認できませんでした。現在の編集内容は保持しています。" };
}
