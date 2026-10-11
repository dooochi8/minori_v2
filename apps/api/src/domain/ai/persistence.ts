import {
  isDispatchRunOutcome,
  parseStoredRunOutcome,
  type DispatchRunOutcome,
} from "./outcome.js";
import { createRun, type AiRun } from "./run.js";
import {
  createD1UsageRepository,
  type ReserveUsageInput,
  type ReserveUsageResult,
} from "../usage/repository.js";
import type {
  CreateUsageReservationInput,
  ReleaseUsageEvent,
  ReconcileUsageEvent,
  UsageEvent,
  UsageReservation,
} from "../usage/index.js";
import {
  AI_SESSION_ABSOLUTE_MS,
  AI_SESSION_IDLE_MS,
  type AiAuthorizationSnapshot,
} from "./authorization.js";

const MAX_DURABLE_INPUT_BYTES = 16 * 1024;
const MAX_RESULT_CONTENT_BYTES = 64 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 8 * 1024;
const MAX_RESULT_REFERENCE_LENGTH = 256;

export type DurableAiRepositoryErrorCode =
  | "INVALID_INPUT"
  | "IDEMPOTENCY_PAYLOAD_CONFLICT"
  | "IDEMPOTENCY_PRINCIPAL_CONFLICT"
  | "AUTHORIZATION_CONFLICT"
  | "RUN_NOT_FOUND"
  | "DISPATCH_NOT_FOUND"
  | "DISPATCH_CONFLICT"
  | "CORRUPT_STATE";

export class DurableAiRepositoryError extends Error {
  readonly code: DurableAiRepositoryErrorCode;

  constructor(code: DurableAiRepositoryErrorCode, message: string) {
    super(message);
    this.name = "DurableAiRepositoryError";
    this.code = code;
  }
}

type DurableReservationTemplate = Omit<
  CreateUsageReservationInput,
  | "organizationId"
  | "userId"
  | "featureId"
  | "runId"
  | "reservationId"
  | "sourceEventKey"
  | "reservedAt"
>;

export interface DurableRunAcceptanceInput {
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly operation: string;
  readonly idempotencyKey: string;
  /** The API boundary must derive this fingerprint from the authenticated request payload. */
  readonly payloadFingerprint: string;
  readonly acceptedAt: string;
  readonly providerId: string;
  readonly modelId: string;
  /** Canonical, bounded request payload kept in the private input table. */
  readonly inputJson?: string;
  /** Server-selected retention expiry for the private request payload. */
  readonly inputRetentionExpiresAt?: string;
  /** Snapshot repeated by the atomic D1 authorization guard. */
  readonly authorization?: AiAuthorizationSnapshot;
  readonly usage: Omit<ReserveUsageInput, "reservation"> & {
    readonly reservation: DurableReservationTemplate;
  };
}

export interface DurableAttempt {
  readonly id: string;
  readonly runId: string;
  readonly attemptNumber: 1 | 2;
  readonly providerId: string;
  readonly modelId: string;
  readonly status: "queued" | "running" | "succeeded" | "failed" | "unknown";
  readonly providerRequestId: string | null;
}

export type DispatchStatus = "pending" | "leased" | "completed" | "unknown";

export const DISPATCH_RETRYABLE_ERROR_CODES = [
  "provider_not_called",
  "dispatch_not_started",
  "worker_crashed_before_provider",
] as const;

export type DispatchRetryableErrorCode = (typeof DISPATCH_RETRYABLE_ERROR_CODES)[number];

export interface DispatchState {
  readonly id: string;
  readonly runId: string;
  readonly attemptId: string;
  readonly dispatchKey: string;
  readonly status: DispatchStatus;
  readonly attemptCount: number;
  readonly leaseToken: string | null;
  readonly leaseExpiresAt: string | null;
  readonly lastErrorCode: string | null;
}

export interface DurableRunAcceptance {
  readonly run: AiRun;
  readonly attempt: DurableAttempt;
  readonly dispatch: DispatchState;
  readonly reservation: UsageReservation;
  readonly duplicate: boolean;
}

export interface DurableRunInput {
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly inputJson: string;
  readonly retentionExpiresAt: string;
  readonly createdAt: string;
}

export interface DurableRunInputReadScope {
  /** Server-resolved current organization scope; never take this from the Run body. */
  readonly organizationId: string;
  /** Server-resolved current user scope; never take this from the Run body. */
  readonly userId: string;
  /** Current server time. Expiry is exclusive: retention_expires_at <= now is unreadable. */
  readonly now: string;
}

export interface DispatchClaimInput {
  readonly dispatchKey: string;
  readonly now: string;
  readonly leaseDurationMs: number;
}

export interface DispatchClaim {
  readonly dispatch: DispatchState;
  readonly attempt: DurableAttempt;
  readonly claimToken: string;
}

export interface DispatchCandidate {
  readonly dispatch: DispatchState;
  readonly run: AiRun;
  readonly attempt: DurableAttempt;
}

export interface DispatchCandidateQuery {
  readonly now: string;
  readonly limit: number;
}

export interface DispatchLeaseInput {
  readonly dispatchKey: string;
  readonly claimToken: string;
  readonly now: string;
}

/**
 * A dispatch whose Provider outcome is unknown can only release its
 * reservation. Settling requires a durable result and therefore belongs to
 * finalizeDispatch, not the unknown-outcome path.
 */
export type DispatchUnknownUsageEvent = ReleaseUsageEvent;

export interface DispatchUnknownInput extends DispatchLeaseInput {
  /** Unknown Provider acceptance must be recorded in Usage in the same batch. */
  readonly usageEvent: DispatchUnknownUsageEvent;
}

export interface ExpiredDispatchInput {
  readonly dispatchKey: string;
  readonly now: string;
  /** Optional stale-lease identity; the sweeper may close by dispatch key after expiry. */
  readonly claimToken?: string;
  /** Unknown Provider acceptance must be recorded in Usage in the same batch. */
  readonly usageEvent: DispatchUnknownUsageEvent;
}

export interface CancelledDispatchInput {
  readonly dispatchKey: string;
  readonly now: string;
  /** Known zero Provider usage because the Provider was never invoked. */
  readonly usageEvent: ReleaseUsageEvent;
}

export interface CompleteDispatchInput extends DispatchLeaseInput {
  readonly outcome: "succeeded" | "failed";
  readonly providerRequestId?: string;
}

export interface AiRunResultInput {
  readonly reference: string;
  readonly content: string;
  readonly retentionExpiresAt: string;
}

export interface FinalizeDispatchInput extends DispatchLeaseInput {
  readonly outcome: DispatchRunOutcome;
  readonly providerRequestId?: string;
  readonly result?: AiRunResultInput;
  readonly usageEvent: UsageEvent;
  /** Worker finalization must keep the durable private input in scope. */
  readonly requireInputRetention?: boolean;
}

export interface DurableAiRepositoryOptions {
  /** Trusted server clock sampled at the final atomic Usage statement boundary. */
  readonly now?: () => string;
}

export interface ReconcileRunInput {
  readonly runId: string;
  readonly now: string;
  readonly event: ReconcileUsageEvent;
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
  readonly outcome_kind: string | null;
  readonly outcome_code: string | null;
}

interface StoredIdempotencyRow {
  readonly organization_id: string;
  readonly user_id: string;
  readonly operation: string;
  readonly idempotency_key: string;
  readonly payload_fingerprint: string;
  readonly run_id: string;
}

interface StoredAttemptRow {
  readonly id: string;
  readonly run_id: string;
  readonly attempt_number: number;
  readonly provider_id: string;
  readonly model_id: string;
  readonly status: string;
  readonly provider_request_id: string | null;
}

interface StoredDispatchRow {
  readonly id: string;
  readonly run_id: string;
  readonly attempt_id: string;
  readonly dispatch_key: string;
  readonly status: string;
  readonly attempt_count: number;
  readonly lease_token: string | null;
  readonly lease_expires_at: string | null;
  readonly last_error_code: string | null;
}

interface StoredDispatchCandidateRow {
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

const MAX_DISPATCH_CANDIDATES = 100;

interface StoredRunInputRow {
  readonly run_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly input_json: string;
  readonly retention_expires_at: string;
  readonly created_at: string;
}

export class DurableAiRepository {
  readonly #database: D1Database;
  readonly #usage: ReturnType<typeof createD1UsageRepository>;
  readonly #now: (() => string) | undefined;

