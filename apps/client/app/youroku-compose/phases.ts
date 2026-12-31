import { YOUROKU_TEXT_MAX_LENGTH, parseYourokuInput, type YourokuInputField } from "@minori/contracts";

import { textFieldMessage, type ComposeCheckState } from "../compose-check.js";
import { reduceTextInputCheck, type TextInputCheckAction } from "../text-generation/input-check.js";

export interface YourokuCheckDraft {
  readonly grade: string;
  readonly episode: string;
  readonly priorRecord: string;
}

export type YourokuCheckState = ComposeCheckState<YourokuInputField>;

export type YourokuCheckAction = TextInputCheckAction<YourokuInputField, YourokuCheckDraft>;

function fieldMessage(field: YourokuInputField, draft: YourokuCheckDraft): string {
  switch (field) {
    case "grade":
      return "学年を選んでください。";
    case "episode":
      return textFieldMessage("今年のエピソード", draft.episode, YOUROKU_TEXT_MAX_LENGTH);
    case "prior_record":
      return textFieldMessage("前年度記録", draft.priorRecord, YOUROKU_TEXT_MAX_LENGTH);
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceYourokuCheck(state: YourokuCheckState, action: YourokuCheckAction): YourokuCheckState {
  return reduceTextInputCheck(state, action, (draft) => {
    const parsed = parseYourokuInput({ grade: draft.grade, episode: draft.episode, prior_record: draft.priorRecord });
    return parsed.kind === "rejected" ? { field: parsed.field, message: fieldMessage(parsed.field, draft) } : null;
  });
}
