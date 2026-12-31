import { NURIE_TEXT_MAX_LENGTH, parseNurieInput, type NurieInputField } from "@minori/contracts";

import { editedComposeCheck, textFieldMessage, type ComposeCheckState, type ComposeScreenField } from "../compose-check.js";

export interface NurieCheckDraft {
  readonly theme: string;
  readonly targetAge: string;
}

export type NurieCheckState = ComposeCheckState<NurieInputField>;

export type NurieCheckAction =
  | { readonly type: "edit"; readonly field: ComposeScreenField<NurieInputField> }
  | { readonly type: "continue"; readonly draft: NurieCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createNurieCheckState(): NurieCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: NurieInputField, draft: NurieCheckDraft): string {
  switch (field) {
    case "theme":
      return textFieldMessage("テーマ", draft.theme, NURIE_TEXT_MAX_LENGTH);
    case "target_age":
      return "対象年齢を選んでください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceNurieCheck(state: NurieCheckState, action: NurieCheckAction): NurieCheckState {
  if (action.type === "edit") return editedComposeCheck(state, action.field);
  if (action.type === "back") {
    if (state.phase === "input") return state;
    return { phase: "input", error: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const parsed = parseNurieInput({
      theme: action.draft.theme,
      target_age: action.draft.targetAge,
    });
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field, action.draft) } };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "confirmed", error: null };
}
