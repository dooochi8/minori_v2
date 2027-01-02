import type { ShownAiKey, ShownAiKeySettings } from "@minori/contracts";

export type AiKeyCardState = Readonly<{ attempt: number }> & (
  | Readonly<{ load: "loading" | "failed"; settings: ShownAiKeySettings | null }>
  | Readonly<{ load: "loaded"; settings: ShownAiKeySettings }>
);

export type AiKeyCardEvent =
  | Readonly<{ type: "reload" }>
  | Readonly<{ type: "loaded"; settings: ShownAiKeySettings }>
  | Readonly<{ type: "load_failed" }>
  | Readonly<{ type: "key_changed"; key: ShownAiKey }>;

export const INITIAL_AI_KEY_CARD: AiKeyCardState = { attempt: 0, load: "loading", settings: null };

function reload(state: AiKeyCardState): AiKeyCardState {
  return { ...state, attempt: state.attempt + 1, load: "loading" };
}

export function reduceAiKeyCard(state: AiKeyCardState, event: AiKeyCardEvent): AiKeyCardState {
  switch (event.type) {
    case "reload": return reload(state);
    case "loaded": return { ...state, load: "loaded", settings: event.settings };
    case "load_failed": return { ...state, load: "failed" };
    case "key_changed": {
      if (state.settings === null) return state;
      const providers = state.settings.providers.map((key) => key.provider === event.key.provider ? event.key : key);
      const changed = { ...state, settings: { ...state.settings, providers } };
      return state.load === "loaded" ? changed : reload(changed);
    }
  }
}