  constructor(database: D1Database, options: DurableAiRepositoryOptions = {}) {
    this.#database = database;
    this.#usage = createD1UsageRepository(database);
    this.#now = options.now;
  }

  async acceptRun(input: DurableRunAcceptanceInput): Promise<DurableRunAcceptance> {
    validateAcceptanceInput(input);
    const existing = await this.#findIdempotency(input);
    if (existing !== null) return this.#resolveExisting(input, existing);

    const runId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const dispatchId = crypto.randomUUID();
    const dispatchKey = `${runId}:attempt:1`;
    const reservationId = `reservation:${runId}`;
    const sourceEventKey = `${reservationId}:reserve`;
    const run = createRun({
      id: runId,
      organizationId: input.organizationId,
      userId: input.userId,
      featureId: input.featureId,
    });
    const usageInput: ReserveUsageInput = {
      ...input.usage,
      reservation: {
        ...input.usage.reservation,
        organizationId: input.organizationId,
        userId: input.userId,
        featureId: input.featureId,
        runId,
        reservationId,
        sourceEventKey,
        reservedAt: input.acceptedAt,
      },
    };

    let reservationResult: ReserveUsageResult;
    try {
      reservationResult = await this.#usage.reserveWithAtomicStatements(
        usageInput,
        () => {
          const authorizationGuardId =
            input.authorization === undefined ? null : crypto.randomUUID();
          const statements: D1PreparedStatement[] = [];
          if (input.authorization !== undefined && authorizationGuardId !== null) {
            statements.push(
              authorizationGuardStatement(
                this.#database,
                authorizationGuardId,
                input.authorization,
              ),
            );
          }
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_runs (id, organization_id, user_id, feature_id, parent_run_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at, version) VALUES (?1, ?2, ?3, ?4, NULL, ?5, ?6, ?7, 'queued', 'not_started', NULL, ?8, ?8, 1)",
            )
            .bind(
              run.id,
              run.organizationId,
              run.userId,
              run.featureId,
              input.operation,
              input.idempotencyKey,
              input.payloadFingerprint,
              input.acceptedAt,
            ),
          );
          if (input.inputJson !== undefined && input.inputRetentionExpiresAt !== undefined) {
            statements.push(
              this.#database
                .prepare(
                  "INSERT INTO ai_run_inputs (run_id, organization_id, user_id, input_json, retention_expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .bind(
                  run.id,
                  input.organizationId,
                  input.userId,
                  input.inputJson,
                  input.inputRetentionExpiresAt,
                  input.acceptedAt,
                ),
            );
          }
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_idempotency_records (organization_id, user_id, operation, idempotency_key, payload_fingerprint, run_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .bind(
              input.organizationId,
              input.userId,
              input.operation,
              input.idempotencyKey,
              input.payloadFingerprint,
              run.id,
              input.acceptedAt,
            ),
          );
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_attempts (id, run_id, attempt_number, provider_id, model_id, status, provider_request_id, created_at, updated_at) VALUES (?1, ?2, 1, ?3, ?4, 'queued', NULL, ?5, ?5)",
            )
            .bind(attemptId, run.id, input.providerId, input.modelId, input.acceptedAt),
          );
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) VALUES (?1, ?2, 1, 'accepted', 'queued', '{}', ?3)",
            )
            .bind(`${run.id}:event:1`, run.id, input.acceptedAt),
          );
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_dispatch_outbox (id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'pending', 0, NULL, NULL, NULL, ?5, ?5)",
            )
            .bind(dispatchId, run.id, attemptId, dispatchKey, input.acceptedAt),
          );
          if (authorizationGuardId !== null) {
            statements.push(
              this.#database
                .prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1")
                .bind(authorizationGuardId),
            );
          }
          return statements;
        },
      );
    } catch (error) {
      if (input.authorization !== undefined && isAuthorizationGuardFailure(error)) {
        throw new DurableAiRepositoryError(
          "AUTHORIZATION_CONFLICT",
          "session or membership changed during AI acceptance",
        );
      }
      const raced = await this.#findIdempotency(input);
      if (raced !== null) return this.#resolveExisting(input, raced);
      throw error;
    }

    return {
      ...(await this.#loadAcceptance(run.id)),
      reservation: reservationResult.reservation,
      duplicate: false,
    };
  }

  async getRun(runId: string): Promise<AiRun | null> {
    assertIdentifier(runId, "runId");
    const row = await this.#database
      .prepare(
        "SELECT id, organization_id, user_id, feature_id, parent_run_id, status, settlement_status, result_reference, outcome_kind, outcome_code FROM ai_runs WHERE id = ?1",
      )
      .bind(runId)
      .first<StoredRunRow>();
    return row === null ? null : decodeRun(row);
  }

  async getDispatch(dispatchKey: string): Promise<DispatchState | null> {
    assertIdentifier(dispatchKey, "dispatchKey");
    const row = await this.#findDispatch(dispatchKey);
    return row === null ? null : decodeDispatch(row);
  }

  /**
   * Lists a bounded snapshot of locally runnable outbox rows.
   *
   * Pending rows are claimable only while their Run and Attempt are still
   * active. A queued cancelled Run is also returned so the worker can release
   * its reservation without invoking the Provider. An expired lease is
   * returned as a recovery candidate so a new worker can mark the Provider
   * outcome unknown instead of redelivering it.
   * This is intentionally an explicit local-worker seam; it does not publish
   * a Queue or change the HTTP acceptance route.
   */
  async listDispatchCandidates(
    input: DispatchCandidateQuery,
  ): Promise<readonly DispatchCandidate[]> {
    assertUtcTimestamp(input.now, "now");
    if (
      !Number.isSafeInteger(input.limit) ||
      input.limit < 1 ||
      input.limit > MAX_DISPATCH_CANDIDATES
    ) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        `limit must be between 1 and ${MAX_DISPATCH_CANDIDATES}`,
      );
    }
    const result = await this.#database
      .prepare(
        "SELECT o.id AS dispatch_id, o.run_id AS dispatch_run_id, o.attempt_id AS dispatch_attempt_id, o.dispatch_key, o.status AS dispatch_status, o.attempt_count, o.lease_token, o.lease_expires_at, o.last_error_code, r.id AS run_id, r.organization_id, r.user_id, r.feature_id, r.parent_run_id, r.status AS run_status, r.settlement_status, r.result_reference, r.outcome_kind, r.outcome_code, a.id AS attempt_id, a.run_id AS attempt_run_id, a.attempt_number, a.provider_id, a.model_id, a.status AS attempt_status, a.provider_request_id FROM ai_dispatch_outbox AS o INNER JOIN ai_runs AS r ON r.id = o.run_id INNER JOIN ai_attempts AS a ON a.id = o.attempt_id WHERE (o.status = 'pending' AND a.status = 'queued' AND r.status IN ('queued', 'running', 'streaming', 'cancelled')) OR (o.status = 'leased' AND o.lease_expires_at IS NOT NULL AND o.lease_expires_at <= ?1 AND a.status = 'running' AND r.status IN ('running', 'streaming', 'cancelled')) ORDER BY o.updated_at ASC, o.dispatch_key ASC LIMIT ?2",
      )
      .bind(input.now, input.limit)
      .all<StoredDispatchCandidateRow>();
    if (!result.success) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "dispatch candidate query failed",
      );
    }
    return result.results.map((row) => ({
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
    }));
  }

  async getRunInput(
    runId: string,
    scope: DurableRunInputReadScope,
  ): Promise<DurableRunInput | null> {
    assertIdentifier(runId, "runId");
    assertIdentifier(scope.organizationId, "runInput.organizationId");
    assertIdentifier(scope.userId, "runInput.userId");
    assertUtcTimestamp(scope.now, "runInput.now");
    const row = await this.#database
      .prepare(
        "SELECT input.run_id, input.organization_id, input.user_id, input.input_json, input.retention_expires_at, input.created_at FROM ai_run_inputs AS input INNER JOIN ai_runs AS run ON run.id = input.run_id WHERE input.run_id = ?1 AND input.organization_id = ?2 AND input.user_id = ?3 AND run.organization_id = ?2 AND run.user_id = ?3 AND input.retention_expires_at > ?4",
      )
      .bind(runId, scope.organizationId, scope.userId, scope.now)
      .first<StoredRunInputRow>();
    if (row === null) return null;
    return decodeRunInput(row);
  }

  async claimDispatch(input: DispatchClaimInput): Promise<DispatchClaim | null> {
    assertIdentifier(input.dispatchKey, "dispatchKey");
    assertUtcTimestamp(input.now, "now");
    if (!Number.isSafeInteger(input.leaseDurationMs) || input.leaseDurationMs < 1) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "leaseDurationMs must be a positive safe integer",
      );
    }
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (current.status !== "pending" || !(await this.#isClaimable(input.dispatchKey))) {
      return null;
    }

    const claimToken = crypto.randomUUID();
    const leaseExpiresAt = new Date(
      Date.parse(input.now) + input.leaseDurationMs,
    ).toISOString();
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?2 AND o.status = 'pending' AND a.status = 'queued' AND a.run_id = o.run_id AND r.id = o.run_id AND r.status IN ('queued', 'running', 'streaming')) THEN 1 ELSE 0 END",
          )
          .bind(guardId, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_dispatch_outbox SET status = 'leased', attempt_count = attempt_count + 1, lease_token = ?1, lease_expires_at = ?2, updated_at = ?3 WHERE dispatch_key = ?4 AND status = 'pending'",
          )
          .bind(claimToken, leaseExpiresAt, input.now, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_attempts SET status = 'running', updated_at = ?1 WHERE id = (SELECT attempt_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2) AND status = 'queued'",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_runs SET status = 'running', updated_at = ?1, version = version + 1 WHERE id = (SELECT run_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2) AND status = 'queued'",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
          .bind(guardId),
      ]);
    } catch (error) {
      const latest = await this.#findDispatch(input.dispatchKey);
      if (latest !== null && !(await this.#isClaimable(input.dispatchKey))) return null;
      throw error;
    }

    const dispatch = await this.getDispatch(input.dispatchKey);
    const attempt = dispatch === null ? null : await this.#findAttempt(dispatch.attemptId);
    if (dispatch === null || attempt === null || dispatch.leaseToken !== claimToken) {
      throw new DurableAiRepositoryError("CORRUPT_STATE", "dispatch claim state is invalid");
    }
    return { dispatch, attempt: decodeAttempt(attempt), claimToken };
  }

  async releaseDispatch(
    input: DispatchLeaseInput,
    errorCode: DispatchRetryableErrorCode,
  ): Promise<boolean> {
    assertLeaseInput(input);
    if (!DISPATCH_RETRYABLE_ERROR_CODES.includes(errorCode)) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "dispatch error code is not retryable",
      );
    }
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (
      current.status !== "leased" ||
      current.lease_token !== input.claimToken ||
      !isLeaseActive(current.lease_expires_at, input.now)
    ) {
      return false;
    }
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?2 AND o.status = 'leased' AND o.lease_token = ?3 AND o.lease_expires_at > ?4 AND a.status = 'running' AND a.run_id = o.run_id AND r.id = o.run_id AND r.status IN ('queued', 'running', 'streaming')) THEN 1 ELSE 0 END",
          )
          .bind(guardId, input.dispatchKey, input.claimToken, input.now),
        this.#database
          .prepare(
            "UPDATE ai_dispatch_outbox SET status = 'pending', lease_token = NULL, lease_expires_at = NULL, last_error_code = ?1, updated_at = ?2 WHERE dispatch_key = ?3 AND status = 'leased' AND lease_token = ?4 AND lease_expires_at > ?5",
          )
          .bind(errorCode, input.now, input.dispatchKey, input.claimToken, input.now),
        this.#database
          .prepare(
            "UPDATE ai_attempts SET status = 'queued', updated_at = ?1 WHERE id = (SELECT attempt_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2) AND status = 'running'",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
          .bind(guardId),
      ]);
      return true;
    } catch {
      return false;
    }
  }

  async markDispatchUnknown(input: DispatchUnknownInput): Promise<boolean> {
    assertLeaseInput(input);
    return this.#markDispatchUnknown(input, false);
  }

  async markExpiredDispatchUnknown(input: ExpiredDispatchInput): Promise<boolean> {
    return this.#markDispatchUnknown(input, true);
  }

  /**
   * Closes a queued dispatch whose Run was cancelled before claim. This keeps
   * the low-level claim contract terminal-safe while giving the local worker a
   * single atomic path to release the reservation without invoking a Provider.
   */
  async releaseCancelledDispatch(input: CancelledDispatchInput): Promise<boolean> {
    assertIdentifier(input.dispatchKey, "dispatchKey");
    assertUtcTimestamp(input.now, "now");
    validateCancelledReleaseUsageEvent(input.usageEvent);
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (current.status !== "pending") return false;
    const [run, attempt] = await Promise.all([
      this.getRun(current.run_id),
      this.#findAttempt(current.attempt_id),
    ]);
    if (run === null || attempt === null) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "cancelled dispatch rows are incomplete",
      );
    }
    if (
      run.status !== "cancelled" ||
      run.settlementStatus !== "not_started" ||
      attempt.status !== "queued"
    ) {
      return false;
    }
    validateCancelledReleaseScope(input.usageEvent, run, attempt);
    await this.#principalStateTablesPresent();
    try {
      const transition = await this.#usage.applyEventWithAtomicStatements(
        `reservation:${run.id}`,
        input.usageEvent,
        () =>
          releaseCancelledDispatchStatements(this.#database, {
            dispatchKey: input.dispatchKey,
            now: input.now,
            run,
            attemptId: attempt.id,
            providerRequestId: input.usageEvent.providerRequestId,
          }),
      );
      return !transition.duplicate;
    } catch {
      return false;
    }
  }

  /**
   * The old completion API had no Usage event and could leave a Run and
   * reservation unfinished. Keep the symbol for source compatibility, but
   * fail closed so callers must use finalizeDispatch instead.
   */
  async completeDispatch(_input: CompleteDispatchInput): Promise<boolean> {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "completeDispatch is retired; use finalizeDispatch with a Usage event",
    );
  }

  async #markDispatchUnknown(
    input: DispatchUnknownInput | ExpiredDispatchInput,
    expired: boolean,
  ): Promise<boolean> {
    assertIdentifier(input.dispatchKey, "dispatchKey");
    assertUtcTimestamp(input.now, "now");
    validateUnknownUsageEvent(input.usageEvent);
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    const leaseIsExpired =
      current.lease_expires_at !== null && !isLeaseActive(current.lease_expires_at, input.now);
    if (
      current.status !== "leased" ||
      (input.claimToken !== undefined && current.lease_token !== input.claimToken) ||
      (expired ? !leaseIsExpired : !isLeaseActive(current.lease_expires_at, input.now))
    ) {
      return false;
    }

    const [run, attempt] = await Promise.all([
      this.getRun(current.run_id),
      this.#findAttempt(current.attempt_id),
    ]);
    if (run === null || attempt === null) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "dispatch unknown rows are incomplete",
      );
    }
    if (
      run.status !== "running" &&
      run.status !== "streaming" &&
      run.status !== "cancelled"
    ) {
      return false;
    }
    if (run.settlementStatus !== "not_started" || attempt.status !== "running") {
      return false;
    }
    validateUnknownUsageScope(input.usageEvent, run, attempt);

    try {
      const transition = await this.#usage.applyEventWithAtomicStatements(
        `reservation:${run.id}`,
        input.usageEvent,
        () =>
          markDispatchUnknownStatements(this.#database, {
            dispatchKey: input.dispatchKey,
            claimToken: input.claimToken ?? null,
            now: input.now,
            run,
            attemptId: attempt.id,
            providerRequestId: input.usageEvent.providerRequestId,
            expired,
          }),
      );
      return !transition.duplicate;
    } catch {
      return false;
    }
  }

  /**
   * Atomically closes a claimed dispatch with its terminal Usage event.
   *
   * A committed result becomes succeeded even when Provider Usage is unknown.
   * Settlement stays reconciliation_pending until reconcileRun confirms the
   * cost, and the result remains readable (D-4-3). Refusal, empty output, and
   * other terminal failures release the user credit. The lease must still be
   * active, so an expired worker cannot finalize or duplicate a Provider call.
   */
  async finalizeDispatch(input: FinalizeDispatchInput): Promise<boolean> {
    assertLeaseInput(input);
    validateFinalizeDispatchInput(input);
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (
      current.status !== "leased" ||
      current.lease_token !== input.claimToken ||
      !isLeaseActive(current.lease_expires_at, input.now)
    ) {
      return false;
    }

    const [run, attempt] = await Promise.all([
      this.getRun(current.run_id),
      this.#findAttempt(current.attempt_id),
    ]);
    if (run === null || attempt === null) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "dispatch completion rows are incomplete",
      );
    }
    const preserveCancelled = isCancelledRelease(input, run);
    if (
      (!preserveCancelled && run.status !== "running" && run.status !== "streaming") ||
      (preserveCancelled && run.status !== "cancelled") ||
      run.settlementStatus !== "not_started" ||
      attempt.status !== "running"
    ) {
      return false;
    }
    validateFinalizeScope(input, run, attempt);
    const settlementStatus =
      input.usageEvent.type === "settle" || input.usageEvent.type === "release"
        ? input.usageEvent.providerUsage.status === "unknown"
          ? "reconciliation_pending"
          : "settled"
        : "reconciliation_pending";
    const resultReference = input.result?.reference ?? null;
    const result = input.result;
    const enforcePrincipalState = await this.#principalStateTablesPresent();
    const commitTimedUsageEvent = createCommitTimedUsageEvent(
      input.usageEvent,
      this.#now ?? (() => input.now),
    );

    const transition = await this.#usage.applyEventWithAtomicStatements(
      `reservation:${run.id}`,
      commitTimedUsageEvent.event,
      () =>
        finalizeDispatchStatements(this.#database, {
          dispatchKey: input.dispatchKey,
          claimToken: input.claimToken,
          now: commitTimedUsageEvent.now(),
          outcome: input.outcome,
          providerRequestId: input.providerRequestId ?? input.usageEvent.providerRequestId,
          run,
          attemptId: attempt.id,
          result,
          resultReference,
          settlementStatus,
          enforcePrincipalState: enforcePrincipalState && !preserveCancelled,
          preserveCancelled,
          requireInputRetention: input.requireInputRetention ?? result !== undefined,
        }),
    );
    return !transition.duplicate;
  }

  /**
   * Applies a previously unknown Provider cost without dispatching again.
   * Usage's reservation version and source-event receipt are the idempotency
   * gate; the Run is moved to a terminal settled state in the same D1 batch.
   */
  async reconcileRun(input: ReconcileRunInput): Promise<boolean> {
    assertIdentifier(input.runId, "runId");
    assertUtcTimestamp(input.now, "now");
    validateReconcileUsageEvent(input.event, input.runId);
    const run = await this.getRun(input.runId);
    if (run === null) {
      throw new DurableAiRepositoryError("RUN_NOT_FOUND", "run was not found");
    }
    const reservation = await this.#usage.getReservation(`reservation:${input.runId}`);
    if (reservation === null) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "run reconciliation reservation was not found",
      );
    }
    const attemptId = input.event.attemptId;
    if (typeof attemptId !== "string") {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "reconciliation Attempt is required",
      );
    }
    const attempt = await this.#findAttempt(attemptId);
    if (
      attempt === null ||
      attempt.run_id !== run.id ||
      input.event.providerCost.providerId !== attempt.provider_id ||
      input.event.providerCost.modelId !== attempt.model_id
    ) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "reconciliation Provider evidence does not match the Attempt",
      );
    }
    if (reservation.status !== "reconcile" || run.settlementStatus !== "reconciliation_pending") {
      return false;
    }
    if (reservation.intendedDisposition === "settled") {
      if (
        (run.status !== "running" &&
          run.status !== "streaming" &&
          run.status !== "succeeded") ||
        run.resultReference === null
      ) {
        throw new DurableAiRepositoryError(
          "CORRUPT_STATE",
          "successful reconciliation has no committed result",
        );
      }
    } else if (reservation.intendedDisposition === "released") {
      if (run.status === "succeeded") {
        throw new DurableAiRepositoryError(
          "CORRUPT_STATE",
          "failed reconciliation has a terminal incompatible Run",
        );
      }
    } else {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "reconciliation reservation has no intended disposition",
      );
    }

    const transition = await this.#usage.applyEventWithAtomicStatements(
      reservation.reservationId,
      input.event,
      ({ reservation: settledReservation }) =>
        reconcileRunStatements(this.#database, {
          run,
          now: input.now,
          disposition: settledReservation.intendedDisposition,
        }),
    );
    return !transition.duplicate;
  }

  async #findIdempotency(
    input: Pick<
      DurableRunAcceptanceInput,
      "organizationId" | "userId" | "operation" | "idempotencyKey"
    >,
  ): Promise<StoredIdempotencyRow | null> {
    return this.#database
      .prepare(
        "SELECT organization_id, user_id, operation, idempotency_key, payload_fingerprint, run_id FROM ai_idempotency_records WHERE organization_id = ?1 AND user_id = ?2 AND operation = ?3 AND idempotency_key = ?4",
      )
      .bind(input.organizationId, input.userId, input.operation, input.idempotencyKey)
      .first<StoredIdempotencyRow>();
  }

  async #resolveExisting(
    input: DurableRunAcceptanceInput,
    existing: StoredIdempotencyRow,
  ): Promise<DurableRunAcceptance> {
    if (input.authorization !== undefined) {
      await this.#assertAuthorization(input.authorization);
    }
    if (existing.user_id !== input.userId) {
      throw new DurableAiRepositoryError("CORRUPT_STATE", "idempotency principal is invalid");
    }
    if (existing.payload_fingerprint !== input.payloadFingerprint) {
      throw new DurableAiRepositoryError(
        "IDEMPOTENCY_PAYLOAD_CONFLICT",
        "idempotency key was reused with a different payload",
      );
    }
    if (input.inputJson !== undefined && input.inputRetentionExpiresAt !== undefined) {
      const storedInput = await this.getRunInput(existing.run_id, {
        organizationId: input.organizationId,
        userId: input.userId,
        now: input.acceptedAt,
      });
      if (storedInput === null || storedInput.inputJson !== input.inputJson) {
        throw new DurableAiRepositoryError(
          "CORRUPT_STATE",
          "durable input is missing or does not match the idempotent request",
        );
      }
    }
    return { ...(await this.#loadAcceptance(existing.run_id)), duplicate: true };
  }

  async #assertAuthorization(snapshot: AiAuthorizationSnapshot): Promise<void> {
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        authorizationGuardStatement(this.#database, guardId, snapshot),
        this.#database
          .prepare("DELETE FROM tenant_transaction_guards WHERE id = ?1")
          .bind(guardId),
      ]);
    } catch {
      throw new DurableAiRepositoryError(
        "AUTHORIZATION_CONFLICT",
        "session or membership is no longer active",
      );
    }
  }

  async #loadAcceptance(runId: string): Promise<Omit<DurableRunAcceptance, "duplicate">> {
    const run = await this.getRun(runId);
    const attemptRow = await this.#findAttemptByRun(runId, 1);
    const dispatchRow = await this.#database
      .prepare(
        "SELECT id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code FROM ai_dispatch_outbox WHERE run_id = ?1",
      )
      .bind(runId)
      .first<StoredDispatchRow>();
    const reservation = await this.#usage.getReservation(`reservation:${runId}`);
    if (run === null || attemptRow === null || dispatchRow === null || reservation === null) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "durable run acceptance rows are incomplete",
      );
    }
    return {
      run,
      attempt: decodeAttempt(attemptRow),
      dispatch: decodeDispatch(dispatchRow),
      reservation,
    };
  }

  async #findAttemptByRun(runId: string, attemptNumber: number): Promise<StoredAttemptRow | null> {
    return this.#database
      .prepare(
        "SELECT id, run_id, attempt_number, provider_id, model_id, status, provider_request_id FROM ai_attempts WHERE run_id = ?1 AND attempt_number = ?2",
      )
      .bind(runId, attemptNumber)
      .first<StoredAttemptRow>();
  }

  async #findAttempt(attemptId: string): Promise<StoredAttemptRow | null> {
    return this.#database
      .prepare(
        "SELECT id, run_id, attempt_number, provider_id, model_id, status, provider_request_id FROM ai_attempts WHERE id = ?1",
      )
      .bind(attemptId)
      .first<StoredAttemptRow>();
  }

  async #findDispatch(dispatchKey: string): Promise<StoredDispatchRow | null> {
    return this.#database
      .prepare(
        "SELECT id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code FROM ai_dispatch_outbox WHERE dispatch_key = ?1",
      )
      .bind(dispatchKey)
      .first<StoredDispatchRow>();
  }

  async #isClaimable(dispatchKey: string): Promise<boolean> {
    const row = await this.#database
      .prepare(
        "SELECT 1 AS claimable FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?1 AND o.status = 'pending' AND a.status = 'queued' AND a.run_id = o.run_id AND r.id = o.run_id AND r.status IN ('queued', 'running', 'streaming') LIMIT 1",
      )
      .bind(dispatchKey)
      .first<{ claimable: number }>();
    return row?.claimable === 1;
  }

  /** Production finalization requires the complete tenant lifecycle schema. */
  async #principalStateTablesPresent(): Promise<boolean> {
    const result = await this.#database
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('user_account_states', 'organization_states', 'membership_states')",
      )
      .all<{ name: string }>();
    if (!result.success) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "principal lifecycle schema probe failed",
      );
    }
    const tableCount = new Set(result.results.map((row) => row.name)).size;
    if (tableCount !== 3) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "principal lifecycle schema is incomplete",
      );
    }
    return true;
  }
}

