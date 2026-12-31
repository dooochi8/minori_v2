import { SEARCHED_TEXT_FEATURE_IDS, TEXT_FEATURE_IDS } from "@minori/contracts";

export function settledRun(alias: string): string {
  return `${alias}.status = 'succeeded' AND ${alias}.settlement_status IN ('settled', 'reconciliation_pending')`;
}

function idListSql(ids: readonly string[]): string {
  return ids.map((id) => `'${id}'`).join(", ");
}

const TEXT_FEATURE_SQL = idListSql(TEXT_FEATURE_IDS);
const SEARCHED_TEXT_FEATURE_SQL = idListSql(SEARCHED_TEXT_FEATURE_IDS);

export function textFeatureRun(alias: string): string {
  return `${alias}.feature_id IN (${TEXT_FEATURE_SQL})`;
}

export function savedTextDraftSql(run: string, result: string): string {
  return `CASE WHEN ${run}.feature_id IN (${SEARCHED_TEXT_FEATURE_SQL}) THEN CASE WHEN json_valid(${result}.content) THEN json_extract(${result}.content, '$.output') END ELSE ${result}.content END`;
}
