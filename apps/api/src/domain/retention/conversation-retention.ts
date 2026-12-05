import {
  CONVERSATION_RETENTION_DAYS,
  DEFAULT_CONVERSATION_RETENTION_DAYS,
  RETENTION_CHANGE_NOTICE_DAYS,
  decodeRetentionCancellation,
  decodeRetentionChange,
  isConversationRetentionDays,
  type ConversationRetentionDays,
  type RetentionCancellation,
  type RetentionChange,
  type RetentionPolicy,
  type RetentionPreview,
} from "@minori/contracts";

import { readAiAuthorizationSnapshot, type AiAuthorizationSnapshot } from "../ai/authorization.js";
import { authorizationGuardStatement, isAuthorizationGuardFailure } from "../ai/persistence-private.js";
import { retentionExpiryFromCreatedAt } from "./visibility.js";

const DAY_MS = 86_400_000;
const NOTICE_MS = RETENTION_CHANGE_NOTICE_DAYS * DAY_MS;
const IDEMPOTENCY_RECEIPT_TTL_MS = 7 * DAY_MS;
const AUDIT_TARGET = "organization_retention_policy";

export const RETENTION_APPLY_ROW_LIMIT = 100;
export const RETENTION_SCHEDULED_STEP_LIMIT = 6;

type RetentionDirection = "shorten" | "extend";

interface ConversationDataTable {
  readonly table: "ai_run_inputs" | "ai_run_results" | "drafts" | "shared_artifacts";
  readonly countedInPreview: boolean;
  readonly shortenableRows: string;
  readonly extendableRows: string;
}

const CONVERSATION_DATA: readonly ConversationDataTable[] = [
  { table: "ai_run_inputs", countedInPreview: false, shortenableRows: "", extendableRows: "" },
  { table: "ai_run_results", countedInPreview: true, shortenableRows: "", extendableRows: "" },
  { table: "drafts", countedInPreview: true, shortenableRows: "", extendableRows: "" },
  { table: "shared_artifacts", countedInPreview: true, shortenableRows: " AND status <> 'deleted'", extendableRows: " AND status = 'active'" },
];

interface RewriteParameters {
  readonly organization: string;
  readonly days: string;
  readonly readableAfter: string;
}

function rowsToRewrite(data: ConversationDataTable, direction: RetentionDirection, parameters: RewriteParameters): string {
  const target = retentionExpiryFromCreatedAt("created_at", parameters.days);
  return direction === "shorten"
    ? `organization_id = ${parameters.organization} AND retention_expires_at > ${target} AND retention_expires_at > ${parameters.readableAfter}${data.shortenableRows}`
    : `organization_id = ${parameters.organization} AND retention_expires_at < ${target} AND retention_expires_at > ${parameters.readableAfter}${data.extendableRows}`;
}

export interface RetentionPrincipal { readonly sessionId: string; readonly userId: string }

export type RetentionErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

export class ConversationRetentionError extends Error {
  constructor(readonly status: RetentionErrorStatus, readonly code: string) {
    super(code);
    this.name = "ConversationRetentionError";
  }
}

function fail(status: RetentionErrorStatus, code: string): never {
  throw new ConversationRetentionError(status, code);
}

interface PolicyRow {
  readonly conversation_days: number;
  readonly pending_days: number | null;
  readonly pending_effective_at: string | null;
  readonly pending_requested_at: string | null;
  readonly version: number;
}

interface PendingChange {
  readonly days: ConversationRetentionDays;
  readonly effectiveAt: string;
  readonly requestedAt: string;
}

interface StoredPolicy {
  readonly days: ConversationRetentionDays;
  readonly pending: PendingChange | null;
  readonly version: number;
}

interface ReceiptRow { readonly payload_fingerprint: string; readonly response_json: string; readonly retention_expires_at: string }

const DEFAULT_POLICY: StoredPolicy = { days: DEFAULT_CONVERSATION_RETENTION_DAYS, pending: null, version: 0 };

