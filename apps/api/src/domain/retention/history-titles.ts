import { liveRunResult } from "./visibility.js";

export const HISTORY_TITLE_PURGE_LIMIT = 500;
export const HISTORY_TITLE_PURGE_ROUNDS = 10;

export const EMPTY_HISTORY_PREFERENCE = "title IS NULL AND pinned_at IS NULL AND archived_at IS NULL";

const CLEAR_EXPIRED_TITLES = `UPDATE ai_run_history_preferences SET title = NULL, updated_at = ?1
  WHERE run_id IN (SELECT preference.run_id FROM ai_run_history_preferences AS preference
    INNER JOIN ai_runs AS run ON run.id = preference.run_id
      AND run.organization_id = preference.organization_id AND run.user_id = preference.user_id
    WHERE preference.title IS NOT NULL AND NOT ${liveRunResult("run", "?1")}
    ORDER BY preference.run_id LIMIT ?2)`;

const DELETE_CLEARED_PREFERENCES = `DELETE FROM ai_run_history_preferences WHERE updated_at = ?1 AND ${EMPTY_HISTORY_PREFERENCE}`;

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
  const now = new Date(nowEpochMs).toISOString();
  let cleared = 0;
  let rounds = 0;
  while (rounds < limits.rounds) {
    rounds += 1;
    const [round] = await database.batch([
      database.prepare(CLEAR_EXPIRED_TITLES).bind(now, limits.rows),
      database.prepare(DELETE_CLEARED_PREFERENCES).bind(now),
    ]);
    const clearedThisRound = changes(round);
    cleared += clearedThisRound;
    if (clearedThisRound < limits.rows) break;
  }
  return { cleared, rounds };
}
