export async function isFeatureSuspended(database: D1Database, organizationId: string, featureId: string): Promise<boolean> {
  const row = await database.prepare(
    "SELECT 1 AS suspended FROM organization_feature_suspensions WHERE organization_id = ?1 AND feature_id = ?2",
  ).bind(organizationId, featureId).first<{ suspended: number }>();
  return row !== null;
}

export function featureAvailableGuardStatement(
  database: D1Database,
  guardId: string,
  organizationId: string,
  featureId: string,
): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO ai_dispatch_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN NOT EXISTS (SELECT 1 FROM organization_feature_suspensions
       WHERE organization_id = ?2 AND feature_id = ?3) THEN 1 ELSE 0 END`,
  ).bind(guardId, organizationId, featureId);
}
