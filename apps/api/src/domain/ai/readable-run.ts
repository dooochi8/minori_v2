import { TEXT_FEATURE_IDS } from "@minori/contracts";

export function settledRun(alias: string): string {
  return `${alias}.status = 'succeeded' AND ${alias}.settlement_status IN ('settled', 'reconciliation_pending')`;
}

const TEXT_FEATURE_SQL = TEXT_FEATURE_IDS.map((id) => `'${id}'`).join(", ");

export function textFeatureRun(alias: string): string {
  return `${alias}.feature_id IN (${TEXT_FEATURE_SQL})`;
}
