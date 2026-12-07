import type { AiRun } from "./run.js";

export const RUN_CANCEL_OPERATION = "cancel-run";

export interface RunCancellationInput {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly idempotencyKey: string;
  readonly now: string;
}

export type RunCancellationResult =
  | { readonly kind: "accepted"; readonly status: AiRun["status"] }
  | { readonly kind: "not_found" }
  | { readonly kind: "idempotency_conflict" }
  | { readonly kind: "settlement_in_progress" };

export interface RunCancellation {
  cancel(input: RunCancellationInput): Promise<RunCancellationResult>;
}

interface IdempotencyRow {
  readonly run_id: string;
}

interface RunStateRow {
  readonly status: string;
  readonly settlement_status: string;
}

const ACTIVE_STATUSES = new Set<string>(["queued", "running", "streaming"]);
const RUN_STATUSES = new Set<string>([
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
]);

function isRunStatus(value: string): value is AiRun["status"] {
  return RUN_STATUSES.has(value);
}

function firstRow<T>(result: D1Result<unknown> | undefined): T | null {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) {
    throw new Error("AI Run cancellation query result is invalid");
  }
  const [row] = result.results;
  return row === undefined ? null : (row as T);
}

function assertInput(input: RunCancellationInput): void {
  for (const value of [input.runId, input.organizationId, input.userId, input.idempotencyKey]) {
    if (typeof value !== "string" || value.trim().length === 0 || value.length > 128) {
      throw new Error("AI Run cancellation input is invalid");
    }
  }
  if (Number.isNaN(Date.parse(input.now)) || new Date(input.now).toISOString() !== input.now) {
    throw new Error("AI Run cancellation clock is invalid");
  }
}

export function createDurableRunCancellation(database: D1Database): RunCancellation {
  return {
    async cancel(input) {
      assertInput(input);
      const fingerprint = `cancel:${input.runId}`;
      const results = await database.batch([
        database
          .prepare(
            "INSERT INTO ai_idempotency_records (organization_id, user_id, operation, idempotency_key, payload_fingerprint, run_id, created_at) SELECT ?1, ?2, ?3, ?4, ?5, id, ?6 FROM ai_runs WHERE id = ?7 AND organization_id = ?1 AND user_id = ?2 AND NOT (status IN ('queued', 'running', 'streaming') AND settlement_status != 'not_started') ON CONFLICT DO NOTHING",
          )
          .bind(
            input.organizationId,
            input.userId,
            RUN_CANCEL_OPERATION,
            input.idempotencyKey,
            fingerprint,
            input.now,
            input.runId,
          ),
        database
          .prepare(
            "UPDATE ai_runs SET status = 'cancelled', outcome_kind = 'cancelled', outcome_code = NULL, updated_at = ?1, version = version + 1 WHERE id = ?2 AND organization_id = ?3 AND user_id = ?4 AND status IN ('queued', 'running', 'streaming') AND settlement_status = 'not_started' AND EXISTS (SELECT 1 FROM ai_idempotency_records WHERE organization_id = ?3 AND user_id = ?4 AND operation = ?5 AND idempotency_key = ?6 AND run_id = ?2)",
          )
          .bind(
            input.now,
            input.runId,
            input.organizationId,
            input.userId,
            RUN_CANCEL_OPERATION,
            input.idempotencyKey,
          ),
        database
          .prepare(
            "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, next_sequence, 'cancelled', 'cancelled', '{}', ?3 FROM (SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM ai_run_events WHERE run_id = ?2) WHERE EXISTS (SELECT 1 FROM ai_runs WHERE id = ?2 AND organization_id = ?4 AND user_id = ?5 AND status = 'cancelled' AND settlement_status = 'not_started') AND NOT EXISTS (SELECT 1 FROM ai_run_events WHERE run_id = ?2 AND type = 'cancelled')",
          )
          .bind(
            `${input.runId}:event:${crypto.randomUUID()}`,
            input.runId,
            input.now,
            input.organizationId,
            input.userId,
          ),
        database
          .prepare(
            "SELECT run_id FROM ai_idempotency_records WHERE organization_id = ?1 AND user_id = ?2 AND operation = ?3 AND idempotency_key = ?4",
          )
          .bind(input.organizationId, input.userId, RUN_CANCEL_OPERATION, input.idempotencyKey),
        database
          .prepare(
            "SELECT status, settlement_status FROM ai_runs WHERE id = ?1 AND organization_id = ?2 AND user_id = ?3",
          )
          .bind(input.runId, input.organizationId, input.userId),
      ]);
      const record = firstRow<IdempotencyRow>(results[3]);
      const run = firstRow<RunStateRow>(results[4]);
      if (record !== null && record.run_id !== input.runId) {
        return { kind: "idempotency_conflict" };
      }
      if (run === null) return { kind: "not_found" };
      if (!isRunStatus(run.status)) {
        throw new Error("stored AI Run state is invalid");
      }
      if (record === null) {
        if (ACTIVE_STATUSES.has(run.status) && run.settlement_status !== "not_started") {
          return { kind: "settlement_in_progress" };
        }
        throw new Error("AI Run cancellation was not recorded");
      }
      return { kind: "accepted", status: run.status };
    },
  };
}
