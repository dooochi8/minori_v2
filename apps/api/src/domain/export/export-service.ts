import {
  EXPORT_MAX_SECTION_ROWS,
  EXPORT_MAX_TEXT_BYTES,
  isTextFeatureId,
  type ExportFormat,
  type ExportJob,
  type ExportScope,
  type TextFeatureId,
  type TextShareVisibility,
} from "@minori/contracts";

import { readAiAuthorizationSnapshot, type AiAuthorizationSnapshot } from "../ai/authorization.js";
import { authorizationGuardStatement, isAuthorizationGuardFailure } from "../ai/persistence-private.js";
import { settledRun } from "../content/text-documents.js";
import { readConversationRetention } from "../retention/conversation-retention.js";
import { liveConversationRow } from "../retention/visibility.js";
import { renderExportDocument, type ExportDocument, type ExportFile, type ExportedAuthor, type ExportedMember } from "./export-document.js";

const EXPORT_JOB_LIFETIME_MS = 60 * 60 * 1000;

export interface ExportPrincipal {
  readonly sessionId: string;
  readonly userId: string;
}

export interface ExportRequest {
  readonly organizationId: string;
  readonly scope: ExportScope;
  readonly format: ExportFormat;
}

export const EXPORT_ERROR_STATUS = {
  INVALID_REQUEST: 400,
  VERIFIED_SESSION_REQUIRED: 401,
  EXPORT_FORBIDDEN: 403,
  EXPORT_NOT_FOUND: 404,
  EXPORT_TOO_LARGE: 409,
  IDEMPOTENCY_PAYLOAD_CONFLICT: 409,
  AUTHORIZATION_CHANGED: 409,
  EXPORT_UNAVAILABLE: 503,
} as const;

export type ExportErrorCode = keyof typeof EXPORT_ERROR_STATUS;

export class ExportError extends Error {
  readonly status: (typeof EXPORT_ERROR_STATUS)[ExportErrorCode];

  constructor(readonly code: ExportErrorCode) {
    super(code);
    this.name = "ExportError";
    this.status = EXPORT_ERROR_STATUS[code];
  }
}

function fail(code: ExportErrorCode): never {
  throw new ExportError(code);
}

interface ExportAuthorization {
  readonly snapshot: AiAuthorizationSnapshot;
  readonly scope: ExportScope;
}

interface StoredJob {
  readonly id: string;
  readonly organizationId: string;
  readonly memberId: string;
  readonly scope: ExportScope;
  readonly format: ExportFormat;
  readonly payloadFingerprint: string;
  readonly expiresAt: string;
}

interface ExportSection {
  readonly select: string;
  readonly order: string;
  readonly textBytes: string;
  readonly bindings: readonly (string | number)[];
}

function text(row: Record<string, unknown>, column: string): string {
  const value = row[column];
  if (typeof value !== "string") fail("EXPORT_UNAVAILABLE");
  return value;
}

function optionalText(row: Record<string, unknown>, column: string): string | null {
  const value = row[column];
  if (value === null) return null;
  if (typeof value !== "string") fail("EXPORT_UNAVAILABLE");
  return value;
}

function integer(row: Record<string, unknown>, column: string): number {
  const value = row[column];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) fail("EXPORT_UNAVAILABLE");
  return value;
}

