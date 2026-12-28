import {
  EXPORT_MAX_LIVE_JOBS,
  EXPORT_MAX_SECTION_ROWS,
  EXPORT_MAX_TEXT_BYTES,
  isTextFeatureId,
  type ExportErrorCode,
  type ExportFormat,
  type ExportJob,
  type ExportScope,
  type TextFeatureId,
  type TextShareVisibility,
} from "@minori/contracts";

import { readAiAuthorizationSnapshot, type AiAuthorizationSnapshot } from "../ai/authorization.js";
import { isAiFeatureId, type AiFeatureId } from "../ai/feature.js";
import { authorizationGuardStatement, roleGuardStatement } from "../ai/persistence-private.js";
import { settledRun } from "../ai/readable-run.js";
import { SHARE_SELECT, shareAuthor } from "../content/text-documents.js";
import { readConversationRetention } from "../retention/conversation-retention.js";
import { prepareSql, sql, staticSql, type SqlFragment } from "../retention/sql.js";
import { liveConversationRowAt } from "../retention/visibility.js";
import { isAuthorizationGuardFailure } from "../tenancy/guarded-commit.js";
import { TENANT_ACTION_ROLES, type TenantRole } from "../tenancy/policy.js";
import {
  renderExportDocument,
  type ExportDocument,
  type ExportFile,
  type ExportedAuthor,
  type ExportedDraft,
  type ExportedInvitation,
  type ExportedMember,
  type ExportedOrganizationShare,
  type ExportedOwnShare,
  type ExportedRun,
} from "./export-document.js";

const EXPORT_JOB_LIFETIME_MS = 60 * 60 * 1000;

const EXPORT_SCOPE_ROLES = {
  own_history: TENANT_ACTION_ROLES.export_own_history,
  organization_management: TENANT_ACTION_ROLES.export_organization_management,
} as const satisfies Record<ExportScope, readonly TenantRole[]>;

export interface ExportPrincipal {
  readonly sessionId: string;
  readonly userId: string;
}

export interface ExportRequest {
  readonly organizationId: string;
  readonly scope: ExportScope;
  readonly format: ExportFormat;
}

type ServiceErrorCode = Exclude<ExportErrorCode, "UNTRUSTED_ORIGIN">;

export const EXPORT_ERROR_STATUS = {
  INVALID_REQUEST: 400,
  VERIFIED_SESSION_REQUIRED: 401,
  EXPORT_FORBIDDEN: 403,
  EXPORT_MEMBERSHIP_CHANGED: 403,
  EXPORT_NOT_FOUND: 404,
  EXPORT_TOO_LARGE: 409,
  IDEMPOTENCY_PAYLOAD_CONFLICT: 409,
  AUTHORIZATION_CHANGED: 409,
  EXPORT_QUOTA_EXCEEDED: 429,
  EXPORT_UNAVAILABLE: 503,
} as const satisfies Record<ServiceErrorCode, number>;

export class ExportError extends Error {
  readonly status: (typeof EXPORT_ERROR_STATUS)[ServiceErrorCode];

  constructor(readonly code: ServiceErrorCode) {
    super(code);
    this.name = "ExportError";
    this.status = EXPORT_ERROR_STATUS[code];
  }
}

function fail(code: ServiceErrorCode): never {
  throw new ExportError(code);
}

interface ExportAuthorization {
  readonly snapshot: AiAuthorizationSnapshot;
  readonly roles: readonly TenantRole[];
}

interface StoredJob {
  readonly id: string;
  readonly organizationId: string;
  readonly memberId: string;
  readonly membershipStateVersion: number;
  readonly scope: ExportScope;
  readonly format: ExportFormat;
  readonly payloadFingerprint: string;
  readonly expiresAt: string;
}

type Row = Record<string, unknown>;

class ExportSection<T> {
  private decoded: readonly T[] = [];

  constructor(
    readonly query: SqlFragment,
    readonly order: string,
    readonly textBytes: string,
    private readonly decode: (row: Row) => T,
  ) {}

  accept(result: D1Result | undefined): number {
    const decoded = rows(result);
    if (decoded.length > EXPORT_MAX_SECTION_ROWS) fail("EXPORT_TOO_LARGE");
    this.decoded = decoded.map(this.decode);
    return decoded.reduce((total, row) => total + integer(row, "export_text_bytes"), 0);
  }

  get rows(): readonly T[] {
    return this.decoded;
  }
}

