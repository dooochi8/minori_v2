import { createRun, type AiRun } from "./run.js";
import {
  createD1UsageRepository,
  type ReserveUsageInput,
  type ReserveUsageResult,
} from "../usage/repository.js";
import type { CreateUsageReservationInput, UsageReservation } from "../usage/index.js";

export type DurableAiRepositoryErrorCode =
  | "INVALID_INPUT"
  | "IDEMPOTENCY_PAYLOAD_CONFLICT"
  | "IDEMPOTENCY_PRINCIPAL_CONFLICT"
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

export interface DispatchLeaseInput {
  readonly dispatchKey: string;
  readonly claimToken: string;
  readonly now: string;
}

export interface ExpiredDispatchInput {
  readonly dispatchKey: string;
  readonly now: string;
}

export interface CompleteDispatchInput extends DispatchLeaseInput {
  readonly outcome: "succeeded" | "failed";
  readonly providerRequestId?: string;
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

export class DurableAiRepository {
  readonly #database: D1Database;
  readonly #usage: ReturnType<typeof createD1UsageRepository>;

  constructor(database: D1Database) {
    this.#database = database;
    this.#usage = createD1UsageRepository(database);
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
        () => [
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
          this.#database
            .prepare(
              "INSERT INTO ai_attempts (id, run_id, attempt_number, provider_id, model_id, status, provider_request_id, created_at, updated_at) VALUES (?1, ?2, 1, ?3, ?4, 'queued', NULL, ?5, ?5)",
            )
            .bind(attemptId, run.id, input.providerId, input.modelId, input.acceptedAt),
          this.#database
            .prepare(
              "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) VALUES (?1, ?2, 1, 'accepted', 'queued', '{}', ?3)",
            )
            .bind(`${run.id}:event:1`, run.id, input.acceptedAt),
          this.#database
            .prepare(
              "INSERT INTO ai_dispatch_outbox (id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'pending', 0, NULL, NULL, NULL, ?5, ?5)",
            )
            .bind(dispatchId, run.id, attemptId, dispatchKey, input.acceptedAt),
        ],
      );
    } catch (error) {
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
        "SELECT id, organization_id, user_id, feature_id, parent_run_id, status, settlement_status, result_reference FROM ai_runs WHERE id = ?1",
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

  async markDispatchUnknown(input: DispatchLeaseInput): Promise<boolean> {
    assertLeaseInput(input);
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (current.status !== "leased" || current.lease_token !== input.claimToken) return false;
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3) THEN 1 ELSE 0 END",
          )
          .bind(guardId, input.dispatchKey, input.claimToken),
        this.#database
          .prepare(
            "UPDATE ai_dispatch_outbox SET status = 'unknown', lease_token = NULL, lease_expires_at = NULL, last_error_code = 'provider_acceptance_unknown', updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3",
          )
          .bind(input.now, input.dispatchKey, input.claimToken),
        this.#database
          .prepare(
            "UPDATE ai_attempts SET status = 'unknown', updated_at = ?1 WHERE id = (SELECT attempt_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2) AND status = 'running'",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_runs SET settlement_status = 'reconciliation_pending', updated_at = ?1, version = version + 1 WHERE id = (SELECT run_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2)",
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

  async markExpiredDispatchUnknown(input: ExpiredDispatchInput): Promise<boolean> {
    assertIdentifier(input.dispatchKey, "dispatchKey");
    assertUtcTimestamp(input.now, "now");
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (
      current.status !== "leased" ||
      current.lease_expires_at === null ||
      Date.parse(current.lease_expires_at) > Date.parse(input.now)
    ) {
      return false;
    }
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox o INNER JOIN ai_attempts a ON a.id = o.attempt_id INNER JOIN ai_runs r ON r.id = o.run_id WHERE o.dispatch_key = ?2 AND o.status = 'leased' AND o.lease_expires_at <= ?3 AND a.status = 'running' AND a.run_id = o.run_id AND r.id = o.run_id AND r.status IN ('queued', 'running', 'streaming')) THEN 1 ELSE 0 END",
          )
          .bind(guardId, input.dispatchKey, input.now),
        this.#database
          .prepare(
            "UPDATE ai_dispatch_outbox SET status = 'unknown', lease_token = NULL, lease_expires_at = NULL, last_error_code = 'provider_acceptance_unknown', updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND lease_expires_at <= ?1",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_attempts SET status = 'unknown', updated_at = ?1 WHERE id = (SELECT attempt_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2) AND status = 'running'",
          )
          .bind(input.now, input.dispatchKey),
        this.#database
          .prepare(
            "UPDATE ai_runs SET settlement_status = 'reconciliation_pending', updated_at = ?1, version = version + 1 WHERE id = (SELECT run_id FROM ai_dispatch_outbox WHERE dispatch_key = ?2)",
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

  async completeDispatch(input: CompleteDispatchInput): Promise<boolean> {
    assertLeaseInput(input);
    if (input.outcome !== "succeeded" && input.outcome !== "failed") {
      throw new DurableAiRepositoryError("INVALID_INPUT", "dispatch outcome is invalid");
    }
    if (
      input.providerRequestId !== undefined &&
      !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(input.providerRequestId)
    ) {
      throw new DurableAiRepositoryError("INVALID_INPUT", "providerRequestId is invalid");
    }
    const current = await this.#findDispatch(input.dispatchKey);
    if (current === null) {
      throw new DurableAiRepositoryError("DISPATCH_NOT_FOUND", "dispatch was not found");
    }
    if (current.status !== "leased" || current.lease_token !== input.claimToken) return false;
    const guardId = crypto.randomUUID();
    try {
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_dispatch_outbox WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3) THEN 1 ELSE 0 END",
          )
          .bind(guardId, input.dispatchKey, input.claimToken),
        this.#database
          .prepare(
            "UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3",
          )
          .bind(input.now, input.dispatchKey, input.claimToken),
        this.#database
          .prepare(
            "UPDATE ai_attempts SET status = ?1, provider_request_id = COALESCE(?2, provider_request_id), updated_at = ?3 WHERE id = (SELECT attempt_id FROM ai_dispatch_outbox WHERE dispatch_key = ?4) AND status = 'running'",
          )
          .bind(input.outcome, input.providerRequestId ?? null, input.now, input.dispatchKey),
        this.#database
          .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
          .bind(guardId),
      ]);
      return true;
    } catch {
      return false;
    }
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
    if (existing.user_id !== input.userId) {
      throw new DurableAiRepositoryError("CORRUPT_STATE", "idempotency principal is invalid");
    }
    if (existing.payload_fingerprint !== input.payloadFingerprint) {
      throw new DurableAiRepositoryError(
        "IDEMPOTENCY_PAYLOAD_CONFLICT",
        "idempotency key was reused with a different payload",
      );
    }
    return { ...(await this.#loadAcceptance(existing.run_id)), duplicate: true };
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
}

export function createDurableAiRepository(database: D1Database): DurableAiRepository {
  return new DurableAiRepository(database);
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
  if (typeof input.usage !== "object" || input.usage === null) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "usage input is invalid");
  }
  const reservation = input.usage.reservation;
  if (typeof reservation !== "object" || reservation === null) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "reservation input is invalid");
  }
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
