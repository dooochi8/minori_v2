export function retentionExpiryFromCreatedAt(createdAtColumn: string, daysExpression: string): string {
  return `strftime('%Y-%m-%dT%H:%M:%fZ', ${createdAtColumn}, printf('+%d days', ${daysExpression}))`;
}

export function liveConversationRow(alias: string, nowParameter: string): string {
  return `EXISTS (SELECT 1 FROM (SELECT ${nowParameter} AS at) AS retention_clock
    WHERE ${alias}.retention_expires_at > retention_clock.at
      AND NOT EXISTS (SELECT 1 FROM organization_retention_policies AS retention_policy
        WHERE retention_policy.organization_id = ${alias}.organization_id
          AND retention_policy.pending_days < retention_policy.conversation_days
          AND retention_policy.pending_effective_at <= retention_clock.at
          AND ${retentionExpiryFromCreatedAt(`${alias}.created_at`, "retention_policy.pending_days")} <= retention_clock.at))`;
}
