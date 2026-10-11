import {
  isOrganizationUsage,
  isUsageBalance,
  USAGE_BALANCE_MAX_ITEMS,
  USAGE_PROVIDER_COST_UNIT,
  type OrganizationUsage,
  type UsageBalance,
} from "@minori/contracts";

import {
  checkManagementReadAccess,
  type ManagementReadFailureReason,
  type ManagementVerifiedSession,
} from "../tenancy/management-read-service.js";
import { createJstMonthlyPeriod } from "./index.js";

type ReadUsageResult =
  | Readonly<{ ok: true; usage: OrganizationUsage }>
  | Readonly<{ ok: false; reason: ManagementReadFailureReason }>;

interface BalanceRow {
  readonly user_id: string | null;
  readonly feature_id: string;
  readonly unit: string;
  readonly limit_amount: number;
  readonly held_amount: number;
  readonly consumed_amount: number;
}

/** Read-only projection. Missing rows are not evidence of zero cost or an approved plan. */
export async function readOrganizationUsage(
  database: D1Database,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs = Date.now(),
): Promise<ReadUsageResult> {
  const denied = await checkManagementReadAccess(database, session, organizationId, nowEpochMs);
  if (denied !== null) return { ok: false, reason: denied };
  const jst = new Date(nowEpochMs + 9 * 60 * 60 * 1000);
  const period = createJstMonthlyPeriod(jst.getUTCFullYear(), jst.getUTCMonth() + 1);
  const result = await database.prepare(
    `SELECT CASE WHEN user_id IS NULL THEN NULL ELSE substr(user_id, 1, 129) END AS user_id,
            substr(feature_id, 1, 129) AS feature_id,
            substr(unit, 1, 129) AS unit,
            limit_amount, held_amount, consumed_amount
       FROM quota_balances
      WHERE organization_id = ? AND period_key = ?
      ORDER BY feature_id, user_scope_key, unit
      LIMIT ${USAGE_BALANCE_MAX_ITEMS + 1}`,
  ).bind(organizationId, period.key).all<BalanceRow>();
  if (!result.success || result.results.length > USAGE_BALANCE_MAX_ITEMS) {
    return { ok: false, reason: "state_invalid" };
  }
  const balances: UsageBalance[] = [];
  let cost: number | null = null;
  let held: number | null = null;
  for (const row of result.results) {
    const balance: UsageBalance = {
      user_id: row.user_id,
      feature_id: row.feature_id,
      unit: row.unit,
      limit_amount: row.limit_amount,
      held_amount: row.held_amount,
      consumed_amount: row.consumed_amount,
      remaining_amount: Math.max(0, row.limit_amount - row.held_amount - row.consumed_amount),
    };
    if (!isUsageBalance(balance)) return { ok: false, reason: "state_invalid" };
    balances.push(balance);
    if (row.unit === USAGE_PROVIDER_COST_UNIT) {
      cost = (cost ?? 0) + row.consumed_amount;
      held = (held ?? 0) + row.held_amount;
    }
  }
  const usage: OrganizationUsage = {
    user_id: session.userId,
    organization_id: organizationId,
    period: period.key,
    as_of: new Date(nowEpochMs).toISOString(),
    data_state: balances.length === 0 ? "not_recorded" : "recorded",
    estimated_cost_jpy_micros: cost,
    unsettled_reservation_jpy_micros: held,
    balances,
  };
  if (!isOrganizationUsage(usage)) return { ok: false, reason: "state_invalid" };
  // A revocation while fetching must discard the data rather than publish it.
  const currentDenied = await checkManagementReadAccess(database, session, organizationId, nowEpochMs);
  if (currentDenied !== null) return { ok: false, reason: currentDenied };
  return { ok: true, usage };
}
