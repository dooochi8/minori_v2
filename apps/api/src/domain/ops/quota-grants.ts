import { isCore6FeatureId, OPS_QUOTA_GRANTS_MAX_ITEMS, type OpsOrganizationQuotaGrants } from "@minori/contracts";

import {
  grantCreateGuardStatement,
  grantInsertStatement,
  grantRevokeGuardStatement,
  grantRevokeStatement,
  readActiveGrants,
  readGrantFeature,
  type QuotaGrantCreate,
  type QuotaGrantRevoke,
} from "../quota-grants/store.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement } from "./operator-audit.js";

export type QuotaGrantCreateResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationQuotaGrants }>
  | Readonly<{ kind: "organization_not_found" }>
  | Readonly<{ kind: "too_many_grants" }>;

export type QuotaGrantRevokeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationQuotaGrants }>
  | Readonly<{ kind: "grant_not_found" }>
  | Readonly<{ kind: "grant_inactive" }>;

async function exists(database: D1Database, sql: string, value: string): Promise<boolean> {
  return await database.prepare(sql).bind(value).first() !== null;
}

async function isOperator(database: D1Database, userId: string): Promise<boolean> {
  return exists(database, "SELECT 1 FROM platform_operators WHERE user_id = ?1", userId);
}

async function organizationGrants(database: D1Database, organizationId: string, nowEpochMs: number): Promise<OpsOrganizationQuotaGrants> {
  return { organization_id: organizationId, quota_grants: await readActiveGrants(database, organizationId, nowEpochMs) };
}

export async function createQuotaGrant(database: D1Database, write: QuotaGrantCreate): Promise<QuotaGrantCreateResult> {
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      grantCreateGuardStatement(database, guardId, write),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1").bind(guardId),
      grantInsertStatement(database, write),
      operatorAuditStatement(database, {
        operatorUserId: write.operatorUserId,
        action: OPERATOR_AUDIT_ACTIONS.quotaGrantCreate,
        target: { type: "organization_feature", id: write.organizationId, featureId: write.featureId, reason: write.reason },
        nowEpochMs: write.nowEpochMs,
      }),
    ]);
  } catch (error) {
    if (!await isOperator(database, write.operatorUserId)) throw error;
    if (!await exists(database, "SELECT 1 FROM organization WHERE id = ?1", write.organizationId)) return { kind: "organization_not_found" };
    const active = await readActiveGrants(database, write.organizationId, write.nowEpochMs).catch(() => null);
    if (active !== null && active.length >= OPS_QUOTA_GRANTS_MAX_ITEMS) return { kind: "too_many_grants" };
    throw error;
  }
  return { kind: "changed", organization: await organizationGrants(database, write.organizationId, write.nowEpochMs) };
}

export async function revokeQuotaGrant(database: D1Database, write: QuotaGrantRevoke): Promise<QuotaGrantRevokeResult> {
  const grant = await readGrantFeature(database, write.organizationId, write.grantId);
  if (grant === null || !isCore6FeatureId(grant.featureId)) return { kind: "grant_not_found" };
  if (grant.revoked || grant.expiresAtMs <= write.nowEpochMs) return { kind: "grant_inactive" };
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      grantRevokeGuardStatement(database, guardId, write),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1").bind(guardId),
      grantRevokeStatement(database, write),
      operatorAuditStatement(database, {
        operatorUserId: write.operatorUserId,
        action: OPERATOR_AUDIT_ACTIONS.quotaGrantRevoke,
        target: { type: "organization_feature", id: write.organizationId, featureId: grant.featureId, reason: write.reason },
        nowEpochMs: write.nowEpochMs,
      }),
    ]);
  } catch (error) {
    if (!await isOperator(database, write.operatorUserId)) throw error;
    const latest = await readGrantFeature(database, write.organizationId, write.grantId);
    if (latest === null) return { kind: "grant_not_found" };
    if (latest.revoked || latest.expiresAtMs <= write.nowEpochMs) return { kind: "grant_inactive" };
    throw error;
  }
  return { kind: "changed", organization: await organizationGrants(database, write.organizationId, write.nowEpochMs) };
}
