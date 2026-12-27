import { parseNurieInput, type NurieInputField } from "@minori/contracts";

import type { ComposeCheckError } from "../compose-check-focus";

export type NurieCheckPhase = "input" | "privacy" | "ready";

export interface NurieCheckDraft {
  readonly theme: string;
  readonly targetAge: string;
}

export interface NurieCheckState {
  readonly phase: NurieCheckPhase;
  readonly error: ComposeCheckError<NurieInputField> | null;
}

export type NurieCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: NurieCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createNurieCheckState(): NurieCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: NurieInputField): string {
  switch (field) {
    case "theme":
      return "テーマを入力してください。";
    case "target_age":
      return "対象年齢を選んでください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceNurieCheck(state: NurieCheckState, action: NurieCheckAction): NurieCheckState {
  if (action.type === "edit") return { phase: "input", error: null };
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
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field) } };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "ready", error: null };
}
