import { decodeOrganizationCostLines, isOrganizationCostLines, type OrganizationCostLines } from "./cost-lines.js";
import { isOneOf, isRecord } from "./record.js";
import { isUnknownId } from "./wire.js";

/** Transport bounds, not product quotas or approved prices. */
export const USAGE_BALANCE_MAX_ITEMS = 128;
export const USAGE_RESPONSE_MAX_BYTES = 256 * 1024;
export const USAGE_PROVIDER_COST_UNIT = "provider_cost_jpy_micros";

export const USAGE_DATA_STATES = ["recorded", "not_recorded"] as const;
export type UsageDataState = (typeof USAGE_DATA_STATES)[number];

export interface UsageBalance {
  readonly user_id: string | null;
  readonly feature_id: string;
  readonly unit: string;
  readonly limit_amount: number;
  readonly held_amount: number;
  readonly consumed_amount: number;
  readonly remaining_amount: number;
}

export type ShownUsageDataState = UsageDataState | "unknown";

export interface OrganizationUsage<State extends ShownUsageDataState = UsageDataState> {
  readonly user_id: string;
  readonly organization_id: string;
  readonly period: string;
  readonly as_of: string;
  readonly data_state: State;
  readonly estimated_cost_jpy_micros: number | null;
  readonly unsettled_reservation_jpy_micros: number | null;
  readonly balances: readonly UsageBalance[];
  readonly cost_lines: OrganizationCostLines;
}

export type ShownOrganizationUsage = OrganizationUsage<ShownUsageDataState>;

export function isUsageIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length <= 128 &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function amount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isUsageBalance(value: unknown): value is UsageBalance {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Partial<UsageBalance>;
  return (row.user_id === null || isUsageIdentifier(row.user_id)) &&
    isUsageIdentifier(row.feature_id) && isUsageIdentifier(row.unit) &&
    amount(row.limit_amount) && amount(row.held_amount) && amount(row.consumed_amount) &&
    amount(row.remaining_amount) && Number.isSafeInteger(row.held_amount + row.consumed_amount) &&
    row.remaining_amount === Math.max(0, row.limit_amount - row.held_amount - row.consumed_amount);
}

function dataStateOf(balances: readonly unknown[]): UsageDataState {
  return balances.length === 0 ? "not_recorded" : "recorded";
}

export function isOrganizationUsage(value: unknown): value is OrganizationUsage {
  if (typeof value !== "object" || value === null) return false;
  const snapshot = value as Partial<OrganizationUsage>;
  if (
    !isUsageIdentifier(snapshot.user_id) || !isUsageIdentifier(snapshot.organization_id) ||
    typeof snapshot.period !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/u.test(snapshot.period) ||
    typeof snapshot.as_of !== "string" || !Number.isFinite(Date.parse(snapshot.as_of)) ||
    new Date(snapshot.as_of).toISOString() !== snapshot.as_of ||
    !Array.isArray(snapshot.balances) || snapshot.balances.length > USAGE_BALANCE_MAX_ITEMS ||
    !snapshot.balances.every(isUsageBalance) ||
    !isOrganizationCostLines(snapshot.cost_lines) ||
    snapshot.data_state !== dataStateOf(snapshot.balances)
  ) return false;
  const scopes = new Set<string>();
  let cost: number | null = null;
  let held: number | null = null;
  for (const row of snapshot.balances) {
    const scope = JSON.stringify([row.user_id, row.feature_id, row.unit]);
    if (scopes.has(scope)) return false;
    scopes.add(scope);
    if (row.unit !== USAGE_PROVIDER_COST_UNIT) continue;
    cost = (cost ?? 0) + row.consumed_amount;
    held = (held ?? 0) + row.held_amount;
    if (!amount(cost) || !amount(held)) return false;
  }
  return snapshot.estimated_cost_jpy_micros === cost &&
    snapshot.unsettled_reservation_jpy_micros === held;
}

export function decodeOrganizationUsage(value: unknown): ShownOrganizationUsage | null {
  if (!isRecord(value)) return null;
  const usage = { ...value, cost_lines: decodeOrganizationCostLines(value.cost_lines) };
  if (!isUnknownId(value.data_state, (state) => isOneOf(USAGE_DATA_STATES, state))) return isOrganizationUsage(usage) ? usage : null;
  const recorded = { ...usage, data_state: Array.isArray(value.balances) ? dataStateOf(value.balances) : null };
  return isOrganizationUsage(recorded) ? { ...recorded, data_state: "unknown" } : null;
}
