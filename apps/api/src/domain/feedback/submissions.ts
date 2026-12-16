import { TEXT_FEATURE_IDS, type FeedbackInput, type FeedbackResponse } from "@minori/contracts";

import { settledRun } from "../ai/readable-run.js";
import { liveConversationRow } from "../retention/visibility.js";

const TEXT_FEATURE_SQL = TEXT_FEATURE_IDS.map((id) => `'${id}'`).join(", ");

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

async function readSnapshot(database: D1Database, userId: string, runId: string, now: string): Promise<string | null> {
  const row = await database
    .prepare(`SELECT rr.content FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id
      WHERE r.id = ? AND r.user_id = ? AND rr.user_id = r.user_id AND rr.organization_id = r.organization_id
        AND rr.result_reference = r.result_reference AND r.feature_id IN (${TEXT_FEATURE_SQL})
        AND ${settledRun("r")} AND ${liveConversationRow("rr", "?")}`)
    .bind(runId, userId, now)
    .first<{ content: string }>();
  return row === null || row.content.length === 0 ? null : row.content;
}

export async function submitFeedback(
  database: D1Database,
  userId: string,
  run: OwnedRun,
  input: FeedbackInput,
  nowMs: number,
): Promise<SubmitFeedbackResult> {
  const snapshot = input.consent_id === null
    ? null
    : await readSnapshot(database, userId, run.runId, new Date(nowMs).toISOString());
  if (input.consent_id !== null && snapshot === null) return { kind: "snapshot_unavailable" };
  const [upserted, selected] = await database.batch<SubmissionRow>([
    database
      .prepare(`INSERT INTO feedback_submissions
          (id, user_id, organization_id, run_id, rating, consent_id, snapshot_content, created_at_ms, updated_at_ms)
        SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8
        WHERE ?6 IS NULL OR EXISTS (SELECT 1 FROM consent_records
          WHERE id = ?6 AND user_id = ?2 AND purpose = 'quality_improvement' AND resource_scope = ?4 AND withdrawn_at_ms IS NULL)
        ON CONFLICT (user_id, run_id) DO UPDATE SET
          rating = excluded.rating, consent_id = excluded.consent_id, snapshot_content = excluded.snapshot_content,
          updated_at_ms = max(excluded.updated_at_ms, feedback_submissions.updated_at_ms)`)
      .bind(crypto.randomUUID(), userId, run.organizationId, run.runId, input.rating, input.consent_id, snapshot, nowMs),
    database
      .prepare("SELECT id, consent_id FROM feedback_submissions WHERE user_id = ? AND run_id = ?")
      .bind(userId, run.runId),
  ]);
  const row = selected?.results[0];
  if (upserted?.meta.changes !== 1 || row === undefined || row.consent_id !== input.consent_id) {
    return { kind: "consent_invalid" };
  }
  return { kind: "submitted", response: { feedback_id: row.id, consent_id: row.consent_id } };
}
