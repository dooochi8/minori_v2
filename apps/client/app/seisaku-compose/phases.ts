import { parseSeisakuInput, type SeisakuInputField } from "@minori/contracts";

import { editedComposeCheck, type ComposeCheckState } from "../compose-check.js";

export interface SeisakuCheckDraft {
  readonly sourceMaterials: string;
  readonly targetAge: string;
  readonly season: string;
}

export type SeisakuCheckState = ComposeCheckState<SeisakuInputField>;

export type SeisakuCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: SeisakuCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createSeisakuCheckState(): SeisakuCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: SeisakuInputField): string {
  switch (field) {
    case "source_materials":
      return "素材を入力してください。";
    case "target_age":
      return "対象年齢を入力してください。";
    case "season":
      return "季節を入力してください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceSeisakuCheck(state: SeisakuCheckState, action: SeisakuCheckAction): SeisakuCheckState {
  if (action.type === "edit") return editedComposeCheck(state);
  if (action.type === "back") {
    if (state.phase === "input") return state;
    return { phase: "input", error: null };
  }
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const parsed = parseSeisakuInput({
      source_materials: action.draft.sourceMaterials,
      target_age: action.draft.targetAge,
      season: action.draft.season,
    });
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field) } };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "confirmed", error: null };
}
