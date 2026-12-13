import { DEFAULT_CONVERSATION_RETENTION_DAYS, type ConversationRetentionDays } from "@minori/contracts";

import { identifier, sql, sqlText, type SqlFragment } from "./sql.js";

export function retentionExpiryFromCreatedAt(createdAt: SqlFragment, days: SqlFragment | number): SqlFragment {
  return sql`strftime('%Y-%m-%dT%H:%M:%fZ', ${createdAt}, printf('+%d days', ${days}))`;
}

export function liveConversationRow(alias: string, nowParameter: string): string {
  const row = sqlText(identifier(alias));
  const expiry = sqlText(retentionExpiryFromCreatedAt(identifier(`${row}.created_at`), identifier("retention_policy.pending_days")));
  return `EXISTS (SELECT 1 FROM (SELECT ${nowParameter} AS at) AS retention_clock
    WHERE ${row}.retention_expires_at > retention_clock.at
      AND NOT EXISTS (SELECT 1 FROM organization_retention_policies AS retention_policy
        WHERE retention_policy.organization_id = ${row}.organization_id
          AND retention_policy.pending_days < retention_policy.conversation_days
          AND retention_policy.pending_effective_at <= retention_clock.at
          AND ${expiry} <= retention_clock.at))`;
}

export function liveConversationRowAt(alias: string, now: string): SqlFragment {
  return { text: liveConversationRow(alias, "?"), bindings: [now] };
}

export interface RetentionDecision {
  readonly organizationId: string;
  readonly days: ConversationRetentionDays;
  readonly decidedAt: string;
}

export function retentionDaysStillEffective(decision: RetentionDecision): SqlFragment {
  return sql`COALESCE((SELECT CASE WHEN pending_days IS NOT NULL AND pending_effective_at <= ${decision.decidedAt} THEN pending_days ELSE conversation_days END
    FROM organization_retention_policies WHERE organization_id = ${decision.organizationId}), ${DEFAULT_CONVERSATION_RETENTION_DAYS}) = ${decision.days}`;
}

export function liveRunResult(runAlias: string, nowParameter: string): string {
  const run = sqlText(identifier(runAlias));
  return `(${run}.status = 'succeeded' AND ${run}.settlement_status IN ('settled', 'reconciliation_pending') AND (EXISTS (SELECT 1 FROM ai_run_results AS run_result
      WHERE run_result.run_id = ${run}.id AND run_result.result_reference = ${run}.result_reference
        AND run_result.organization_id = ${run}.organization_id AND run_result.user_id = ${run}.user_id
        AND ${liveConversationRow("run_result", nowParameter)})
    OR EXISTS (SELECT 1 FROM artifacts AS run_artifact
      WHERE run_artifact.run_id = ${run}.id AND run_artifact.id = ${run}.result_reference
        AND run_artifact.organization_id = ${run}.organization_id AND run_artifact.user_id = ${run}.user_id
        AND run_artifact.retention_expires_at > ${nowParameter})))`;
}
