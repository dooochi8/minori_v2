import { YOUROKU_TEXT_MAX_LENGTH, parseYourokuInput, type YourokuInputField } from "@minori/contracts";

import type { ComposeCheckError } from "../compose-check-focus";

export type YourokuCheckPhase = "input" | "privacy" | "confirmed";

export interface YourokuCheckDraft {
  readonly grade: string;
  readonly episode: string;
  readonly priorRecord: string;
}

export interface YourokuCheckState {
  readonly phase: YourokuCheckPhase;
  readonly error: ComposeCheckError<YourokuInputField> | null;
}

export type YourokuCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: YourokuCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createYourokuCheckState(): YourokuCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: YourokuInputField, draft: YourokuCheckDraft): string {
  switch (field) {
    case "grade":
      return "学年を選んでください。";
    case "episode":
      return [...draft.episode].length > YOUROKU_TEXT_MAX_LENGTH
        ? `今年のエピソードは${YOUROKU_TEXT_MAX_LENGTH}文字までです。`
        : "今年のエピソードを入力してください。";
    case "prior_record":
      return `前年度記録は${YOUROKU_TEXT_MAX_LENGTH}文字までです。`;
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceYourokuCheck(state: YourokuCheckState, action: YourokuCheckAction): YourokuCheckState {
  if (action.type === "edit") return { phase: "input", error: null };
  if (action.type === "back") {
    if (state.phase === "input") return state;
    return { phase: "input", error: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const parsed = parseYourokuInput({
      grade: action.draft.grade,
      episode: action.draft.episode,
      prior_record: action.draft.priorRecord,
    });
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field, action.draft) } };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "confirmed", error: null };
}
