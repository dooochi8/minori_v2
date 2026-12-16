import {
  isCore6FeatureId,
  isOpsFeatureSuspension,
  type Core6FeatureId,
  type OpsFeatureSuspension,
  type OpsFeatureSuspensionChange,
} from "@minori/contracts";

export interface FeatureSuspensionWrite {
  readonly operatorUserId: string;
  readonly organizationId: string;
  readonly featureId: Core6FeatureId;
  readonly change: OpsFeatureSuspensionChange;
  readonly reason: string;
  readonly nowEpochMs: number;
}

function suspensionExists(organizationParameter: string, featureParameter: string): string {
  return `EXISTS (SELECT 1 FROM organization_feature_suspensions AS suspension
    WHERE suspension.organization_id = ${organizationParameter} AND suspension.feature_id = ${featureParameter})`;
}

export async function isFeatureSuspended(database: D1Database, organizationId: string, featureId: string): Promise<boolean> {
  const row = await database.prepare(`SELECT ${suspensionExists("?1", "?2")} AS suspended`)
    .bind(organizationId, featureId).first<{ suspended: number }>();
  return row?.suspended === 1;
}

export function featureAvailableGuardStatement(
  database: D1Database,
  guardId: string,
  organizationId: string,
  featureId: string,
): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO ai_dispatch_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN NOT ${suspensionExists("?2", "?3")} THEN 1 ELSE 0 END`,
  ).bind(guardId, organizationId, featureId);
}

export function suspensionChangeGuardStatement(database: D1Database, guardId: string, write: FeatureSuspensionWrite): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO tenant_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?4)
       AND EXISTS (SELECT 1 FROM organization WHERE id = ?2)
       AND ${suspensionExists("?2", "?3")} = ?5 THEN 1 ELSE 0 END`,
  ).bind(guardId, write.organizationId, write.featureId, write.operatorUserId, write.change === "resume" ? 1 : 0);
}

export function suspensionWriteStatement(database: D1Database, write: FeatureSuspensionWrite): D1PreparedStatement {
  if (write.change === "resume") {
    return database.prepare("DELETE FROM organization_feature_suspensions WHERE organization_id = ?1 AND feature_id = ?2")
      .bind(write.organizationId, write.featureId);
  }
  return database.prepare(
    `INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
  ).bind(write.organizationId, write.featureId, write.reason, write.operatorUserId, write.nowEpochMs);
}

function parseJsonArray(json: string): readonly unknown[] | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  return Array.isArray(value) ? value : null;
}

function decodeFeatureSuspension(row: unknown): OpsFeatureSuspension | null {
  if (typeof row !== "object" || row === null || !("suspended_at_ms" in row) ||
    typeof row.suspended_at_ms !== "number" || !Number.isSafeInteger(row.suspended_at_ms) || row.suspended_at_ms < 0) return null;
  const candidate = {
    feature_id: "feature_id" in row ? row.feature_id : null,
    reason: "reason" in row ? row.reason : null,
    suspended_at: new Date(row.suspended_at_ms).toISOString(),
  };
  return isOpsFeatureSuspension(candidate) ? candidate : null;
}

function decodeFeatureSuspensions(rows: readonly unknown[]): OpsFeatureSuspension[] | null {
  const suspensions: OpsFeatureSuspension[] = [];
  for (const row of rows) {
    const suspension = decodeFeatureSuspension(row);
    if (suspension === null) return null;
    suspensions.push(suspension);
  }
  return suspensions.sort((left, right) => left.feature_id.localeCompare(right.feature_id));
}

export const FEATURE_SUSPENSIONS_JSON_COLUMN = `(SELECT json_group_array(json_object(
    'feature_id', suspension.feature_id, 'reason', suspension.reason, 'suspended_at_ms', suspension.suspended_at_ms))
   FROM organization_feature_suspensions AS suspension
  WHERE suspension.organization_id = organization.id)`;

export const SUSPENDED_FEATURE_IDS_JSON_COLUMN = `(SELECT json_group_array(suspension.feature_id)
   FROM organization_feature_suspensions AS suspension
  WHERE suspension.organization_id = organization.id)`;

export function parseFeatureSuspensionsJson(json: string): OpsFeatureSuspension[] | null {
  const rows = parseJsonArray(json);
  return rows === null ? null : decodeFeatureSuspensions(rows);
}

export function parseSuspendedFeatureIdsJson(json: string): Core6FeatureId[] | null {
  const entries = parseJsonArray(json);
  if (entries === null || !entries.every(isCore6FeatureId)) return null;
  return [...new Set(entries)].sort();
}

export async function readFeatureSuspensions(database: D1Database, organizationId: string): Promise<OpsFeatureSuspension[]> {
  const result = await database.prepare(
    `SELECT feature_id, reason, suspended_at_ms FROM organization_feature_suspensions
      WHERE organization_id = ?1 ORDER BY feature_id`,
  ).bind(organizationId).all();
  if (!result.success) throw new Error("feature suspensions unavailable");
  const suspensions = decodeFeatureSuspensions(result.results);
  if (suspensions === null) throw new Error("feature suspensions invalid");
  return suspensions;
}
