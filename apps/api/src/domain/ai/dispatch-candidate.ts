import { decodeAttempt, decodeDispatch, decodeRun } from "./persistence-private.js";
import type { DispatchCandidate } from "./persistence.js";

export interface StoredDispatchCandidateRow {
  readonly dispatch_id: string;
  readonly dispatch_run_id: string;
  readonly dispatch_attempt_id: string;
  readonly dispatch_key: string;
  readonly dispatch_status: string;
  readonly attempt_count: number;
  readonly lease_token: string | null;
  readonly lease_expires_at: string | null;
  readonly last_error_code: string | null;
  readonly run_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly feature_id: string;
  readonly parent_run_id: string | null;
  readonly run_status: string;
  readonly settlement_status: string;
  readonly result_reference: string | null;
  readonly outcome_kind: string | null;
  readonly outcome_code: string | null;
  readonly attempt_id: string;
  readonly attempt_run_id: string;
  readonly attempt_number: number;
  readonly provider_id: string;
  readonly model_id: string;
  readonly attempt_status: string;
  readonly provider_request_id: string | null;
}

export const DISPATCH_CANDIDATE_COLUMNS =
  "o.id AS dispatch_id, o.run_id AS dispatch_run_id, o.attempt_id AS dispatch_attempt_id, o.dispatch_key, o.status AS dispatch_status, o.attempt_count, o.lease_token, o.lease_expires_at, o.last_error_code, r.id AS run_id, r.organization_id, r.user_id, r.feature_id, r.parent_run_id, r.status AS run_status, r.settlement_status, r.result_reference, r.outcome_kind, r.outcome_code, a.id AS attempt_id, a.run_id AS attempt_run_id, a.attempt_number, a.provider_id, a.model_id, a.status AS attempt_status, a.provider_request_id";

export const DISPATCH_CANDIDATE_TABLES =
  "FROM ai_dispatch_outbox AS o INNER JOIN ai_runs AS r ON r.id = o.run_id INNER JOIN ai_attempts AS a ON a.id = o.attempt_id";

export function decodeDispatchCandidateRow(row: StoredDispatchCandidateRow): DispatchCandidate {
  return {
    dispatch: decodeDispatch({
      id: row.dispatch_id,
      run_id: row.dispatch_run_id,
      attempt_id: row.dispatch_attempt_id,
      dispatch_key: row.dispatch_key,
      status: row.dispatch_status,
      attempt_count: row.attempt_count,
      lease_token: row.lease_token,
      lease_expires_at: row.lease_expires_at,
      last_error_code: row.last_error_code,
    }),
    run: decodeRun({
      id: row.run_id,
      organization_id: row.organization_id,
      user_id: row.user_id,
      feature_id: row.feature_id,
      parent_run_id: row.parent_run_id,
      status: row.run_status,
      settlement_status: row.settlement_status,
      result_reference: row.result_reference,
      outcome_kind: row.outcome_kind,
      outcome_code: row.outcome_code,
    }),
    attempt: decodeAttempt({
      id: row.attempt_id,
      run_id: row.attempt_run_id,
      attempt_number: row.attempt_number,
      provider_id: row.provider_id,
      model_id: row.model_id,
      status: row.attempt_status,
      provider_request_id: row.provider_request_id,
    }),
  };
}
