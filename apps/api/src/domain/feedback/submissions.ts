import {
  FEEDBACK_SNAPSHOT_RETENTION_DAYS,
  QUALITY_IMPROVEMENT_CONSENT_VERSION,
  type FeedbackInput,
  type FeedbackResponse,
} from "@minori/contracts";

import { settledRun, textFeatureRun } from "../ai/readable-run.js";
import { liveConversationRow } from "../retention/visibility.js";

const DAY_MS = 86_400_000;
const SNAPSHOT_RETENTION_MS = FEEDBACK_SNAPSHOT_RETENTION_DAYS * DAY_MS;

export interface OwnedRun {
  readonly runId: string;
  readonly organizationId: string;
  readonly rateable: boolean;
}

export type SubmitFeedbackResult =
  | Readonly<{ kind: "submitted"; response: FeedbackResponse }>
  | Readonly<{ kind: "consent_invalid" }>
  | Readonly<{ kind: "snapshot_unavailable" }>;

interface SubmissionRow {
  readonly id: string;
  readonly consent_id: string | null;
}

export async function findOwnedRun(database: D1Database, userId: string, runId: string): Promise<OwnedRun | null> {
  const row = await database
    .prepare(`SELECT r.id, r.organization_id, CASE WHEN ${settledRun("r")} THEN 1 ELSE 0 END AS rateable
      FROM ai_runs r WHERE r.id = ? AND r.user_id = ?`)
    .bind(runId, userId)
    .first<{ id: string; organization_id: string; rateable: number }>();
  return row === null ? null : { runId: row.id, organizationId: row.organization_id, rateable: row.rateable === 1 };
}

export async function readProvidableSnapshot(database: D1Database, userId: string, runId: string, nowMs: number): Promise<string | null> {
  const row = await database
    .prepare(`SELECT rr.content FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id
      WHERE r.id = ? AND r.user_id = ? AND rr.user_id = r.user_id AND rr.organization_id = r.organization_id
        AND rr.result_reference = r.result_reference AND ${textFeatureRun("r")}
        AND ${settledRun("r")} AND ${liveConversationRow("rr", "?")}`)
    .bind(runId, userId, new Date(nowMs).toISOString())
    .first<{ content: string }>();
  return row === null || row.content.length === 0 ? null : row.content;
}

export function discardProvidedSnapshot(database: D1Database, userId: string, consentId: string, nowMs: number): D1PreparedStatement {
  return database
    .prepare(`UPDATE feedback_submissions
      SET snapshot_content = NULL, snapshot_expires_at_ms = NULL, updated_at_ms = max(?, updated_at_ms)
      WHERE consent_id = ? AND user_id = ? AND snapshot_content IS NOT NULL`)
    .bind(nowMs, consentId, userId);
}

export async function submitFeedback(
  database: D1Database,
  userId: string,
  run: OwnedRun,
  input: FeedbackInput,
  nowMs: number,
): Promise<SubmitFeedbackResult> {
  const snapshot = input.consent_id === null ? null : await readProvidableSnapshot(database, userId, run.runId, nowMs);
  if (input.consent_id !== null && snapshot === null) return { kind: "snapshot_unavailable" };
  const [upserted, , selected] = await database.batch<SubmissionRow>([
    database
      .prepare(`INSERT INTO feedback_submissions
          (id, user_id, organization_id, run_id, rating, consent_id, snapshot_content, snapshot_expires_at_ms, created_at_ms, updated_at_ms)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9
        WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM consent_records
          WHERE id = ?6 AND user_id = ?2 AND purpose = 'quality_improvement' AND resource_scope = ?4
            AND consent_version = ?10 AND withdrawn_at_ms IS NULL)
        ON CONFLICT (user_id, run_id) DO UPDATE SET
          rating = excluded.rating, consent_id = excluded.consent_id, snapshot_content = excluded.snapshot_content,
          snapshot_expires_at_ms = excluded.snapshot_expires_at_ms,
          updated_at_ms = max(excluded.updated_at_ms, feedback_submissions.updated_at_ms)`)
      .bind(crypto.randomUUID(), userId, run.organizationId, run.runId, input.rating, input.consent_id, snapshot,
        snapshot === null ? null : nowMs + SNAPSHOT_RETENTION_MS, nowMs, QUALITY_IMPROVEMENT_CONSENT_VERSION),
    database
      .prepare(`UPDATE consent_records SET withdrawn_at_ms = max(?1, recorded_at_ms)
        WHERE user_id = ?2 AND purpose = 'quality_improvement' AND resource_scope = ?3 AND withdrawn_at_ms IS NULL
          AND id IS NOT (SELECT consent_id FROM feedback_submissions WHERE user_id = ?2 AND run_id = ?3)`)
      .bind(nowMs, userId, run.runId),
    database
      .prepare("SELECT id, consent_id FROM feedback_submissions WHERE user_id = ? AND run_id = ?")
      .bind(userId, run.runId),
  ]);
  if (upserted?.meta.changes === 0 && input.consent_id !== null) return { kind: "consent_invalid" };
  const row = selected?.results[0];
  if (upserted?.meta.changes !== 1 || row === undefined || row.consent_id !== input.consent_id) {
    throw new Error("FEEDBACK_SUBMISSION_UNAVAILABLE");
  }
  return { kind: "submitted", response: { feedback_id: row.id, consent_id: row.consent_id } };
}

export async function purgeExpiredFeedbackSnapshots(database: D1Database, nowMs: number): Promise<{ readonly purged: number }> {
  const result = await database
    .prepare(`UPDATE feedback_submissions
      SET snapshot_content = NULL, snapshot_expires_at_ms = NULL, updated_at_ms = max(?1, updated_at_ms)
      WHERE snapshot_expires_at_ms IS NOT NULL AND snapshot_expires_at_ms <= ?1`)
    .bind(nowMs)
    .run();
  return { purged: result.meta.changes };
}
