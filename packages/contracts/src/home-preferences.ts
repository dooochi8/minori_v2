import { CORE6_FEATURE_IDS } from "./feature-manifest.js";
import type { Core6FeatureId } from "./features.js";

export const HOME_APP_PREFERENCES_PATH = "/api/v1/user-preferences/home-apps";

export interface HomeAppPreferences {
  readonly favorite_app_ids: readonly Core6FeatureId[];
  readonly updated_at: string | null;
}

export interface HomeAppPreferencesInput {
  readonly favorite_app_ids: readonly Core6FeatureId[];
}

export type HomeAppPreferencesRejection = "invalid_shape" | "unknown_app" | "duplicate_app";

export type HomeAppPreferencesValidation =
  | { readonly ok: true; readonly value: HomeAppPreferencesInput }
  | { readonly ok: false; readonly reason: HomeAppPreferencesRejection };

const CORE6_IDS: ReadonlySet<string> = new Set(CORE6_FEATURE_IDS);

export function isCore6FeatureId(value: unknown): value is Core6FeatureId {
  return typeof value === "string" && CORE6_IDS.has(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function validateFavoriteAppIds(value: unknown): HomeAppPreferencesValidation {
  if (!Array.isArray(value)) return { ok: false, reason: "invalid_shape" };
  const entries: readonly unknown[] = value;
  const seen = new Set<Core6FeatureId>();
  for (const entry of entries) {
    if (typeof entry !== "string") return { ok: false, reason: "invalid_shape" };
    if (!isCore6FeatureId(entry)) return { ok: false, reason: "unknown_app" };
    if (seen.has(entry)) return { ok: false, reason: "duplicate_app" };
    seen.add(entry);
  }
  return { ok: true, value: { favorite_app_ids: [...seen] } };
}

export function validateHomeAppPreferencesInput(value: unknown): HomeAppPreferencesValidation {
  if (!isRecord(value) || Object.keys(value).some((key) => key !== "favorite_app_ids")) {
    return { ok: false, reason: "invalid_shape" };
  }
  return validateFavoriteAppIds(value.favorite_app_ids);
}
