import { OPS_QUOTA_GRANTS_MAX_ITEMS, type OpsOrganizationQuotaGrants } from "@minori/contracts";

import {
  countActiveGrants,
  grantCreateGuardBindings,
  grantCreateGuardSql,
  grantInsertStatement,
  grantRevokeGuardBindings,
  grantRevokeGuardSql,
  grantRevokeStatement,
  readActiveGrants,
  readGrantState,
  type QuotaGrantCreate,
  type QuotaGrantRevoke,
} from "../quota-grants/store.js";
import { organizationExists, runOperatorChange } from "./operator-change.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement, quotaGrantRevokeAuditStatement } from "./operator-audit.js";

type CreateRefusal =
  | Readonly<{ kind: "organization_not_found" }>
  | Readonly<{ kind: "organization_inactive" }>
  | Readonly<{ kind: "too_many_grants" }>;

type RevokeRefusal = Readonly<{ kind: "grant_not_found" }> | Readonly<{ kind: "grant_inactive" }>;

type Changed = Readonly<{ kind: "changed"; organization: OpsOrganizationQuotaGrants }>;
type NotOperator = Readonly<{ kind: "not_operator" }>;

export type QuotaGrantCreateResult = Changed | NotOperator | CreateRefusal;
export type QuotaGrantRevokeResult = Changed | NotOperator | RevokeRefusal;

async function organizationGrants(database: D1Database, organizationId: string, nowEpochMs: number): Promise<Changed> {
  return {
    kind: "changed",
    organization: { organization_id: organizationId, quota_grants: await readActiveGrants(database, organizationId, nowEpochMs) },
  };
}

async function explainCreateRefusal(database: D1Database, write: QuotaGrantCreate): Promise<CreateRefusal | null> {
  if (!await organizationExists(database, write.organizationId)) return { kind: "organization_not_found" };
  if (await countActiveGrants(database, write.organizationId, write.nowEpochMs) >= OPS_QUOTA_GRANTS_MAX_ITEMS) {
    return { kind: "too_many_grants" };
  }
  const state = await database.prepare("SELECT 1 FROM organization_states WHERE organization_id = ?1 AND status = 'active'")
    .bind(write.organizationId).first();
  return state === null ? { kind: "organization_inactive" } : null;
}

export async function createQuotaGrant(database: D1Database, write: QuotaGrantCreate): Promise<QuotaGrantCreateResult> {
  const outcome = await runOperatorChange<CreateRefusal>(database, {
    operatorUserId: write.operatorUserId,
    guard: { conditionSql: grantCreateGuardSql(), bindings: grantCreateGuardBindings(write) },
    writes: [
      grantInsertStatement(database, write),
      operatorAuditStatement(database, {
        operatorUserId: write.operatorUserId,
        action: OPERATOR_AUDIT_ACTIONS.quotaGrantCreate,
        target: {
          type: "organization_feature",
          id: write.organizationId,
          featureId: write.featureId,
          reason: write.reason,
          quotaGrant: { id: write.grantId, userCredits: write.userCredits, expiresAtMs: write.expiresAtMs },
        },
        nowEpochMs: write.nowEpochMs,
      }),
    ],
    explainRefusal: () => explainCreateRefusal(database, write),
  });
  return outcome.kind === "applied" ? organizationGrants(database, write.organizationId, write.nowEpochMs) : outcome;
}

export async function revokeQuotaGrant(database: D1Database, write: QuotaGrantRevoke): Promise<QuotaGrantRevokeResult> {
  const outcome = await runOperatorChange<RevokeRefusal>(database, {
    operatorUserId: write.operatorUserId,
    guard: { conditionSql: grantRevokeGuardSql(), bindings: grantRevokeGuardBindings(write) },
    writes: [
      quotaGrantRevokeAuditStatement(database, write),
      grantRevokeStatement(database, write),
    ],
    explainRefusal: async () => {
      const state = await readGrantState(database, write.organizationId, write.grantId, write.nowEpochMs);
      if (state === "missing") return { kind: "grant_not_found" };
      return state === "inactive" ? { kind: "grant_inactive" } : null;
    },
  });
  return outcome.kind === "applied" ? organizationGrants(database, write.organizationId, write.nowEpochMs) : outcome;
}