interface SectionReader {
  readonly query: SqlFragment;
  readonly order: string;
  readonly textBytes: string;
  accept(result: D1Result | undefined): number;
}

function text(row: Row, column: string): string {
  const value = row[column];
  if (typeof value !== "string") fail("EXPORT_UNAVAILABLE");
  return value;
}

function optionalText(row: Row, column: string): string | null {
  const value = row[column];
  if (value === null) return null;
  if (typeof value !== "string") fail("EXPORT_UNAVAILABLE");
  return value;
}

function integer(row: Row, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) fail("EXPORT_UNAVAILABLE");
  return value;
}

function isRow(value: unknown): value is Row {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(result: D1Result | undefined): Row[] {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) fail("EXPORT_UNAVAILABLE");
  const decoded = result.results.filter(isRow);
  if (decoded.length !== result.results.length) fail("EXPORT_UNAVAILABLE");
  return decoded;
}

function aiFeature(row: Row): AiFeatureId {
  const value = text(row, "feature_id");
  if (!isAiFeatureId(value)) fail("EXPORT_UNAVAILABLE");
  return value;
}

function textFeature(row: Row): TextFeatureId {
  const value = text(row, "feature_id");
  if (!isTextFeatureId(value)) fail("EXPORT_UNAVAILABLE");
  return value;
}

function visibility(row: Row): TextShareVisibility {
  const value = text(row, "visibility");
  if (value !== "organization" && value !== "administrators") fail("EXPORT_UNAVAILABLE");
  return value;
}

function author(row: Row): ExportedAuthor {
  const display = shareAuthor({
    author_user_id: optionalText(row, "author_user_id"),
    author_member_id: text(row, "author_member_id"),
    author_current_member_id: optionalText(row, "author_current_member_id"),
    author_name: optionalText(row, "author_name"),
  });
  if (display.kind !== "active") return { kind: display.kind, name: null };
  if (display.name === null) fail("EXPORT_UNAVAILABLE");
  return { kind: display.kind, name: display.name };
}

function run(row: Row): ExportedRun {
  return {
    id: text(row, "id"),
    feature_id: aiFeature(row),
    created_at: text(row, "created_at"),
    result_text: optionalText(row, "result_text"),
    image_artifact_id: optionalText(row, "image_artifact_id"),
  };
}

function draft(row: Row): ExportedDraft {
  return {
    id: text(row, "id"),
    artifact_id: text(row, "artifact_id"),
    feature_id: textFeature(row),
    revision: integer(row, "revision"),
    text: text(row, "text"),
    updated_at: text(row, "updated_at"),
  };
}

function ownShare(row: Row): ExportedOwnShare {
  return { id: text(row, "id"), feature_id: textFeature(row), visibility: visibility(row), text: text(row, "text"), created_at: text(row, "created_at") };
}

function organizationShare(row: Row): ExportedOrganizationShare {
  return {
    id: text(row, "id"),
    feature_id: textFeature(row),
    visibility: visibility(row),
    text: text(row, "text"),
    created_at: text(row, "created_at"),
    retention_expires_at: text(row, "retention_expires_at"),
    author: author(row),
  };
}

function member(row: Row): ExportedMember {
  const role = text(row, "role");
  const status = text(row, "status");
  if (role !== "owner" && role !== "admin" && role !== "member") fail("EXPORT_UNAVAILABLE");
  if (status !== "active" && status !== "suspended") fail("EXPORT_UNAVAILABLE");
  return { name: text(row, "name"), email: text(row, "email"), role, status };
}

function invitation(row: Row): ExportedInvitation {
  const role = text(row, "role");
  if (role !== "admin" && role !== "member") fail("EXPORT_UNAVAILABLE");
  return { email: text(row, "recipient_email"), role, expires_at: new Date(integer(row, "expires_at_ms")).toISOString() };
}

function organization(row: Row): Readonly<{ id: string; name: string }> {
  return { id: text(row, "id"), name: text(row, "name") };
}

function scopeOf(value: string): ExportScope {
  if (value === "own_history" || value === "organization_management") return value;
  fail("EXPORT_UNAVAILABLE");
}

function formatOf(value: string): ExportFormat {
  if (value === "json" || value === "markdown") return value;
  fail("EXPORT_UNAVAILABLE");
}

function storedJob(row: Row): StoredJob {
  return {
    id: text(row, "id"),
    organizationId: text(row, "organization_id"),
    memberId: text(row, "member_id"),
    membershipStateVersion: integer(row, "membership_state_version"),
    scope: scopeOf(text(row, "scope")),
    format: formatOf(text(row, "format")),
    payloadFingerprint: text(row, "payload_fingerprint"),
    expiresAt: text(row, "expires_at"),
  };
}

