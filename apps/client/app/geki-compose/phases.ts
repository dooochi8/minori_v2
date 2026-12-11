import { parseGekiInput, type GekiInput, type GekiInputField } from "@minori/contracts";

export type GekiCheckPhase = "input" | "privacy" | "confirmed";

export interface GekiInputDraft {
  readonly grade: string;
  readonly theme: string;
  readonly childrenCount: string;
  readonly scriptLength: string;
  readonly castRequest: string;
  readonly notes: string;
}

export interface GekiCheckState {
  readonly phase: GekiCheckPhase;
  readonly error: string | null;
}

export type GekiCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: GekiInputDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export type GekiInputCheck =
  | { readonly kind: "accepted"; readonly value: GekiInput }
  | { readonly kind: "rejected"; readonly message: string };

export function createGekiInputDraft(): GekiInputDraft {
  return { grade: "", theme: "", childrenCount: "", scriptLength: "", castRequest: "", notes: "" };
}

export function createGekiCheckState(): GekiCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: GekiInputField): string {
  switch (field) {
    case "grade":
      return "学年を選んでください。";
    case "theme":
      return "物語のテーマを入力してください。";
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

function headcount(value: string): number | null {
  const trimmed = value.trim();
  return /^\d{1,3}$/u.test(trimmed) ? Number(trimmed) : null;
}

export function checkGekiInput(draft: GekiInputDraft): GekiInputCheck {
  const parsed = parseGekiInput({
    grade: draft.grade,
    theme: draft.theme,
    children_count: headcount(draft.childrenCount),
    script_length: draft.scriptLength,
    cast_request: draft.castRequest,
    notes: draft.notes,
  });
  return parsed.kind === "accepted" ? parsed : { kind: "rejected", message: fieldMessage(parsed.field) };
}

export function reduceGekiCheck(state: GekiCheckState, action: GekiCheckAction): GekiCheckState {
  if (action.type === "edit") return { phase: "input", error: null };
  if (action.type === "back") return state.phase === "input" ? state : { phase: "input", error: null };
  if (action.type === "continue") {
    if (state.phase !== "input") return state;
    const checked = checkGekiInput(action.draft);
    return checked.kind === "rejected" ? { phase: "input", error: checked.message } : { phase: "privacy", error: null };
  }
  return state.phase === "privacy" ? { phase: "confirmed", error: null } : state;
}
