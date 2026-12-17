import { settledRun, textFeatureRun } from "../ai/readable-run.js";
import { liveConversationRow } from "../retention/visibility.js";

export const ARTIFACT_REUSE_EVENTS = ["copy", "save", "share"] as const;

export type ArtifactReuseEvent = (typeof ARTIFACT_REUSE_EVENTS)[number];

export const ARTIFACT_REUSE_EVENTS_SQL = ARTIFACT_REUSE_EVENTS.map((event) => `'${event}'`).join(", ");

export const ARTIFACT_USAGE_EVENTS = ["generated", ...ARTIFACT_REUSE_EVENTS] as const;

export const ARTIFACT_USAGE_EVENTS_SQL = ARTIFACT_USAGE_EVENTS.map((event) => `'${event}'`).join(", ");

const ARTIFACT_COPY_EVENT = "copy" satisfies ArtifactReuseEvent;

export function isArtifactCopyEvent(value: unknown): value is typeof ARTIFACT_COPY_EVENT {
  return value === ARTIFACT_COPY_EVENT;
}

export interface OwnedArtifact {
  readonly artifactId: string;
  readonly organizationId: string;
  readonly userId: string;
}

const OWNED_LIVE_TEXT_RESULT = `FROM ai_run_results AS result JOIN ai_runs AS run ON run.id = result.run_id
  WHERE result.result_reference = ?1 AND result.organization_id = ?2 AND result.user_id = ?3
    AND run.organization_id = result.organization_id AND run.user_id = result.user_id
    AND run.result_reference = result.result_reference
    AND ${textFeatureRun("run")} AND ${settledRun("run")} AND ${liveConversationRow("result", "?4")}`;

export function ownedLiveTextArtifactStatement(database: D1Database, artifact: OwnedArtifact, now: string): D1PreparedStatement {
  return database.prepare(`SELECT 1 AS found ${OWNED_LIVE_TEXT_RESULT} LIMIT 1`)
    .bind(artifact.artifactId, artifact.organizationId, artifact.userId, now);
}

export function artifactReuseStatement(database: D1Database, artifact: OwnedArtifact, event: ArtifactReuseEvent, nowEpochMs: number, now: string): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms)
     SELECT result.organization_id, result.result_reference, ?5, run.feature_id, ?6 ${OWNED_LIVE_TEXT_RESULT}
     ON CONFLICT DO NOTHING`,
  ).bind(artifact.artifactId, artifact.organizationId, artifact.userId, now, event, nowEpochMs);
}

export function artifactGeneratedStatement(database: D1Database, runId: string, now: string): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms)
     SELECT organization_id, result_reference, 'generated', feature_id, ?2 FROM ai_runs
      WHERE id = ?1 AND status = 'succeeded' AND result_reference IS NOT NULL
     ON CONFLICT DO NOTHING`,
  ).bind(runId, Date.parse(now));
}
