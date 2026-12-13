import { isCanonicalUtc } from "./canonical-utc.js";
import type { AiRunHistoryItem } from "./router.js";
import type {
  AiRunHistoryEntryLookup,
  AiRunHistoryEntryRepository,
  AiRunHistoryEntryUpdate,
} from "./history-entry-router.js";
import {
  decodeHistoryItem,
  historyItemFrom,
  type StoredHistoryRunRow,
} from "./durable-repository.js";
import { liveRunResult } from "../../domain/retention/visibility.js";

export interface DurableAiRunHistoryEntryRepositoryOptions {
  readonly database: D1Database;
}

const UPSERT_PREFERENCE = `INSERT INTO ai_run_history_preferences (run_id, organization_id, user_id, title, pinned_at, archived_at, updated_at)
SELECT run.id, run.organization_id, run.user_id, CASE WHEN ?4 IS NOT NULL AND ${liveRunResult("run", "?8")} THEN ?4 END, CASE WHEN ?6 = 1 THEN ?8 END, CASE WHEN ?7 = 1 THEN ?8 END, ?8
FROM ai_runs AS run WHERE run.id = ?1 AND run.organization_id = ?2 AND run.user_id = ?3
ON CONFLICT(run_id) DO UPDATE SET
  title = CASE WHEN ?5 = 1 THEN excluded.title ELSE ai_run_history_preferences.title END,
  pinned_at = CASE WHEN ?6 IS NULL THEN ai_run_history_preferences.pinned_at WHEN ?6 = 1 THEN COALESCE(ai_run_history_preferences.pinned_at, excluded.updated_at) ELSE NULL END,
  archived_at = CASE WHEN ?7 IS NULL THEN ai_run_history_preferences.archived_at WHEN ?7 = 1 THEN COALESCE(ai_run_history_preferences.archived_at, excluded.updated_at) ELSE NULL END,
  updated_at = excluded.updated_at
WHERE ai_run_history_preferences.organization_id = excluded.organization_id AND ai_run_history_preferences.user_id = excluded.user_id`;

const DELETE_EMPTY_PREFERENCE =
  "DELETE FROM ai_run_history_preferences WHERE run_id = ?1 AND organization_id = ?2 AND user_id = ?3 AND title IS NULL AND pinned_at IS NULL AND archived_at IS NULL";

function assertIdentifier(value: string, label: string): void {
  if (value.length === 0 || value.length > 128) {
    throw new Error(`AI Run history ${label} is invalid`);
  }
}

function flag(value: boolean | undefined): 0 | 1 | null {
  if (value === undefined) return null;
  return value ? 1 : 0;
}

function firstRow(result: D1Result<StoredHistoryRunRow> | undefined): StoredHistoryRunRow | null {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) {
    throw new Error("AI Run history entry query result is invalid");
  }
  return result.results[0] ?? null;
}

export function createDurableAiRunHistoryEntryRepository(
  options: DurableAiRunHistoryEntryRepositoryOptions,
): AiRunHistoryEntryRepository {
  return {
    async findOwnedEntry(input: AiRunHistoryEntryLookup): Promise<AiRunHistoryItem | null> {
      assertIdentifier(input.runId, "run");
      assertIdentifier(input.userId, "user");
      if (!isCanonicalUtc(input.now)) throw new Error("AI Run history clock is invalid");
      const result = await options.database
        .prepare(`${historyItemFrom("?3")} WHERE run.id = ?1 AND run.user_id = ?2`)
        .bind(input.runId, input.userId, input.now)
        .all<StoredHistoryRunRow>();
      const row = firstRow(result);
      return row === null ? null : decodeHistoryItem(row);
    },
    async updateEntry(input: AiRunHistoryEntryUpdate): Promise<AiRunHistoryItem | null> {
      assertIdentifier(input.runId, "run");
      assertIdentifier(input.organizationId, "organization");
      assertIdentifier(input.userId, "user");
      if (!isCanonicalUtc(input.now)) throw new Error("AI Run history clock is invalid");
      const titleChanged = Object.hasOwn(input.change, "title");
      const [, , read] = await options.database.batch<StoredHistoryRunRow>([
        options.database.prepare(UPSERT_PREFERENCE).bind(
          input.runId,
          input.organizationId,
          input.userId,
          titleChanged ? (input.change.title ?? null) : null,
          titleChanged ? 1 : 0,
          flag(input.change.pinned),
          flag(input.change.archived),
          input.now,
        ),
        options.database
          .prepare(DELETE_EMPTY_PREFERENCE)
          .bind(input.runId, input.organizationId, input.userId),
        options.database
          .prepare(`${historyItemFrom("?4")} WHERE run.id = ?1 AND run.organization_id = ?2 AND run.user_id = ?3`)
          .bind(input.runId, input.organizationId, input.userId, input.now),
      ]);
      const row = firstRow(read);
      return row === null ? null : decodeHistoryItem(row);
    },
  };
}