function decodePolicy(row: PolicyRow | null): StoredPolicy {
  if (row === null) return DEFAULT_POLICY;
  if (!isConversationRetentionDays(row.conversation_days) || !Number.isSafeInteger(row.version) || row.version < 1) {
    fail(503, "RETENTION_UNAVAILABLE");
  }
  if (row.pending_days === null) return { days: row.conversation_days, pending: null, version: row.version };
  if (!isConversationRetentionDays(row.pending_days) || row.pending_effective_at === null || row.pending_requested_at === null) {
    fail(503, "RETENTION_UNAVAILABLE");
  }
  return {
    days: row.conversation_days,
    pending: { days: row.pending_days, effectiveAt: row.pending_effective_at, requestedAt: row.pending_requested_at },
    version: row.version,
  };
}

async function readStoredPolicy(database: D1Database, organizationId: string): Promise<StoredPolicy> {
  const row = await database.prepare(
    `SELECT conversation_days, pending_days, pending_effective_at, pending_requested_at, version
       FROM organization_retention_policies WHERE organization_id = ?`,
  ).bind(organizationId).first<PolicyRow>();
  return decodePolicy(row);
}

function duePending(policy: StoredPolicy, now: string): PendingChange | null {
  return policy.pending !== null && policy.pending.effectiveAt <= now ? policy.pending : null;
}

function upcomingPending(policy: StoredPolicy, now: string): PendingChange | null {
  return policy.pending !== null && policy.pending.effectiveAt > now ? policy.pending : null;
}

function effectiveDays(policy: StoredPolicy, now: string): ConversationRetentionDays {
  return duePending(policy, now)?.days ?? policy.days;
}

export type RetentionApplyStep = "idle" | "rewriting" | "applied";

function changedRows(result: D1Result | undefined): number {
  const changes = result?.meta.changes;
  if (typeof changes !== "number" || !Number.isSafeInteger(changes)) fail(503, "RETENTION_UNAVAILABLE");
  return changes;
}

