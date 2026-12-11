import { isCore6FeatureId, type Core6FeatureId, type HomeAppPreferences, type HomeAppPreferencesInput } from "@minori/contracts";

interface UserPreferencesRow {
  home_favorite_app_ids: string;
  updated_at: string;
}

const EMPTY_PREFERENCES: HomeAppPreferences = { favorite_app_ids: [], updated_at: null };

function parseStoredFavorites(serialized: string): readonly Core6FeatureId[] {
  const stored: unknown = JSON.parse(serialized);
  if (!Array.isArray(stored)) return [];
  const entries: readonly unknown[] = stored;
  return [...new Set(entries.filter(isCore6FeatureId))];
}

export async function readHomeAppPreferences(database: D1Database, userId: string): Promise<HomeAppPreferences> {
  const row = await database
    .prepare("SELECT home_favorite_app_ids, updated_at FROM user_preferences WHERE user_id = ?")
    .bind(userId)
    .first<UserPreferencesRow>();
  if (row === null) return EMPTY_PREFERENCES;
  return { favorite_app_ids: parseStoredFavorites(row.home_favorite_app_ids), updated_at: row.updated_at };
}

export async function saveHomeAppPreferences(
  database: D1Database,
  userId: string,
  input: HomeAppPreferencesInput,
  now: Date,
): Promise<HomeAppPreferences> {
  const updatedAt = now.toISOString();
  await database
    .prepare(
      `INSERT INTO user_preferences (user_id, home_favorite_app_ids, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET
         home_favorite_app_ids = excluded.home_favorite_app_ids,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, JSON.stringify(input.favorite_app_ids), updatedAt)
    .run();
  return { favorite_app_ids: input.favorite_app_ids, updated_at: updatedAt };
}
