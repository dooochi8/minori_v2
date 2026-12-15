import { liveRunResult } from "./visibility.js";

export const HISTORY_TITLE_PURGE_LIMIT = 500;
export const HISTORY_TITLE_PURGE_ROUNDS = 10;

export const EMPTY_HISTORY_PREFERENCE = "title IS NULL AND pinned_at IS NULL AND archived_at IS NULL";

function expiredTitleRunIds(extraCondition: string): string {
  return `SELECT preference.run_id FROM ai_run_history_preferences AS preference
    INNER JOIN ai_runs AS run ON run.id = preference.run_id
      AND run.organization_id = preference.organization_id AND run.user_id = preference.user_id
    WHERE preference.title IS NOT NULL${extraCondition} AND NOT ${liveRunResult("run", "?1")}
    ORDER BY preference.run_id LIMIT ?2`;
}

const DELETE_TITLE_ONLY_PREFERENCES = `DELETE FROM ai_run_history_preferences
  WHERE run_id IN (${expiredTitleRunIds(" AND preference.pinned_at IS NULL AND preference.archived_at IS NULL")})`;

const CLEAR_EXPIRED_TITLES = `UPDATE ai_run_history_preferences SET title = NULL, updated_at = ?1
  WHERE run_id IN (${expiredTitleRunIds(" AND (preference.pinned_at IS NOT NULL OR preference.archived_at IS NOT NULL)")})`;

export interface HistoryTitlePurgeReport {
  readonly cleared: number;
  readonly rounds: number;
}

function changes(result: D1Result | undefined): number {
  const changed = result?.meta.changes;
  if (result?.success !== true || typeof changed !== "number" || !Number.isSafeInteger(changed) || changed < 0) {
    throw new Error("history title purge result is invalid");
  }
  return changed;
}

export async function purgeExpiredHistoryTitles(
  database: D1Database,
  nowEpochMs: number,
  limits: { readonly rows: number; readonly rounds: number } = { rows: HISTORY_TITLE_PURGE_LIMIT, rounds: HISTORY_TITLE_PURGE_ROUNDS },
): Promise<HistoryTitlePurgeReport> {
  if (!Number.isSafeInteger(limits.rows) || limits.rows < 1 || !Number.isSafeInteger(limits.rounds) || limits.rounds < 1) {
    throw new RangeError("history title purge limits must be positive integers");
  }
  const now = new Date(nowEpochMs).toISOString();
  let cleared = 0;
  let rounds = 0;
  while (rounds < limits.rounds) {
    rounds += 1;
    const [deletedResult, clearedResult] = await database.batch([
      database.prepare(DELETE_TITLE_ONLY_PREFERENCES).bind(now, limits.rows),
      database.prepare(CLEAR_EXPIRED_TITLES).bind(now, limits.rows),
    ]);
    const deleted = changes(deletedResult);
    const clearedOnly = changes(clearedResult);
    cleared += deleted + clearedOnly;
    if (deleted < limits.rows && clearedOnly < limits.rows) break;
  }
  return { cleared, rounds };
}