export function createDurableAiRepository(
  database: D1Database,
  options: DurableAiRepositoryOptions = {},
): DurableAiRepository {
  return new DurableAiRepository(database, options);
}

function validateAcceptanceInput(input: DurableRunAcceptanceInput): void {
  if (typeof input !== "object" || input === null) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "acceptance input must be an object");
  }
  for (const [key, value] of Object.entries({
    organizationId: input.organizationId,
    userId: input.userId,
    featureId: input.featureId,
    operation: input.operation,
    idempotencyKey: input.idempotencyKey,
    payloadFingerprint: input.payloadFingerprint,
    providerId: input.providerId,
    modelId: input.modelId,
  })) {
    assertIdentifier(value, key);
  }
  assertUtcTimestamp(input.acceptedAt, "acceptedAt");
  const hasInputJson = input.inputJson !== undefined;
  const hasInputRetention = input.inputRetentionExpiresAt !== undefined;
  if (hasInputJson !== hasInputRetention) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "inputJson and inputRetentionExpiresAt must be provided together",
    );
  }
  if (hasInputJson && hasInputRetention) {
    assertDurableInputJson(input.inputJson);
    assertUtcTimestamp(input.inputRetentionExpiresAt, "inputRetentionExpiresAt");
    if (Date.parse(input.inputRetentionExpiresAt) <= Date.parse(input.acceptedAt)) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "inputRetentionExpiresAt must be after acceptedAt",
      );
    }
  }
  if (input.authorization !== undefined) {
    validateAuthorizationSnapshot(input.authorization);
    if (
      input.authorization.organizationId !== input.organizationId ||
      input.authorization.userId !== input.userId ||
      input.authorization.nowEpochMs !== Date.parse(input.acceptedAt)
    ) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "authorization snapshot does not match the acceptance scope",
      );
    }
  }
  if (typeof input.usage !== "object" || input.usage === null) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "usage input is invalid");
  }
  const reservation = input.usage.reservation;
  if (typeof reservation !== "object" || reservation === null) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "reservation input is invalid");
  }
}

