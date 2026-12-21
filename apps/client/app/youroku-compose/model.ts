import { decodeTextDraft, parseYourokuOutput, YOUROKU_OUTPUT_FIELDS, YOUROKU_TEXT_MAX_LENGTH, type YourokuDraft, type YourokuOutputField } from "@minori/contracts";

import { TERMS_CONSENT_REQUIRED_RELOAD_MESSAGE } from "../consent/required-copy.js";
import type { TextRunState } from "../text-generation/hooks";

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

export function yourokuOversizedField(draft: YourokuDraft): YourokuOutputField | null {
  return YOUROKU_OUTPUT_FIELDS.find((field) => [...draft[field]].length > YOUROKU_TEXT_MAX_LENGTH) ?? null;
}

export type YourokuResultView =
  | { readonly kind: "idle" }
  | { readonly kind: "completed"; readonly source: YourokuSource; readonly settlementPending: boolean }
  | { readonly kind: "running" | "observation_failed" | "acceptance_unknown" | "empty" | "refused" | "failed" | "cancelled" | "error"; readonly message: string };

const YOUROKU_ACCESS_DENIED_REASONS: readonly string[] = ["unauthorized", "forbidden", "not_found", "invalid"];

export function yourokuAccessDenied(state: TextRunState): boolean {
  return state.kind === "error" && YOUROKU_ACCESS_DENIED_REASONS.includes(state.reason);
}

export function presentYourokuRun(state: TextRunState): YourokuResultView {
  if (state.kind !== "ready") {
    if (state.kind === "idle") return { kind: "idle" };
    if (state.kind === "acceptance_unknown") return { kind: "acceptance_unknown", message: "受付結果が不明です。新しく生成せず、受付の確認または解除の案内を確認してください。" };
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

export type YourokuClipboardWriter = (value: string) => Promise<void>;

export function yourokuNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  if (current.pathname !== next.pathname) return true;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  return ["runId", "organizationId"].some((key) => before.get(key) !== after.get(key));
}

export type YourokuCopyOutcome =
  | Readonly<{ kind: "success" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "unsupported" }>
  | Readonly<{ kind: "failed" }>;

export interface YourokuCopyRequest {
  readonly attempt: number;
  readonly promise: Promise<YourokuCopyOutcome>;
}

export async function copyYourokuText(
  value: string,
  writer: YourokuClipboardWriter | undefined,
): Promise<YourokuCopyOutcome> {
  if (value.trim().length === 0) return { kind: "empty" };
  if (writer === undefined) return { kind: "unsupported" };
  try {
    await writer(value);
    return { kind: "success" };
  } catch {
    return { kind: "failed" };
  }
}

export function createYourokuCopyController() {
  let currentAttempt = 0;
  return {
    copy(value: string, writer: YourokuClipboardWriter | undefined): YourokuCopyRequest {
      const attempt = currentAttempt + 1;
      currentAttempt = attempt;
      return { attempt, promise: copyYourokuText(value, writer) };
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}
