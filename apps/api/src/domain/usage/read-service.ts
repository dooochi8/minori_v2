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
import { costAttention, imageReservationJpy, readMonthlyCost, type CostStoppedReservations } from "./cost-lines.js";
import { currentJstMonthlyPeriod } from "./index.js";
import { grantedProviderCost, readGrantedCreditsByFeature } from "../quota-grants/store.js";
import { systemClock } from "../../platform/clock.js";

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
  reservations: CostStoppedReservations,
  nowEpochMs = systemClock.epochMs(),
): Promise<ReadUsageResult> {
  const denied = await checkManagementReadAccess(database, session, organizationId, nowEpochMs);
  if (denied !== null) return { ok: false, reason: denied };
  const period = currentJstMonthlyPeriod(nowEpochMs);
  const [result, grantedCredits, monthlyCost] = await Promise.all([
    database.prepare(
      `SELECT CASE WHEN user_id IS NULL THEN NULL ELSE substr(user_id, 1, 129) END AS user_id,
              substr(feature_id, 1, 129) AS feature_id,
              substr(unit, 1, 129) AS unit,
              limit_amount, held_amount, consumed_amount
         FROM quota_balances
        WHERE organization_id = ? AND period_key = ?
        ORDER BY feature_id, user_scope_key, unit
        LIMIT ${USAGE_BALANCE_MAX_ITEMS + 1}`,
    ).bind(organizationId, period.key).all<BalanceRow>(),
    readGrantedCreditsByFeature(database, organizationId, nowEpochMs),
    readMonthlyCost(database, { organizationId, periodKey: period.key }),
  ]);
  if (!result.success || result.results.length > USAGE_BALANCE_MAX_ITEMS || grantedCredits === null) {
    return { ok: false, reason: "state_invalid" };
  }
  const scopeKey = (row: BalanceRow) => JSON.stringify([row.user_id, row.feature_id]);
  const userCreditLimits = new Map(result.results
    .filter((row) => row.unit !== USAGE_PROVIDER_COST_UNIT)
    .map((row) => [scopeKey(row), row.limit_amount]));
  const effectiveLimit = (row: BalanceRow): number | null => {
    const userLimit = row.unit === USAGE_PROVIDER_COST_UNIT ? userCreditLimits.get(scopeKey(row)) ?? 0 : 0;
    if (!Number.isSafeInteger(row.limit_amount) || !Number.isSafeInteger(userLimit)) return null;
    const credits = grantedCredits.get(row.feature_id) ?? 0n;
    const granted = row.unit === USAGE_PROVIDER_COST_UNIT
      ? grantedProviderCost(credits, BigInt(userLimit), BigInt(row.limit_amount))
      : credits;
    const limit = Number(BigInt(row.limit_amount) + granted);
    return Number.isSafeInteger(limit) ? limit : null;
  };
  const balances: UsageBalance[] = [];
  let cost: number | null = null;
  let held: number | null = null;
  for (const row of result.results) {
    const limit = effectiveLimit(row);
    if (limit === null) return { ok: false, reason: "state_invalid" };
    const balance: UsageBalance = {
      user_id: row.user_id,
      feature_id: row.feature_id,
      unit: row.unit,
      limit_amount: limit,
      held_amount: row.held_amount,
      consumed_amount: row.consumed_amount,
      remaining_amount: Math.max(0, limit - row.held_amount - row.consumed_amount),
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
    cost_lines: {
      ...monthlyCost.lines,
      version: monthlyCost.version,
      reached: costAttention(monthlyCost, reservations).reached,
      image_reservation_jpy: imageReservationJpy(reservations),
    },
  };
  if (!isOrganizationUsage(usage)) return { ok: false, reason: "state_invalid" };
  // A revocation while fetching must discard the data rather than publish it.
  const currentDenied = await checkManagementReadAccess(database, session, organizationId, nowEpochMs);
  if (currentDenied !== null) return { ok: false, reason: currentDenied };
  return { ok: true, usage };
}
