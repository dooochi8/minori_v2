import { parseGekiHeadcount, parseGekiInput, type GekiInput, type GekiInputField } from "@minori/contracts";

import type { ComposeCheckError, ComposeCheckState } from "../compose-check.js";
import { reduceTextInputCheck, type TextInputCheckAction } from "../text-generation/input-check.js";

export interface GekiInputDraft {
  readonly grade: string;
  readonly theme: string;
  readonly childrenCount: string;
  readonly scriptLength: string;
  readonly castRequest: string;
  readonly notes: string;
}

export type GekiCheckState = ComposeCheckState<GekiInputField>;

export type GekiCheckAction = TextInputCheckAction<GekiInputField, GekiInputDraft>;

export type GekiInputCheck =
  | { readonly kind: "accepted"; readonly value: GekiInput }
  | { readonly kind: "rejected"; readonly error: ComposeCheckError<GekiInputField> };

export function createGekiInputDraft(): GekiInputDraft {
  return { grade: "", theme: "", childrenCount: "", scriptLength: "", castRequest: "", notes: "" };
}

function fieldMessage(field: GekiInputField): string {
  switch (field) {
    case "grade":
      return "学年を選んでください。";
    case "theme":
      return "物語のテーマを1〜4096文字で入力してください。";
    case "children_count":
      return "子どもの人数は1〜40の整数で入力してください。";
    case "script_length":
      return "台本の長さを選んでください。";
    case "cast_request":
      return "配役の希望は4096文字以内で入力してください。";
    case "notes":
      return "補足は4096文字以内で入力してください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function checkGekiInput(draft: GekiInputDraft): GekiInputCheck {
  const parsed = parseGekiInput({
    grade: draft.grade,
    theme: draft.theme,
    children_count: parseGekiHeadcount(draft.childrenCount),
    script_length: draft.scriptLength,
    cast_request: draft.castRequest,
    notes: draft.notes,
  });
  return parsed.kind === "accepted" ? parsed : { kind: "rejected", error: { field: parsed.field, message: fieldMessage(parsed.field) } };
}

export function reduceGekiCheck(state: GekiCheckState, action: GekiCheckAction): GekiCheckState {
  return reduceTextInputCheck(state, action, (draft) => {
    const checked = checkGekiInput(draft);
    return checked.kind === "rejected" ? checked.error : null;
  });
}
