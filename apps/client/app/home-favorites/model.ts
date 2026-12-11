import {
  HOME_APP_PREFERENCES_PATH,
  validateFavoriteAppIds,
  type Core6FeatureId,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";

export type FavoriteAppIds = readonly Core6FeatureId[];

export type MoveDirection = "earlier" | "later";

export type HomeFavoritesResult =
  | Readonly<{ kind: "ready"; favorites: FavoriteAppIds }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "failed" }>;

type PreferencesRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const LIMITS = { maxBytes: 4 * 1024, tooLargeError: "HOME_PREFERENCES_RESPONSE_TOO_LARGE", missingBodyError: "HOME_PREFERENCES_RESPONSE_MISSING" };

export function orderHomeApps<A extends { readonly id: Core6FeatureId }>(apps: readonly A[], favorites: FavoriteAppIds): readonly A[] {
  const rank = new Map(favorites.map((id, index) => [id, index]));
  const favored = apps.filter((app) => rank.has(app.id)).sort((left, right) => (rank.get(left.id) ?? 0) - (rank.get(right.id) ?? 0));
  return [...favored, ...apps.filter((app) => !rank.has(app.id))];
}

export function toggleFavorite(favorites: FavoriteAppIds, id: Core6FeatureId): FavoriteAppIds {
  return favorites.includes(id) ? favorites.filter((entry) => entry !== id) : [...favorites, id];
}

export function moveFavorite(favorites: FavoriteAppIds, id: Core6FeatureId, direction: MoveDirection): FavoriteAppIds {
  const index = favorites.indexOf(id);
  const target = direction === "earlier" ? index - 1 : index + 1;
  if (index < 0 || target < 0 || target >= favorites.length) return favorites;
  const next = favorites.filter((entry) => entry !== id);
  next.splice(target, 0, id);
  return next;
}

function parseFavorites(body: unknown): FavoriteAppIds | null {
  if (typeof body !== "object" || body === null || !("favorite_app_ids" in body)) return null;
  const validation = validateFavoriteAppIds(body.favorite_app_ids);
  return validation.ok ? validation.value.favorite_app_ids : null;
}

async function send(request: PreferencesRequest, init: RequestInit, signal?: AbortSignal): Promise<HomeFavoritesResult> {
  try {
    const response = await request(HOME_APP_PREFERENCES_PATH, { credentials: "same-origin", cache: "no-store", ...init, ...(signal ? { signal } : {}) });
    if (response.status === 401) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "failed" };
    const favorites = parseFavorites(await readBoundedJson(response, LIMITS));
    return favorites === null ? { kind: "failed" } : { kind: "ready", favorites };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "failed" };
  }
}

export function fetchHomeFavorites(signal: AbortSignal, request: PreferencesRequest = fetch): Promise<HomeFavoritesResult> {
  return send(request, { method: "GET" }, signal);
}

export function saveHomeFavorites(favorites: FavoriteAppIds, idempotencyKey: string, request: PreferencesRequest = fetch): Promise<HomeFavoritesResult> {
  return send(request, {
    method: "PUT",
    headers: { "idempotency-key": idempotencyKey, "content-type": "application/json" },
    body: JSON.stringify({ favorite_app_ids: favorites }),
  });
}
