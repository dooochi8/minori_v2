import { NURIE_TEXT_MAX_LENGTH, parseNurieInput, type NurieInputField } from "@minori/contracts";

import { textFieldMessage, type ComposeCheckState } from "../compose-check.js";
import { reduceTextInputCheck, type TextInputCheckAction } from "../text-generation/input-check.js";

export interface NurieCheckDraft {
  readonly theme: string;
  readonly targetAge: string;
}

export type NurieCheckState = ComposeCheckState<NurieInputField>;

export type NurieCheckAction = TextInputCheckAction<NurieInputField, NurieCheckDraft>;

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
  return reduceTextInputCheck(state, action, (draft) => {
    const parsed = parseNurieInput({ theme: draft.theme, target_age: draft.targetAge });
    return parsed.kind === "rejected" ? { field: parsed.field, message: fieldMessage(parsed.field, draft) } : null;
  });
}