function assertDurableInputJson(value: unknown): asserts value is string {
  if (typeof value !== "string") {
    throw new DurableAiRepositoryError("INVALID_INPUT", "inputJson must be a string");
  }
  if (new TextEncoder().encode(value).byteLength > MAX_DURABLE_INPUT_BYTES) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "inputJson is too large");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(value) as unknown;
  } catch {
    throw new DurableAiRepositoryError("INVALID_INPUT", "inputJson must be valid JSON");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "inputJson must contain an object");
  }
}

function validateAuthorizationSnapshot(snapshot: AiAuthorizationSnapshot): void {
  for (const [field, value] of Object.entries({
    sessionId: snapshot.sessionId,
    userId: snapshot.userId,
    organizationId: snapshot.organizationId,
    memberId: snapshot.memberId,
  })) {
    assertIdentifier(value, `authorization.${field}`);
  }
  for (const [field, value] of Object.entries({
    nowEpochMs: snapshot.nowEpochMs,
    sessionExpiresAt: snapshot.sessionExpiresAt,
    sessionCreatedAt: snapshot.sessionCreatedAt,
    sessionUpdatedAt: snapshot.sessionUpdatedAt,
    userStateVersion: snapshot.userStateVersion,
    organizationStateVersion: snapshot.organizationStateVersion,
    membershipStateVersion: snapshot.membershipStateVersion,
  })) {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        `authorization.${field} is invalid`,
      );
    }
  }
  if (
    snapshot.userStateVersion < 1 ||
    snapshot.organizationStateVersion < 1 ||
    snapshot.membershipStateVersion < 1 ||
    snapshot.sessionExpiresAt <= snapshot.nowEpochMs ||
    snapshot.sessionCreatedAt <= snapshot.nowEpochMs - AI_SESSION_ABSOLUTE_MS ||
    snapshot.sessionUpdatedAt <= snapshot.nowEpochMs - AI_SESSION_IDLE_MS
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "authorization snapshot is expired or invalid",
    );
  }
}

