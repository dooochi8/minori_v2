import { IMAGE_GENERATION_POLICY, isConversationRetentionDays } from "@minori/contracts";

import {
  isDispatchRunOutcome,
  parseStoredRunOutcome,
  type DispatchRunOutcome,
} from "./outcome.js";
import type { AiRun } from "./run.js";
import type {
  ReleaseUsageEvent,
  ReconcileUsageEvent,
  UsageEvent,
} from "../usage/index.js";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import type { AiAuthorizationSnapshot } from "./authorization.js";
import { liveConversationRow } from "../retention/visibility.js";
import { artifactGeneratedStatement } from "../kpi/artifact-usage.js";
import type {
  AiRunResultInput,
  DispatchLeaseInput,
  DispatchState,
  DispatchStatus,
  DispatchUnknownUsageEvent,
  DurableAttempt,
  DurableRunAcceptanceInput,
  DurableRunInput,
  FinalizeDispatchInput,
} from "./persistence.js";

const MAX_DURABLE_INPUT_BYTES = 128 * 1024;
const MAX_RESULT_CONTENT_BYTES = 256 * 1024;
const MAX_RESULT_CONTENT_CODE_UNITS = 256 * 1024;
const MAX_RESULT_REFERENCE_LENGTH = 256;

export type DurableAiRepositoryErrorCode =
  | "INVALID_INPUT"
  | "IDEMPOTENCY_PAYLOAD_CONFLICT"
  | "IDEMPOTENCY_PRINCIPAL_CONFLICT"
  | "AUTHORIZATION_CONFLICT"
  | "FEATURE_SUSPENDED"
  | "ORGANIZATION_AI_KEY_UNAVAILABLE"
  | "ORGANIZATION_COST_STOPPED"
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

export interface StoredRunRow {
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

export interface StoredIdempotencyRow {
  readonly organization_id: string;
  readonly user_id: string;
  readonly operation: string;
  readonly idempotency_key: string;
  readonly payload_fingerprint: string;
  readonly regeneration_request_fingerprint: string | null;
  readonly run_id: string;
}

export interface StoredAttemptRow {
  readonly id: string;
  readonly run_id: string;
  readonly attempt_number: number;
  readonly provider_id: string;
  readonly model_id: string;
  readonly status: string;
  readonly provider_request_id: string | null;
}

export interface StoredDispatchRow {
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

export interface StoredRunInputRow {
  readonly feature_id: string;
  readonly run_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly input_json: string;
  readonly retention_expires_at: string;
  readonly created_at: string;
}

export function validateAcceptanceInput(input: DurableRunAcceptanceInput): void {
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
  if (input.parentRunId !== undefined) assertIdentifier(input.parentRunId, "parentRunId");
  if (input.regenerationRequestFingerprint !== undefined && (input.parentRunId === undefined || !/^[a-f0-9]{64}$/u.test(input.regenerationRequestFingerprint))) throw new DurableAiRepositoryError("INVALID_INPUT", "regeneration request fingerprint is invalid");
  assertUtcTimestamp(input.acceptedAt, "acceptedAt");
  const hasInputJson = input.inputJson !== undefined;
  const hasInputRetention = input.inputRetention !== undefined;
  if (hasInputJson !== hasInputRetention) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "inputJson and inputRetention must be provided together",
    );
  }
  if (input.inputJson !== undefined && input.inputRetention !== undefined) {
    assertDurableInputJson(input.inputJson, input.featureId === "nurie" || input.featureId === "illust" ? IMAGE_GENERATION_POLICY.maxPromptBytes : MAX_DURABLE_INPUT_BYTES);
    assertUtcTimestamp(input.inputRetention.expiresAt, "inputRetention.expiresAt");
    if (Date.parse(input.inputRetention.expiresAt) <= Date.parse(input.acceptedAt)) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "inputRetention.expiresAt must be after acceptedAt",
      );
    }
    assertUtcTimestamp(input.inputRetention.decidedAt, "inputRetention.decidedAt");
    if (!isConversationRetentionDays(input.inputRetention.days)) {
      throw new DurableAiRepositoryError("INVALID_INPUT", "inputRetention.days is invalid");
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

function assertDurableInputJson(value: unknown, maxBytes = MAX_DURABLE_INPUT_BYTES): asserts value is string {
  if (typeof value !== "string") {
    throw new DurableAiRepositoryError("INVALID_INPUT", "inputJson must be a string");
  }
  if (new TextEncoder().encode(value).byteLength > maxBytes) {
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
    snapshot.sessionCreatedAt <= snapshot.nowEpochMs - SESSION_ABSOLUTE_MS ||
    snapshot.sessionUpdatedAt <= snapshot.nowEpochMs - SESSION_IDLE_MS
  ) {
    throw new DurableAiRepositoryError(
      "INVALID_INPUT",
      "authorization snapshot is expired or invalid",
    );
  }
}

export function authorizationGuardStatement(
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
      snapshot.nowEpochMs - SESSION_ABSOLUTE_MS,
      snapshot.nowEpochMs - SESSION_IDLE_MS,
      snapshot.userStateVersion,
      snapshot.organizationId,
      snapshot.organizationStateVersion,
      snapshot.memberId,
      snapshot.membershipStateVersion,
    );
}

