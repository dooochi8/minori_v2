import type { ConversationRetentionDays } from "@minori/contracts";

import type { DispatchRunOutcome } from "./outcome.js";
import { requiredAiKeyProvider } from "./provider-keys.js";
import { createRun, type AiRun } from "./run.js";
import {
  createD1UsageRepository,
  UsageRepositoryError,
  type ReserveUsageInput,
  type ReserveUsageResult,
} from "../usage/repository.js";
import { costStopGuardStatements, costStopRefuses } from "../usage/cost-lines.js";
import type {
  CreateUsageReservationInput,
  EscalateUsageEvent,
  ReleaseUsageEvent,
  ReconcileUsageEvent,
  UsageEvent,
  UsageReservation,
} from "../usage/index.js";
import type { AiAuthorizationSnapshot } from "./authorization.js";
import { isAiKeyUsable, usableAiKeyGuardStatement } from "../ai-keys/credentials.js";
import { featureAvailableGuardStatement, isFeatureSuspended } from "../feature-suspensions/store.js";
import { liveConversationRow, retentionDaysStillEffective } from "../retention/visibility.js";
import { isAuthorizationGuardFailure } from "../tenancy/guarded-commit.js";
import {
  DurableAiRepositoryError,
  assertIdentifier,
  assertLeaseInput,
  assertUtcTimestamp,
  authorizationGuardStatement,
  createCommitTimedUsageEvent,
  decodeAttempt,
  decodeDispatch,
  decodeRun,
  decodeRunInput,
  escalateDispatchStatements,
  isDispatchGuardFailure,
  escalationSourceEventKey,
  fallbackDispatchKey,
  isIdentifier,
  isProviderRequestId,
  primaryDispatchKey,
  finalizeDispatchStatements,
  isCancelledRelease,
  isLeaseActive,
  markDispatchUnknownStatements,
  reconcileRunStatements,
  releaseCancelledDispatchStatements,
  validateAcceptanceInput,
  validateCancelledReleaseScope,
  validateCancelledReleaseUsageEvent,
  validateFinalizeDispatchInput,
  validateFinalizeScope,
  validateReconcileUsageEvent,
  validateUnknownUsageEvent,
  validateUnknownUsageScope,
  type DurableAiRepositoryErrorCode,
  type StoredAttemptRow,
  type StoredDispatchCandidateRow,
  type StoredDispatchRow,
  type StoredIdempotencyRow,
  type StoredRunInputRow,
  type StoredRunRow,
} from "./persistence-private.js";

export {
  DurableAiRepositoryError,
  escalationSourceEventKey,
  fallbackDispatchKey,
  isIdentifier,
  isProviderRequestId,
  type DurableAiRepositoryErrorCode,
};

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
  readonly parentRunId?: string;
  readonly regenerationRequestFingerprint?: string;
  readonly idempotencyKey: string;
  /** The API boundary must derive this fingerprint from the authenticated request payload. */
  readonly payloadFingerprint: string;
  readonly acceptedAt: string;
  readonly providerId: string;
  readonly modelId: string;
  /** Canonical, bounded request payload kept in the private input table. */
  readonly inputJson?: string;
  readonly inputRetention?: DurableInputRetention;
  /** Snapshot repeated by the atomic D1 authorization guard. */
  readonly authorization?: AiAuthorizationSnapshot;
  readonly usage: Omit<ReserveUsageInput, "reservation"> & {
    readonly reservation: DurableReservationTemplate;
  };
}