const JOB_COLUMNS = "id, organization_id, member_id, membership_state_version, scope, format, payload_fingerprint, expires_at";

function publicJob(job: StoredJob): ExportJob {
  return { id: job.id, status: "completed", expires_at: job.expiresAt };
}

async function fingerprint(request: ExportRequest, memberId: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([request.organizationId, memberId, request.scope, request.format])),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function auditResult(job: Pick<StoredJob, "scope" | "format">): string {
  return JSON.stringify({ status: "success", scope: job.scope, format: job.format });
}

function createdAuditStatement(database: D1Database, snapshot: AiAuthorizationSnapshot, job: StoredJob): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
     SELECT ?1, ?2, ?3, 'export.created', 'export_job', ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM export_jobs WHERE id = ?4)`,
  ).bind(crypto.randomUUID(), snapshot.organizationId, snapshot.userId, job.id, auditResult(job), snapshot.nowEpochMs);
}

function deliveredAuditStatement(database: D1Database, snapshot: AiAuthorizationSnapshot, job: StoredJob): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
     VALUES (?, ?, ?, 'export.delivered', 'export_job', ?, ?, ?)`,
  ).bind(crypto.randomUUID(), snapshot.organizationId, snapshot.userId, job.id, auditResult(job), snapshot.nowEpochMs);
}

export class ExportService {
  private readonly now: string;

