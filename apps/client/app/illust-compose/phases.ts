import { ILLUST_TEXT_MAX_LENGTH, parseIllustInput, type IllustInput, type IllustInputField } from "@minori/contracts";

import { editedComposeCheck, textFieldMessage, type ComposeCheckState, type ComposeScreenField } from "../compose-check.js";

export interface IllustCheckDraft {
  readonly content: string;
  readonly style: string;
}

export type IllustCheckState = ComposeCheckState<IllustInputField, { readonly input: IllustInput }>;

export type IllustCheckAction =
  | { readonly type: "edit"; readonly field: ComposeScreenField<IllustInputField> }
  | { readonly type: "continue"; readonly draft: IllustCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createIllustCheckState(): IllustCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: IllustInputField, draft: IllustCheckDraft): string {
  switch (field) {
    case "content":
      return textFieldMessage("内容", draft.content, ILLUST_TEXT_MAX_LENGTH);
    case "style":
      return textFieldMessage("画風", draft.style, ILLUST_TEXT_MAX_LENGTH);
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceIllustCheck(state: IllustCheckState, action: IllustCheckAction): IllustCheckState {
  if (action.type === "edit") return editedComposeCheck(state, action.field);
  if (action.type === "back") {
    if (state.phase === "input") return state;
    return { phase: "input", error: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const parsed = parseIllustInput({
      content: action.draft.content,
      style: action.draft.style,
    });
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field, action.draft) } };
    return { phase: "privacy", input: parsed.value, error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "confirmed", input: state.input, error: null };
}
