import { currentExternalAiConsentExists } from "../consent/records.js";
import { awaitingRetentionExtension } from "../retention/visibility.js";
import type { RunOutcome } from "./outcome.js";
import { ACTIVE_PRINCIPAL_PREDICATE, inputRetentionPredicateAt } from "./persistence-private.js";
import type { AiRun } from "./run.js";

const UNFINISHED_RUN = "r.status IN ('queued', 'running', 'streaming')";

export function runnableNowPredicate(parameters: { readonly now: string; readonly consentScope: string; readonly consentVersion: string }): string {
  return `${UNFINISHED_RUN}${ACTIVE_PRINCIPAL_PREDICATE}${inputRetentionPredicateAt(parameters.now)}
              AND ${currentExternalAiConsentExists("r.user_id", { scope: parameters.consentScope, version: parameters.consentVersion })}`;
}

const PENDING_DISPATCH_ENDINGS = {
  cancelled: {
    runCondition: () => "r.status = 'cancelled'",
    status: "cancelled",
    outcome: { kind: "cancelled", code: null },
  },
  input_expired: {
    runCondition: (now: string) => `${UNFINISHED_RUN}
              AND NOT EXISTS (
                SELECT 1
                  FROM ai_run_inputs AS remaining_input
                 WHERE remaining_input.run_id = r.id
                   AND (remaining_input.retention_expires_at > ${now} OR ${awaitingRetentionExtension("remaining_input")})
              )`,
    status: "failed",
    outcome: { kind: "failed", code: "temporary_failure" },
  },
} as const satisfies Record<string, { readonly runCondition: (now: string) => string; readonly status: AiRun["status"]; readonly outcome: RunOutcome }>;

export const inputExpiredPredicate = PENDING_DISPATCH_ENDINGS.input_expired.runCondition;

export function closePendingDispatchStatements(
  database: D1Database,
  input: {
    readonly dispatchKey: string;
    readonly now: string;
    readonly run: AiRun;
    readonly attemptId: string;
    readonly ending: keyof typeof PENDING_DISPATCH_ENDINGS;
  },
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  const { runCondition, status, outcome } = PENDING_DISPATCH_ENDINGS[input.ending];
  return [
    database
      .prepare(
        `INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id INNER JOIN (SELECT ?6 AS at) AS guard_clock WHERE o.dispatch_key = ?2 AND o.status = 'pending' AND o.attempt_id = ?3 AND a.status = 'queued' AND a.run_id = o.run_id AND r.organization_id = ?4 AND r.user_id = ?5 AND ${runCondition("guard_clock.at")} AND r.settlement_status = 'not_started') THEN 1 ELSE 0 END`,
      )
      .bind(guardId, input.dispatchKey, input.attemptId, input.run.organizationId, input.run.userId, input.now),
    database
      .prepare(
        "UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'pending'",
      )
      .bind(input.now, input.dispatchKey),
    database
      .prepare("UPDATE ai_attempts SET status = 'failed', updated_at = ?1 WHERE id = ?2 AND run_id = ?3 AND status = 'queued'")
      .bind(input.now, input.attemptId, input.run.id),
    database
      .prepare(
        "UPDATE ai_runs SET status = ?1, settlement_status = 'settled', outcome_kind = ?2, outcome_code = ?3, updated_at = ?4, version = version + 1 WHERE id = ?5 AND settlement_status = 'not_started'",
      )
      .bind(status, outcome.kind, outcome.code, input.now, input.run.id),
    database
      .prepare(
        "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, next_sequence, ?4, ?4, '{}', ?3 FROM (SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM ai_run_events WHERE run_id = ?2) WHERE NOT EXISTS (SELECT 1 FROM ai_run_events WHERE run_id = ?2 AND type = ?4)",
      )
      .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, input.now, status),
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  ];
}