function authorizationGuardStatement(
  database: D1Database,
  guardId: string,
  snapshot: AiAuthorizationSnapshot,
): D1PreparedStatement {
  return database
    .prepare(
      `INSERT INTO tenant_transaction_guards (id, assertion)
       SELECT ?1, CASE WHEN EXISTS (
         SELECT 1
           FROM session
           JOIN user ON user.id = session.user_id
           JOIN user_account_states AS user_state
             ON user_state.user_id = user.id
           JOIN organization_states AS organization_state
             ON organization_state.organization_id = ?11
           JOIN member
             ON member.organization_id = ?11
            AND member.user_id = ?3
           JOIN membership_states AS membership_state
             ON membership_state.member_id = member.id
          WHERE session.id = ?2
            AND session.user_id = ?3
            AND session.expires_at = ?4
            AND session.created_at = ?5
            AND session.updated_at = ?6
            AND session.expires_at > ?7
            AND session.created_at > ?8
            AND session.updated_at > ?9
            AND user.email_verified = 1
            AND user_state.status = 'active'
            AND user_state.version = ?10
            AND organization_state.status = 'active'
            AND organization_state.version = ?12
            AND member.id = ?13
            AND member.organization_id = ?11
            AND member.user_id = ?3
            AND member.role IN ('owner', 'admin', 'member')
            AND membership_state.organization_id = member.organization_id
            AND membership_state.user_id = member.user_id
            AND membership_state.status = 'active'
            AND membership_state.version = ?14
            AND (SELECT COUNT(*)
                   FROM member AS duplicate_member
                  WHERE duplicate_member.organization_id = ?11
                    AND duplicate_member.user_id = ?3) = 1
            AND (SELECT COUNT(*)
                   FROM membership_states AS duplicate_state
                  WHERE duplicate_state.member_id = member.id) = 1
       ) THEN 1 ELSE 0 END`,
    )
    .bind(
      guardId,
      snapshot.sessionId,
      snapshot.userId,
      snapshot.sessionExpiresAt,
      snapshot.sessionCreatedAt,
      snapshot.sessionUpdatedAt,
      snapshot.nowEpochMs,
      snapshot.nowEpochMs - AI_SESSION_ABSOLUTE_MS,
      snapshot.nowEpochMs - AI_SESSION_IDLE_MS,
      snapshot.userStateVersion,
      snapshot.organizationId,
      snapshot.organizationStateVersion,
      snapshot.memberId,
      snapshot.membershipStateVersion,
    );
}

function isAuthorizationGuardFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes("tenant_transaction_guards");
}

function decodeRunInput(row: StoredRunInputRow): DurableRunInput {
  assertIdentifier(row.run_id, "runInput.run_id");
  assertIdentifier(row.organization_id, "runInput.organization_id");
  assertIdentifier(row.user_id, "runInput.user_id");
  assertDurableInputJson(row.input_json);
  assertUtcTimestamp(row.retention_expires_at, "runInput.retention_expires_at");
  assertUtcTimestamp(row.created_at, "runInput.created_at");
  if (Date.parse(row.retention_expires_at) <= Date.parse(row.created_at)) {
    throw new DurableAiRepositoryError(
      "CORRUPT_STATE",
      "stored run input retention has expired before creation",
    );
  }
  return {
    runId: row.run_id,
    organizationId: row.organization_id,
    userId: row.user_id,
    inputJson: row.input_json,
    retentionExpiresAt: row.retention_expires_at,
    createdAt: row.created_at,
  };
}