async function stepDueConversationRetention(database: D1Database, organizationId: string, nowEpochMs: number, rowLimit: number): Promise<{ readonly policy: StoredPolicy; readonly step: RetentionApplyStep }> {
  const now = new Date(nowEpochMs).toISOString();
  const policy = await readStoredPolicy(database, organizationId);
  const pending = duePending(policy, now);
  if (pending === null) return { policy, step: "idle" };
  const direction: RetentionDirection = pending.days < policy.days ? "shorten" : "extend";
  const parameters: RewriteParameters = { organization: "?1", days: "?3", readableAfter: direction === "shorten" ? "?5" : "?4" };
  const policyUnchanged = "organization_id = ?1 AND version = ?2 AND pending_days = ?3 AND pending_effective_at = ?4 AND pending_effective_at <= ?5";
  const unchanged = `EXISTS (SELECT 1 FROM organization_retention_policies WHERE ${policyUnchanged})`;
  const rewritten = CONVERSATION_DATA.map((data) => `NOT EXISTS (SELECT 1 FROM ${data.table} WHERE ${rowsToRewrite(data, direction, parameters)})`).join(" AND ");
  const guard = [organizationId, policy.version, pending.days, pending.effectiveAt, now] as const;
  const results = await database.batch([
    ...CONVERSATION_DATA.map((data) => database.prepare(
      `UPDATE ${data.table} SET retention_expires_at = ${retentionExpiryFromCreatedAt("created_at", "?3")}
        WHERE rowid IN (SELECT rowid FROM ${data.table} WHERE ${rowsToRewrite(data, direction, parameters)} LIMIT ?6) AND ${unchanged}`,
    ).bind(...guard, rowLimit)),
    database.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
       SELECT ?6, ?1, NULL, 'retention.change_applied', ?7, ?1, ?8, ?9 WHERE ${unchanged} AND ${rewritten}`,
    ).bind(...guard, crypto.randomUUID(), AUDIT_TARGET,
      JSON.stringify({ status: "success", data_type: "conversation", from_days: policy.days, to_days: pending.days, effective_at: pending.effectiveAt }),
      nowEpochMs),
    database.prepare(
      `UPDATE organization_retention_policies
          SET conversation_days = pending_days, pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL,
              pending_requested_by_user_id = NULL, version = version + 1, updated_at = ?5
        WHERE ${policyUnchanged} AND ${rewritten}`,
    ).bind(...guard),
  ]);
  if (changedRows(results.at(-1)) === 1) {
    return { policy: { days: pending.days, pending: null, version: policy.version + 1 }, step: "applied" };
  }
  return { policy, step: "rewriting" };
}

export async function currentConversationRetentionDays(database: D1Database, organizationId: string, nowEpochMs: number): Promise<ConversationRetentionDays> {
  return effectiveDays(await applyDueConversationRetention(database, organizationId, nowEpochMs), new Date(nowEpochMs).toISOString());
}

async function applyDueConversationRetention(database: D1Database, organizationId: string, nowEpochMs: number): Promise<StoredPolicy> {
  const { policy, step } = await stepDueConversationRetention(database, organizationId, nowEpochMs, RETENTION_APPLY_ROW_LIMIT);
  return step === "rewriting" ? readStoredPolicy(database, organizationId) : policy;
}

export interface ScheduledRetentionFailure {
  readonly organizationId: string;
  readonly error: string;
}

export interface ScheduledRetentionReport {
  readonly applied: number;
  readonly rewriting: number;
  readonly failed: readonly ScheduledRetentionFailure[];
  readonly steps: number;
}

export const RETENTION_SCHEDULED_CANDIDATE_LIMIT = 100;
const HOUR_MS = 3_600_000;

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return [];
  const start = offset % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

function describeFailure(error: unknown): string {
  if (error instanceof ConversationRetentionError) return error.code;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return "unknown";
}

export async function applyDueConversationRetentionChanges(
  database: D1Database,
  nowEpochMs: number,
  limits: { readonly steps: number; readonly rows: number } = { steps: RETENTION_SCHEDULED_STEP_LIMIT, rows: RETENTION_APPLY_ROW_LIMIT },
): Promise<ScheduledRetentionReport> {
  const now = new Date(nowEpochMs).toISOString();
  const due = await database.prepare(
    `SELECT organization_id FROM organization_retention_policies
      WHERE pending_effective_at IS NOT NULL AND pending_effective_at <= ?
      ORDER BY pending_effective_at, organization_id LIMIT ?`,
  ).bind(now, RETENTION_SCHEDULED_CANDIDATE_LIMIT).all<{ organization_id: string }>();
  const candidates = due.results.map(({ organization_id: organizationId }) => organizationId);
  let remaining = rotate(candidates, Math.floor(nowEpochMs / HOUR_MS)).slice(0, limits.steps);
  let applied = 0;
  const failed: ScheduledRetentionFailure[] = [];
  let steps = 0;
  while (remaining.length > 0 && steps < limits.steps) {
    const stillRewriting: string[] = [];
    for (const organizationId of remaining) {
      if (steps >= limits.steps) {
        stillRewriting.push(organizationId);
        continue;
      }
      steps += 1;
      try {
        const { step } = await stepDueConversationRetention(database, organizationId, nowEpochMs, limits.rows);
        if (step === "applied") applied += 1;
        if (step === "rewriting") stillRewriting.push(organizationId);
      } catch (error) {
        failed.push({ organizationId, error: describeFailure(error) });
      }
    }
    remaining = stillRewriting;
  }
  return { applied, rewriting: remaining.length, failed, steps };
}

export function retentionExpiry(nowEpochMs: number, days: ConversationRetentionDays): string {
  return new Date(nowEpochMs + days * DAY_MS).toISOString();
}

function decodeReceipt<T>(decode: (value: unknown) => T | null, receipt: unknown): T {
  const decoded = decode(receipt);
  if (decoded === null) fail(503, "RETENTION_UNAVAILABLE");
  return decoded;
}

async function fingerprint(payload: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export class ConversationRetentionService {
  private readonly now: string;

  constructor(
    private readonly database: D1Database,
    private readonly principal: RetentionPrincipal,
    private readonly nowEpochMs: number,
    private readonly organizationId: string,
  ) {
    if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) fail(503, "RETENTION_UNAVAILABLE");
    this.now = new Date(nowEpochMs).toISOString();
  }

  async read(): Promise<RetentionPolicy> {
    const { owner } = await this.authorize();
    const policy = await applyDueConversationRetention(this.database, this.organizationId, this.nowEpochMs);
    const pending = upcomingPending(policy, this.now);
    return {
      organization_id: this.organizationId,
      data_type: "conversation",
      days: effectiveDays(policy, this.now),
      options: CONVERSATION_RETENTION_DAYS,
      pending: pending === null ? null : { days: pending.days, effective_at: pending.effectiveAt, requested_at: pending.requestedAt },
      can_change: owner,
    };
  }

  async preview(days: ConversationRetentionDays): Promise<RetentionPreview> {
    await this.authorizeOwner();
    const policy = await applyDueConversationRetention(this.database, this.organizationId, this.nowEpochMs);
    if (duePending(policy, this.now) !== null) fail(409, "RETENTION_CHANGE_APPLYING");
    const current = policy.days;
    if (days === current) fail(409, "RETENTION_UNCHANGED");
    const effectiveAt = new Date(this.nowEpochMs + NOTICE_MS).toISOString();
    return { ...(await this.impact(current, days, effectiveAt)), effective_at: effectiveAt };
  }

  async schedule(days: ConversationRetentionDays, idempotencyKey: string): Promise<RetentionChange> {
    const auth = await this.authorizeOwner();
    const policy = await applyDueConversationRetention(this.database, this.organizationId, this.nowEpochMs);
    const payloadFingerprint = await fingerprint(["retention.schedule", "conversation", days]);
    const replayed = await this.replay(idempotencyKey, payloadFingerprint);
    if (replayed !== null) return decodeReceipt(decodeRetentionChange, replayed);
    if (duePending(policy, this.now) !== null) fail(409, "RETENTION_CHANGE_APPLYING");
    if (policy.pending !== null) fail(409, "RETENTION_CHANGE_PENDING");
    if (days === policy.days) fail(409, "RETENTION_UNCHANGED");
    const effectiveAt = new Date(this.nowEpochMs + NOTICE_MS).toISOString();
    const { affected_count: affectedCount } = await this.impact(policy.days, days, effectiveAt);
    const reply: RetentionChange = { effective_at: effectiveAt, affected_count: affectedCount };
    const scheduled = `EXISTS (SELECT 1 FROM organization_retention_policies
      WHERE organization_id = ? AND version = ? AND pending_days = ? AND pending_effective_at = ? AND pending_requested_by_user_id = ?)`;
    const scheduledBindings = [this.organizationId, policy.version + 1, days, effectiveAt, auth.userId];
    const raced = await this.ownerBatch(auth, idempotencyKey, [
      this.database.prepare(
        `INSERT INTO organization_retention_policies
           (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?)
         ON CONFLICT (organization_id) DO UPDATE SET
           pending_days = excluded.pending_days, pending_effective_at = excluded.pending_effective_at,
           pending_requested_at = excluded.pending_requested_at, pending_requested_by_user_id = excluded.pending_requested_by_user_id,
           version = organization_retention_policies.version + 1, updated_at = excluded.updated_at
         WHERE organization_retention_policies.version = ? AND organization_retention_policies.pending_days IS NULL`,
      ).bind(this.organizationId, policy.days, days, effectiveAt, this.now, auth.userId, this.now, policy.version),
      ...this.assertion(scheduled, scheduledBindings),
      this.audit("retention.change_scheduled", { from_days: policy.days, to_days: days, effective_at: effectiveAt, affected_count: affectedCount }, scheduled, scheduledBindings),
      this.receipt(idempotencyKey, payloadFingerprint, reply),
    ], payloadFingerprint);
    return raced === null ? reply : decodeReceipt(decodeRetentionChange, raced);
  }

  async cancel(idempotencyKey: string): Promise<RetentionCancellation> {
    const auth = await this.authorizeOwner();
    const policy = await applyDueConversationRetention(this.database, this.organizationId, this.nowEpochMs);
    const payloadFingerprint = await fingerprint(["retention.cancel", "conversation"]);
    const replayed = await this.replay(idempotencyKey, payloadFingerprint);
    if (replayed !== null) return decodeReceipt(decodeRetentionCancellation, replayed);
    if (duePending(policy, this.now) !== null) fail(409, "RETENTION_CHANGE_APPLYING");
    const pending = policy.pending;
    if (pending === null) {
      const reply: RetentionCancellation = { cancelled: false };
      const raced = await this.ownerBatch(auth, idempotencyKey, [this.receipt(idempotencyKey, payloadFingerprint, reply)], payloadFingerprint);
      return raced === null ? reply : decodeReceipt(decodeRetentionCancellation, raced);
    }
    const reply: RetentionCancellation = { cancelled: true };
    const stillPending = `EXISTS (SELECT 1 FROM organization_retention_policies
      WHERE organization_id = ? AND version = ? AND pending_effective_at = ? AND pending_effective_at > ?)`;
    const pendingBindings = [this.organizationId, policy.version, pending.effectiveAt, this.now];
    const raced = await this.ownerBatch(auth, idempotencyKey, [
      ...this.assertion(stillPending, pendingBindings),
      this.audit("retention.change_cancelled", { from_days: policy.days, to_days: pending.days, effective_at: pending.effectiveAt }, stillPending, pendingBindings),
      this.database.prepare(
        `UPDATE organization_retention_policies
            SET pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL, pending_requested_by_user_id = NULL,
                version = version + 1, updated_at = ?
          WHERE organization_id = ? AND version = ? AND pending_effective_at = ? AND pending_effective_at > ?`,
      ).bind(this.now, ...pendingBindings),
      this.receipt(idempotencyKey, payloadFingerprint, reply),
    ], payloadFingerprint);
    return raced === null ? reply : decodeReceipt(decodeRetentionCancellation, raced);
  }

  private async authorize(): Promise<{ auth: AiAuthorizationSnapshot; owner: boolean }> {
    const result = await readAiAuthorizationSnapshot(this.database, { ...this.principal, organizationId: this.organizationId, nowEpochMs: this.nowEpochMs });
    if (!result.ok) {
      if (result.reason === "session_invalid") fail(401, "VERIFIED_SESSION_REQUIRED");
      if (result.reason === "state_invalid") fail(503, "RETENTION_UNAVAILABLE");
      fail(404, "ORGANIZATION_NOT_FOUND");
    }
    const member = await this.database.prepare("SELECT role FROM member WHERE id = ? AND organization_id = ? AND user_id = ?")
      .bind(result.snapshot.memberId, this.organizationId, this.principal.userId).first<{ role: string }>();
    if (member === null) fail(404, "ORGANIZATION_NOT_FOUND");
    return { auth: result.snapshot, owner: member.role === "owner" };
  }

  private async authorizeOwner(): Promise<AiAuthorizationSnapshot> {
    const { auth, owner } = await this.authorize();
    if (!owner) fail(403, "RETENTION_OWNER_REQUIRED");
    return auth;
  }

  private async impact(current: ConversationRetentionDays, days: ConversationRetentionDays, effectiveAt: string): Promise<Omit<RetentionPreview, "effective_at">> {
    const direction: RetentionDirection = days < current ? "shorten" : "extend";
    const parameters: RewriteParameters = { organization: "?1", days: "?4", readableAfter: direction === "shorten" ? "?2" : "?3" };
    const candidates = CONVERSATION_DATA.filter(({ countedInPreview }) => countedInPreview).map((data) =>
      `SELECT ${retentionExpiryFromCreatedAt("created_at", "?4")} AS rewritten_expiry FROM ${data.table}
        WHERE ${rowsToRewrite(data, direction, parameters)}`);
    const row = await this.database.prepare(
      `SELECT COUNT(*) AS affected, COALESCE(SUM(CASE WHEN rewritten_expiry <= ?3 THEN 1 ELSE 0 END), 0) AS immediate FROM (
         ${candidates.join(" UNION ALL ")})`,
    ).bind(this.organizationId, this.now, effectiveAt, days).first<{ affected: number; immediate: number }>();
    if (row === null || !Number.isSafeInteger(row.affected) || !Number.isSafeInteger(row.immediate)) fail(503, "RETENTION_UNAVAILABLE");
    return { affected_count: row.affected, immediate_count: row.immediate };
  }

  private assertion(predicate: string, bindings: readonly (string | number)[]): D1PreparedStatement[] {
    const id = crypto.randomUUID();
    return [
      this.database.prepare(`INSERT INTO tenant_transaction_guards (id, assertion) SELECT ?, CASE WHEN ${predicate} THEN 1 ELSE 0 END`).bind(id, ...bindings),
      this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(id),
    ];
  }

  private audit(action: string, result: Record<string, unknown>, predicate: string, bindings: readonly (string | number)[]): D1PreparedStatement {
    return this.database.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
       SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE ${predicate}`,
    ).bind(crypto.randomUUID(), this.organizationId, this.principal.userId, action, AUDIT_TARGET, this.organizationId,
      JSON.stringify({ status: "success", data_type: "conversation", ...result }), this.nowEpochMs, ...bindings);
  }

  private receipt(key: string, payloadFingerprint: string, reply: RetentionChange | RetentionCancellation): D1PreparedStatement {
    return this.database.prepare(
      `INSERT INTO content_idempotency_records
         (organization_id, user_id, idempotency_key, payload_fingerprint, response_json, response_status, created_at, retention_expires_at)
       VALUES (?, ?, ?, ?, ?, 200, ?, ?)`,
    ).bind(this.organizationId, this.principal.userId, key, payloadFingerprint, JSON.stringify(reply), this.now,
      new Date(this.nowEpochMs + IDEMPOTENCY_RECEIPT_TTL_MS).toISOString());
  }

  private async replay(key: string, payloadFingerprint: string): Promise<unknown> {
    const row = await this.database.prepare(
      `SELECT payload_fingerprint, response_json, retention_expires_at FROM content_idempotency_records
        WHERE organization_id = ? AND user_id = ? AND idempotency_key = ?`,
    ).bind(this.organizationId, this.principal.userId, key).first<ReceiptRow>();
    if (row === null) return null;
    if (row.payload_fingerprint !== payloadFingerprint) fail(409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
    if (row.retention_expires_at <= this.now) fail(409, "IDEMPOTENCY_RESULT_EXPIRED");
    const parsed: unknown = JSON.parse(row.response_json);
    return parsed;
  }

  private async ownerBatch(auth: AiAuthorizationSnapshot, key: string, statements: D1PreparedStatement[], payloadFingerprint: string): Promise<unknown> {
    const authorizationGuard = crypto.randomUUID();
    try {
      await this.database.batch([
        authorizationGuardStatement(this.database, authorizationGuard, auth),
        this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(authorizationGuard),
        ...this.assertion("EXISTS (SELECT 1 FROM member WHERE id = ? AND organization_id = ? AND user_id = ? AND role = 'owner')",
          [auth.memberId, this.organizationId, auth.userId]),
        ...statements,
      ]);
      return null;
    } catch (error) {
      const raced = await this.replay(key, payloadFingerprint);
      if (raced !== null) return raced;
      if (isAuthorizationGuardFailure(error)) fail(409, "RETENTION_CHANGED");
      throw error;
    }
  }
}