function isRow(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function rows(result: D1Result | undefined): Record<string, unknown>[] {
  if (result === undefined || result.success !== true || !Array.isArray(result.results)) fail("EXPORT_UNAVAILABLE");
  const decoded = result.results.filter(isRow);
  if (decoded.length !== result.results.length) fail("EXPORT_UNAVAILABLE");
  return decoded;
}

function sectionRows(result: D1Result | undefined): Record<string, unknown>[] {
  const decoded = rows(result);
  if (decoded.length > EXPORT_MAX_SECTION_ROWS) fail("EXPORT_TOO_LARGE");
  return decoded;
}

function textFeature(row: Record<string, unknown>): TextFeatureId {
  const value = text(row, "feature_id");
  if (!isTextFeatureId(value)) fail("EXPORT_UNAVAILABLE");
  return value;
}

function visibility(row: Record<string, unknown>): TextShareVisibility {
  const value = text(row, "visibility");
  if (value !== "organization" && value !== "administrators") fail("EXPORT_UNAVAILABLE");
  return value;
}

function author(row: Record<string, unknown>): ExportedAuthor {
  const kind = text(row, "author_kind");
  if (kind === "active") return { kind, name: text(row, "author_name") };
  if (kind === "left" || kind === "deleted") return { kind, name: null };
  fail("EXPORT_UNAVAILABLE");
}

function member(row: Record<string, unknown>): ExportedMember {
  const role = text(row, "role");
  const status = text(row, "status");
  if (role !== "owner" && role !== "admin" && role !== "member") fail("EXPORT_UNAVAILABLE");
  if (status !== "active" && status !== "suspended") fail("EXPORT_UNAVAILABLE");
  return { name: text(row, "name"), email: text(row, "email"), role, status };
}

function scopeOf(value: string): ExportScope {
  if (value === "own_history" || value === "organization_management") return value;
  fail("EXPORT_UNAVAILABLE");
}

function formatOf(value: string): ExportFormat {
  if (value === "json" || value === "markdown") return value;
  fail("EXPORT_UNAVAILABLE");
}

function storedJob(row: Record<string, unknown>): StoredJob {
  return {
    id: text(row, "id"),
    organizationId: text(row, "organization_id"),
    memberId: text(row, "member_id"),
    scope: scopeOf(text(row, "scope")),
    format: formatOf(text(row, "format")),
    payloadFingerprint: text(row, "payload_fingerprint"),
    expiresAt: text(row, "expires_at"),
  };
}

function publicJob(job: StoredJob): ExportJob {
  return { id: job.id, status: "completed", expires_at: job.expiresAt };
}

async function fingerprint(request: ExportRequest): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([request.organizationId, request.scope, request.format])),
  );
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function auditStatement(
  database: D1Database,
  authorization: ExportAuthorization,
  action: "export.created" | "export.delivered",
  job: Pick<StoredJob, "id" | "scope" | "format">,
): D1PreparedStatement {
  return database.prepare(
    `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
     VALUES (?, ?, ?, ?, 'export_job', ?, ?, ?)`,
  ).bind(
    crypto.randomUUID(),
    authorization.snapshot.organizationId,
    authorization.snapshot.userId,
    action,
    job.id,
    JSON.stringify({ status: "success", scope: job.scope, format: job.format }),
    authorization.snapshot.nowEpochMs,
  );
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
    if (scope === "organization_management") {
      const member = await this.database.prepare("SELECT role FROM member WHERE id = ? AND organization_id = ? AND user_id = ?")
        .bind(result.snapshot.memberId, organizationId, this.principal.userId).first();
      if (!isRow(member) || member.role !== "owner") fail("EXPORT_FORBIDDEN");
    }
    return { snapshot: result.snapshot, scope };
  }

  private async guardedBatch(authorization: ExportAuthorization, statements: D1PreparedStatement[]): Promise<D1Result[]> {
    const guardId = crypto.randomUUID();
    const roleGuardId = crypto.randomUUID();
    const roleGuard = authorization.scope === "organization_management"
      ? [this.database.prepare(
        "INSERT INTO tenant_transaction_guards (id, assertion) SELECT ?, CASE WHEN EXISTS (SELECT 1 FROM member WHERE id = ? AND role = 'owner') THEN 1 ELSE 0 END",
      ).bind(roleGuardId, authorization.snapshot.memberId)]
      : [];
    try {
      const results = await this.database.batch([
        authorizationGuardStatement(this.database, guardId, authorization.snapshot),
        ...roleGuard,
        ...statements,
        this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id IN (?, ?)").bind(guardId, roleGuardId),
      ]);
      return results.slice(1 + roleGuard.length, -1);
    } catch (error) {
      if (isAuthorizationGuardFailure(error)) fail("AUTHORIZATION_CHANGED");
      throw error;
    }
  }

  private async liveJob(authorization: ExportAuthorization, idempotencyKey: string): Promise<StoredJob | null> {
    const [result] = await this.guardedBatch(authorization, [this.database.prepare(
      `SELECT id, organization_id, member_id, scope, format, payload_fingerprint, expires_at
       FROM export_jobs WHERE user_id = ? AND idempotency_key = ? AND expires_at > ?`,
    ).bind(authorization.snapshot.userId, idempotencyKey, this.now)]);
    const [row] = rows(result);
    return row === undefined ? null : storedJob(row);
  }

  async create(request: ExportRequest, idempotencyKey: string): Promise<ExportJob> {
    const authorization = await this.authorize(request.organizationId, request.scope);
    const payloadFingerprint = await fingerprint(request);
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
      memberId: authorization.snapshot.memberId,
      scope: request.scope,
      format: request.format,
      payloadFingerprint,
      expiresAt: new Date(this.nowEpochMs + EXPORT_JOB_LIFETIME_MS).toISOString(),
    };
    try {
      await this.guardedBatch(authorization, [
        this.database.prepare("DELETE FROM export_jobs WHERE user_id = ? AND expires_at <= ?").bind(authorization.snapshot.userId, this.now),
        this.database.prepare(
          `INSERT INTO export_jobs (id, organization_id, user_id, member_id, scope, format, idempotency_key, payload_fingerprint, created_at, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(job.id, job.organizationId, authorization.snapshot.userId, job.memberId, job.scope, job.format, idempotencyKey, job.payloadFingerprint, this.now, job.expiresAt),
        auditStatement(this.database, authorization, "export.created", job),
      ]);
    } catch (error) {
      if (error instanceof Error && error.message.includes("UNIQUE constraint")) {
        const raced = await replay();
        if (raced !== null) return raced;
      }
      throw error;
    }
    return publicJob(job);
  }

  async deliver(exportId: string): Promise<ExportFile> {
    const found = await this.database.prepare(
      `SELECT id, organization_id, member_id, scope, format, payload_fingerprint, expires_at
       FROM export_jobs WHERE id = ? AND user_id = ? AND expires_at > ?`,
    ).bind(exportId, this.principal.userId, this.now).first();
    if (!isRow(found)) fail("EXPORT_NOT_FOUND");
    const job = storedJob(found);
    const authorization = await this.authorize(job.organizationId, job.scope);
    if (authorization.snapshot.memberId !== job.memberId) fail("EXPORT_FORBIDDEN");
    const document = job.scope === "own_history"
      ? await this.ownHistory(authorization, job)
      : await this.organizationManagement(authorization, job);
    return renderExportDocument(document, job.format);
  }

  private async readSections(authorization: ExportAuthorization, job: StoredJob, sections: readonly ExportSection[]): Promise<D1Result[]> {
    const sizes = await this.guardedBatch(authorization, sections.map((section) => this.database.prepare(
      `SELECT COUNT(*) AS row_count, COALESCE(SUM(${section.textBytes}), 0) AS text_bytes FROM (${section.select})`,
    ).bind(...section.bindings)));
    let totalBytes = 0;
    for (const result of sizes) {
      const [size] = rows(result);
      if (size === undefined) fail("EXPORT_UNAVAILABLE");
      if (integer(size, "row_count") > EXPORT_MAX_SECTION_ROWS) fail("EXPORT_TOO_LARGE");
      totalBytes += integer(size, "text_bytes");
    }
    if (totalBytes > EXPORT_MAX_TEXT_BYTES) fail("EXPORT_TOO_LARGE");
    const results = await this.guardedBatch(authorization, [
      ...sections.map((section) => this.database.prepare(
        `SELECT * FROM (${section.select}) ORDER BY ${section.order} LIMIT ${EXPORT_MAX_SECTION_ROWS + 1}`,
      ).bind(...section.bindings)),
      auditStatement(this.database, authorization, "export.delivered", job),
    ]);
    return results.slice(0, sections.length);
  }

  private async ownHistory(authorization: ExportAuthorization, job: StoredJob): Promise<ExportDocument> {
    const { organizationId, userId, memberId } = authorization.snapshot;
    const [runs, drafts, shares] = await this.readSections(authorization, job, [
      {
        select: `SELECT * FROM (SELECT r.id, r.feature_id, r.status, r.created_at,
          CASE WHEN ${settledRun("r")} THEN (SELECT rr.content FROM ai_run_results rr
            WHERE rr.run_id = r.id AND rr.result_reference = r.result_reference AND rr.user_id = r.user_id
              AND rr.organization_id = r.organization_id AND ${liveConversationRow("rr", "?3")}) END AS result_text,
          CASE WHEN ${settledRun("r")} THEN (SELECT ar.id FROM artifacts ar
            JOIN private_files pf ON pf.id = ar.file_id AND pf.organization_id = ar.organization_id AND pf.owner_user_id = ar.user_id
            WHERE ar.run_id = r.id AND ar.id = r.result_reference AND ar.user_id = r.user_id AND ar.organization_id = r.organization_id
              AND ar.kind = 'image' AND ar.content_type = 'image/png' AND ar.retention_expires_at > ?3 AND pf.status = 'ready' AND pf.retention_expires_at_ms > ?4) END AS image_artifact_id
         FROM ai_runs r WHERE r.organization_id = ?1 AND r.user_id = ?2)
         WHERE result_text IS NOT NULL OR image_artifact_id IS NOT NULL`,
        order: "created_at DESC, id DESC",
        textBytes: "length(CAST(result_text AS BLOB))",
        bindings: [organizationId, userId, this.now, this.nowEpochMs],
      },
      {
        select: `SELECT d.id, d.artifact_id, d.feature_id, d.revision, d.text, d.updated_at FROM drafts d
         WHERE d.organization_id = ?1 AND d.user_id = ?2 AND ${liveConversationRow("d", "?3")}`,
        order: "updated_at DESC, id DESC",
        textBytes: "length(CAST(text AS BLOB))",
        bindings: [organizationId, userId, this.now],
      },
      {
        select: `SELECT s.id, s.feature_id, s.visibility, s.text, s.created_at FROM shared_artifacts s
         WHERE s.organization_id = ?1 AND s.author_user_id = ?2 AND s.author_member_id = ?3 AND s.status = 'active'
           AND ${liveConversationRow("s", "?4")}`,
        order: "created_at DESC, id DESC",
        textBytes: "length(CAST(text AS BLOB))",
        bindings: [organizationId, userId, memberId, this.now],
      },
    ]);
    return {
      scope: "own_history",
      organization_id: organizationId,
      generated_at: this.now,
      runs: sectionRows(runs).map((row) => ({
        id: text(row, "id"),
        feature_id: text(row, "feature_id"),
        status: text(row, "status"),
        created_at: text(row, "created_at"),
        result_text: optionalText(row, "result_text"),
        image_artifact_id: optionalText(row, "image_artifact_id"),
      })),
      drafts: sectionRows(drafts).map((row) => ({
        id: text(row, "id"),
        artifact_id: text(row, "artifact_id"),
        feature_id: textFeature(row),
        revision: integer(row, "revision"),
        text: text(row, "text"),
        updated_at: text(row, "updated_at"),
      })),
      shares: sectionRows(shares).map((row) => ({
        id: text(row, "id"),
        feature_id: textFeature(row),
        visibility: visibility(row),
        text: text(row, "text"),
        created_at: text(row, "created_at"),
      })),
    };
  }

  private async organizationManagement(authorization: ExportAuthorization, job: StoredJob): Promise<ExportDocument> {
    const { organizationId } = authorization.snapshot;
    const retention = await readConversationRetention(this.database, organizationId, this.nowEpochMs);
    const [organizations, members, invitations, shares] = await this.readSections(authorization, job, [
      {
        select: "SELECT id, name FROM organization WHERE id = ?1",
        order: "id",
        textBytes: "0",
        bindings: [organizationId],
      },
      {
        select: `SELECT m.id, u.name, u.email, m.role, ms.status,
          CASE m.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END AS role_order FROM member m
         JOIN user u ON u.id = m.user_id
         JOIN membership_states ms ON ms.member_id = m.id AND ms.organization_id = m.organization_id AND ms.user_id = m.user_id
         LEFT JOIN user_account_states us ON us.user_id = m.user_id
         WHERE m.organization_id = ?1 AND ms.status IN ('active', 'suspended') AND COALESCE(us.status, 'active') <> 'deleted'`,
        order: "role_order, name, id",
        textBytes: "0",
        bindings: [organizationId],
      },
      {
        select: `SELECT id, recipient_email, role, expires_at_ms, created_at_ms FROM tenant_invitations
         WHERE organization_id = ?1 AND status = 'pending' AND expires_at_ms > ?2`,
        order: "created_at_ms DESC, id DESC",
        textBytes: "0",
        bindings: [organizationId, this.nowEpochMs],
      },
      {
        select: `SELECT s.id, s.feature_id, s.visibility, s.text, s.created_at, s.retention_expires_at,
          CASE WHEN s.author_user_id IS NULL THEN 'deleted'
            WHEN author_state.status = 'active' AND author_membership.id = s.author_member_id THEN 'active'
            ELSE 'left' END AS author_kind,
          author.name AS author_name
         FROM shared_artifacts s
         LEFT JOIN user author ON author.id = s.author_user_id
         LEFT JOIN member author_membership ON author_membership.id = s.author_member_id
           AND author_membership.user_id = s.author_user_id AND author_membership.organization_id = s.organization_id
         LEFT JOIN membership_states author_state ON author_state.member_id = author_membership.id
           AND author_state.user_id = author_membership.user_id AND author_state.organization_id = s.organization_id
         WHERE s.organization_id = ?1 AND s.status = 'active' AND ${liveConversationRow("s", "?2")}`,
        order: "created_at DESC, id DESC",
        textBytes: "length(CAST(text AS BLOB))",
        bindings: [organizationId, this.now],
      },
    ]);
    const [organization] = rows(organizations);
    if (organization === undefined) fail("EXPORT_UNAVAILABLE");
    return {
      scope: "organization_management",
      organization_id: organizationId,
      generated_at: this.now,
      organization: { id: text(organization, "id"), name: text(organization, "name") },
      retention: { conversation_days: retention.days },
      members: sectionRows(members).map(member),
      invitations: sectionRows(invitations).map((row) => ({
        email: text(row, "recipient_email"),
        role: text(row, "role"),
        expires_at: new Date(integer(row, "expires_at_ms")).toISOString(),
      })),
      shared_artifacts: sectionRows(shares).map((row) => ({
        id: text(row, "id"),
        feature_id: textFeature(row),
        visibility: visibility(row),
        text: text(row, "text"),
        created_at: text(row, "created_at"),
        retention_expires_at: text(row, "retention_expires_at"),
        author: author(row),
      })),
    };
  }
}
