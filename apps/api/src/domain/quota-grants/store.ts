import {
  isOpsQuotaGrant,
  OPS_QUOTA_GRANTS_MAX_ITEMS,
  type Core6FeatureId,
  type OpsQuotaGrant,
} from "@minori/contracts";

export function grantCreditsActiveAtSql(organization: string, feature: string, at: string): string {
  return `(SELECT COALESCE(SUM(grant_row.user_credits), 0) FROM organization_quota_grants AS grant_row
    WHERE grant_row.organization_id = ${organization} AND grant_row.feature_id = ${feature}
      AND grant_row.granted_at_ms <= ${at} AND grant_row.expires_at_ms > ${at}
      AND (grant_row.revoked_at_ms IS NULL OR grant_row.revoked_at_ms > ${at}))`;
}

export function proportionalProviderCostSql(credits: string, userLimit: string, providerLimit: string): string {
  return `(CASE WHEN ${userLimit} > 0 THEN (${credits} * ${providerLimit}) / ${userLimit} ELSE 0 END)`;
}

export function proportionalProviderCost(credits: number, userLimit: number, providerLimit: number): number {
  if (userLimit <= 0) return 0;
  const cost = (BigInt(credits) * BigInt(providerLimit)) / BigInt(userLimit);
  if (cost > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("granted provider cost exceeds the safe integer range");
  return Number(cost);
}

export async function readGrantCreditsActiveAt(
  database: D1Database,
  organizationId: string,
  featureId: string,
  atEpochMs: number,
): Promise<number> {
  const row = await database.prepare(`SELECT ${grantCreditsActiveAtSql("?1", "?2", "?3")} AS credits`)
    .bind(organizationId, featureId, atEpochMs).first<{ credits: number }>();
  const credits = row?.credits;
  if (typeof credits !== "number" || !Number.isSafeInteger(credits) || credits < 0) throw new Error("quota grants unavailable");
  return credits;
}

export async function readGrantCreditsOverlapping(
  database: D1Database,
  organizationId: string,
  featureId: string,
  startsAtEpochMs: number,
  endsAtEpochMs: number,
): Promise<number> {
  const row = await database.prepare(
    `SELECT COALESCE(SUM(user_credits), 0) AS credits FROM organization_quota_grants
      WHERE organization_id = ?1 AND feature_id = ?2 AND granted_at_ms < ?4 AND expires_at_ms > ?3
        AND (revoked_at_ms IS NULL OR revoked_at_ms > ?3)`,
  ).bind(organizationId, featureId, startsAtEpochMs, endsAtEpochMs).first<{ credits: number }>();
  const credits = row?.credits;
  if (typeof credits !== "number" || !Number.isSafeInteger(credits) || credits < 0) throw new Error("quota grants unavailable");
  return credits;
}

export function activeGrantsSql(organization: string, now: string): string {
  return `SELECT id, feature_id, user_credits, reason, granted_at_ms, expires_at_ms FROM organization_quota_grants
    WHERE organization_id = ${organization} AND revoked_at_ms IS NULL AND expires_at_ms > ${now}
    ORDER BY expires_at_ms, id LIMIT ${OPS_QUOTA_GRANTS_MAX_ITEMS + 1}`;
}

export const QUOTA_GRANTS_JSON_COLUMN = `(SELECT json_group_array(json_object(
    'id', active.id, 'feature_id', active.feature_id, 'user_credits', active.user_credits, 'reason', active.reason,
    'granted_at_ms', active.granted_at_ms, 'expires_at_ms', active.expires_at_ms))
   FROM (${activeGrantsSql("organization.id", "?3")}) AS active)`;

function epochToIso(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? new Date(value).toISOString() : null;
}

function decodeGrant(row: unknown): OpsQuotaGrant | null {
  if (typeof row !== "object" || row === null) return null;
  const field = (key: string): unknown => (key in row ? (row as Record<string, unknown>)[key] : null);
  const candidate = {
    id: field("id"),
    feature_id: field("feature_id"),
    user_credits: field("user_credits"),
    reason: field("reason"),
    granted_at: epochToIso(field("granted_at_ms")),
    expires_at: epochToIso(field("expires_at_ms")),
  };
  return isOpsQuotaGrant(candidate) ? candidate : null;
}

export function decodeGrants(rows: readonly unknown[]): OpsQuotaGrant[] | null {
  if (rows.length > OPS_QUOTA_GRANTS_MAX_ITEMS) return null;
  const grants: OpsQuotaGrant[] = [];
  for (const row of rows) {
    const grant = decodeGrant(row);
    if (grant === null) return null;
    grants.push(grant);
  }
  return grants;
}

export function parseQuotaGrantsJson(json: string): OpsQuotaGrant[] | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  return Array.isArray(value) ? decodeGrants(value) : null;
}

