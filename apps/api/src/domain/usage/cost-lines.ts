import {
  COST_STOPPED_FEATURE_IDS,
  COST_STOPPED_IMAGE_FEATURE_IDS,
  DEFAULT_COST_LINES,
  isCostStoppedFeatureId,
  isRecord,
  parseCostLines,
  JPY_MICROS_PER_YEN,
  USAGE_PROVIDER_COST_UNIT,
  type ChangedCostLines,
  type CostLines,
  type CostLinesChangeRequest,
  type CostStoppedFeatureId,
  type OrganizationCostAttention,
} from "@minori/contracts";

import { prepareSql, sql, type SqlFragment } from "../retention/sql.js";
import { commitWhen } from "../tenancy/guarded-commit.js";
import { actorIsOwner, type OrganizationActor } from "../tenancy/organization-actor.js";

export type CostStoppedReservations = Readonly<Partial<Record<CostStoppedFeatureId, number>>>;

export interface OrganizationMonth {
  readonly organizationId: string;
  readonly periodKey: string;
}

export interface OrganizationMonthlyCost {
  readonly lines: CostLines;
  readonly version: number;
  readonly totalJpyMicros: number;
}

function monthlyTotal(organization: SqlFragment, periodKey: string): SqlFragment {
  return sql`(SELECT COALESCE(SUM(balance.held_amount + balance.consumed_amount), 0) FROM quota_balances AS balance
    WHERE balance.organization_id = ${organization} AND balance.period_key = ${periodKey} AND balance.unit = ${USAGE_PROVIDER_COST_UNIT})`;
}

function stopLineJpyMicros(organizationId: string): SqlFragment {
  return sql`(SELECT COALESCE(MAX(stop_jpy), ${DEFAULT_COST_LINES.stop_jpy}) * ${JPY_MICROS_PER_YEN}
    FROM organization_cost_lines WHERE organization_id = ${organizationId})`;
}

export function monthlyCostJson(organization: SqlFragment, periodKey: string): SqlFragment {
  return sql`(SELECT json_object(
      'warning_jpy', COALESCE(MAX(cost_lines.warning_jpy), ${DEFAULT_COST_LINES.warning_jpy}),
      'stop_jpy', COALESCE(MAX(cost_lines.stop_jpy), ${DEFAULT_COST_LINES.stop_jpy}),
      'version', COALESCE(MAX(cost_lines.version), 0),
      'total', ${monthlyTotal(organization, periodKey)})
    FROM organization_cost_lines AS cost_lines WHERE cost_lines.organization_id = ${organization})`;
}

export function parseMonthlyCost(json: string): OrganizationMonthlyCost | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (!isRecord(value)) return null;
  const { warning_jpy: warning, stop_jpy: stop, version, total } = value;
  const lines = parseCostLines(warning, stop);
  if (lines === null || typeof version !== "number" || typeof total !== "number" || !Number.isSafeInteger(version) || !Number.isSafeInteger(total)) return null;
  return { lines, version, totalJpyMicros: total };
}

export async function readMonthlyCost(database: D1Database, { organizationId, periodKey }: OrganizationMonth): Promise<OrganizationMonthlyCost> {
  const json = await prepareSql(database, sql`SELECT ${monthlyCostJson(sql`${organizationId}`, periodKey)} AS cost`).first<string>("cost");
  const cost = json === null ? null : parseMonthlyCost(json);
  if (cost === null) throw new Error("COST_LINES_STATE_INVALID");
  return cost;
}

function imageReservations(reservations: CostStoppedReservations): readonly number[] {
  return COST_STOPPED_IMAGE_FEATURE_IDS.map((featureId) => reservations[featureId]).filter((reservedJpyMicros) => reservedJpyMicros !== undefined);
}

