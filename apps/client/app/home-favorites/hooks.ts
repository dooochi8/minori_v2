import type { Core6FeatureId } from "@minori/contracts";

import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useHandlerState } from "../platform/use-handler-state.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import {
  fetchHomeFavorites,
  moveFavorite,
  saveHomeFavorites,
  toggleFavorite,
  type FavoriteAppIds,
  type MoveDirection,
} from "./model.js";

export type HomeFavoritesState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "failed" }>
  | Readonly<{ kind: "ready"; favorites: FavoriteAppIds; saving: boolean; saveFailed: boolean }>;

type ScopedState = Readonly<{ scope: string; state: HomeFavoritesState }>;

const NO_FAVORITES: FavoriteAppIds = [];

export function useHomeFavorites(options: {
  readonly enabled: boolean;
  readonly identityKey: string;
  readonly onUnauthorized: () => void;
}) {
  const scope = options.enabled ? options.identityKey : null;
  const stored = useHandlerState<ScopedState | null>(null);
  const record = stored.value;
  const onUnauthorized = useLatest(options.onUnauthorized);
  const saves = useKeyedAbortScope(JSON.stringify(scope));

  useKeyedSubscription(JSON.stringify(scope), (signal) => {
    if (scope === null) return;
    void fetchHomeFavorites(signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized") onUnauthorized.current();
      stored.set({
        scope,
        state: result.kind === "ready" ? { kind: "ready", favorites: result.favorites, saving: false, saveFailed: false } : { kind: "failed" },
      });
    }).catch((error: unknown) => { if (!signal.aborted) throw error; });
  });

  const state: HomeFavoritesState = scope !== null && record?.scope === scope ? record.state : { kind: "loading" };
  const favorites = state.kind === "ready" ? state.favorites : NO_FAVORITES;

  const commit = (next: FavoriteAppIds) => {
    const current = stored.latest.current;
    if (scope === null || current?.scope !== scope || current.state.kind !== "ready" || current.state.saving) return;
    const previous = current.state.favorites;
    stored.set({ scope, state: { kind: "ready", favorites: next, saving: true, saveFailed: false } });
    const controller = saves.renew();
    void saveHomeFavorites(next, crypto.randomUUID(), controller.signal).then((result) => {
      saves.release(controller);
      if (controller.signal.aborted || stored.latest.current?.scope !== scope) return;
      if (result.kind === "unauthorized") onUnauthorized.current();
      stored.set(result.kind === "ready"
        ? { scope, state: { kind: "ready", favorites: result.favorites, saving: false, saveFailed: false } }
        : { scope, state: { kind: "ready", favorites: previous, saving: false, saveFailed: true } });
    }).catch((error: unknown) => { if (!controller.signal.aborted) throw error; });
  };

  return {
    state,
    favorites,
    toggle: (id: Core6FeatureId) => commit(toggleFavorite(favorites, id)),
    move: (id: Core6FeatureId, direction: MoveDirection) => {
      const next = moveFavorite(favorites, id, direction);
      if (next !== favorites) commit(next);
    },
  };
}