export async function readActiveGrants(database: D1Database, organizationId: string, nowEpochMs: number): Promise<OpsQuotaGrant[]> {
  const result = await database.prepare(activeGrantsSql("?1", "?2")).bind(organizationId, nowEpochMs).all();
  if (!result.success) throw new Error("quota grants unavailable");
  const grants = decodeGrants(result.results);
  if (grants === null) throw new Error("quota grants invalid");
  return grants;
}

export interface QuotaGrantCreate {
  readonly grantId: string;
  readonly operatorUserId: string;
  readonly organizationId: string;
  readonly featureId: Core6FeatureId;
  readonly userCredits: number;
  readonly expiresAtMs: number;
  readonly reason: string;
  readonly nowEpochMs: number;
}

export interface QuotaGrantRevoke {
  readonly grantId: string;
  readonly operatorUserId: string;
  readonly organizationId: string;
  readonly reason: string;
  readonly nowEpochMs: number;
}

export function grantCreateGuardStatement(database: D1Database, guardId: string, write: QuotaGrantCreate): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO tenant_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?2)
       AND EXISTS (SELECT 1 FROM organization WHERE id = ?3)
       AND (SELECT COUNT(*) FROM organization_quota_grants
             WHERE organization_id = ?3 AND revoked_at_ms IS NULL AND expires_at_ms > ?4) < ${OPS_QUOTA_GRANTS_MAX_ITEMS}
     THEN 1 ELSE 0 END`,
  ).bind(guardId, write.operatorUserId, write.organizationId, write.nowEpochMs);
}

export function grantInsertStatement(database: D1Database, write: QuotaGrantCreate): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO organization_quota_grants
       (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(write.grantId, write.organizationId, write.featureId, write.userCredits, write.reason,
    write.operatorUserId, write.nowEpochMs, write.expiresAtMs);
}

export function grantRevokeGuardStatement(database: D1Database, guardId: string, write: QuotaGrantRevoke): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO tenant_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?2)
       AND EXISTS (SELECT 1 FROM organization_quota_grants
             WHERE id = ?3 AND organization_id = ?4 AND revoked_at_ms IS NULL AND expires_at_ms > ?5)
     THEN 1 ELSE 0 END`,
  ).bind(guardId, write.operatorUserId, write.grantId, write.organizationId, write.nowEpochMs);
}

export function grantRevokeStatement(database: D1Database, write: QuotaGrantRevoke): D1PreparedStatement {
  return database.prepare(
    `UPDATE organization_quota_grants SET revoked_by_user_id = ?1, revoked_at_ms = ?2, revocation_reason = ?3
      WHERE id = ?4 AND organization_id = ?5 AND revoked_at_ms IS NULL`,
  ).bind(write.operatorUserId, write.nowEpochMs, write.reason, write.grantId, write.organizationId);
}

export async function readGrantFeature(
  database: D1Database,
  organizationId: string,
  grantId: string,
): Promise<Readonly<{ featureId: string; revoked: boolean; expiresAtMs: number }> | null> {
  const row = await database.prepare(
    "SELECT feature_id, revoked_at_ms, expires_at_ms FROM organization_quota_grants WHERE id = ?1 AND organization_id = ?2",
  ).bind(grantId, organizationId).first<{ feature_id: string; revoked_at_ms: number | null; expires_at_ms: number }>();
  return row === null ? null : { featureId: row.feature_id, revoked: row.revoked_at_ms !== null, expiresAtMs: row.expires_at_ms };
}