export interface DurableInputRetention {
  readonly expiresAt: string;
  readonly days: ConversationRetentionDays;
  readonly decidedAt: string;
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

export interface AiRunImageResultInput {
  readonly kind: "image";
  readonly reference: string;
  readonly retentionExpiresAt: string;
  readonly fileId: string;
  readonly objectKey: string;
  readonly objectVersion: string;
  readonly objectEtag: string;
  readonly sha256: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
}

export interface AiRunTextResultInput {
  readonly kind?: never;
  readonly reference: string;
  readonly content: string;
  readonly retentionExpiresAt: string;
}

export type AiRunResultInput = AiRunTextResultInput | AiRunImageResultInput;

export interface FinalizeDispatchInput extends DispatchLeaseInput {
  readonly outcome: DispatchRunOutcome;
  readonly providerRequestId?: string;
  readonly result?: AiRunResultInput;
  readonly usageEvent: UsageEvent;
  /** Worker finalization must keep the durable private input in scope. */
  readonly requireInputRetention?: boolean;
}

export interface DispatchFallbackTarget {
  readonly providerId: string;
  readonly modelId: string;
  readonly reservedProviderCostJpyMicros: number;
}

export interface EscalateDispatchInput extends DispatchLeaseInput {
  readonly fallback: Omit<DispatchFallbackTarget, "reservedProviderCostJpyMicros">;
  readonly usageEvent: EscalateUsageEvent;
}

export type EscalateDispatchResult =
  | { readonly kind: "escalated"; readonly dispatchKey: string }
  | { readonly kind: "not_authorized" }
  | { readonly kind: "cost_stopped" }
  | { readonly kind: "not_escalated" };

export interface DurableAiRepositoryOptions {
  /** Trusted server clock sampled at the final atomic Usage statement boundary. */
  readonly now?: () => string;
}

export interface ReconcileRunInput {
  readonly runId: string;
  readonly now: string;
  readonly event: ReconcileUsageEvent;
}

const DISPATCH_CANDIDATE_SELECT =
  "SELECT o.id AS dispatch_id, o.run_id AS dispatch_run_id, o.attempt_id AS dispatch_attempt_id, o.dispatch_key, o.status AS dispatch_status, o.attempt_count, o.lease_token, o.lease_expires_at, o.last_error_code, r.id AS run_id, r.organization_id, r.user_id, r.feature_id, r.parent_run_id, r.status AS run_status, r.settlement_status, r.result_reference, r.outcome_kind, r.outcome_code, a.id AS attempt_id, a.run_id AS attempt_run_id, a.attempt_number, a.provider_id, a.model_id, a.status AS attempt_status, a.provider_request_id FROM ai_dispatch_outbox AS o INNER JOIN ai_runs AS r ON r.id = o.run_id INNER JOIN ai_attempts AS a ON a.id = o.attempt_id";

function decodeDispatchCandidateRow(row: StoredDispatchCandidateRow): DispatchCandidate {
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

const MAX_DISPATCH_CANDIDATES = 100;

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
    try {
      return await this.#acceptRunOnce(input);
    } catch (error) {
      if (!isDispatchGuardFailure(error)) throw error;
      return this.#acceptRunOnce(input);
    }
  }

  async #acceptRunOnce(input: DurableRunAcceptanceInput): Promise<DurableRunAcceptance> {
    const existing = await this.#findIdempotency(input);
    if (existing !== null) return this.#resolveExisting(input, existing);

    if (input.parentRunId !== undefined) {
      const parent = await this.getRun(input.parentRunId);
      if (parent === null || parent.organizationId !== input.organizationId || parent.userId !== input.userId || parent.featureId !== input.featureId || !["succeeded", "failed", "cancelled"].includes(parent.status) || parent.outcome === null || (parent.status !== "succeeded" && parent.settlementStatus === "reconciliation_pending")) {
        throw new DurableAiRepositoryError("INVALID_INPUT", "parent Run is unavailable");
      }
    }
    const runId = crypto.randomUUID();
    const attemptId = crypto.randomUUID();
    const dispatchId = crypto.randomUUID();
    const dispatchKey = primaryDispatchKey(runId);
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

