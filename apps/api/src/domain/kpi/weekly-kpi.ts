const DAY_MS = 86_400_000;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const WEEK_DAYS = 7;
const MONDAY_OFFSET_FROM_EPOCH_DAY = 3;
export const ARTIFACT_REUSE_WINDOW_MS = 7 * DAY_MS;

export interface JstWeek {
  readonly startDate: string;
  readonly startsAtMs: number;
  readonly endsAtMs: number;
}

export interface FeatureReuse {
  readonly feature_id: string;
  readonly generated: number;
  readonly reused: number;
}

export interface WeeklyKpi {
  readonly week_start: string;
  readonly week_end: string;
  readonly active_organizations: number;
  readonly artifacts_generated: number;
  readonly artifacts_reused: number;
  readonly reuse_rate: number | null;
  readonly reuse_window_closed: boolean;
  readonly by_feature: readonly FeatureReuse[];
}

function weekFromEpochDay(startDay: number): JstWeek {
  const startsAtMs = startDay * DAY_MS - JST_OFFSET_MS;
  return {
    startDate: new Date(startDay * DAY_MS).toISOString().slice(0, 10),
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

const COHORT = `SELECT generated.organization_id, generated.artifact_id, generated.feature_id, generated.occurred_at_ms
  FROM artifact_usage_events AS generated
 WHERE generated.event = 'generated' AND generated.occurred_at_ms >= ?1 AND generated.occurred_at_ms < ?2
   AND NOT EXISTS (SELECT 1 FROM organization_states AS state
                    WHERE state.organization_id = generated.organization_id AND state.is_test = 1)`;

const REUSED_WITHIN_WINDOW = `EXISTS (SELECT 1 FROM artifact_usage_events AS reuse
  WHERE reuse.organization_id = cohort.organization_id AND reuse.artifact_id = cohort.artifact_id
    AND reuse.event IN ('copy', 'save', 'share')
    AND reuse.occurred_at_ms >= cohort.occurred_at_ms AND reuse.occurred_at_ms <= cohort.occurred_at_ms + ?3)`;

interface FeatureRow {
  readonly feature_id: string;
  readonly generated: number;
  readonly reused: number;
}

export async function readWeeklyKpi(database: D1Database, week: JstWeek, nowEpochMs: number): Promise<WeeklyKpi> {
  const organizations = await database.prepare(`SELECT COUNT(DISTINCT cohort.organization_id) AS count FROM (${COHORT}) AS cohort`)
    .bind(week.startsAtMs, week.endsAtMs).first<{ count: number }>();
  const features = await database.prepare(`SELECT cohort.feature_id, COUNT(*) AS generated,
      SUM(CASE WHEN ${REUSED_WITHIN_WINDOW} THEN 1 ELSE 0 END) AS reused
      FROM (${COHORT}) AS cohort GROUP BY cohort.feature_id ORDER BY cohort.feature_id`)
    .bind(week.startsAtMs, week.endsAtMs, ARTIFACT_REUSE_WINDOW_MS).all<FeatureRow>();
  const activeOrganizations = organizations?.count ?? 0;
  const byFeature = features.results;
  const generated = byFeature.reduce((sum, row) => sum + row.generated, 0);
  const reused = byFeature.reduce((sum, row) => sum + row.reused, 0);
  return {
    week_start: week.startDate,
    week_end: new Date(week.endsAtMs + JST_OFFSET_MS - DAY_MS).toISOString().slice(0, 10),
    active_organizations: activeOrganizations,
    artifacts_generated: generated,
    artifacts_reused: reused,
    reuse_rate: generated === 0 ? null : reused / generated,
    reuse_window_closed: nowEpochMs > week.endsAtMs + ARTIFACT_REUSE_WINDOW_MS,
    by_feature: byFeature.map((row) => ({ feature_id: row.feature_id, generated: row.generated, reused: row.reused })),
  };
}