  constructor(
    private readonly database: D1Database,
    private readonly principal: ExportPrincipal,
    private readonly nowEpochMs: number,
  ) {
    if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) fail("EXPORT_UNAVAILABLE");
    this.now = new Date(nowEpochMs).toISOString();
  }

  private async authorize(organizationId: string, scope: ExportScope): Promise<ExportAuthorization> {
    const result = await readAiAuthorizationSnapshot(this.database, { ...this.principal, organizationId, nowEpochMs: this.nowEpochMs });
    if (!result.ok) {
      if (result.reason === "session_invalid") fail("VERIFIED_SESSION_REQUIRED");
      if (result.reason === "state_invalid") fail("EXPORT_UNAVAILABLE");
      fail("EXPORT_FORBIDDEN");
    }
    const roles: readonly TenantRole[] = EXPORT_SCOPE_ROLES[scope];
    const found = await this.database.prepare("SELECT role FROM member WHERE id = ? AND organization_id = ? AND user_id = ?")
      .bind(result.snapshot.memberId, organizationId, this.principal.userId).first();
    if (!isRow(found) || !roles.some((role) => role === found.role)) fail("EXPORT_FORBIDDEN");
    return { snapshot: result.snapshot, roles };
  }

  private async guardedBatch(authorization: ExportAuthorization, statements: D1PreparedStatement[]): Promise<D1Result[]> {
    const guardIds = [crypto.randomUUID(), crypto.randomUUID()] as const;
    try {
      const results = await this.database.batch([
        authorizationGuardStatement(this.database, guardIds[0], authorization.snapshot),
        roleGuardStatement(this.database, guardIds[1], authorization.snapshot, authorization.roles),
        ...statements,
        this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id IN (?, ?)").bind(...guardIds),
      ]);
      return results.slice(2, -1);
    } catch (error) {
      if (isAuthorizationGuardFailure(error)) fail("AUTHORIZATION_CHANGED");
      throw error;
    }
  }

  private async liveJob(authorization: ExportAuthorization, idempotencyKey: string): Promise<StoredJob | null> {
    const [result] = await this.guardedBatch(authorization, [this.database.prepare(
      `SELECT ${JOB_COLUMNS} FROM export_jobs WHERE user_id = ? AND idempotency_key = ? AND expires_at > ?`,
    ).bind(authorization.snapshot.userId, idempotencyKey, this.now)]);
    const [row] = rows(result);
    return row === undefined ? null : storedJob(row);
  }

  async create(request: ExportRequest, idempotencyKey: string): Promise<ExportJob> {
    const authorization = await this.authorize(request.organizationId, request.scope);
    const { snapshot } = authorization;
    const payloadFingerprint = await fingerprint(request, snapshot.memberId);
    const replay = async (): Promise<ExportJob | null> => {
      const previous = await this.liveJob(authorization, idempotencyKey);
      if (previous === null) return null;
      if (previous.payloadFingerprint !== payloadFingerprint) fail("IDEMPOTENCY_PAYLOAD_CONFLICT");
      return publicJob(previous);
    };
    const previous = await replay();
    if (previous !== null) return previous;
    const job: StoredJob = {
      id: crypto.randomUUID(),
      organizationId: request.organizationId,
      memberId: snapshot.memberId,
      membershipStateVersion: snapshot.membershipStateVersion,
      scope: request.scope,
      format: request.format,
      payloadFingerprint,
      expiresAt: new Date(this.nowEpochMs + EXPORT_JOB_LIFETIME_MS).toISOString(),
    };
    let inserted: D1Result | undefined;
    try {
      [, inserted] = await this.guardedBatch(authorization, [
        this.database.prepare("DELETE FROM export_jobs WHERE user_id = ? AND expires_at <= ?").bind(snapshot.userId, this.now),
        this.database.prepare(
          `INSERT INTO export_jobs (id, organization_id, user_id, member_id, membership_state_version, scope, format, idempotency_key, payload_fingerprint, created_at, expires_at)
           SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11
            WHERE (SELECT COUNT(*) FROM export_jobs WHERE user_id = ?3) < ?12`,
        ).bind(job.id, job.organizationId, snapshot.userId, job.memberId, job.membershipStateVersion, job.scope, job.format,
          idempotencyKey, job.payloadFingerprint, this.now, job.expiresAt, EXPORT_MAX_LIVE_JOBS),
        createdAuditStatement(this.database, snapshot, job),
      ]);
    } catch (error) {
      if (error instanceof ExportError) throw error;
      const raced = await replay();
      if (raced !== null) return raced;
      throw error;
    }
    if (inserted?.meta.changes === 1) return publicJob(job);
    return await replay() ?? fail("EXPORT_QUOTA_EXCEEDED");
  }

  async deliver(exportId: string): Promise<ExportFile> {
    const found = await this.database.prepare(
      `SELECT ${JOB_COLUMNS} FROM export_jobs WHERE id = ? AND user_id = ? AND expires_at > ?`,
    ).bind(exportId, this.principal.userId, this.now).first();
    if (!isRow(found)) fail("EXPORT_NOT_FOUND");
    const job = storedJob(found);
    const authorization = await this.authorize(job.organizationId, job.scope);
    const { snapshot } = authorization;
    if (snapshot.memberId !== job.memberId || snapshot.membershipStateVersion !== job.membershipStateVersion) fail("EXPORT_MEMBERSHIP_CHANGED");
    const document = job.scope === "own_history"
      ? await this.ownHistory(authorization)
      : await this.organizationManagement(authorization);
    const file = renderExportDocument(document, job.format);
    await this.guardedBatch(authorization, [deliveredAuditStatement(this.database, snapshot, job)]);
    return file;
  }

  private async readSections(authorization: ExportAuthorization, sections: readonly SectionReader[]): Promise<void> {
    const sizes = await this.guardedBatch(authorization, sections.map((section) => prepareSql(
      this.database,
      sql`SELECT COUNT(*) AS row_count, COALESCE(SUM(${staticSql(section.textBytes)}), 0) AS text_bytes FROM (${section.query})`,
    )));
    let measuredBytes = 0;
    for (const result of sizes) {
      const [size] = rows(result);
      if (size === undefined) fail("EXPORT_UNAVAILABLE");
      if (integer(size, "row_count") > EXPORT_MAX_SECTION_ROWS) fail("EXPORT_TOO_LARGE");
      measuredBytes += integer(size, "text_bytes");
    }
    if (measuredBytes > EXPORT_MAX_TEXT_BYTES) fail("EXPORT_TOO_LARGE");
    const results = await this.guardedBatch(authorization, sections.map((section) => prepareSql(
      this.database,
      sql`SELECT *, COALESCE(${staticSql(section.textBytes)}, 0) AS export_text_bytes FROM (${section.query})
        ORDER BY ${staticSql(section.order)} LIMIT ${EXPORT_MAX_SECTION_ROWS + 1}`,
    )));
    const fetchedBytes = sections.reduce((total, section, index) => total + section.accept(results[index]), 0);
    if (fetchedBytes > EXPORT_MAX_TEXT_BYTES) fail("EXPORT_TOO_LARGE");
  }

  private async ownHistory(authorization: ExportAuthorization): Promise<ExportDocument> {
    const { organizationId, userId, memberId } = authorization.snapshot;
    const runs = new ExportSection(
      sql`SELECT r.id, r.feature_id, r.created_at, rr.content AS result_text, ar.id AS image_artifact_id
        FROM ai_runs r
        LEFT JOIN ai_run_results rr ON rr.run_id = r.id AND rr.result_reference = r.result_reference
          AND rr.user_id = r.user_id AND rr.organization_id = r.organization_id AND ${liveConversationRowAt("rr", this.now)}
        LEFT JOIN artifacts ar ON ar.run_id = r.id AND ar.id = r.result_reference AND ar.user_id = r.user_id
          AND ar.organization_id = r.organization_id AND ar.kind = 'image' AND ar.content_type = 'image/png'
          AND ar.retention_expires_at > ${this.now}
          AND EXISTS (SELECT 1 FROM private_files pf WHERE pf.id = ar.file_id AND pf.organization_id = ar.organization_id
            AND pf.owner_user_id = ar.user_id AND pf.status = 'ready' AND pf.retention_expires_at_ms > ${this.nowEpochMs})
        WHERE r.organization_id = ${organizationId} AND r.user_id = ${userId} AND ${staticSql(settledRun("r"))}
          AND (rr.run_id IS NOT NULL OR ar.id IS NOT NULL)`,
      "created_at DESC, id DESC",
      "length(CAST(result_text AS BLOB))",
      run,
    );
    const drafts = new ExportSection(
      sql`SELECT d.id, d.artifact_id, d.feature_id, d.revision, d.text, d.updated_at FROM drafts d
        WHERE d.organization_id = ${organizationId} AND d.user_id = ${userId} AND ${liveConversationRowAt("d", this.now)}`,
      "updated_at DESC, id DESC",
      "length(CAST(text AS BLOB))",
      draft,
    );
    const shares = new ExportSection(
      sql`SELECT s.id, s.feature_id, s.visibility, s.text, s.created_at FROM shared_artifacts s
        WHERE s.organization_id = ${organizationId} AND s.author_user_id = ${userId} AND s.author_member_id = ${memberId}
          AND s.status = 'active' AND ${liveConversationRowAt("s", this.now)}`,
      "created_at DESC, id DESC",
      "length(CAST(text AS BLOB))",
      ownShare,
    );
    await this.readSections(authorization, [runs, drafts, shares]);
    return { scope: "own_history", organization_id: organizationId, generated_at: this.now, runs: runs.rows, drafts: drafts.rows, shares: shares.rows };
  }

  private async organizationManagement(authorization: ExportAuthorization): Promise<ExportDocument> {
    const { organizationId } = authorization.snapshot;
    const retention = await readConversationRetention(this.database, organizationId, this.nowEpochMs);
    const organizations = new ExportSection(sql`SELECT id, name FROM organization WHERE id = ${organizationId}`, "id", "0", organization);
    const members = new ExportSection(
      sql`SELECT m.id, u.name, u.email, m.role, ms.status,
          CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END AS role_order FROM member m
        JOIN user u ON u.id = m.user_id
        JOIN membership_states ms ON ms.member_id = m.id AND ms.organization_id = m.organization_id AND ms.user_id = m.user_id
        LEFT JOIN user_account_states us ON us.user_id = m.user_id
        WHERE m.organization_id = ${organizationId} AND ms.status IN ('active', 'suspended') AND COALESCE(us.status, 'active') <> 'deleted'`,
      "role_order, name, id",
      "0",
      member,
    );
    const invitations = new ExportSection(
      sql`SELECT id, recipient_email, role, expires_at_ms, created_at_ms FROM tenant_invitations
        WHERE organization_id = ${organizationId} AND status = 'pending' AND expires_at_ms > ${this.nowEpochMs}`,
      "created_at_ms DESC, id DESC",
      "0",
      invitation,
    );
    const shares = new ExportSection(
      sql`${staticSql(SHARE_SELECT)}
        WHERE s.organization_id = ${organizationId} AND s.status = 'active' AND ${liveConversationRowAt("s", this.now)}`,
      "created_at DESC, id DESC",
      "length(CAST(text AS BLOB))",
      organizationShare,
    );
    await this.readSections(authorization, [organizations, members, invitations, shares]);
    const [garden] = organizations.rows;
    if (garden === undefined) fail("EXPORT_UNAVAILABLE");
    return {
      scope: "organization_management",
      organization_id: organizationId,
      generated_at: this.now,
      organization: garden,
      retention: { conversation_days: retention.days },
      members: members.rows,
      invitations: invitations.rows,
      shared_artifacts: shares.rows,
    };
  }
}
