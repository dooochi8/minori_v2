import type { OpsOrganizationFeatureSuspensions } from "@minori/contracts";

import {
  isFeatureSuspended,
  readFeatureSuspensions,
  suspensionChangeGuardStatement,
  suspensionWriteStatement,
  type FeatureSuspensionWrite,
} from "../feature-suspensions/store.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement } from "./operator-audit.js";

export type FeatureSuspensionChangeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationFeatureSuspensions }>
  | Readonly<{ kind: "organization_not_found" }>
  | Readonly<{ kind: "unchanged" }>;

async function exists(database: D1Database, sql: string, value: string): Promise<boolean> {
  return await database.prepare(sql).bind(value).first() !== null;
}

async function explainRefusal(database: D1Database, write: FeatureSuspensionWrite): Promise<FeatureSuspensionChangeResult | null> {
  if (!await exists(database, "SELECT 1 FROM platform_operators WHERE user_id = ?1", write.operatorUserId)) return null;
  if (!await exists(database, "SELECT 1 FROM organization WHERE id = ?1", write.organizationId)) return { kind: "organization_not_found" };
  const alreadyApplied = await isFeatureSuspended(database, write.organizationId, write.featureId) === (write.change === "suspend");
  return alreadyApplied ? { kind: "unchanged" } : null;
}

export async function changeFeatureSuspension(database: D1Database, write: FeatureSuspensionWrite): Promise<FeatureSuspensionChangeResult> {
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      suspensionChangeGuardStatement(database, guardId, write),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1").bind(guardId),
      suspensionWriteStatement(database, write),
      operatorAuditStatement(database, {
        operatorUserId: write.operatorUserId,
        action: write.change === "suspend" ? OPERATOR_AUDIT_ACTIONS.featureSuspend : OPERATOR_AUDIT_ACTIONS.featureResume,
        target: { type: "organization_feature", id: write.organizationId, featureId: write.featureId, reason: write.reason },
        nowEpochMs: write.nowEpochMs,
      }),
    ]);
  } catch (error) {
    const refusal = await explainRefusal(database, write);
    if (refusal === null) throw error;
    return refusal;
  }
  return {
    kind: "changed",
    organization: {
      organization_id: write.organizationId,
      feature_suspensions: await readFeatureSuspensions(database, write.organizationId),
    },
  };
}
