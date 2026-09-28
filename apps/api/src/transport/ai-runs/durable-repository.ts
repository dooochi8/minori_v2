import type { RunEvent } from "../../domain/ai/events.js";
import type { AiRun } from "../../domain/ai/run.js";
import type {
  AiRunReadOptions,
  AiRunRepository,
  StoredAiRun,
} from "./router.js";

const MAX_EVENT_LIMIT = 1_001;
const MAX_RESULT_CONTENT_BYTES = 64 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 8 * 1024;
const MAX_RESULT_REFERENCE_LENGTH = 256;

export interface DurableAiRunReadRepositoryOptions {
  readonly database: D1Database;
  /** Server clock used for result retention; it must return canonical UTC. */
  readonly now?: () => string;
}

interface StoredRunRow {
  readonly id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly feature_id: string;
  readonly parent_run_id: string | null;
  readonly status: string;
  readonly settlement_status: string;
  readonly result_reference: string | null;
}

interface StoredEventRow {
  readonly sequence: number;
  readonly type: string;
  readonly status: string;
}

interface StoredResultRow {
  readonly result_reference: string;
  readonly content: string;
}

const RUN_EVENT_TYPES = new Set<RunEvent["type"]>([
  "accepted",
  "status",
  "delta",
  "artifact",
  "completed",
  "failed",
  "cancelled",
]);
const RUN_STATUSES = new Set<AiRun["status"]>([
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
]);

function assertReadOptions(options: AiRunReadOptions): void {
  if (
    !Number.isSafeInteger(options.afterSequence) ||
    options.afterSequence < 0 ||
    !Number.isSafeInteger(options.eventLimit) ||
    options.eventLimit < 0 ||
    options.eventLimit > MAX_EVENT_LIMIT
  ) {
    throw new Error("AI Run read options are invalid");
  }
}

function assertCanonicalUtc(value: string): void {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(Date.parse(value)).toISOString() !== value
  ) {
    throw new Error("AI Run read clock is invalid");
  }
}

function decodeRun(row: StoredRunRow): AiRun {
  if (
    typeof row.id !== "string" ||
    typeof row.organization_id !== "string" ||
    typeof row.user_id !== "string" ||
    typeof row.feature_id !== "string" ||
    row.id.length === 0 ||
    row.organization_id.length === 0 ||
    row.user_id.length === 0 ||
    row.feature_id.length === 0 ||
    !RUN_STATUSES.has(row.status as AiRun["status"]) ||
    !["not_started", "settled", "reconciliation_pending"].includes(row.settlement_status)
  ) {
    throw new Error("stored AI Run state is invalid");
  }
  if (row.parent_run_id !== null && row.parent_run_id.length === 0) {
    throw new Error("stored AI Run parent is invalid");
  }
  if (row.result_reference !== null && row.result_reference.length === 0) {
    throw new Error("stored AI Run result reference is invalid");
  }
  return {
    id: row.id,
    parentRunId: row.parent_run_id,
    organizationId: row.organization_id,
    userId: row.user_id,
    featureId: row.feature_id,
    status: row.status as AiRun["status"],
    settlementStatus: row.settlement_status as AiRun["settlementStatus"],
    resultReference: row.result_reference,
  };
}

function decodeEvent(row: StoredEventRow, runId: string): RunEvent {
  if (
    !Number.isSafeInteger(row.sequence) ||
    row.sequence < 1 ||
    !RUN_EVENT_TYPES.has(row.type as RunEvent["type"]) ||
    !RUN_STATUSES.has(row.status as AiRun["status"])
  ) {
    throw new Error("stored AI Run event is invalid");
  }
  return {
    runId,
    sequence: row.sequence,
    type: row.type as RunEvent["type"],
    status: row.status as AiRun["status"],
  };
}

export function createDurableAiRunReadRepository(
  options: DurableAiRunReadRepositoryOptions,
): AiRunRepository {
  const now = options.now ?? (() => new Date().toISOString());
  return {
    async getRun(runId, readOptions): Promise<StoredAiRun | null> {
      if (typeof runId !== "string" || runId.length === 0 || runId.length > 128) {
        throw new Error("runId is invalid");
      }
      assertReadOptions(readOptions);
      const row = await options.database
        .prepare(
          "SELECT id, organization_id, user_id, feature_id, parent_run_id, status, settlement_status, result_reference FROM ai_runs WHERE id = ?1",
        )
        .bind(runId)
        .first<StoredRunRow>();
      if (row === null) return null;
      const run = decodeRun(row);
      const latestRow = await options.database
        .prepare("SELECT COALESCE(MAX(sequence), 0) AS latest_sequence FROM ai_run_events WHERE run_id = ?1")
        .bind(runId)
        .first<{ latest_sequence: number }>();
      if (latestRow === null || !Number.isSafeInteger(latestRow.latest_sequence)) {
        throw new Error("stored AI Run event cursor is invalid");
      }

      const eventRows =
        readOptions.eventLimit === 0
          ? []
          : (
              await options.database
                .prepare(
                  "SELECT sequence, type, status FROM ai_run_events WHERE run_id = ?1 AND sequence > ?2 ORDER BY sequence LIMIT ?3",
                )
                .bind(runId, readOptions.afterSequence, readOptions.eventLimit)
                .all<StoredEventRow>()
            ).results;
      const events = eventRows.map((event) => decodeEvent(event, run.id));

      let result: StoredAiRun["result"] = null;
      if (
        run.status === "succeeded" &&
        run.settlementStatus === "settled" &&
        run.resultReference !== null
      ) {
        if (run.resultReference.length > MAX_RESULT_REFERENCE_LENGTH) {
          throw new Error("stored AI Run result reference is too large");
        }
        const retentionNow = now();
        assertCanonicalUtc(retentionNow);
        const resultRow = await options.database
          .prepare(
            "SELECT result_reference, content FROM ai_run_results WHERE run_id = ?1 AND organization_id = ?2 AND user_id = ?3 AND result_reference = ?4 AND retention_expires_at > ?5 AND length(content) <= ?6 LIMIT 1",
          )
          .bind(
            run.id,
            run.organizationId,
            run.userId,
            run.resultReference,
            retentionNow,
            MAX_RESULT_CONTENT_BYTES,
          )
          .first<StoredResultRow>();
        if (
          resultRow !== null &&
          resultRow.result_reference === run.resultReference &&
          resultRow.content.length <= MAX_RESULT_CONTENT_CODE_UNITS &&
          new TextEncoder().encode(resultRow.content).byteLength <= MAX_RESULT_CONTENT_BYTES
        ) {
          result = {
            reference: resultRow.result_reference,
            content: resultRow.content,
          };
        }
      }
      return {
        run,
        events,
        latestSequence: latestRow.latest_sequence,
        result,
      };
    },
  };
}
