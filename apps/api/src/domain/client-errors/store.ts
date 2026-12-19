import {
  isOpsClientErrorGroup,
  OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS,
  type ClientErrorReport,
  type OpsClientErrorGroup,
} from "@minori/contracts";

import { changedRows } from "../retention/sql.js";
import { usageAndAuditRetentionCutoffMs } from "../retention/usage-audit-logs.js";
import type { JstMonthlyPeriod } from "../usage/index.js";

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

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

interface ClientErrorGroupRow {
  readonly source: string;
  readonly kind: string;
  readonly screen: string;
  readonly count: number;
}

export interface ClientErrorGroupSection {
  readonly items: readonly OpsClientErrorGroup[];
  readonly truncated: boolean;
  readonly skipped: number;
}

export async function readClientErrorGroups(database: D1Database, period: JstMonthlyPeriod): Promise<ClientErrorGroupSection> {
  const result = await database.prepare(
    `SELECT source, kind, screen, SUM(count) AS count
       FROM client_error_counts
      WHERE day_start_ms >= ?1 AND day_start_ms < ?2
      GROUP BY source, kind, screen
      ORDER BY count DESC, source, kind, screen
      LIMIT ${OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS + 1}`,
  ).bind(Date.parse(period.startsAtUtc), Date.parse(period.endsAtUtc)).all<ClientErrorGroupRow>();
  if (!result.success) throw new Error("client error groups unavailable");
  const candidates = result.results.slice(0, OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS).map((row) => ({
    source: row.source,
    kind: row.kind,
    screen: row.screen,
    count: row.count,
  }));
  const items = candidates.filter(isOpsClientErrorGroup);
  return {
    items,
    truncated: result.results.length > OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS,
    skipped: candidates.length - items.length,
  };
}

export const CLIENT_ERROR_PURGE_LIMIT = 5000;

export async function purgeExpiredClientErrorCounts(
  database: D1Database,
  nowEpochMs: number,
  limit: number = CLIENT_ERROR_PURGE_LIMIT,
): Promise<{ readonly clientErrorCounts: number }> {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("client error purge limit must be a positive integer");
  const cutoff = usageAndAuditRetentionCutoffMs(nowEpochMs);
  const result = await database.prepare(
    `DELETE FROM client_error_counts WHERE rowid IN (
       SELECT rowid FROM client_error_counts WHERE day_start_ms + ${DAY_MS} <= ?1 LIMIT ?2)`,
  ).bind(cutoff, limit).run();
  return { clientErrorCounts: changedRows(result, "client error purge") };
}
