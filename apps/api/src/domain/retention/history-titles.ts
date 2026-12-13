import { liveRunResult } from "./visibility.js";

export const HISTORY_TITLE_PURGE_LIMIT = 500;

const EXPIRED_TITLES = `SELECT preference.run_id FROM ai_run_history_preferences AS preference
  INNER JOIN ai_runs AS run ON run.id = preference.run_id
    AND run.organization_id = preference.organization_id AND run.user_id = preference.user_id
  WHERE preference.title IS NOT NULL AND NOT ${liveRunResult("run", "?1")}
  ORDER BY preference.run_id LIMIT ?2`;

export interface HistoryTitlePurgeReport {
  readonly cleared: number;
}

function changes(result: D1Result | undefined): number {
  const changed = result?.meta.changes;
  if (typeof changed !== "number" || !Number.isSafeInteger(changed) || changed < 0) {
    throw new Error("history title purge result is invalid");
  }
  return changed;
}

export async function purgeExpiredHistoryTitles(
  database: D1Database,
  nowEpochMs: number,
  limit = HISTORY_TITLE_PURGE_LIMIT,
): Promise<HistoryTitlePurgeReport> {
  const now = new Date(nowEpochMs).toISOString();
  const [cleared] = await database.batch([
    database.prepare(
      `UPDATE ai_run_history_preferences SET title = NULL, updated_at = ?1
        WHERE run_id IN (${EXPIRED_TITLES})`,
    ).bind(now, limit),
    database.prepare(
      "DELETE FROM ai_run_history_preferences WHERE title IS NULL AND pinned_at IS NULL AND archived_at IS NULL",
    ),
  ]);
  return { cleared: changes(cleared) };
}