export function roleGuardStatement(
  database: D1Database,
  guardId: string,
  snapshot: AiAuthorizationSnapshot,
  roles: readonly string[],
): D1PreparedStatement {
  return database
    .prepare(
      `INSERT INTO tenant_transaction_guards (id, assertion)
       SELECT ?1, CASE WHEN EXISTS (
         SELECT 1 FROM member
          WHERE id = ?2 AND organization_id = ?3 AND user_id = ?4
            AND role IN (SELECT value FROM json_each(?5))
       ) THEN 1 ELSE 0 END`,
    )
    .bind(guardId, snapshot.memberId, snapshot.organizationId, snapshot.userId, JSON.stringify(roles));
}

export function isDispatchGuardFailure(error: unknown): boolean {
  return error instanceof Error && error.message.includes("ai_dispatch_transaction_guards");
}

export function decodeRunInput(row: StoredRunInputRow): DurableRunInput {
  assertIdentifier(row.run_id, "runInput.run_id");
  assertIdentifier(row.organization_id, "runInput.organization_id");
  assertIdentifier(row.user_id, "runInput.user_id");
  assertDurableInputJson(row.input_json, row.feature_id === "nurie" || row.feature_id === "illust" ? IMAGE_GENERATION_POLICY.maxPromptBytes : MAX_DURABLE_INPUT_BYTES);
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

export function assertLeaseInput(input: DispatchLeaseInput): void {
  assertIdentifier(input.dispatchKey, "dispatchKey");
  assertIdentifier(input.claimToken, "claimToken");
  assertUtcTimestamp(input.now, "now");
}

const PROVIDER_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export function isIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 256;
}

export function assertIdentifier(value: unknown, field: string): asserts value is string {
  if (!isIdentifier(value)) {
    throw new DurableAiRepositoryError("INVALID_INPUT", `${field} is invalid`);
  }
}