function assertLeaseInput(input: DispatchLeaseInput): void {
  assertIdentifier(input.dispatchKey, "dispatchKey");
  assertIdentifier(input.claimToken, "claimToken");
  assertUtcTimestamp(input.now, "now");
}

function assertIdentifier(value: unknown, field: string): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > 256) {
    throw new DurableAiRepositoryError("INVALID_INPUT", `${field} is invalid`);
  }
}

function assertUtcTimestamp(value: unknown, field: string): asserts value is string {
  assertIdentifier(value, field);
  const parsed = Date.parse(value);
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString() !== value
  ) {
    throw new DurableAiRepositoryError("INVALID_INPUT", `${field} must be a UTC timestamp`);
  }
}

function isLeaseActive(leaseExpiresAt: string | null, now: string): boolean {
  return leaseExpiresAt !== null && Date.parse(leaseExpiresAt) > Date.parse(now);
}

function dispatchDisposition(outcome: DispatchRunOutcome): "succeeded" | "failed" {
  return outcome.kind === "completed" ? "succeeded" : "failed";
}

/**
 * Defers the trusted finalization clock until Usage has completed its own
 * asynchronous reservation read. The same cached timestamp is then used by
 * the Usage event and the AI transaction guard, so an expiry observed during
 * either pre-read aborts the whole D1 batch.
 */
function createCommitTimedUsageEvent(
  event: UsageEvent,
  trustedNow: () => string,
): { readonly event: UsageEvent; readonly now: () => string } {
  let committedAt: string | null = null;
  const now = (): string => {
    if (committedAt === null) {
      const candidate = trustedNow();
      assertUtcTimestamp(candidate, "commitNow");
      committedAt = candidate;
    }
    return committedAt;
  };
  const commitTimedEvent = { ...event } as UsageEvent;
  Object.defineProperty(commitTimedEvent, "occurredAt", {
    configurable: false,
    enumerable: true,
    get: now,
  });
  return { event: commitTimedEvent, now };
}

function validateFinalizeDispatchInput(input: FinalizeDispatchInput): void {
  if (!isDispatchRunOutcome(input.outcome)) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "dispatch outcome is invalid");
  }
  if (
    input.providerRequestId !== undefined &&
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(input.providerRequestId)
  ) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "providerRequestId is invalid");
  }
  if (dispatchDisposition(input.outcome) === "succeeded") {
    if (input.usageEvent.type !== "settle" || input.result === undefined) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "successful dispatch requires a settle event and result",
      );
    }
    validateResultInput(input.result, input.now);
  } else if (input.usageEvent.type !== "release" || input.result !== undefined) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "failed dispatch requires a release event and no result",
    );
  } else if (
    input.outcome.kind === "refused" &&
    input.usageEvent.reason !== "refused"
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "refusal releases the user credit",
    );
  }
}

function isCancelledRelease(input: FinalizeDispatchInput, run: AiRun): boolean {
  return (
    run.status === "cancelled" &&
    input.outcome.kind === "failed" &&
    input.result === undefined &&
    input.usageEvent.type === "release" &&
    input.usageEvent.reason === "cancelled" &&
    input.usageEvent.providerUsage.status === "known"
  );
}

function validateResultInput(result: AiRunResultInput, now: string): void {
  if (
    typeof result.reference !== "string" ||
    result.reference.length > MAX_RESULT_REFERENCE_LENGTH ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u.test(result.reference)
  ) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "result reference is invalid");
  }
  if (
    typeof result.content !== "string" ||
    result.content.trim().length === 0 ||
    result.content.length > MAX_RESULT_CONTENT_CODE_UNITS ||
    new TextEncoder().encode(result.content).byteLength > MAX_RESULT_CONTENT_BYTES
  ) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "result content is invalid");
  }
  assertUtcTimestamp(result.retentionExpiresAt, "result.retentionExpiresAt");
  if (Date.parse(result.retentionExpiresAt) <= Date.parse(now)) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "result retention must be after finalization",
    );
  }
}

function validateFinalizeScope(
  input: FinalizeDispatchInput,
  run: AiRun,
  attempt: StoredAttemptRow,
): void {
  if (
    attempt.run_id !== run.id ||
    input.usageEvent.runId !== run.id ||
    input.usageEvent.organizationId !== run.organizationId ||
    input.usageEvent.userId !== run.userId ||
    input.usageEvent.featureId !== run.featureId ||
    input.usageEvent.attemptId !== attempt.id
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "dispatch completion scope does not match the Run and Attempt",
    );
  }
  const eventProviderRequestId = input.usageEvent.providerRequestId;
  if (
    input.providerRequestId !== undefined &&
    eventProviderRequestId !== input.providerRequestId
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "Provider request ID does not match the Usage event",
    );
  }
  if (
    (input.usageEvent.type === "settle" || input.usageEvent.type === "release") &&
    input.usageEvent.providerUsage.status === "known" &&
    (input.usageEvent.providerUsage.cost.providerId !== attempt.provider_id ||
      input.usageEvent.providerUsage.cost.modelId !== attempt.model_id)
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "Usage Provider evidence does not match the Attempt",
    );
  }
  if (run.resultReference !== null && input.result?.reference !== run.resultReference) {
    throw new DurableAiRepositoryError(
      "CORRUPT_STATE",
      "stored result reference does not match the completion result",
    );
  }
}

function validateReconcileUsageEvent(event: ReconcileUsageEvent, runId: string): void {
  if (
    event.type !== "reconcile" ||
    event.runId !== runId ||
    typeof event.attemptId !== "string" ||
    event.attemptId.trim().length === 0
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "reconciliation event scope is invalid",
    );
  }
}

function validateUnknownUsageEvent(event: DispatchUnknownUsageEvent): void {
  if (event.type !== "release" || event.providerUsage.status !== "unknown") {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "dispatch unknown transition requires a release event with unknown Provider usage",
    );
  }
  assertIdentifier(event.sourceEventKey, "usageEvent.sourceEventKey");
  assertIdentifier(event.runId, "usageEvent.runId");
  assertIdentifier(event.organizationId, "usageEvent.organizationId");
  assertIdentifier(event.featureId, "usageEvent.featureId");
  assertIdentifier(event.attemptId, "usageEvent.attemptId");
  if (event.providerRequestId !== null) {
    if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(event.providerRequestId)) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "usageEvent.providerRequestId is invalid",
      );
    }
  }
  assertUtcTimestamp(event.occurredAt, "usageEvent.occurredAt");
}

function validateUnknownUsageScope(
  event: DispatchUnknownUsageEvent,
  run: AiRun,
  attempt: StoredAttemptRow,
): void {
  if (
    attempt.run_id !== run.id ||
    event.runId !== run.id ||
    event.organizationId !== run.organizationId ||
    event.userId !== run.userId ||
    event.featureId !== run.featureId ||
    event.attemptId !== attempt.id ||
    (attempt.provider_request_id !== null &&
      event.providerRequestId !== attempt.provider_request_id)
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "dispatch unknown Usage scope does not match the Run and Attempt",
    );
  }
}

function validateCancelledReleaseUsageEvent(event: ReleaseUsageEvent): void {
  if (event.type !== "release" || event.reason !== "cancelled" || event.providerUsage.status !== "known") {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "cancelled dispatch release requires a known Usage event",
    );
  }
  assertIdentifier(event.sourceEventKey, "usageEvent.sourceEventKey");
  assertIdentifier(event.runId, "usageEvent.runId");
  assertIdentifier(event.organizationId, "usageEvent.organizationId");
  assertIdentifier(event.featureId, "usageEvent.featureId");
  assertIdentifier(event.attemptId, "usageEvent.attemptId");
  if (event.providerRequestId !== null) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "cancelled dispatch cannot have a Provider request ID",
    );
  }
  assertUtcTimestamp(event.occurredAt, "usageEvent.occurredAt");
}

