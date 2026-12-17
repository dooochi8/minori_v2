import {
  isOpsQuotaGrant,
  OPS_QUOTA_GRANTS_MAX_ITEMS,
  type Core6FeatureId,
  type OpsQuotaGrant,
} from "@minori/contracts";

import { parseJsonArray } from "../json-array.js";

function grantActiveAtSql(alias: string, at: string): string {
  return `${alias}.granted_at_ms <= ${at} AND ${alias}.expires_at_ms > ${at}
    AND (${alias}.revoked_at_ms IS NULL OR ${alias}.revoked_at_ms > ${at})`;
}

function grantOverlapsSql(alias: string, startsAt: string, endsAt: string): string {
  return `${alias}.granted_at_ms < ${endsAt} AND ${alias}.expires_at_ms > ${startsAt}
    AND (${alias}.revoked_at_ms IS NULL OR ${alias}.revoked_at_ms > ${startsAt})`;
}

export function grantedCreditsSql(organization: string, feature: string, at: string): string {
  return `SELECT COALESCE(SUM(grant_row.user_credits), 0) FROM organization_quota_grants AS grant_row
    WHERE grant_row.organization_id = ${organization} AND grant_row.feature_id = ${feature}
      AND ${grantActiveAtSql("grant_row", at)}`;
}

export function grantedProviderCostSql(credits: string, userLimit: string, providerLimit: string): string {
  return `(CASE WHEN ${userLimit} > 0 THEN (${credits} * ${providerLimit}) / ${userLimit} ELSE 0 END)`;
}

export function grantedProviderCost(credits: bigint, userLimit: bigint, providerLimit: bigint): bigint {
  return userLimit > 0n ? (credits * providerLimit) / userLimit : 0n;
}

export async function readGrantedCredits(
  database: D1Database,
  organizationId: string,
  featureId: string,
  atEpochMs: number,
): Promise<bigint> {
  const row = await database.prepare(`SELECT CAST((${grantedCreditsSql("?1", "?2", "?3")}) AS TEXT) AS credits`)
    .bind(organizationId, featureId, atEpochMs).first<{ credits: unknown }>();
  if (typeof row?.credits !== "string" || !/^[0-9]+$/u.test(row.credits)) throw new Error("quota grants unavailable");
  return BigInt(row.credits);
}

export async function readGrantedCreditsByFeature(
  database: D1Database,
  organizationId: string,
  atEpochMs: number,
): Promise<ReadonlyMap<string, bigint> | null> {
  const result = await database.prepare(
    `SELECT grant_row.feature_id AS feature_id, CAST(SUM(grant_row.user_credits) AS TEXT) AS credits
       FROM organization_quota_grants AS grant_row
      WHERE grant_row.organization_id = ?1 AND ${grantActiveAtSql("grant_row", "?2")}
      GROUP BY grant_row.feature_id`,
  ).bind(organizationId, atEpochMs).all<{ feature_id: unknown; credits: unknown }>();
  if (!result.success) return null;
  const credits = new Map<string, bigint>();
  for (const row of result.results) {
    if (typeof row.feature_id !== "string" || typeof row.credits !== "string" || !/^[0-9]+$/u.test(row.credits)) return null;
    credits.set(row.feature_id, BigInt(row.credits));
  }
  return credits;
}

export function grantWindowsSql(organization: string, feature: string, startsAt: string, endsAt: string): string {
  return `SELECT CAST(grant_row.granted_at_ms AS TEXT) AS starts_at_ms,
         CAST(COALESCE(grant_row.revoked_at_ms, grant_row.expires_at_ms) AS TEXT) AS ends_at_ms,
         CAST(grant_row.user_credits AS TEXT) AS user_credits
    FROM organization_quota_grants AS grant_row
   WHERE grant_row.organization_id = ${organization} AND grant_row.feature_id = ${feature}
     AND ${grantOverlapsSql("grant_row", startsAt, endsAt)}
   ORDER BY grant_row.granted_at_ms, grant_row.id`;
}

export interface GrantWindow {
  readonly startsAtMs: bigint;
  readonly endsAtMs: bigint;
  readonly credits: bigint;
}

export function maxConcurrentGrantedCredits(windows: readonly GrantWindow[]): bigint {
  const changes = windows.flatMap((window) => [
    { at: window.startsAtMs, delta: window.credits },
    { at: window.endsAtMs, delta: -window.credits },
  ]).sort((left, right) => left.at === right.at ? Number(left.delta - right.delta) : left.at < right.at ? -1 : 1);
  let current = 0n;
  let peak = 0n;
  for (const change of changes) {
    current += change.delta;
    if (current > peak) peak = current;
  }
  return peak;
}

function activeGrantsSql(organization: string, now: string): string {
  return `SELECT id, feature_id, user_credits, reason, granted_at_ms, expires_at_ms FROM organization_quota_grants AS grant_row
    WHERE grant_row.organization_id = ${organization} AND ${grantActiveAtSql("grant_row", now)}
    ORDER BY grant_row.expires_at_ms, grant_row.id LIMIT ${OPS_QUOTA_GRANTS_MAX_ITEMS}`;
}

