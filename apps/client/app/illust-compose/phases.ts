import { ILLUST_TEXT_MAX_LENGTH, parseIllustInput, type IllustInput, type IllustInputField } from "@minori/contracts";

export type IllustCheckPhase = "input" | "privacy" | "ready";

export interface IllustCheckDraft {
  readonly content: string;
  readonly style: string;
}

export type IllustCheckState =
  | { readonly phase: "input"; readonly error: { readonly field: IllustInputField; readonly message: string } | null }
  | { readonly phase: "privacy"; readonly input: IllustInput; readonly error: null }
  | { readonly phase: "ready"; readonly input: IllustInput; readonly error: null };

export type IllustCheckAction =
  | { readonly type: "edit" }
  | { readonly type: "continue"; readonly draft: IllustCheckDraft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createIllustCheckState(): IllustCheckState {
  return { phase: "input", error: null };
}

function fieldMessage(field: IllustInputField, draft: IllustCheckDraft): string {
  const value = field === "content" ? draft.content : field === "style" ? draft.style : "";
  const overLimit = [...value].length > ILLUST_TEXT_MAX_LENGTH;
  switch (field) {
    case "content":
      return overLimit ? `内容は${ILLUST_TEXT_MAX_LENGTH}文字までです。` : "内容を入力してください。";
    case "style":
      return overLimit ? `画風は${ILLUST_TEXT_MAX_LENGTH}文字までです。` : "画風を入力してください。";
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
    if (parsed.kind === "rejected") return { phase: "input", error: { field: parsed.field, message: fieldMessage(parsed.field, action.draft) } };
    return { phase: "privacy", input: parsed.value, error: null };
  }
  if (state.phase !== "privacy") return state;
  return { phase: "ready", input: state.input, error: null };
}
