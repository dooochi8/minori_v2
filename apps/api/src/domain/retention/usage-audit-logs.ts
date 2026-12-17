import { ARTIFACT_USAGE_EVENTS } from "../kpi/artifact-usage.js";
import { changedRows } from "./sql.js";

const DAY_MS = 86_400_000;

export const USAGE_AND_AUDIT_RETENTION_DAYS = 730;
export const USAGE_AND_AUDIT_PURGE_LIMIT = 500;
export const USAGE_AND_AUDIT_PURGE_ROUNDS = 10;

const ARTIFACT_USAGE_EVENTS_SQL = ARTIFACT_USAGE_EVENTS.map((event) => `'${event}'`).join(", ");

const DELETE_EXPIRED_ARTIFACT_USAGE_EVENTS = `DELETE FROM artifact_usage_events WHERE rowid IN (
  SELECT rowid FROM artifact_usage_events WHERE event IN (${ARTIFACT_USAGE_EVENTS_SQL}) AND occurred_at_ms < ?1 LIMIT ?2)`;

const DELETE_EXPIRED_AUDIT_LOGS = `DELETE FROM audit_logs WHERE rowid IN (
  SELECT rowid FROM audit_logs WHERE created_at_ms < ?1 LIMIT ?2)`;

const DELETE_EXPIRED_OPERATOR_AUDIT_LOGS = `DELETE FROM operator_audit_logs WHERE rowid IN (
  SELECT rowid FROM operator_audit_logs WHERE created_at_ms < ?1 LIMIT ?2)`;

export interface UsageAndAuditPurgeReport {
  readonly artifactUsageEvents: number;
  readonly auditLogs: number;
  readonly operatorAuditLogs: number;
  readonly rounds: number;
}

export function usageAndAuditRetentionCutoffMs(nowEpochMs: number): number {
  return nowEpochMs - USAGE_AND_AUDIT_RETENTION_DAYS * DAY_MS;
}


export async function purgeExpiredUsageAndAuditLogs(
  database: D1Database,
  nowEpochMs: number,
  limits: { readonly rows: number; readonly rounds: number } = { rows: USAGE_AND_AUDIT_PURGE_LIMIT, rounds: USAGE_AND_AUDIT_PURGE_ROUNDS },
): Promise<UsageAndAuditPurgeReport> {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) throw new RangeError("purge time must be a non-negative integer");
  if (!Number.isSafeInteger(limits.rows) || limits.rows < 1 || !Number.isSafeInteger(limits.rounds) || limits.rounds < 1) {
    throw new RangeError("usage and audit purge limits must be positive integers");
  }
  const cutoff = usageAndAuditRetentionCutoffMs(nowEpochMs);
  let artifactUsageEvents = 0;
  let auditLogs = 0;
  let operatorAuditLogs = 0;
  let rounds = 0;
  while (rounds < limits.rounds) {
    rounds += 1;
    const [usageResult, auditResult, operatorResult] = await database.batch([
      database.prepare(DELETE_EXPIRED_ARTIFACT_USAGE_EVENTS).bind(cutoff, limits.rows),
      database.prepare(DELETE_EXPIRED_AUDIT_LOGS).bind(cutoff, limits.rows),
      database.prepare(DELETE_EXPIRED_OPERATOR_AUDIT_LOGS).bind(cutoff, limits.rows),
    ]);
    const deletedUsage = changedRows(usageResult, "usage and audit purge");
    const deletedAudit = changedRows(auditResult, "usage and audit purge");
    const deletedOperator = changedRows(operatorResult, "usage and audit purge");
    artifactUsageEvents += deletedUsage;
    auditLogs += deletedAudit;
    operatorAuditLogs += deletedOperator;
    if (deletedUsage < limits.rows && deletedAudit < limits.rows && deletedOperator < limits.rows) break;
  }
  return { artifactUsageEvents, auditLogs, operatorAuditLogs, rounds };
}
