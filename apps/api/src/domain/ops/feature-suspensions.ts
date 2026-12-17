import type { OpsOrganizationFeatureSuspensions } from "@minori/contracts";

import {
  isFeatureSuspended,
  readFeatureSuspensions,
  suspensionChangeGuard,
  suspensionWriteStatement,
  type FeatureSuspensionWrite,
} from "../feature-suspensions/store.js";
import { organizationExists, runOperatorChange } from "./operator-change.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement } from "./operator-audit.js";

export type FeatureSuspensionChangeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationFeatureSuspensions }>
  | Readonly<{ kind: "not_operator" }>
  | Readonly<{ kind: "organization_not_found" }>
  | Readonly<{ kind: "unchanged" }>;

type Refusal = Readonly<{ kind: "organization_not_found" }> | Readonly<{ kind: "unchanged" }>;

async function explainRefusal(database: D1Database, write: FeatureSuspensionWrite): Promise<Refusal | null> {
  if (!await organizationExists(database, write.organizationId)) return { kind: "organization_not_found" };
  const alreadyApplied = await isFeatureSuspended(database, write.organizationId, write.featureId) === (write.change === "suspend");
  return alreadyApplied ? { kind: "unchanged" } : null;
}

export async function changeFeatureSuspension(database: D1Database, write: FeatureSuspensionWrite): Promise<FeatureSuspensionChangeResult> {
  const outcome = await runOperatorChange<Refusal>(database, {
    operatorUserId: write.operatorUserId,
    guard: suspensionChangeGuard(write),
    writes: [
      suspensionWriteStatement(database, write),
      operatorAuditStatement(database, {
        operatorUserId: write.operatorUserId,
        action: write.change === "suspend" ? OPERATOR_AUDIT_ACTIONS.featureSuspend : OPERATOR_AUDIT_ACTIONS.featureResume,
        target: { type: "organization_feature", id: write.organizationId, featureId: write.featureId, reason: write.reason },
        nowEpochMs: write.nowEpochMs,
      }),
    ],
    explainRefusal: () => explainRefusal(database, write),
  });
  if (outcome.kind !== "applied") return outcome;
  return {
    kind: "changed",
    organization: {
      organization_id: write.organizationId,
      feature_suspensions: await readFeatureSuspensions(database, write.organizationId),
    },
  };
}