export function costAttention({ lines, totalJpyMicros }: OrganizationMonthlyCost, reservations: CostStoppedReservations): OrganizationCostAttention {
  const stopJpyMicros = lines.stop_jpy * JPY_MICROS_PER_YEN;
  const stoppedFeatureIds = COST_STOPPED_FEATURE_IDS.filter((featureId) => {
    const reservedJpyMicros = reservations[featureId];
    return reservedJpyMicros !== undefined && totalJpyMicros + reservedJpyMicros > stopJpyMicros;
  });
  const stopLineBelowOneImage = imageReservations(reservations).some((reservedJpyMicros) => reservedJpyMicros > stopJpyMicros);
  const stopped = stoppedFeatureIds.length > 0 || totalJpyMicros >= stopJpyMicros;
  const warned = totalJpyMicros >= lines.warning_jpy * JPY_MICROS_PER_YEN;
  return { reached: stopped ? "stop" : warned ? "warning" : null, stoppedFeatureIds, stopLineBelowOneImage };
}

export function imageReservationJpy(reservations: CostStoppedReservations): number | null {
  const reservedJpyMicros = imageReservations(reservations);
  return reservedJpyMicros.length === 0 ? null : Math.ceil(Math.max(...reservedJpyMicros) / JPY_MICROS_PER_YEN);
}

export function costStopGuardStatements(database: D1Database, featureId: string, { organizationId, periodKey }: OrganizationMonth): readonly D1PreparedStatement[] {
  if (!isCostStoppedFeatureId(featureId)) return [];
  const guardId = `cost-stop:${crypto.randomUUID()}`;
  return [
    prepareSql(database, sql`INSERT INTO ai_dispatch_transaction_guards (id, assertion)
      SELECT ${guardId}, CASE WHEN ${monthlyTotal(sql`${organizationId}`, periodKey)} <= ${stopLineJpyMicros(organizationId)} THEN 1 ELSE 0 END`),
    prepareSql(database, sql`DELETE FROM ai_dispatch_transaction_guards WHERE id = ${guardId}`),
  ];
}

export async function costStopRefuses(
  database: D1Database,
  featureId: string,
  month: OrganizationMonth,
  additionalJpyMicros: number,
): Promise<boolean> {
  if (!isCostStoppedFeatureId(featureId)) return false;
  const { lines, totalJpyMicros } = await readMonthlyCost(database, month);
  return totalJpyMicros + additionalJpyMicros > lines.stop_jpy * JPY_MICROS_PER_YEN;
}

export async function commitCostLinesChange(
  database: D1Database,
  actor: OrganizationActor,
  { expected_version: expectedVersion, ...lines }: CostLinesChangeRequest,
  nowEpochMs: number,
): Promise<ChangedCostLines | null> {
  const { organizationId } = actor;
  const version = expectedVersion + 1;
  const unchanged = sql`(SELECT COALESCE(MAX(version), 0) FROM organization_cost_lines WHERE organization_id = ${organizationId}) = ${expectedVersion}`;
  const results = await commitWhen(database, sql`${actorIsOwner(actor, nowEpochMs, "active")} AND ${unchanged}`, [
    prepareSql(database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
      SELECT ${crypto.randomUUID()}, ${organizationId}, ${actor.userId}, 'cost_lines.changed', 'organization', ${organizationId},
        json_object('previous_warning_jpy', COALESCE(MAX(warning_jpy), ${DEFAULT_COST_LINES.warning_jpy}),
          'previous_stop_jpy', COALESCE(MAX(stop_jpy), ${DEFAULT_COST_LINES.stop_jpy}),
          'warning_jpy', ${lines.warning_jpy}, 'stop_jpy', ${lines.stop_jpy}), ${nowEpochMs}
      FROM organization_cost_lines WHERE organization_id = ${organizationId}`),
    prepareSql(database, sql`INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms)
      VALUES (${organizationId}, ${lines.warning_jpy}, ${lines.stop_jpy}, ${version}, ${nowEpochMs})
      ON CONFLICT (organization_id) DO UPDATE SET warning_jpy = excluded.warning_jpy, stop_jpy = excluded.stop_jpy,
        version = excluded.version, updated_at_ms = excluded.updated_at_ms`),
  ]);
  return results === null ? null : { ...lines, version };
}
