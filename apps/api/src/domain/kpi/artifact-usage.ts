export const ARTIFACT_REUSE_EVENTS = ["copy", "save", "share"] as const;

export type ArtifactReuseEvent = (typeof ARTIFACT_REUSE_EVENTS)[number];

export interface ArtifactReuse {
  readonly organizationId: string;
  readonly artifactId: string;
  readonly featureId: string;
  readonly event: ArtifactReuseEvent;
  readonly nowEpochMs: number;
}

export function artifactGeneratedStatement(database: D1Database, runId: string, nowEpochMs: number): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms)
     SELECT organization_id, result_reference, 'generated', feature_id, ?2 FROM ai_runs
      WHERE id = ?1 AND status = 'succeeded' AND result_reference IS NOT NULL
     ON CONFLICT DO NOTHING`,
  ).bind(runId, nowEpochMs);
}

export function artifactReuseStatement(database: D1Database, reuse: ArtifactReuse): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms)
     VALUES (?1, ?2, ?3, ?4, ?5)
     ON CONFLICT DO NOTHING`,
  ).bind(reuse.organizationId, reuse.artifactId, reuse.event, reuse.featureId, reuse.nowEpochMs);
}
