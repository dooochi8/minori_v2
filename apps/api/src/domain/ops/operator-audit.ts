import type { SupportResourceType } from "@minori/contracts";

export const OPERATOR_AUDIT_ACTIONS = {
  overviewView: "ops.overview.view",
  applicationsList: "ops.organization_application.list",
  applicationApprove: "ops.organization_application.approve",
  applicationReject: "ops.organization_application.reject",
  featureSuspend: "ops.organization_feature.suspend",
  featureResume: "ops.organization_feature.resume",
  quotaGrantCreate: "ops.organization_quota_grant.create",
  quotaGrantRevoke: "ops.organization_quota_grant.revoke",
  supportGrantsList: "ops.support_access_grant.list",
  supportResourceView: "ops.support_access_grant.view",
} as const;

export type OperatorAuditAction = (typeof OPERATOR_AUDIT_ACTIONS)[keyof typeof OPERATOR_AUDIT_ACTIONS];

export interface OperatorAuditQuotaGrant {
  readonly id: string;
  readonly userCredits: number;
  readonly expiresAtMs: number;
}

export interface OperatorAuditSupportView {
  readonly type: SupportResourceType;
  readonly id: string;
  readonly supportGrantId: string;
}

export type OperatorAuditTarget =
  | OperatorAuditSupportView
  | Readonly<{ type: "organization_application"; id: string }>
  | Readonly<{ type: "organization_feature"; id: string; featureId: string; reason: string; quotaGrant?: OperatorAuditQuotaGrant }>;

export interface OperatorAuditEntry {
  readonly operatorUserId: string;
  readonly action: OperatorAuditAction;
  readonly target: OperatorAuditTarget | null;
  readonly nowEpochMs: number;
}

const AUDIT_COLUMNS = `(id, operator_user_id, action, target_type, target_id, feature_id, reason,
  quota_grant_id, quota_user_credits, quota_expires_at_ms, support_grant_id, created_at_ms)`;

export function operatorAuditStatement(database: D1Database, entry: OperatorAuditEntry): D1PreparedStatement {
  const feature = entry.target?.type === "organization_feature" ? entry.target : null;
  return database.prepare(`INSERT INTO operator_audit_logs ${AUDIT_COLUMNS} VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    crypto.randomUUID(), entry.operatorUserId, entry.action,
    entry.target?.type ?? null, entry.target?.id ?? null,
    feature?.featureId ?? null, feature?.reason ?? null,
    feature?.quotaGrant?.id ?? null, feature?.quotaGrant?.userCredits ?? null, feature?.quotaGrant?.expiresAtMs ?? null,
    entry.target !== null && "supportGrantId" in entry.target ? entry.target.supportGrantId : null,
    entry.nowEpochMs,
  );
}

export function quotaGrantRevokeAuditStatement(
  database: D1Database,
  revoke: Readonly<{ operatorUserId: string; organizationId: string; grantId: string; reason: string; nowEpochMs: number }>,
): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO operator_audit_logs ${AUDIT_COLUMNS}
     SELECT ?1, ?2, ?3, 'organization_feature', organization_id, feature_id, ?4, id, user_credits, expires_at_ms, NULL, ?5
       FROM organization_quota_grants WHERE id = ?6 AND organization_id = ?7`,
  ).bind(
    crypto.randomUUID(), revoke.operatorUserId, OPERATOR_AUDIT_ACTIONS.quotaGrantRevoke, revoke.reason, revoke.nowEpochMs,
    revoke.grantId, revoke.organizationId,
  );
}

export async function recordOperatorAudit(database: D1Database, entry: OperatorAuditEntry): Promise<void> {
  const result = await operatorAuditStatement(database, entry).run();
  if (!result.success) throw new Error("operator audit unavailable");
}