    const requiredKeyProvider = requiredAiKeyProvider(input.providerId);
    const requiredKey = requiredKeyProvider === null ? null : { organizationId: input.organizationId, provider: requiredKeyProvider };
    const costMonth = { organizationId: input.organizationId, periodKey: usageInput.reservation.period.key };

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
          const featureGuardId = `feature:${run.id}`;
          statements.push(featureAvailableGuardStatement(this.#database, featureGuardId, input.organizationId, input.featureId));
          statements.push(this.#database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(featureGuardId));
          if (requiredKey !== null) {
            const keyGuardId = `ai-key:${run.id}`;
            statements.push(usableAiKeyGuardStatement(this.#database, keyGuardId, requiredKey));
            statements.push(this.#database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(keyGuardId));
          }
          statements.push(...costStopGuardStatements(this.#database, input.featureId, costMonth));
          if (input.parentRunId !== undefined) {
            const parentGuardId = `parent:${run.id}`;
            statements.push(this.#database.prepare("INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_runs WHERE id = ?2 AND organization_id = ?3 AND user_id = ?4 AND feature_id = ?5 AND status IN ('succeeded', 'failed', 'cancelled') AND outcome_kind IS NOT NULL AND (status = 'succeeded' OR settlement_status != 'reconciliation_pending')) THEN 1 ELSE 0 END").bind(parentGuardId, input.parentRunId, input.organizationId, input.userId, input.featureId));
            statements.push(this.#database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(parentGuardId));
          }
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_runs (id, organization_id, user_id, feature_id, parent_run_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at, version) VALUES (?1, ?2, ?3, ?4, ?9, ?5, ?6, ?7, 'queued', 'not_started', NULL, ?8, ?8, 1)",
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
              input.parentRunId ?? null,
            ),
          );
          if (input.inputJson !== undefined && input.inputRetention !== undefined) {
            const retentionGuardId = `retention:${run.id}`;
            const unchanged = retentionDaysStillEffective({ organizationId: input.organizationId, days: input.inputRetention.days, decidedAt: input.inputRetention.decidedAt });
            statements.push(this.#database.prepare(`INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?, CASE WHEN ${unchanged.text} THEN 1 ELSE 0 END`).bind(retentionGuardId, ...unchanged.bindings));
            statements.push(this.#database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(retentionGuardId));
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
                  input.inputRetention.expiresAt,
                  input.acceptedAt,
                ),
            );
          }
          statements.push(
            this.#database
            .prepare(
              "INSERT INTO ai_idempotency_records (organization_id, user_id, operation, idempotency_key, payload_fingerprint, run_id, created_at, regeneration_request_fingerprint) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .bind(
              input.organizationId,
              input.userId,
              input.operation,
              input.idempotencyKey,
              input.payloadFingerprint,
              run.id,
              input.acceptedAt,
              input.regenerationRequestFingerprint ?? null,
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
      if (await isFeatureSuspended(this.#database, input.organizationId, input.featureId)) {
        throw new DurableAiRepositoryError("FEATURE_SUSPENDED", "the feature is suspended for the organization");
      }
      if (requiredKey !== null && !(await isAiKeyUsable(this.#database, requiredKey))) {
        throw new DurableAiRepositoryError("ORGANIZATION_AI_KEY_UNAVAILABLE", "the organization has no usable AI key");
      }
      if (await costStopRefuses(this.#database, input.featureId, costMonth, usageInput.reservation.reservedProviderCostJpyMicros)) {
        throw new DurableAiRepositoryError("ORGANIZATION_COST_STOPPED", "the organization reached its monthly stop line");
      }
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
        `${DISPATCH_CANDIDATE_SELECT} WHERE (o.status = 'pending' AND a.status = 'queued' AND r.status IN ('queued', 'running', 'streaming', 'cancelled')) OR (o.status = 'leased' AND o.lease_expires_at IS NOT NULL AND o.lease_expires_at <= ?1 AND a.status = 'running' AND r.status IN ('running', 'streaming', 'cancelled')) ORDER BY o.updated_at ASC, o.dispatch_key ASC LIMIT ?2`,
      )
      .bind(input.now, input.limit)
      .all<StoredDispatchCandidateRow>();
    if (!result.success) {
      throw new DurableAiRepositoryError(
        "CORRUPT_STATE",
        "dispatch candidate query failed",
      );
    }
    return result.results.map(decodeDispatchCandidateRow);
  }

  async getPendingDispatchCandidate(dispatchKey: string): Promise<DispatchCandidate | null> {
    assertIdentifier(dispatchKey, "dispatchKey");
    const row = await this.#database
      .prepare(
        `${DISPATCH_CANDIDATE_SELECT} WHERE o.dispatch_key = ?1 AND o.status = 'pending' AND a.status = 'queued' AND r.status IN ('queued', 'running', 'streaming', 'cancelled')`,
      )
      .bind(dispatchKey)
      .first<StoredDispatchCandidateRow>();
    return row === null ? null : decodeDispatchCandidateRow(row);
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
        `SELECT run.feature_id, input.run_id, input.organization_id, input.user_id, input.input_json, input.retention_expires_at, input.created_at FROM ai_run_inputs AS input INNER JOIN ai_runs AS run ON run.id = input.run_id WHERE input.run_id = ?1 AND input.organization_id = ?2 AND input.user_id = ?3 AND run.organization_id = ?2 AND run.user_id = ?3 AND ${liveConversationRow("input", "?4")}`,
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
    if (!transition.duplicate) return true;
    // Usage re-reads its source-event receipt after an ambiguous batch response.
    const [committedRun, committedDispatch] = await Promise.all([
      this.getRun(run.id),
      this.getDispatch(input.dispatchKey),
    ]);
    return committedDispatch?.status === "completed" &&
      committedRun?.organizationId === run.organizationId &&
      committedRun.userId === run.userId &&
      committedRun.resultReference === resultReference &&
      committedRun.outcome?.kind === input.outcome.kind &&
      committedRun.outcome.code === input.outcome.code;
  }

  async escalateDispatch(input: EscalateDispatchInput): Promise<EscalateDispatchResult> {
    assertLeaseInput(input);
    assertIdentifier(input.fallback.providerId, "fallback.providerId");
    assertIdentifier(input.fallback.modelId, "fallback.modelId");
    if (
      input.usageEvent.providerRequestId !== null &&
      !isProviderRequestId(input.usageEvent.providerRequestId)
    ) {
      throw new DurableAiRepositoryError("INVALID_INPUT", "providerRequestId is invalid");
    }
    if (input.usageEvent.type !== "escalate") {
      throw new DurableAiRepositoryError("INVALID_INPUT", "escalation requires an escalate Usage event");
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
      return { kind: "not_escalated" };
    }
    const [run, attempt] = await Promise.all([
      this.getRun(current.run_id),
      this.#findAttempt(current.attempt_id),
    ]);
    if (run === null || attempt === null) {
      throw new DurableAiRepositoryError("CORRUPT_STATE", "dispatch escalation rows are incomplete");
    }
    if (
      (run.status !== "running" && run.status !== "streaming") ||
      run.settlementStatus !== "not_started" ||
      attempt.status !== "running" ||
      attempt.attempt_number !== 1
    ) {
      return { kind: "not_escalated" };
    }
    const event = input.usageEvent;
    if (
      event.organizationId !== run.organizationId ||
      event.userId !== run.userId ||
      event.featureId !== run.featureId ||
      event.runId !== run.id ||
      event.attemptId !== attempt.id ||
      event.sourceEventKey !== escalationSourceEventKey(run.id, attempt.id) ||
      event.providerCost.providerId !== attempt.provider_id ||
      event.providerCost.modelId !== attempt.model_id
    ) {
      throw new DurableAiRepositoryError("INVALID_INPUT", "escalation Usage event scope does not match the Attempt");
    }
    await this.#principalStateTablesPresent();
    const fallbackKey = fallbackDispatchKey(run.id);
    const commitTimedUsageEvent = createCommitTimedUsageEvent(event, this.#now ?? (() => input.now));
    let duplicate: boolean;
    try {
      const transition = await this.#usage.applyEventWithAtomicStatements(
        `reservation:${run.id}`,
        commitTimedUsageEvent.event,
        ({ reservation }) => [
          ...costStopGuardStatements(this.#database, run.featureId, { organizationId: run.organizationId, periodKey: reservation.period.key }),
          ...escalateDispatchStatements(this.#database, {
            dispatchKey: input.dispatchKey,
            claimToken: input.claimToken,
            now: commitTimedUsageEvent.now(),
            run,
            attemptId: attempt.id,
            providerRequestId: event.providerRequestId,
            fallbackAttemptId: crypto.randomUUID(),
            fallbackDispatchId: crypto.randomUUID(),
            fallbackDispatchKey: fallbackKey,
            fallbackProviderId: input.fallback.providerId,
            fallbackModelId: input.fallback.modelId,
          }),
        ],
      );
      duplicate = transition.duplicate;
    } catch (error) {
      if (error instanceof UsageRepositoryError && error.code === "QUOTA_EXCEEDED") {
        return { kind: "not_authorized" };
      }
      if (await this.#costStopRefusesEscalation(run, event)) return { kind: "cost_stopped" };
      throw error;
    }
    if (!duplicate) return { kind: "escalated", dispatchKey: fallbackKey };
    return (await this.#findAttemptByRun(run.id, 2)) === null
      ? { kind: "not_escalated" }
      : { kind: "escalated", dispatchKey: fallbackKey };
  }

  async #costStopRefusesEscalation(run: AiRun, event: EscalateUsageEvent): Promise<boolean> {
    if ((await this.#findAttemptByRun(run.id, 2)) !== null) return false;
    const reservation = await this.#usage.getReservation(`reservation:${run.id}`);
    if (reservation === null || reservation.status !== "pending") return false;
    const additionalJpyMicros = event.fallbackProviderCostJpyMicros + event.providerCost.jpyCostMicros - reservation.heldProviderCostJpyMicros;
    return costStopRefuses(this.#database, run.featureId, { organizationId: run.organizationId, periodKey: reservation.period.key }, additionalJpyMicros);
  }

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

  async findRegenerationReceipt(input: {
    readonly organizationId: string;
    readonly userId: string;
    readonly featureId: string;
    readonly parentRunId: string;
    readonly idempotencyKey: string;
    readonly requestFingerprint: string;
    readonly authorization: AiAuthorizationSnapshot;
  }): Promise<AiRun | null> {
    if (input.authorization.organizationId !== input.organizationId || input.authorization.userId !== input.userId) throw new DurableAiRepositoryError("AUTHORIZATION_CONFLICT", "regeneration authorization scope is invalid");
    const existing = await this.#findIdempotency({ ...input, operation: `form-run:${input.featureId}` });
    if (existing === null) return null;
    await this.#assertAuthorization(input.authorization);
    const { run: child } = await this.#loadAcceptance(existing.run_id);
    if (existing.regeneration_request_fingerprint !== input.requestFingerprint || child?.parentRunId !== input.parentRunId || child.organizationId !== input.organizationId || child.userId !== input.userId || child.featureId !== input.featureId) {
      throw new DurableAiRepositoryError("IDEMPOTENCY_PAYLOAD_CONFLICT", "regeneration request does not match the original request");
    }
    return child;
  }

  async #findIdempotency(
    input: Pick<
      DurableRunAcceptanceInput,
      "organizationId" | "userId" | "operation" | "idempotencyKey"
    >,
  ): Promise<StoredIdempotencyRow | null> {
    return this.#database
      .prepare(
        "SELECT organization_id, user_id, operation, idempotency_key, payload_fingerprint, regeneration_request_fingerprint, run_id FROM ai_idempotency_records WHERE organization_id = ?1 AND user_id = ?2 AND operation = ?3 AND idempotency_key = ?4",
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
    if (existing.payload_fingerprint !== input.payloadFingerprint || existing.regeneration_request_fingerprint !== (input.regenerationRequestFingerprint ?? null)) {
      throw new DurableAiRepositoryError(
        "IDEMPOTENCY_PAYLOAD_CONFLICT",
        "idempotency key was reused with a different payload",
      );
    }
    if (input.inputJson !== undefined && input.inputRetention !== undefined) {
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
        "SELECT id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code FROM ai_dispatch_outbox WHERE dispatch_key = ?1",
      )
      .bind(primaryDispatchKey(runId))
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