export function assertUtcTimestamp(value: unknown, field: string): asserts value is string {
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

export function isLeaseActive(leaseExpiresAt: string | null, now: string): boolean {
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
export function createCommitTimedUsageEvent(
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

export function validateFinalizeDispatchInput(input: FinalizeDispatchInput): void {
  if (!isDispatchRunOutcome(input.outcome)) {
    throw new DurableAiRepositoryError("INVALID_INPUT", "dispatch outcome is invalid");
  }
  if (
    input.providerRequestId !== undefined &&
    !isProviderRequestId(input.providerRequestId)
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

export function isCancelledRelease(input: FinalizeDispatchInput, run: AiRun): boolean {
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
  if ("kind" in result && result.kind === "image") {
    for (const key of ["fileId", "objectKey", "objectVersion", "objectEtag"]) assertIdentifier(result[key as "fileId"], key);
    if (!/^[a-f0-9]{64}$/u.test(result.sha256) || !Number.isSafeInteger(result.byteLength) || result.byteLength < 1 || result.byteLength > 5242880 || result.width !== 1024 || result.height !== 1024) throw new DurableAiRepositoryError("INVALID_INPUT", "image result is invalid");
  } else if (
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

export function validateFinalizeScope(
  input: FinalizeDispatchInput,
  run: AiRun,
  attempt: StoredAttemptRow,
): void {
  if (input.result?.kind === "image" && (input.result.fileId !== `generated:${run.id}` || input.result.reference !== `artifact:${run.id}` || input.result.objectKey !== `private/${encodeURIComponent(run.organizationId)}/${encodeURIComponent(run.userId)}/${input.result.fileId}.png` || input.usageEvent.type !== "settle" || input.usageEvent.consumedUserCredits !== 1)) throw new DurableAiRepositoryError("INVALID_INPUT", "image result scope is invalid");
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

export function validateReconcileUsageEvent(event: ReconcileUsageEvent, runId: string): void {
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

export function validateUnknownUsageEvent(event: DispatchUnknownUsageEvent): void {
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
    if (!isProviderRequestId(event.providerRequestId)) {
      throw new DurableAiRepositoryError(
        "INVALID_INPUT",
        "usageEvent.providerRequestId is invalid",
      );
    }
  }
  assertUtcTimestamp(event.occurredAt, "usageEvent.occurredAt");
}

export function validateUnknownUsageScope(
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

export function validateCancelledReleaseUsageEvent(event: ReleaseUsageEvent): void {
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

export function validateCancelledReleaseScope(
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

export function releaseCancelledDispatchStatements(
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
        "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, next_sequence, 'cancelled', 'cancelled', '{}', ?3 FROM (SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM ai_run_events WHERE run_id = ?2) WHERE NOT EXISTS (SELECT 1 FROM ai_run_events WHERE run_id = ?2 AND type = 'cancelled')",
      )
      .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, input.now),
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  ];
}

export function markDispatchUnknownStatements(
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

const ACTIVE_PRINCIPAL_PREDICATE = `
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
              )`;

function inputRetentionPredicateAt(now: string): string {
  return `
              AND EXISTS (
                SELECT 1
                  FROM ai_run_inputs AS input_state
                 WHERE input_state.run_id = r.id
                   AND input_state.organization_id = r.organization_id
                   AND input_state.user_id = r.user_id
                   AND ${liveConversationRow("input_state", now)}
              )`;
}

export function finalizeDispatchStatements(
  database: D1Database,
  input: FinalizeDispatchStatementInput,
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  const principalStatePredicate = input.enforcePrincipalState ? ACTIVE_PRINCIPAL_PREDICATE : "";
  const inputRetentionPredicate = input.requireInputRetention ? inputRetentionPredicateAt("?5") : "";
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
  if (input.result !== undefined && "kind" in input.result && input.result.kind === "image") {
    const image = input.result;
    const stagingGuardId = `staging:${guardId}`;
    statements.push(database.prepare("INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_generated_image_staging WHERE run_id = ?2 AND organization_id = ?3 AND user_id = ?4 AND object_key = ?5 AND sha256 = ?6 AND byte_length = ?7 AND retention_expires_at = ?8 AND status = 'staging') THEN 1 ELSE 0 END").bind(stagingGuardId, input.run.id, input.run.organizationId, input.run.userId, image.objectKey, image.sha256, image.byteLength, image.retentionExpiresAt));
    statements.push(database.prepare("UPDATE ai_generated_image_staging SET status = 'published', updated_at = ?2 WHERE run_id = ?1 AND status = 'staging'").bind(input.run.id, input.now));
    statements.push(database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(stagingGuardId));
    const createdAtMs = Date.parse(input.now);
    statements.push(database.prepare("INSERT INTO private_files (id, object_key, organization_id, owner_user_id, status, extension, content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms, object_version, object_etag, size_bytes, sha256, revision, created_at_ms, updated_at_ms) VALUES (?1, ?2, ?3, ?4, 'ready', 'png', 'image/png', ?5, ?6, ?7, ?8, ?9, ?5, ?10, 1, ?6, ?6)").bind(image.fileId, image.objectKey, input.run.organizationId, input.run.userId, image.byteLength, createdAtMs, Date.parse(image.retentionExpiresAt), image.objectVersion, image.objectEtag, image.sha256));
    statements.push(database.prepare("INSERT INTO artifacts (id, run_id, organization_id, user_id, kind, file_id, content_type, width, height, byte_length, retention_expires_at, created_at) VALUES (?1, ?2, ?3, ?4, 'image', ?5, 'image/png', ?6, ?7, ?8, ?9, ?10)").bind(image.reference, input.run.id, input.run.organizationId, input.run.userId, image.fileId, image.width, image.height, image.byteLength, image.retentionExpiresAt, input.now));
  } else if (input.result !== undefined) {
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
        "UPDATE ai_runs SET status = CASE WHEN ?7 = 1 THEN 'cancelled' WHEN ?1 = 'completed' THEN 'succeeded' ELSE 'failed' END, settlement_status = ?2, outcome_kind = CASE WHEN ?7 = 1 THEN 'cancelled' ELSE ?1 END, outcome_code = CASE WHEN ?7 = 1 THEN NULL ELSE ?3 END, result_reference = COALESCE(?4, result_reference), updated_at = ?5, version = version + 1 WHERE id = ?6 AND (status IN ('running', 'streaming') OR (?7 = 1 AND status = 'cancelled')) AND settlement_status = 'not_started'",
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
    artifactGeneratedStatement(database, input.run.id, input.now),
  );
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
        "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) SELECT ?1, ?2, next_sequence, ?3, ?4, '{}', ?5 FROM (SELECT COALESCE(MAX(sequence), 0) + 1 AS next_sequence FROM ai_run_events WHERE run_id = ?2) WHERE ?3 != 'cancelled' OR NOT EXISTS (SELECT 1 FROM ai_run_events WHERE run_id = ?2 AND type = 'cancelled')",
      )
      .bind(`${input.run.id}:event:${crypto.randomUUID()}`, input.run.id, eventType, eventStatus, input.now),
  );
  statements.push(
    database
      .prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1")
      .bind(guardId),
  );
  return statements;
}

export interface EscalateDispatchStatementInput {
  readonly dispatchKey: string;
  readonly claimToken: string;
  readonly now: string;
  readonly run: AiRun;
  readonly attemptId: string;
  readonly providerRequestId: string | null;
  readonly fallbackAttemptId: string;
  readonly fallbackDispatchId: string;
  readonly fallbackDispatchKey: string;
  readonly fallbackProviderId: string;
  readonly fallbackModelId: string;
}

export function primaryDispatchKey(runId: string): string {
  return `${runId}:attempt:1`;
}

export function fallbackDispatchKey(runId: string): string {
  return `${runId}:attempt:2`;
}

export function escalationSourceEventKey(runId: string, attemptId: string): string {
  return `reservation:${runId}:escalate:${attemptId}`;
}

export function isProviderRequestId(value: string): boolean {
  return PROVIDER_REQUEST_ID_PATTERN.test(value);
}

export function escalateDispatchStatements(
  database: D1Database,
  input: EscalateDispatchStatementInput,
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  return [
    database
      .prepare(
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
          AND a.attempt_number = 1
          AND a.run_id = o.run_id
          AND r.id = o.run_id
          AND r.organization_id = ?6
          AND r.user_id = ?7
          AND r.status IN ('running', 'streaming')
          AND r.settlement_status = 'not_started'
          AND NOT EXISTS (SELECT 1 FROM ai_attempts AS later WHERE later.run_id = r.id AND later.attempt_number >= 2)${ACTIVE_PRINCIPAL_PREDICATE}${inputRetentionPredicateAt("?5")}
     ) THEN 1 ELSE 0 END`,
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
        "UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL, last_error_code = NULL, updated_at = ?1 WHERE dispatch_key = ?2 AND status = 'leased' AND lease_token = ?3",
      )
      .bind(input.now, input.dispatchKey, input.claimToken),
    database
      .prepare(
        "UPDATE ai_attempts SET status = 'failed', provider_request_id = COALESCE(?1, provider_request_id), updated_at = ?2 WHERE id = ?3 AND status = 'running'",
      )
      .bind(input.providerRequestId, input.now, input.attemptId),
    database
      .prepare(
        "INSERT INTO ai_attempts (id, run_id, attempt_number, provider_id, model_id, status, provider_request_id, created_at, updated_at) VALUES (?1, ?2, 2, ?3, ?4, 'queued', NULL, ?5, ?5)",
      )
      .bind(input.fallbackAttemptId, input.run.id, input.fallbackProviderId, input.fallbackModelId, input.now),
    database
      .prepare(
        "INSERT INTO ai_dispatch_outbox (id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, 'pending', 0, NULL, NULL, NULL, ?5, ?5)",
      )
      .bind(input.fallbackDispatchId, input.run.id, input.fallbackAttemptId, input.fallbackDispatchKey, input.now),
    database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind(guardId),
  ];
}

export function reconcileRunStatements(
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
          "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = ?2 AND r.settlement_status = 'reconciliation_pending' AND r.status IN ('running', 'streaming', 'succeeded') AND r.result_reference IS NOT NULL AND (EXISTS (SELECT 1 FROM ai_run_results rr WHERE rr.run_id = r.id AND rr.organization_id = r.organization_id AND rr.user_id = r.user_id AND rr.result_reference = r.result_reference) OR EXISTS (SELECT 1 FROM artifacts ar WHERE ar.run_id = r.id AND ar.organization_id = r.organization_id AND ar.user_id = r.user_id AND ar.id = r.result_reference))) THEN 1 ELSE 0 END",
        )
        .bind(guardId, input.run.id)
    : database
        .prepare(
          "INSERT INTO ai_dispatch_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM ai_runs r WHERE r.id = ?2 AND r.settlement_status = 'reconciliation_pending' AND r.status IN ('running', 'streaming', 'failed', 'cancelled')) THEN 1 ELSE 0 END",
        )
        .bind(guardId, input.run.id);
  const statements: D1PreparedStatement[] = [guard];
  const targetStatus = isSettled
    ? "succeeded"
    : input.run.status === "cancelled"
      ? "cancelled"
      : "failed";
  statements.push(
    database
      .prepare(
        "UPDATE ai_runs SET status = ?1, settlement_status = 'settled', updated_at = ?2, version = version + 1 WHERE id = ?3 AND settlement_status = 'reconciliation_pending'",
      )
      .bind(targetStatus, input.now, input.run.id),
  );
  if (isSettled) {
    statements.push(artifactGeneratedStatement(database, input.run.id, input.now));
  }
  if (input.run.status !== targetStatus) {
    const eventType = targetStatus === "succeeded"
      ? "completed"
      : targetStatus;
    const eventStatus = targetStatus;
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

export function decodeRun(row: StoredRunRow): AiRun {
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

export function decodeAttempt(row: StoredAttemptRow): DurableAttempt {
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

export function decodeDispatch(row: StoredDispatchRow): DispatchState {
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