function validateCancelledReleaseScope(
  event: ReleaseUsageEvent,
  run: AiRun,
  attempt: StoredAttemptRow,
): void {
  if (
    attempt.run_id !== run.id ||
    event.runId !== run.id ||
    event.organizationId !== run.organizationId ||
    event.userId !== run.userId ||
    event.featureId !== run.featureId ||
    event.attemptId !== attempt.id ||
    event.providerUsage.status !== "known" ||
    event.providerUsage.cost.providerId !== attempt.provider_id ||
    event.providerUsage.cost.modelId !== attempt.model_id
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "cancelled dispatch Usage scope does not match the Run and Attempt",
    );
  }
}

interface MarkDispatchUnknownStatementInput {
  readonly dispatchKey: string;
  readonly claimToken: string | null;
  readonly now: string;
  readonly run: AiRun;
  readonly attemptId: string;
  readonly providerRequestId: string | null;
  readonly expired: boolean;
}

function releaseCancelledDispatchStatements(
  database: D1Database,
  input: {
    readonly dispatchKey: string;
    readonly now: string;
    readonly run: AiRun;
    readonly attemptId: string;
    readonly providerRequestId: string | null;
  },
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  return [
    database
      .prepare(
        "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?2 AND o.status = 'pending' AND o.attempt_id = ?3 AND a.status = 'queued' AND a.run_id = o.run_id AND r.id = o.run_id AND r.organization_id = ?4 AND r.user_id = ?5 AND r.status = 'cancelled' AND r.settlement_status = 'not_started') THEN 1 ELSE 0 END",
      )
      .bind(guardId, input.dispatchKey, input.attemptId, input.run.organizationId, input.run.userId),
    database
      .prepare(
        "UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'pending'",
      )
      .bind(input.now, input.dispatchKey),
    database
      .prepare(
        "UPDATE ai_attempts SET status = 'failed', provider_request_id = COALESCE(?1, provider_request_id), updated_at = ?2 WHERE id = ?3 AND run_id = ?4 AND status = 'queued'",
      )
      .bind(input.providerRequestId, input.now, input.attemptId, input.run.id),
    database
      .prepare(
        "UPDATE ai_runs SET status = 'cancelled', settlement_status = 'settled', updated_at = ?1, version = version + 1 WHERE id = ?2 AND status = 'cancelled' AND settlement_status = 'not_started'",
      )
      .bind(input.now, input.run.id),
    database
      .prepare(
        "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, COALESCE(MAX(sequence), 0) + 1, 'cancelled', 'cancelled', '{}', ?3 FROM ai_run_events WHERE run_id = ?2",
      )
      .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, input.now),
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  ];
}

function markDispatchUnknownStatements(
  database: D1Database,
  input: MarkDispatchUnknownStatementInput,
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  const leasePredicate = input.expired ? "o.lease_expires_at <= ?5" : "o.lease_expires_at > ?5";
  return [
    database
      .prepare(
        `INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?2 AND o.attempt_id = ?3 AND o.status = 'leased' AND (?4 IS NULL OR o.lease_token = ?4) AND ${leasePredicate} AND a.status = 'running' AND a.run_id = o.run_id AND r.id = o.run_id AND r.organization_id = ?6 AND r.user_id = ?7 AND r.status IN ('running', 'streaming', 'cancelled') AND r.settlement_status = 'not_started') THEN 1 ELSE 0 END`,
      )
      .bind(
        guardId,
        input.dispatchKey,
        input.attemptId,
        input.claimToken,
        input.now,
        input.run.organizationId,
        input.run.userId,
      ),
    database
      .prepare(
        `UPDATE ai_dispatch_outbox SET status = 'unknown', lease_token = NULL, lease_expires_at = NULL, last_error_code = 'provider_acceptance_unknown', updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND (?3 IS NULL OR lease_token = ?3) AND ${input.expired ? "lease_expires_at <= ?1" : "lease_expires_at > ?1"}`,
      )
      .bind(input.now, input.dispatchKey, input.claimToken),
    database
      .prepare(
        "UPDATE ai_attempts SET status = 'unknown', provider_request_id = COALESCE(?1, provider_request_id), updated_at = ?2 WHERE id = ?3 AND run_id = ?4 AND status = 'running'",
      )
      .bind(input.providerRequestId, input.now, input.attemptId, input.run.id),
    database
      .prepare(
        "UPDATE ai_runs SET settlement_status = 'reconciliation_pending', updated_at = ?1, version = version + 1 WHERE id = ?2 AND status IN ('running', 'streaming', 'cancelled') AND settlement_status = 'not_started'",
      )
      .bind(input.now, input.run.id),
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  ];
}

interface FinalizeDispatchStatementInput {
  readonly dispatchKey: string;
  readonly claimToken: string;
  readonly now: string;
  readonly outcome: DispatchRunOutcome;
  readonly providerRequestId: string | null;
  readonly run: AiRun;
  readonly attemptId: string;
  readonly result: AiRunResultInput | undefined;
  readonly resultReference: string | null;
  readonly settlementStatus: "settled" | "reconciliation_pending";
  readonly enforcePrincipalState: boolean;
  readonly preserveCancelled: boolean;
  readonly requireInputRetention: boolean;
}

function finalizeDispatchStatements(
  database: D1Database,
  input: FinalizeDispatchStatementInput,
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  const principalStatePredicate = input.enforcePrincipalState
    ? `
              AND EXISTS (
                SELECT 1
                  FROM user_account_states AS user_state
                  JOIN organization_states AS organization_state
                    ON organization_state.organization_id = r.organization_id
                  JOIN member AS member_state
                    ON member_state.organization_id = r.organization_id
                   AND member_state.user_id = r.user_id
                  JOIN membership_states AS membership_state
                    ON membership_state.member_id = member_state.id
                 WHERE user_state.user_id = r.user_id
                   AND user_state.status = 'active'
                   AND organization_state.status = 'active'
                   AND member_state.role IN ('owner', 'admin', 'member')
                   AND membership_state.organization_id = r.organization_id
                   AND membership_state.user_id = r.user_id
                   AND membership_state.status = 'active'
                   AND (SELECT COUNT(*)
                          FROM member AS duplicate_member
                         WHERE duplicate_member.organization_id = r.organization_id
                           AND duplicate_member.user_id = r.user_id) = 1
                   AND (SELECT COUNT(*)
                          FROM membership_states AS duplicate_state
                         WHERE duplicate_state.member_id = member_state.id) = 1
              )`
    : "";
  const inputRetentionPredicate = input.requireInputRetention
    ? `
              AND EXISTS (
                SELECT 1
                  FROM ai_run_inputs AS input_state
                 WHERE input_state.run_id = r.id
                   AND input_state.organization_id = r.organization_id
                   AND input_state.user_id = r.user_id
                   AND input_state.retention_expires_at > ?5
              )`
    : "";
  const resultRetentionPredicate = input.result !== undefined
    ? " AND ?8 > ?5"
    : "";
  const runStatusPredicate = input.preserveCancelled
    ? "r.status IN ('running', 'streaming', 'cancelled')"
    : "r.status IN ('running', 'streaming')";
  const guard = database.prepare(
    `INSERT INTO ai_dispatch_transaction_guards (id, assertion)
     SELECT ?1, CASE WHEN EXISTS (
       SELECT 1
         FROM ai_dispatch_outbox o
         INNER JOIN ai_attempts a ON a.id = o.attempt_id
         INNER JOIN ai_runs r ON r.id = o.run_id
        WHERE o.dispatch_key = ?2
          AND o.attempt_id = ?3
          AND o.status = 'leased'
          AND o.lease_token = ?4
          AND o.lease_expires_at > ?5
          AND a.status = 'running'
          AND a.run_id = o.run_id
          AND r.id = o.run_id
          AND r.organization_id = ?6
          AND r.user_id = ?7
          AND ${runStatusPredicate}
          AND r.settlement_status = 'not_started'${principalStatePredicate}${inputRetentionPredicate}${resultRetentionPredicate}
     ) THEN 1 ELSE 0 END`,
  );
  const guardParameters = [
    guardId,
    input.dispatchKey,
    input.attemptId,
    input.claimToken,
    input.now,
    input.run.organizationId,
    input.run.userId,
  ];
  if (input.result !== undefined) guardParameters.push(input.result.retentionExpiresAt);
  const statements: D1PreparedStatement[] = [
    guard.bind(...guardParameters),
  ];
  if (input.result !== undefined) {
    statements.push(
      database
        .prepare(
          "INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(
          input.run.id,
          input.run.organizationId,
          input.run.userId,
          input.result.reference,
          input.result.content,
          input.result.retentionExpiresAt,
          input.now,
        ),
    );
  }
  statements.push(
    database
      .prepare(
        "UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3",
      )
      .bind(input.now, input.dispatchKey, input.claimToken),
    database
      .prepare(
        "UPDATE ai_attempts SET status = ?1, provider_request_id = COALESCE(?2, provider_request_id), updated_at = ?3 WHERE id = ?4 AND status = 'running'",
      )
      .bind(
        dispatchDisposition(input.outcome),
        input.providerRequestId,
        input.now,
        input.attemptId,
      ),
    database
      .prepare(
        "UPDATE ai_runs SET status = CASE WHEN ?7 = 1 THEN 'cancelled' WHEN ?1 = 'completed' AND ?2 = 'settled' THEN 'succeeded' WHEN ?1 <> 'completed' THEN 'failed' ELSE status END, settlement_status = ?2, outcome_kind = CASE WHEN ?7 = 1 THEN 'cancelled' ELSE ?1 END, outcome_code = CASE WHEN ?7 = 1 THEN NULL ELSE ?3 END, result_reference = COALESCE(?4, result_reference), updated_at = ?5, version = version + 1 WHERE id = ?6 AND (status IN ('running', 'streaming') OR (?7 = 1 AND status = 'cancelled')) AND settlement_status = 'not_started'",
      )
      .bind(
        input.outcome.kind,
        input.settlementStatus,
        input.outcome.code,
        input.resultReference,
        input.now,
        input.run.id,
        input.preserveCancelled ? 1 : 0,
      ),
  );
  if (input.preserveCancelled || input.outcome.kind !== "completed" || input.settlementStatus === "settled") {
    const eventType = input.preserveCancelled
      ? "cancelled"
      : input.outcome.kind === "completed"
        ? "completed"
        : "failed";
    const eventStatus = input.preserveCancelled
      ? "cancelled"
      : input.outcome.kind === "completed"
        ? "succeeded"
        : "failed";
    statements.push(
      database
        .prepare(
          "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, COALESCE(MAX(sequence), 0) + 1, ?3, ?4, '{}', ?5 FROM ai_run_events WHERE run_id = ?2",
        )
        .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, eventType, eventStatus, input.now),
    );
  }
  statements.push(
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  );
  return statements;
}

