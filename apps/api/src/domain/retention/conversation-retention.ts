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
  type RetentionErrorCode,
  type RetentionPreview,
} from "@minori/contracts";

import { readAiAuthorizationSnapshot, type AiAuthorizationSnapshot } from "../ai/authorization.js";
import { authorizationGuardStatement } from "../ai/persistence-private.js";
import { isAuthorizationGuardFailure } from "../tenancy/guarded-commit.js";
import { identifier, joinSql, prepareSql, sql, type SqlFragment, type SqlValue } from "./sql.js";
import { retentionExpiryFromCreatedAt } from "./visibility.js";
import { describeError } from "../../platform/failure.js";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const NOTICE_MS = RETENTION_CHANGE_NOTICE_DAYS * DAY_MS;
const IDEMPOTENCY_RECEIPT_TTL_MS = 7 * DAY_MS;
const AUDIT_TARGET = "organization_retention_policy";

export const RETENTION_APPLY_ROW_LIMIT = 100;
export const RETENTION_SCHEDULED_STEP_LIMIT = 6;
export const RETENTION_SCHEDULED_CANDIDATE_LIMIT = 100;

type RetentionDirection = "shorten" | "extend";

type SharedArtifactStatus = "active" | "revoked" | "deleted";

interface ConversationDataTable {
  readonly table: "ai_run_inputs" | "ai_run_results" | "drafts" | "shared_artifacts";
  readonly countedInPreview: boolean;
  readonly rewrittenStatuses: Readonly<Record<RetentionDirection, readonly SharedArtifactStatus[]>> | null;
}

const CONVERSATION_DATA: readonly ConversationDataTable[] = [
  { table: "ai_run_inputs", countedInPreview: false, rewrittenStatuses: null },
  { table: "ai_run_results", countedInPreview: true, rewrittenStatuses: null },
  { table: "drafts", countedInPreview: true, rewrittenStatuses: null },
  { table: "shared_artifacts", countedInPreview: true, rewrittenStatuses: { shorten: ["active", "revoked"], extend: ["active"] } },
];

interface RewriteTarget {
  readonly organizationId: string;
  readonly days: ConversationRetentionDays;
  readonly readableAfter: string;
}

function rowsToRewrite(data: ConversationDataTable, direction: RetentionDirection, target: RewriteTarget): SqlFragment {
  const rewrittenExpiry = retentionExpiryFromCreatedAt(sql`created_at`, target.days);
  const comparison = direction === "shorten" ? sql`>` : sql`<`;
  const statuses = data.rewrittenStatuses?.[direction];
  const statusFilter = statuses === undefined
    ? sql``
    : sql` AND status IN (${joinSql(statuses.map((status) => sql`${status}`), ", ")})`;
  return sql`organization_id = ${target.organizationId} AND retention_expires_at ${comparison} ${rewrittenExpiry} AND retention_expires_at > ${target.readableAfter}${statusFilter}`;
}

export interface RetentionPrincipal { readonly sessionId: string; readonly userId: string }

export type RetentionErrorStatus = 400 | 401 | 403 | 404 | 409 | 503;

export class ConversationRetentionError extends Error {
  constructor(readonly status: RetentionErrorStatus, readonly code: RetentionErrorCode) {
    super(code);
    this.name = "ConversationRetentionError";
  }
}