export const QUOTA_GRANTS_JSON_COLUMN = `(SELECT json_group_array(json_object(
    'id', active.id, 'feature_id', active.feature_id, 'user_credits', active.user_credits, 'reason', active.reason,
    'granted_at_ms', active.granted_at_ms, 'expires_at_ms', active.expires_at_ms))
   FROM (${activeGrantsSql("organization.id", "?3")}) AS active)`;

function field(row: object, key: string): unknown {
  return key in row ? Reflect.get(row, key) : null;
}

function epochToIso(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? new Date(value).toISOString() : null;
}

function decodeGrant(row: unknown): OpsQuotaGrant | null {
  if (typeof row !== "object" || row === null) return null;
  const candidate = {
    id: field(row, "id"),
    feature_id: field(row, "feature_id"),
    user_credits: field(row, "user_credits"),
    reason: field(row, "reason"),
    granted_at: epochToIso(field(row, "granted_at_ms")),
    expires_at: epochToIso(field(row, "expires_at_ms")),
  };
  return isOpsQuotaGrant(candidate) ? candidate : null;
}

function decodeGrants(rows: readonly unknown[]): OpsQuotaGrant[] | null {
  const grants: OpsQuotaGrant[] = [];
  for (const row of rows) {
    const grant = decodeGrant(row);
    if (grant === null) return null;
    grants.push(grant);
  }
  return grants;
}

export function parseQuotaGrantsJson(json: string): OpsQuotaGrant[] | null {
  const rows = parseJsonArray(json);
  return rows === null ? null : decodeGrants(rows);
}

export async function readActiveGrants(database: D1Database, organizationId: string, nowEpochMs: number): Promise<OpsQuotaGrant[]> {
  const result = await database.prepare(activeGrantsSql("?1", "?2")).bind(organizationId, nowEpochMs).all();
  if (!result.success) throw new Error("quota grants unavailable");
  const grants = decodeGrants(result.results);
  if (grants === null) throw new Error("quota grants invalid");
  return grants;
}

export async function countActiveGrants(database: D1Database, organizationId: string, nowEpochMs: number): Promise<number> {
  const row = await database.prepare(
    `SELECT COUNT(*) AS active FROM organization_quota_grants AS grant_row
      WHERE grant_row.organization_id = ?1 AND ${grantActiveAtSql("grant_row", "?2")}`,
  ).bind(organizationId, nowEpochMs).first<{ active: number }>();
  if (typeof row?.active !== "number") throw new Error("quota grants unavailable");
  return row.active;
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

export function grantCreateGuardSql(): string {
  return `EXISTS (SELECT 1 FROM organization_states WHERE organization_id = ?2 AND status = 'active')
    AND (SELECT COUNT(*) FROM organization_quota_grants AS grant_row
          WHERE grant_row.organization_id = ?2 AND ${grantActiveAtSql("grant_row", "?3")}) < ${OPS_QUOTA_GRANTS_MAX_ITEMS}`;
}

export function grantCreateGuardBindings(write: QuotaGrantCreate): readonly [string, number] {
  return [write.organizationId, write.nowEpochMs];
}

export function grantInsertStatement(database: D1Database, write: QuotaGrantCreate): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO organization_quota_grants
       (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(write.grantId, write.organizationId, write.featureId, write.userCredits, write.reason,
    write.operatorUserId, write.nowEpochMs, write.expiresAtMs);
}

export function grantRevokeGuardSql(): string {
  return `EXISTS (SELECT 1 FROM organization_quota_grants AS grant_row
    WHERE grant_row.id = ?2 AND grant_row.organization_id = ?3 AND ${grantActiveAtSql("grant_row", "?4")})`;
}

export function grantRevokeGuardBindings(write: QuotaGrantRevoke): readonly [string, string, number] {
  return [write.grantId, write.organizationId, write.nowEpochMs];
}

export function grantRevokeStatement(database: D1Database, write: QuotaGrantRevoke): D1PreparedStatement {
  return database.prepare(
    `UPDATE organization_quota_grants SET revoked_by_user_id = ?1, revoked_at_ms = ?2, revocation_reason = ?3
      WHERE id = ?4 AND organization_id = ?5 AND revoked_at_ms IS NULL`,
  ).bind(write.operatorUserId, write.nowEpochMs, write.reason, write.grantId, write.organizationId);
}

export type GrantState = "missing" | "active" | "inactive";

export async function readGrantState(
  database: D1Database,
  organizationId: string,
  grantId: string,
  nowEpochMs: number,
): Promise<GrantState> {
  const row = await database.prepare(
    `SELECT CASE WHEN ${grantActiveAtSql("grant_row", "?3")} THEN 1 ELSE 0 END AS active
       FROM organization_quota_grants AS grant_row WHERE grant_row.id = ?1 AND grant_row.organization_id = ?2`,
  ).bind(grantId, organizationId, nowEpochMs).first<{ active: number }>();
  if (row === null) return "missing";
  return row.active === 1 ? "active" : "inactive";
}