function reconcileRunStatements(
  database: D1Database,
  input: {
    readonly run: AiRun;
    readonly now: string;
    readonly disposition: "settled" | "released" | null;
  },
): D1PreparedStatement[] {
  if (input.disposition === null) {
    throw new DurableAiRepositoryError(
      "CORRUPT_STATE",
      "reconciliation disposition is missing",
    );
  }
  const guardId = crypto.randomUUID();
  const isSettled = input.disposition === "settled";
  const guard = isSettled
    ? database
        .prepare(
          "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = ?2 AND r.settlement_status = 'reconciliation_pending' AND r.status IN ('running', 'streaming', 'succeeded') AND r.result_reference IS NOT NULL AND EXISTS (SELECT 1 FROM ai_run_results rr WHERE rr.run_id = r.id AND rr.organization_id = r.organization_id AND rr.user_id = r.user_id AND rr.result_reference = r.result_reference)) THEN 1 ELSE 0 END",
        )
        .bind(guardId, input.run.id)
    : database
        .prepare(
          "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = ?2 AND r.settlement_status = 'reconciliation_pending' AND r.status IN ('running', 'streaming', 'failed', 'cancelled')) THEN 1 ELSE 0 END",
        )
        .bind(guardId, input.run.id);
  const statements: D1PreparedStatement[] = [guard];
  statements.push(
    database
      .prepare(
        "UPDATE ai_runs SET status = ?1, settlement_status = 'settled', updated_at = ?2, version = version + 1 WHERE id = ?3 AND settlement_status = 'reconciliation_pending'",
      )
      .bind(
        isSettled ? "succeeded" : input.run.status === "cancelled" ? "cancelled" : "failed",
        input.now,
        input.run.id,
      ),
  );
  if (isSettled || input.run.status !== "failed") {
    const eventType = isSettled
      ? "completed"
      : input.run.status === "cancelled"
        ? "cancelled"
        : "failed";
    const eventStatus = isSettled
      ? "succeeded"
      : input.run.status === "cancelled"
        ? "cancelled"
        : "failed";
    statements.push(
      database
        .prepare(
          "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, COALESCE(MAX(sequence), 0) + 1, ?3, ?4, '{}', ?5 FROM ai_run_events WHERE run_id = ?2",
        )
        .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, eventType, eventStatus, input.now),
    );
  }
  statements.push(
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  );
  return statements;
}

function decodeRun(row: StoredRunRow): AiRun {
  assertIdentifier(row.id, "run.id");
  assertIdentifier(row.organization_id, "run.organization_id");
  assertIdentifier(row.user_id, "run.user_id");
  assertIdentifier(row.feature_id, "run.feature_id");
  if (
    !["queued", "running", "streaming", "succeeded", "failed", "cancelled"].includes(
      row.status,
    ) ||
    !["not_started", "settled", "reconciliation_pending"].includes(row.settlement_status)
  ) {
    throw new DurableAiRepositoryError("CORRUPT_STATE", "stored run state is invalid");
  }
  if (row.parent_run_id !== null) assertIdentifier(row.parent_run_id, "run.parent_run_id");
  if (row.result_reference !== null) assertIdentifier(row.result_reference, "run.result_reference");
  let outcome;
  try {
    outcome = parseStoredRunOutcome(row.outcome_kind, row.outcome_code);
  } catch {
    throw new DurableAiRepositoryError("CORRUPT_STATE", "stored run outcome is invalid");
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
    outcome,
  };
}

function decodeAttempt(row: StoredAttemptRow): DurableAttempt {
  assertIdentifier(row.id, "attempt.id");
  assertIdentifier(row.run_id, "attempt.run_id");
  assertIdentifier(row.provider_id, "attempt.provider_id");
  assertIdentifier(row.model_id, "attempt.model_id");
  if (
    !Number.isSafeInteger(row.attempt_number) ||
    (row.attempt_number !== 1 && row.attempt_number !== 2) ||
    !["queued", "running", "succeeded", "failed", "unknown"].includes(row.status)
  ) {
    throw new DurableAiRepositoryError("CORRUPT_STATE", "stored attempt state is invalid");
  }
  if (row.provider_request_id !== null) assertIdentifier(row.provider_request_id, "attempt.provider_request_id");
  return {
    id: row.id,
    runId: row.run_id,
    attemptNumber: row.attempt_number as 1 | 2,
    providerId: row.provider_id,
    modelId: row.model_id,
    status: row.status as DurableAttempt["status"],
    providerRequestId: row.provider_request_id,
  };
}

function decodeDispatch(row: StoredDispatchRow): DispatchState {
  assertIdentifier(row.id, "dispatch.id");
  assertIdentifier(row.run_id, "dispatch.run_id");
  assertIdentifier(row.attempt_id, "dispatch.attempt_id");
  assertIdentifier(row.dispatch_key, "dispatch.dispatch_key");
  if (
    !["pending", "leased", "completed", "unknown"].includes(row.status) ||
    !Number.isSafeInteger(row.attempt_count) ||
    row.attempt_count < 0
  ) {
    throw new DurableAiRepositoryError("CORRUPT_STATE", "stored dispatch state is invalid");
  }
  if (row.status === "leased") {
    if (row.lease_token === null || row.lease_expires_at === null) {
      throw new DurableAiRepositoryError("CORRUPT_STATE", "leased dispatch has no lease");
    }
    assertIdentifier(row.lease_token, "dispatch.lease_token");
    assertUtcTimestamp(row.lease_expires_at, "dispatch.lease_expires_at");
  } else if (row.lease_token !== null || row.lease_expires_at !== null) {
    throw new DurableAiRepositoryError("CORRUPT_STATE", "terminal dispatch still has a lease");
  }
  if (row.last_error_code !== null) assertIdentifier(row.last_error_code, "dispatch.last_error_code");
  return {
    id: row.id,
    runId: row.run_id,
    attemptId: row.attempt_id,
    dispatchKey: row.dispatch_key,
    status: row.status as DispatchStatus,
    attemptCount: row.attempt_count,
    leaseToken: row.lease_token,
    leaseExpiresAt: row.lease_expires_at,
    lastErrorCode: row.last_error_code,
  };
}
