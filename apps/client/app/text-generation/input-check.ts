import { editedComposeCheck, type ComposeCheckError, type ComposeCheckState, type ComposeScreenField } from "../compose-check.js";

export type TextInputCheckAction<Field extends string, Draft> =
  | { readonly type: "edit"; readonly field: ComposeScreenField<Field> }
  | { readonly type: "continue"; readonly draft: Draft }
  | { readonly type: "back" }
  | { readonly type: "confirm" };

export function createTextInputCheck<Field extends string>(): ComposeCheckState<Field> {
  return { phase: "input", error: null };
}

export function reduceTextInputCheck<Field extends string, Draft>(
  state: ComposeCheckState<Field>,
  action: TextInputCheckAction<Field, Draft>,
  errorIn: (draft: Draft) => ComposeCheckError<Field> | null,
): ComposeCheckState<Field> {
  switch (action.type) {
    case "edit":
      return editedComposeCheck(state, action.field);
    case "back":
      return state.phase === "input" ? state : { phase: "input", error: null };
    case "continue": {
      if (state.phase !== "input") return state;
      const error = errorIn(action.draft);
      return error === null ? { phase: "privacy", error: null } : { phase: "input", error };
    }
    case "confirm":
      return state.phase === "privacy" ? { phase: "confirmed", error: null } : state;
  }
}
