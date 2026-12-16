import {
  isOpsFeatureSuspension,
  type Core6FeatureId,
  type OpsFeatureSuspension,
  type OpsOrganizationFeatureSuspensions,
} from "@minori/contracts";

import { isFeatureSuspended } from "../ai/feature-suspension.js";
import { OPERATOR_AUDIT_ACTIONS, operatorAuditStatement } from "./operator-audit.js";

export type FeatureSuspensionChange = "suspend" | "resume";

export interface FeatureSuspensionChangeInput {
  readonly operatorUserId: string;
  readonly organizationId: string;
  readonly featureId: Core6FeatureId;
  readonly change: FeatureSuspensionChange;
  readonly reason: string;
  readonly nowEpochMs: number;
}

export type FeatureSuspensionChangeResult =
  | Readonly<{ kind: "changed"; organization: OpsOrganizationFeatureSuspensions }>
  | Readonly<{ kind: "organization_not_found" }>
  | Readonly<{ kind: "unchanged" }>;

interface SuspensionRow {
  readonly feature_id: string;
  readonly reason: string;
  readonly suspended_at_ms: number;
}

const SUSPENDED_ROW = `EXISTS (SELECT 1 FROM organization_feature_suspensions
  WHERE organization_id = ?2 AND feature_id = ?3)`;

const STATE_REQUIRED: Readonly<Record<FeatureSuspensionChange, string>> = {
  suspend: `NOT ${SUSPENDED_ROW}`,
  resume: SUSPENDED_ROW,
};

export function decodeFeatureSuspensions(rows: readonly unknown[]): OpsFeatureSuspension[] | null {
  const suspensions: OpsFeatureSuspension[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || row === null || !("suspended_at_ms" in row) ||
      typeof row.suspended_at_ms !== "number" || !Number.isSafeInteger(row.suspended_at_ms) || row.suspended_at_ms < 0) return null;
    const candidate = {
      feature_id: "feature_id" in row ? row.feature_id : null,
      reason: "reason" in row ? row.reason : null,
      suspended_at: new Date(row.suspended_at_ms).toISOString(),
    };
    if (!isOpsFeatureSuspension(candidate)) return null;
    suspensions.push(candidate);
  }
  return suspensions.sort((left, right) => left.feature_id.localeCompare(right.feature_id));
}

export async function readFeatureSuspensions(database: D1Database, organizationId: string): Promise<OpsFeatureSuspension[]> {
  const result = await database.prepare(
    `SELECT feature_id, reason, suspended_at_ms FROM organization_feature_suspensions
      WHERE organization_id = ?1 ORDER BY feature_id`,
  ).bind(organizationId).all<SuspensionRow>();
  if (!result.success) throw new Error("feature suspensions unavailable");
  const suspensions = decodeFeatureSuspensions(result.results);
  if (suspensions === null) throw new Error("feature suspensions invalid");
  return suspensions;
}

function changeStatement(database: D1Database, input: FeatureSuspensionChangeInput): D1PreparedStatement {
  if (input.change === "resume") {
    return database.prepare("DELETE FROM organization_feature_suspensions WHERE organization_id = ?1 AND feature_id = ?2")
      .bind(input.organizationId, input.featureId);
  }
  return database.prepare(
    `INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms)
     VALUES (?1, ?2, ?3, ?4, ?5)`,
  ).bind(input.organizationId, input.featureId, input.reason, input.operatorUserId, input.nowEpochMs);
}

async function organizationExists(database: D1Database, organizationId: string): Promise<boolean> {
  return await database.prepare("SELECT 1 AS found FROM organization WHERE id = ?1").bind(organizationId).first() !== null;
}

export async function changeFeatureSuspension(
  database: D1Database,
  input: FeatureSuspensionChangeInput,
): Promise<FeatureSuspensionChangeResult> {
  if (!await organizationExists(database, input.organizationId)) return { kind: "organization_not_found" };
  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare(
        `INSERT INTO tenant_transaction_guards (id, assertion)
         SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM platform_operators WHERE user_id = ?4)
           AND EXISTS (SELECT 1 FROM organization WHERE id = ?2)
           AND ${STATE_REQUIRED[input.change]} THEN 1 ELSE 0 END`,
      ).bind(guardId, input.organizationId, input.featureId, input.operatorUserId),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1").bind(guardId),
      changeStatement(database, input),
      operatorAuditStatement(database, {
        operatorUserId: input.operatorUserId,
        action: input.change === "suspend" ? OPERATOR_AUDIT_ACTIONS.featureSuspend : OPERATOR_AUDIT_ACTIONS.featureResume,
        target: { type: "organization", id: input.organizationId, featureId: input.featureId, reason: input.reason },
        nowEpochMs: input.nowEpochMs,
      }),
    ]);
  } catch (error) {
    if (!await organizationExists(database, input.organizationId)) return { kind: "organization_not_found" };
    if (await isFeatureSuspended(database, input.organizationId, input.featureId) === (input.change === "suspend")) {
      return { kind: "unchanged" };
    }
    throw error;
  }
  return {
    kind: "changed",
    organization: {
      organization_id: input.organizationId,
      feature_suspensions: await readFeatureSuspensions(database, input.organizationId),
    },
  };
}
