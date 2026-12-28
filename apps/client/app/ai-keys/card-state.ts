import type { ManagedAiKey, ManagedAiKeySettings } from "@minori/contracts";

export interface AiKeyCardState {
  readonly attempt: number;
  readonly loading: boolean;
  readonly loadFailed: boolean;
  readonly settings: ManagedAiKeySettings | null;
}

export type AiKeyCardEvent =
  | Readonly<{ type: "reload" }>
  | Readonly<{ type: "loaded"; settings: ManagedAiKeySettings }>
  | Readonly<{ type: "load_failed" }>
  | Readonly<{ type: "key_changed"; key: ManagedAiKey }>;

export const INITIAL_AI_KEY_CARD: AiKeyCardState = { attempt: 0, loading: true, loadFailed: false, settings: null };

function reload(state: AiKeyCardState): AiKeyCardState {
  return { ...state, attempt: state.attempt + 1, loading: true };
}

export function reduceAiKeyCard(state: AiKeyCardState, event: AiKeyCardEvent): AiKeyCardState {
  switch (event.type) {
    case "reload": return reload(state);
    case "loaded": return { ...state, loading: false, loadFailed: false, settings: event.settings };
    case "load_failed": return { ...state, loading: false, loadFailed: true };
    case "key_changed": {
      if (state.settings === null) return state;
      const providers = state.settings.providers.map((key) => key.provider === event.key.provider ? event.key : key);
      const changed = { ...state, settings: { ...state.settings, providers } };
      return state.loading || state.loadFailed ? reload(changed) : changed;
    }
  }
}
