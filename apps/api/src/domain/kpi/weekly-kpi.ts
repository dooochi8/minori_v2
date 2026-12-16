import { textFeatureRun } from "../ai/readable-run.js";
import { ARTIFACT_REUSE_EVENTS_SQL } from "./artifact-usage.js";

const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEK_DAYS = 7;
const MONDAY_OFFSET_FROM_EPOCH_DAY = 3;
export const ARTIFACT_REUSE_WINDOW_MS = 7 * DAY_MS;

export interface JstWeek {
  readonly startDate: string;
  readonly endDate: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
}

export interface FeatureReuse {
  readonly featureId: string;
  readonly generated: number;
  readonly reused: number;
}

export interface WeeklyKpi {
  readonly week: JstWeek;
  readonly activeOrganizations: number;
  readonly artifactsGenerated: number;
  readonly artifactsReused: number;
  readonly reuseRate: number | null;
  readonly reuseWindowClosed: boolean;
  readonly byFeature: readonly FeatureReuse[];
  readonly measuredSinceMs: number | null;
  readonly completeWeek: boolean;
}

const isoDate = (epochDay: number): string => new Date(epochDay * DAY_MS).toISOString().slice(0, 10);

function weekFromEpochDay(startDay: number): JstWeek {
  const startsAtMs = startDay * DAY_MS - JST_OFFSET_MS;
  return {
    startDate: isoDate(startDay),
    endDate: isoDate(startDay + WEEK_DAYS - 1),
    startsAtMs,
    endsAtMs: startsAtMs + WEEK_DAYS * DAY_MS,
  };
}

export function jstWeekContaining(epochMs: number): JstWeek {
  const jstDay = Math.floor((epochMs + JST_OFFSET_MS) / DAY_MS);
  const daysSinceMonday = (jstDay + MONDAY_OFFSET_FROM_EPOCH_DAY) % WEEK_DAYS;
  return weekFromEpochDay(jstDay - daysSinceMonday);
}

export function jstWeekStartingOn(date: string): JstWeek | null {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(date)) return null;
  const dayMs = Date.parse(`${date}T00:00:00.000Z`);
  if (!Number.isFinite(dayMs) || new Date(dayMs).toISOString().slice(0, 10) !== date) return null;
  const week = jstWeekContaining(dayMs - JST_OFFSET_MS);
  return week.startDate === date ? week : null;
}

export function previousJstWeek(week: JstWeek): JstWeek {
  return jstWeekContaining(week.startsAtMs - DAY_MS);
}

const NOT_TEST_ORGANIZATION = (alias: string): string => `NOT EXISTS (SELECT 1 FROM organization_states AS state
                    WHERE state.organization_id = ${alias}.organization_id AND state.is_test = 1)`;

const GENERATED_IN_WEEK = `SELECT generated.organization_id, generated.artifact_id, generated.feature_id, generated.occurred_at_ms
  FROM artifact_usage_events AS generated
 WHERE generated.event = 'generated' AND generated.occurred_at_ms >= ?1 AND generated.occurred_at_ms < ?2
   AND ${NOT_TEST_ORGANIZATION("generated")}`;

const REUSED_WITHIN_WINDOW = `EXISTS (SELECT 1 FROM artifact_usage_events AS reuse
  WHERE reuse.organization_id = cohort.organization_id AND reuse.artifact_id = cohort.artifact_id
    AND reuse.event IN (${ARTIFACT_REUSE_EVENTS_SQL})
    AND reuse.occurred_at_ms >= cohort.occurred_at_ms AND reuse.occurred_at_ms <= cohort.occurred_at_ms + ?3)`;

const WEEKLY_KPI = `SELECT summary.organizations, summary.since, feature.featureId, feature.generated, feature.reused
  FROM (SELECT (SELECT COUNT(DISTINCT cohort.organization_id) FROM (${GENERATED_IN_WEEK}) AS cohort) AS organizations,
               (SELECT MIN(first.occurred_at_ms) FROM artifact_usage_events AS first
                 WHERE first.event = 'generated' AND ${NOT_TEST_ORGANIZATION("first")}) AS since) AS summary
  LEFT JOIN (SELECT cohort.feature_id AS featureId, COUNT(*) AS generated,
                    SUM(CASE WHEN ${REUSED_WITHIN_WINDOW} THEN 1 ELSE 0 END) AS reused
               FROM (${GENERATED_IN_WEEK}) AS cohort WHERE ${textFeatureRun("cohort")}
              GROUP BY cohort.feature_id) AS feature ON 1 = 1
 ORDER BY feature.featureId`;

interface WeeklyKpiRow {
  readonly organizations: number;
  readonly since: number | null;
  readonly featureId: string | null;
  readonly generated: number | null;
  readonly reused: number | null;
}

function featureReuse(row: WeeklyKpiRow): FeatureReuse[] {
  return row.featureId === null ? [] : [{ featureId: row.featureId, generated: row.generated ?? 0, reused: row.reused ?? 0 }];
}

export async function readWeeklyKpi(database: D1Database, week: JstWeek, nowEpochMs: number): Promise<WeeklyKpi> {
  const { results } = await database.prepare(WEEKLY_KPI)
    .bind(week.startsAtMs, week.endsAtMs, ARTIFACT_REUSE_WINDOW_MS).all<WeeklyKpiRow>();
  const [summary] = results;
  const byFeature = results.flatMap(featureReuse);
  const generated = byFeature.reduce((sum, row) => sum + row.generated, 0);
  const reused = byFeature.reduce((sum, row) => sum + row.reused, 0);
  const measuredSinceMs = summary?.since ?? null;
  return {
    week,
    activeOrganizations: summary?.organizations ?? 0,
    artifactsGenerated: generated,
    artifactsReused: reused,
    reuseRate: generated === 0 ? null : reused / generated,
    reuseWindowClosed: nowEpochMs >= week.endsAtMs + ARTIFACT_REUSE_WINDOW_MS,
    byFeature,
    measuredSinceMs,
    completeWeek: measuredSinceMs !== null && measuredSinceMs <= week.startsAtMs,
  };
}
