import { identifier, sql, type SqlFragment } from "./sql.js";

export function retentionExpiryFromCreatedAt(createdAt: SqlFragment, days: SqlFragment | number): SqlFragment {
  return sql`strftime('%Y-%m-%dT%H:%M:%fZ', ${createdAt}, printf('+%d days', ${days}))`;
}

export function liveConversationRow(alias: string, nowParameter: string): string {
  const row = identifier(alias).text;
  const expiry = retentionExpiryFromCreatedAt(identifier(`${row}.created_at`), identifier("retention_policy.pending_days")).text;
  return `EXISTS (SELECT 1 FROM (SELECT ${nowParameter} AS at) AS retention_clock
    WHERE ${row}.retention_expires_at > retention_clock.at
      AND NOT EXISTS (SELECT 1 FROM organization_retention_policies AS retention_policy
        WHERE retention_policy.organization_id = ${row}.organization_id
          AND retention_policy.pending_days < retention_policy.conversation_days
          AND retention_policy.pending_effective_at <= retention_clock.at
          AND ${expiry} <= retention_clock.at))`;
}

export function retentionPolicyUnchanged(organizationId: string, policyVersion: number): SqlFragment {
  return sql`COALESCE((SELECT version FROM organization_retention_policies WHERE organization_id = ${organizationId}), 0) = ${policyVersion}`;
}
