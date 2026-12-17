export const OPERATOR_AUDIT_ACTIONS = {
  overviewView: "ops.overview.view",
  applicationsList: "ops.organization_application.list",
  applicationApprove: "ops.organization_application.approve",
  applicationReject: "ops.organization_application.reject",
  featureSuspend: "ops.organization_feature.suspend",
  featureResume: "ops.organization_feature.resume",
  quotaGrantCreate: "ops.organization_quota_grant.create",
  quotaGrantRevoke: "ops.organization_quota_grant.revoke",
} as const;

export type OperatorAuditAction = (typeof OPERATOR_AUDIT_ACTIONS)[keyof typeof OPERATOR_AUDIT_ACTIONS];

export type OperatorAuditTarget =
  | Readonly<{ type: "organization_application"; id: string }>
  | Readonly<{ type: "organization_feature"; id: string; featureId: string; reason: string }>;

export interface OperatorAuditEntry {
  readonly operatorUserId: string;
  readonly action: OperatorAuditAction;
  readonly target: OperatorAuditTarget | null;
  readonly nowEpochMs: number;
}

function featureDetails(target: OperatorAuditTarget | null): readonly [string | null, string | null] {
  return target?.type === "organization_feature" ? [target.featureId, target.reason] : [null, null];
}

export function operatorAuditStatement(database: D1Database, entry: OperatorAuditEntry): D1PreparedStatement {
  const [featureId, reason] = featureDetails(entry.target);
  return database.prepare(
    `INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(), entry.operatorUserId, entry.action,
    entry.target?.type ?? null, entry.target?.id ?? null,
    featureId, reason,
    entry.nowEpochMs,
  );
}

export async function recordOperatorAudit(database: D1Database, entry: OperatorAuditEntry): Promise<void> {
  const result = await operatorAuditStatement(database, entry).run();
  if (!result.success) throw new Error("operator audit unavailable");
}