function fail(status: RetentionErrorStatus, code: RetentionErrorCode): never {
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

function auditResult(fields: Record<string, SqlValue>): string {
  return JSON.stringify({ status: "success", data_type: "conversation", ...fields });
}

async function stepDueConversationRetention(database: D1Database, organizationId: string, nowEpochMs: number, rowLimit: number): Promise<RetentionApplyStep> {
  const now = new Date(nowEpochMs).toISOString();
  const policy = await readStoredPolicy(database, organizationId);
  const pending = duePending(policy, now);
  if (pending === null) return "idle";
  const direction: RetentionDirection = pending.days < policy.days ? "shorten" : "extend";
  const target: RewriteTarget = { organizationId, days: pending.days, readableAfter: direction === "shorten" ? now : pending.effectiveAt };
  const policyUnchanged = sql`organization_id = ${organizationId} AND version = ${policy.version} AND pending_days = ${pending.days}
    AND pending_effective_at = ${pending.effectiveAt} AND pending_effective_at <= ${now}`;
  const unchanged = sql`EXISTS (SELECT 1 FROM organization_retention_policies WHERE ${policyUnchanged})`;
  const rewritten = joinSql(CONVERSATION_DATA.map((data) =>
    sql`NOT EXISTS (SELECT 1 FROM ${identifier(data.table)} WHERE ${rowsToRewrite(data, direction, target)})`), " AND ");
  const results = await database.batch([
    ...CONVERSATION_DATA.map((data) => prepareSql(database, sql`UPDATE ${identifier(data.table)}
        SET retention_expires_at = ${retentionExpiryFromCreatedAt(sql`created_at`, pending.days)}
      WHERE rowid IN (SELECT rowid FROM ${identifier(data.table)} WHERE ${rowsToRewrite(data, direction, target)} LIMIT ${rowLimit}) AND ${unchanged}`)),
    prepareSql(database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
      SELECT ${crypto.randomUUID()}, ${organizationId}, NULL, 'retention.change_applied', ${AUDIT_TARGET}, ${organizationId},
        ${auditResult({ from_days: policy.days, to_days: pending.days, effective_at: pending.effectiveAt })}, ${nowEpochMs}
      WHERE ${unchanged} AND ${rewritten}`),
    prepareSql(database, sql`UPDATE organization_retention_policies
        SET conversation_days = pending_days, pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL,
            pending_requested_by_user_id = NULL, version = version + 1, updated_at = ${now}
      WHERE ${policyUnchanged} AND ${rewritten}`),
  ]);
  return changedRows(results.at(-1)) === 1 ? "applied" : "rewriting";
}

export interface ConversationRetentionStamp {
  readonly days: ConversationRetentionDays;
  readonly decidedAt: string;
  readonly expiresAt: string;
}

export async function readConversationRetention(database: D1Database, organizationId: string, nowEpochMs: number): Promise<ConversationRetentionStamp> {
  const decidedAt = new Date(nowEpochMs).toISOString();
  const days = effectiveDays(await readStoredPolicy(database, organizationId), decidedAt);
  return { days, decidedAt, expiresAt: retentionExpiry(nowEpochMs, days) };
}

export async function advanceDueConversationRetentionThenRead(database: D1Database, organizationId: string, nowEpochMs: number): Promise<ConversationRetentionStamp> {
  try {
    await stepDueConversationRetention(database, organizationId, nowEpochMs, RETENTION_APPLY_ROW_LIMIT);
  } catch (error) {
    console.warn(JSON.stringify({ event: "retention.request_step_failed", organization_id: organizationId, error: describeFailure(error) }));
  }
  return readConversationRetention(database, organizationId, nowEpochMs);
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

function rotate<T>(items: readonly T[], offset: number): T[] {
  if (items.length === 0) return [];
  const start = offset % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

export function describeFailure(error: unknown): string {
  if (error instanceof ConversationRetentionError) return error.code;
  return describeError(error);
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
  const queue = rotate(due.results.map(({ organization_id: organizationId }) => organizationId), Math.floor(nowEpochMs / HOUR_MS));
  const rewriting = new Set<string>();
  const failed: ScheduledRetentionFailure[] = [];
  let applied = 0;
  let steps = 0;
  while (steps < limits.steps) {
    const organizationId = queue.shift();
    if (organizationId === undefined) break;
    steps += 1;
    rewriting.delete(organizationId);
    try {
      const step = await stepDueConversationRetention(database, organizationId, nowEpochMs, limits.rows);
      if (step === "applied") applied += 1;
      if (step === "rewriting") {
        rewriting.add(organizationId);
        queue.push(organizationId);
      }
    } catch (error) {
      failed.push({ organizationId, error: describeFailure(error) });
    }
  }
  return { applied, rewriting: rewriting.size, failed, steps };
}

export function retentionExpiry(nowEpochMs: number, days: ConversationRetentionDays): string {
  return new Date(nowEpochMs + days * DAY_MS).toISOString();
}

async function fingerprint(payload: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

interface IdempotentCommand<T> {
  readonly key: string;
  readonly fingerprint: string;
  readonly decode: (value: unknown) => T | null;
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
    const policy = await this.advanceThenReadPolicy();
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
    const policy = await this.advanceThenReadPolicy();
    this.assertChangeable(policy, days);
    const effectiveAt = new Date(this.nowEpochMs + NOTICE_MS).toISOString();
    return { ...(await this.impact(policy.days, days, effectiveAt)), effective_at: effectiveAt };
  }

  async schedule(days: ConversationRetentionDays, idempotencyKey: string): Promise<RetentionChange> {
    const auth = await this.authorizeOwner();
    const policy = await this.advanceThenReadPolicy();
    const command: IdempotentCommand<RetentionChange> = {
      key: idempotencyKey,
      fingerprint: await fingerprint(["retention.schedule", "conversation", days]),
      decode: decodeRetentionChange,
    };
    const replayed = await this.replay(command);
    if (replayed !== null) return replayed;
    this.assertChangeable(policy, days);
    const effectiveAt = new Date(this.nowEpochMs + NOTICE_MS).toISOString();
    const { affected_count: affectedCount } = await this.impact(policy.days, days, effectiveAt);
    const reply: RetentionChange = { effective_at: effectiveAt, affected_count: affectedCount };
    const scheduled = sql`EXISTS (SELECT 1 FROM organization_retention_policies
      WHERE organization_id = ${this.organizationId} AND version = ${policy.version + 1} AND pending_days = ${days}
        AND pending_effective_at = ${effectiveAt} AND pending_requested_by_user_id = ${auth.userId})`;
    return this.commit(auth, command, reply, [
      prepareSql(this.database, sql`INSERT INTO organization_retention_policies
          (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
        VALUES (${this.organizationId}, ${policy.days}, ${days}, ${effectiveAt}, ${this.now}, ${auth.userId}, 1, ${this.now})
        ON CONFLICT (organization_id) DO UPDATE SET
          pending_days = excluded.pending_days, pending_effective_at = excluded.pending_effective_at,
          pending_requested_at = excluded.pending_requested_at, pending_requested_by_user_id = excluded.pending_requested_by_user_id,
          version = organization_retention_policies.version + 1, updated_at = excluded.updated_at
        WHERE organization_retention_policies.version = ${policy.version} AND organization_retention_policies.pending_days IS NULL`),
      ...this.assertion(scheduled),
      this.audit("retention.change_scheduled", { from_days: policy.days, to_days: days, effective_at: effectiveAt, affected_count: affectedCount }, scheduled),
    ]);
  }

  async cancel(idempotencyKey: string): Promise<RetentionCancellation> {
    const auth = await this.authorizeOwner();
    const policy = await this.advanceThenReadPolicy();
    const command: IdempotentCommand<RetentionCancellation> = {
      key: idempotencyKey,
      fingerprint: await fingerprint(["retention.cancel", "conversation"]),
      decode: decodeRetentionCancellation,
    };
    const replayed = await this.replay(command);
    if (replayed !== null) return replayed;
    if (duePending(policy, this.now) !== null) fail(409, "RETENTION_CHANGE_APPLYING");
    const pending = policy.pending;
    if (pending === null) return this.commit(auth, command, { cancelled: false }, []);
    const stillPending = sql`organization_id = ${this.organizationId} AND version = ${policy.version}
      AND pending_effective_at = ${pending.effectiveAt} AND pending_effective_at > ${this.now}`;
    const stillPendingExists = sql`EXISTS (SELECT 1 FROM organization_retention_policies WHERE ${stillPending})`;
    return this.commit(auth, command, { cancelled: true }, [
      ...this.assertion(stillPendingExists),
      this.audit("retention.change_cancelled", { from_days: policy.days, to_days: pending.days, effective_at: pending.effectiveAt }, stillPendingExists),
      prepareSql(this.database, sql`UPDATE organization_retention_policies
          SET pending_days = NULL, pending_effective_at = NULL, pending_requested_at = NULL, pending_requested_by_user_id = NULL,
              version = version + 1, updated_at = ${this.now}
        WHERE ${stillPending}`),
    ]);
  }

  private async advanceThenReadPolicy(): Promise<StoredPolicy> {
    await stepDueConversationRetention(this.database, this.organizationId, this.nowEpochMs, RETENTION_APPLY_ROW_LIMIT);
    return readStoredPolicy(this.database, this.organizationId);
  }

  private assertChangeable(policy: StoredPolicy, days: ConversationRetentionDays): void {
    if (duePending(policy, this.now) !== null) fail(409, "RETENTION_CHANGE_APPLYING");
    if (policy.pending !== null) fail(409, "RETENTION_CHANGE_PENDING");
    if (days === policy.days) fail(409, "RETENTION_UNCHANGED");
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
    const target: RewriteTarget = { organizationId: this.organizationId, days, readableAfter: direction === "shorten" ? this.now : effectiveAt };
    const candidates = joinSql(CONVERSATION_DATA.filter(({ countedInPreview }) => countedInPreview).map((data) =>
      sql`SELECT ${retentionExpiryFromCreatedAt(sql`created_at`, days)} AS rewritten_expiry FROM ${identifier(data.table)}
        WHERE ${rowsToRewrite(data, direction, target)}`), " UNION ALL ");
    const row = await prepareSql(this.database, sql`SELECT COUNT(*) AS affected,
        COALESCE(SUM(CASE WHEN rewritten_expiry <= ${effectiveAt} THEN 1 ELSE 0 END), 0) AS immediate
      FROM (${candidates})`).first<{ affected: number; immediate: number }>();
    if (row === null || !Number.isSafeInteger(row.affected) || !Number.isSafeInteger(row.immediate)) fail(503, "RETENTION_UNAVAILABLE");
    return { affected_count: row.affected, immediate_count: row.immediate };
  }

  private assertion(predicate: SqlFragment): D1PreparedStatement[] {
    const id = crypto.randomUUID();
    return [
      prepareSql(this.database, sql`INSERT INTO tenant_transaction_guards (id, assertion) SELECT ${id}, CASE WHEN ${predicate} THEN 1 ELSE 0 END`),
      this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(id),
    ];
  }

  private audit(action: string, result: Record<string, SqlValue>, predicate: SqlFragment): D1PreparedStatement {
    return prepareSql(this.database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
      SELECT ${crypto.randomUUID()}, ${this.organizationId}, ${this.principal.userId}, ${action}, ${AUDIT_TARGET}, ${this.organizationId},
        ${auditResult(result)}, ${this.nowEpochMs}
      WHERE ${predicate}`);
  }

  private receipt<T>(command: IdempotentCommand<T>, reply: T): D1PreparedStatement {
    return prepareSql(this.database, sql`INSERT INTO content_idempotency_records
        (organization_id, user_id, idempotency_key, payload_fingerprint, response_json, response_status, created_at, retention_expires_at)
      VALUES (${this.organizationId}, ${this.principal.userId}, ${command.key}, ${command.fingerprint}, ${JSON.stringify(reply)}, 200, ${this.now},
        ${new Date(this.nowEpochMs + IDEMPOTENCY_RECEIPT_TTL_MS).toISOString()})`);
  }

  private async replay<T>(command: IdempotentCommand<T>): Promise<T | null> {
    const row = await this.database.prepare(
      `SELECT payload_fingerprint, response_json, retention_expires_at FROM content_idempotency_records
        WHERE organization_id = ? AND user_id = ? AND idempotency_key = ?`,
    ).bind(this.organizationId, this.principal.userId, command.key).first<ReceiptRow>();
    if (row === null) return null;
    if (row.payload_fingerprint !== command.fingerprint) fail(409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
    if (row.retention_expires_at <= this.now) fail(409, "IDEMPOTENCY_RESULT_EXPIRED");
    const decoded = command.decode(JSON.parse(row.response_json));
    if (decoded === null) fail(503, "RETENTION_UNAVAILABLE");
    return decoded;
  }

  private async commit<T>(auth: AiAuthorizationSnapshot, command: IdempotentCommand<T>, reply: T, statements: readonly D1PreparedStatement[]): Promise<T> {
    const authorizationGuard = crypto.randomUUID();
    try {
      await this.database.batch([
        authorizationGuardStatement(this.database, authorizationGuard, auth),
        this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(authorizationGuard),
        ...this.assertion(sql`EXISTS (SELECT 1 FROM member WHERE id = ${auth.memberId} AND organization_id = ${this.organizationId}
          AND user_id = ${auth.userId} AND role = 'owner')`),
        ...statements,
        this.receipt(command, reply),
      ]);
      return reply;
    } catch (error) {
      const raced = await this.replay(command);
      if (raced !== null) return raced;
      if (isAuthorizationGuardFailure(error)) fail(409, "RETENTION_CHANGED");
      throw error;
    }
  }
}
