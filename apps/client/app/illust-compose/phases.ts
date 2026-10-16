import { parseIllustInput, type IllustInputField } from "@minori/contracts";

export type IllustCheckPhase = "input" | "privacy" | "unpublished";

export interface IllustCheckDraft {
  readonly content: string;
  readonly style: string;
}

export interface IllustCheckState {
  readonly phase: IllustCheckPhase;
  readonly error: string | null;
}

export type IllustCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: IllustCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createIllustCheckState(): IllustCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: IllustInputField): string {
  switch (field) {
    case "content":
      return "内容を入力してください。";
    case "style":
      return "画風を入力してください。";
    default:
      return "入力内容を確認してください。";
  }
}

export function reduceIllustCheck(state: IllustCheckState, action: IllustCheckAction): IllustCheckState {
  if (action.type === "edit") return { phase: "input", error: null };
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
    if (parsed.kind === "rejected") return { phase: "input", error: fieldMessage(parsed.field) };
    return { phase: "privacy", error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "unpublished", error: null };
}
