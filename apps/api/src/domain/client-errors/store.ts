import { isRecord, type ClientErrorReport } from "@minori/contracts";

import { hmacSha256Hex } from "../../platform/hmac.js";

import { changedRows } from "../retention/sql.js";
import { usageAndAuditRetentionCutoffMs } from "../retention/usage-audit-logs.js";

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

export const CLIENT_ERROR_PURGE_LIMIT = 5000;

export function jstDayStartEpochMs(nowEpochMs: number): number {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < JST_OFFSET_MS) throw new RangeError("client error time must be a safe epoch");
  return Math.floor((nowEpochMs + JST_OFFSET_MS) / DAY_MS) * DAY_MS - JST_OFFSET_MS;
}

export const CLIENT_ERROR_REPORT_LIMIT = { limit: 30, windowMs: 60 * 60 * 1000 } as const;

const REPORTER_KEY_MIN_SECRET_LENGTH = 32;

export type ClientErrorRecordResult =
  | { readonly recorded: true }
  | { readonly recorded: false; readonly retryAfterSeconds: number };

export interface ClientErrorRecordInput {
  readonly report: ClientErrorReport;
  readonly userId: string;
  readonly secret: string;
  readonly nowEpochMs: number;
}

function reporterHash(secret: string, userId: string): Promise<string> {
  if (secret.length < REPORTER_KEY_MIN_SECRET_LENGTH || userId.length === 0) throw new Error("CLIENT_ERROR_REPORTER_KEY_UNAVAILABLE");
  return hmacSha256Hex(secret, `minori-v2/client-error-reporter\u0000${userId}`);
}

function reportWindowStartMs(nowEpochMs: number): number {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) throw new RangeError("client error report time must be a non-negative integer");
  return Math.floor(nowEpochMs / CLIENT_ERROR_REPORT_LIMIT.windowMs) * CLIENT_ERROR_REPORT_LIMIT.windowMs;
}

function readLimitWindowStartMs(result: D1Result<unknown> | undefined): number {
  const row: unknown = result?.results?.[0];
  if (!isRecord(row) || typeof row.window_start_ms !== "number" || !Number.isSafeInteger(row.window_start_ms)) {
    throw new Error("CLIENT_ERROR_REPORT_LIMIT_RESULT_INVALID");
  }
  return row.window_start_ms;
}

function retryAfterSeconds(storedWindowStartMs: number, nowEpochMs: number): number {
  const untilWindowEndMs = Math.min(storedWindowStartMs + CLIENT_ERROR_REPORT_LIMIT.windowMs - nowEpochMs, CLIENT_ERROR_REPORT_LIMIT.windowMs);
  return Math.max(1, Math.ceil(untilWindowEndMs / 1000));
}

export async function recordClientErrorWithinLimit(database: D1Database, input: ClientErrorRecordInput): Promise<ClientErrorRecordResult> {
  const dayStartMs = jstDayStartEpochMs(input.nowEpochMs);
  const windowStartMs = reportWindowStartMs(input.nowEpochMs);
  const hash = await reporterHash(input.secret, input.userId);
  const { limit } = CLIENT_ERROR_REPORT_LIMIT;
  const results = await database.batch([
    database.prepare(
      `INSERT INTO client_error_report_limits (reporter_hash, window_start_ms, request_count) VALUES (?1, ?2, 1)
         ON CONFLICT (reporter_hash) DO UPDATE SET
           request_count = CASE
             WHEN client_error_report_limits.window_start_ms < excluded.window_start_ms THEN 1
             WHEN client_error_report_limits.window_start_ms > excluded.window_start_ms THEN client_error_report_limits.request_count
             WHEN client_error_report_limits.request_count <= ?3 THEN client_error_report_limits.request_count + 1
             ELSE client_error_report_limits.request_count
           END,
           window_start_ms = MAX(client_error_report_limits.window_start_ms, excluded.window_start_ms)`,
    ).bind(hash, windowStartMs, limit),
    database.prepare(
      `INSERT INTO client_error_counts (day_start_ms, source, kind, screen, count)
         SELECT ?1, ?2, ?3, ?4, 1 WHERE EXISTS (
           SELECT 1 FROM client_error_report_limits WHERE reporter_hash = ?5 AND window_start_ms = ?6 AND request_count <= ?7)
         ON CONFLICT (day_start_ms, source, kind, screen) DO UPDATE SET count = count + 1`,
    ).bind(dayStartMs, input.report.source, input.report.kind, input.report.screen, hash, windowStartMs, limit),
    database.prepare("SELECT window_start_ms FROM client_error_report_limits WHERE reporter_hash = ?1").bind(hash),
  ]);
  if (changedRows(results[1], "client error record") === 1) return { recorded: true };
  return { recorded: false, retryAfterSeconds: retryAfterSeconds(readLimitWindowStartMs(results[2]), input.nowEpochMs) };
}

export async function purgeExpiredClientErrorReportLimits(
  database: D1Database,
  nowEpochMs: number,
  limit: number = CLIENT_ERROR_PURGE_LIMIT,
): Promise<{ readonly clientErrorReportLimits: number }> {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) throw new RangeError("purge time must be a non-negative integer");
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("client error purge limit must be a positive integer");
  const result = await database.prepare(
    `DELETE FROM client_error_report_limits WHERE rowid IN (
       SELECT rowid FROM client_error_report_limits INDEXED BY client_error_report_limits_window_start_idx
         WHERE window_start_ms < ?1 LIMIT ?2)`,
  ).bind(reportWindowStartMs(nowEpochMs), limit).run();
  return { clientErrorReportLimits: changedRows(result, "client error report limit purge") };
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
