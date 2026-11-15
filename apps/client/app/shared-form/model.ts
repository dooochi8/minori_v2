export type SharedFormPhase = "input" | "privacy" | "running" | "result";

export type SharedFormOutcome =
  | { readonly kind: "completed"; readonly draft: string }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: "unsafe_input" | "policy_refusal" | "provider_refusal" }
  | { readonly kind: "failed" };

export type SharedFormView =
  | { readonly tone: "draft"; readonly title: string; readonly detail: string; readonly draft: string }
  | { readonly tone: "empty" | "refused" | "failed" | "withheld"; readonly title: string; readonly detail: string };

export interface SharedFormState {
  readonly phase: SharedFormPhase;
  readonly input: string;
  readonly error: string | null;
  readonly outcome: SharedFormOutcome | null;
}

export type SharedFormAction =
  | { readonly type: "edit"; readonly value: string }
  | { readonly type: "continue" }
  | { readonly type: "back" }
  | { readonly type: "confirm" }
  | { readonly type: "rerun" }
  | { readonly type: "finish"; readonly outcome: SharedFormOutcome };

export function createSharedFormState(): SharedFormState {
  return { phase: "input", input: "", error: null, outcome: null };
}

export function reduceSharedForm(
  state: SharedFormState,
  action: SharedFormAction,
  privacyNoticeRequired: boolean,
): SharedFormState {
  if (action.type === "edit") {
    if (state.phase === "running") return state;
    return { ...state, input: action.value, error: null, phase: "input", outcome: null };
  }
  if (action.type === "back") {
    if (state.phase === "running") return state;
    return { ...state, phase: "input", error: null, outcome: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    if (state.input.trim().length === 0) {
      return { ...state, error: "入力してから確認してください。" };
    }
    return privacyNoticeRequired
      ? { ...state, phase: "privacy", error: null }
      : { ...state, phase: "running", error: null };
  }
  if (action.type === "confirm") {
    if (state.phase !== "privacy") return state;
    return { ...state, phase: "running", error: null };
  }
  if (action.type === "rerun") {
    if (state.phase !== "result") return state;
    return { ...state, phase: "running", outcome: null, error: null };
  }
  if (state.phase !== "running") return state;
  return { ...state, phase: "result", outcome: action.outcome, error: null };
}

export function presentSharedForm(outcome: SharedFormOutcome | null): SharedFormView | null {
  if (outcome === null) return null;
  if (outcome.kind === "completed") {
    return {
      tone: "draft",
      title: "下書き",
      detail: "これは下書きです。送信や提出はしません。",
      draft: outcome.draft,
    };
  }
  if (outcome.kind === "empty") {
    return {
      tone: "empty",
      title: "空の結果",
      detail: "回答は空でした。完成した下書きではありません。",
    };
  }
  if (outcome.kind === "refused") {
    return {
      tone: "refused",
      title: "作成できませんでした",
      detail: "安全上の理由で下書きを作りませんでした。",
    };
  }
  return {
    tone: "failed",
    title: "完了しませんでした",
    detail: "障害のため、下書きはありません。",
  };
}

export function presentWithheldPartial(): SharedFormView {
  return {
    tone: "withheld",
    title: "途中結果は表示しません",
    detail: "完了前の内容は下書きにしません。",
  };
}

export function sharedFormRunStarts(
  previous: SharedFormState,
  next: SharedFormState,
  runInFlight: boolean,
): boolean {
  return next.phase === "running" && previous.phase !== "running" && !runInFlight;
}
