import type { ClientErrorReport } from "@minori/contracts";

import { changedRows } from "../retention/sql.js";
import { usageAndAuditRetentionCutoffMs } from "../retention/usage-audit-logs.js";

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const CLIENT_ERROR_PURGE_LIMIT = 5000;

export function jstDayStartEpochMs(nowEpochMs: number): number {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < JST_OFFSET_MS) throw new RangeError("client error time must be a safe epoch");
  return Math.floor((nowEpochMs + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
}

export async function recordClientError(database: D1Database, report: ClientErrorReport, nowEpochMs: number): Promise<void> {
  await database.prepare(
    `INSERT INTO client_error_counts (day_start_ms, source, kind, screen, count) VALUES (?1, ?2, ?3, ?4, 1)
       ON CONFLICT (day_start_ms, source, kind, screen) DO UPDATE SET count = count + 1`,
  ).bind(jstDayStartEpochMs(nowEpochMs), report.source, report.kind, report.screen).run();
}

export async function purgeExpiredClientErrorCounts(
  database: D1Database,
  nowEpochMs: number,
  limit: number = CLIENT_ERROR_PURGE_LIMIT,
): Promise<{ readonly clientErrorCounts: number }> {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) throw new RangeError("purge time must be a non-negative integer");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("client error purge limit must be a positive integer");
  const lastExpiredDayStart = usageAndAuditRetentionCutoffMs(nowEpochMs) - DAY_MS;
  const result = await database.prepare(
    `DELETE FROM client_error_counts WHERE rowid IN (
       SELECT rowid FROM client_error_counts WHERE day_start_ms <= ?1 LIMIT ?2)`,
  ).bind(lastExpiredDayStart, limit).run();
  return { clientErrorCounts: changedRows(result, "client error purge") };
}
