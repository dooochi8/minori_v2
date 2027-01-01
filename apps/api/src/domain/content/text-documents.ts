import {
  decodeTextDraft,
  isTextFeatureId,
  savedTextDraft,
  TEXT_SHARE_VISIBILITIES,
  textDraftKeepsSources,
  type TextDocument,
  type TextFeatureId,
  type TextShare,
  type TextShareAuthor,
  type TextShareVisibility,
  type TextVersion,
  type Artifact,
} from "@minori/contracts";

import { readAiAuthorizationSnapshot, type AiAuthorizationSnapshot } from "../ai/authorization.js";
import { authorizationGuardStatement } from "../ai/persistence-private.js";
import { artifactReuseStatement, ownedLiveTextArtifactStatement, type ArtifactReuseEvent, type OwnedArtifact } from "../kpi/artifact-usage.js";
import { settledRun, textFeatureRun } from "../ai/readable-run.js";
import { advanceDueConversationRetentionThenRead } from "../retention/conversation-retention.js";
import { liveConversationRow, retentionDaysStillEffective } from "../retention/visibility.js";

const DAY_MS = 86_400_000;
export const REVOKED_SHARE_GRACE_DAYS = 30;

export interface TextPrincipal { readonly sessionId: string; readonly userId: string }
interface ShareViewer { readonly userId: string; readonly memberId: string }

export class TextDocumentsError extends Error {
  constructor(readonly status: 400 | 401 | 404 | 409 | 503, readonly code: string) {
    super(code);
    this.name = "TextDocumentsError";
  }
}

interface DraftRow {
  id: string; run_id: string; organization_id: string; user_id: string; artifact_id: string;
  feature_id: TextFeatureId; revision: number; last_version: number; text: string;
  retention_expires_at: string; created_at: string; updated_at: string;
}
interface SourceRow {
  run_id: string; organization_id: string; user_id: string; artifact_id: string;
  feature_id: string; text: string; retention_expires_at: string;
}
interface ShareRow {
  id: string; organization_id: string; author_user_id: string | null; author_member_id: string;
  feature_id: TextFeatureId; visibility: TextShareVisibility; status: TextShare["status"];
  text: string; created_at: string; retention_expires_at: string;
  author_name: string | null; author_current_member_id: string | null;
}
interface IdempotencyRow { payload_fingerprint: string; response_json: string; response_status: 200 | 201; retention_expires_at: string }
export interface TextMutationReply { readonly body: unknown; readonly status: 200 | 201 }
export interface ShareCursor { readonly createdAt: string; readonly id: string }

function fail(status: TextDocumentsError["status"], code: string): never {
  throw new TextDocumentsError(status, code);
}
function document(row: DraftRow): TextDocument {
  if (!isTextFeatureId(row.feature_id) || decodeTextDraft(row.feature_id, row.text) === null) fail(503, "CONTENT_UNAVAILABLE");
  return { id: row.id, artifact_id: row.artifact_id, organization_id: row.organization_id, user_id: row.user_id, feature_id: row.feature_id, revision: row.revision, text: row.text };
}
function textVersionFromRow(row: unknown): TextVersion | null {
  if (typeof row !== "object" || row === null || !("version" in row) || !("text" in row) || !("saved_at" in row)) return null;
  const { version, text, saved_at: savedAt } = row;
  if (typeof version !== "number" || typeof text !== "string" || typeof savedAt !== "string") return null;
  return { version, text, saved_at: savedAt };
}
function artifactOrganizationFromRow(row: unknown): string | null {
  if (typeof row !== "object" || row === null || !("organization_id" in row) || typeof row.organization_id !== "string") return null;
  return row.organization_id;
}
function artifactFromRow(row: unknown): Artifact | null {
  if (typeof row !== "object" || row === null || !("id" in row) || !("organization_id" in row) || !("kind" in row) ||
    !("content" in row) || !("file_id" in row) || !("feature_id" in row)) return null;
  const { id, organization_id: organizationId, kind, content, file_id: fileId, feature_id: featureId } = row;
  if (typeof id !== "string" || typeof organizationId !== "string") return null;
  if (kind === "image" && content === null && typeof fileId === "string") return { id, organization_id: organizationId, kind, content, file_id: fileId };
  if (kind !== "text" || fileId !== null || typeof content !== "string" || !isTextFeatureId(featureId)) return null;
  const draft = savedTextDraft(featureId, content);
  if (draft === null || decodeTextDraft(featureId, draft) === null) return null;
  return { id, organization_id: organizationId, kind, content: draft, file_id: fileId };
}
export interface ShareAuthorColumns {
  readonly author_user_id: string | null;
  readonly author_member_id: string;
  readonly author_current_member_id: string | null;
  readonly author_name: string | null;
}
export function shareAuthor(row: ShareAuthorColumns): TextShareAuthor {
  const kind = row.author_user_id === null ? "deleted" : row.author_current_member_id === row.author_member_id ? "active" : "left";
  return { kind, name: kind === "active" ? row.author_name : null };
}
function share(row: ShareRow, viewer: ShareViewer): TextShare {
  if (!isTextFeatureId(row.feature_id) || decodeTextDraft(row.feature_id, row.text) === null) fail(503, "CONTENT_UNAVAILABLE");
  const author = shareAuthor(row);
  const { kind } = author;
  return {
    id: row.id, organization_id: row.organization_id, feature_id: row.feature_id, visibility: row.visibility, status: row.status,
    content: row.status === "active" ? row.text : null, file_ids: [],
    author_display: author,
    viewer_is_author: row.status === "active" && kind === "active" && row.author_user_id === viewer.userId && row.author_member_id === viewer.memberId,
    created_at: row.created_at, retention_expires_at: row.retention_expires_at,
  };
}

export const SHARE_SELECT = `SELECT s.*, author.name AS author_name,
  CASE WHEN author_state.status = 'active' THEN author_membership.id ELSE NULL END AS author_current_member_id
  FROM (SELECT * FROM shared_artifacts WHERE NOT EXISTS (SELECT 1 FROM user_account_states author_account
    WHERE author_account.user_id = shared_artifacts.author_user_id AND author_account.status = 'deleted')) s
  LEFT JOIN user author ON author.id = s.author_user_id
  LEFT JOIN member author_membership ON author_membership.id = s.author_member_id
    AND author_membership.user_id = s.author_user_id AND author_membership.organization_id = s.organization_id
  LEFT JOIN membership_states author_state ON author_state.member_id = author_membership.id
    AND author_state.user_id = author_membership.user_id AND author_state.organization_id = s.organization_id`;

/** Text originals stay in ai_run_results. Drafts, explicit versions and shared copies have separate lifetimes. */
export class TextDocumentsRepository {
  private readonly now: string;
  constructor(private readonly database: D1Database, private readonly principal: TextPrincipal, private readonly nowEpochMs: number, private readonly selectedOrganizationId: string) {
    if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) fail(503, "CONTENT_UNAVAILABLE");
    this.now = new Date(nowEpochMs).toISOString();
  }

  private async authorization(organizationId = this.selectedOrganizationId): Promise<AiAuthorizationSnapshot> {
    if (organizationId !== this.selectedOrganizationId) fail(404, "CONTENT_NOT_FOUND");
    const result = await readAiAuthorizationSnapshot(this.database, { ...this.principal, organizationId, nowEpochMs: this.nowEpochMs });
    if (!result.ok) {
      if (result.reason === "session_invalid") fail(401, "VERIFIED_SESSION_REQUIRED");
      if (result.reason === "state_invalid") fail(503, "CONTENT_UNAVAILABLE");
      fail(404, "CONTENT_NOT_FOUND");
    }
    return result.snapshot;
  }

  private async protectedBatch(auth: AiAuthorizationSnapshot, statements: D1PreparedStatement[]): Promise<D1Result[]> {
    const id = crypto.randomUUID();
    try {
      const results = await this.database.batch([
        authorizationGuardStatement(this.database, id, auth), ...statements,
        this.database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(id),
      ]);
      return results.slice(1, -1);
    } catch (error) {
      if (error instanceof Error && error.message.includes("tenant_transaction_guards")) fail(409, "AUTHORIZATION_CHANGED");
      throw error;
    }
  }

  private assertion(predicate: string, bindings: (string | number | null)[]): [D1PreparedStatement, D1PreparedStatement] {
    const id = crypto.randomUUID();
    return [
      this.database.prepare(`INSERT INTO content_transaction_guards (id, assertion) SELECT ?, CASE WHEN (${predicate}) THEN 1 ELSE 0 END`).bind(id, ...bindings),
      this.database.prepare("DELETE FROM content_transaction_guards WHERE id = ?").bind(id),
    ];
  }

  private async replay(auth: AiAuthorizationSnapshot, key: string, fingerprint: string,
    reconstruct: (metadata: Record<string, unknown>) => Promise<unknown>): Promise<TextMutationReply | null> {
    const results = await this.protectedBatch(auth, [this.database.prepare(
      "SELECT payload_fingerprint, response_json, response_status, retention_expires_at FROM content_idempotency_records WHERE organization_id = ? AND user_id = ? AND idempotency_key = ?",
    ).bind(auth.organizationId, auth.userId, key)]);
    const row = results[0]?.results[0] as IdempotencyRow | undefined;
    if (!row) return null;
    if (row.payload_fingerprint !== fingerprint) fail(409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
    if (row.retention_expires_at <= this.now) fail(409, "IDEMPOTENCY_RESULT_EXPIRED");
    return { body: await reconstruct(JSON.parse(row.response_json) as Record<string, unknown>), status: row.response_status };
  }

  private async mutation(auth: AiAuthorizationSnapshot, key: string, payload: unknown,
    retentionExpiresAt: string, reconstruct: (metadata: Record<string, unknown>) => Promise<unknown>,
    build: () => Promise<{ statements: D1PreparedStatement[]; reply: TextMutationReply }>): Promise<TextMutationReply> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(payload)));
    const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const previous = await this.replay(auth, key, fingerprint, reconstruct);
    if (previous) return previous;
    try {
      const { statements, reply } = await build();
      const response = reply.body as Record<string, unknown>;
      const metadata = typeof response.artifact_id === "string"
        ? { id: response.id, artifact_id: response.artifact_id, organization_id: response.organization_id, user_id: response.user_id, feature_id: response.feature_id, revision: response.revision }
        : { id: response.id, organization_id: response.organization_id };
      await this.protectedBatch(auth, [...statements, this.database.prepare(
        `INSERT INTO content_idempotency_records
         (organization_id, user_id, idempotency_key, payload_fingerprint, response_json, response_status, created_at, retention_expires_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(auth.organizationId, auth.userId, key, fingerprint, JSON.stringify(metadata), reply.status, this.now, retentionExpiresAt)]);
      return reply;
    } catch (error) {
      const raced = await this.replay(auth, key, fingerprint, reconstruct);
      if (raced) return raced;
      if (error instanceof TextDocumentsError) throw error;
      if (error instanceof Error && /content_transaction_guards|UNIQUE constraint/u.test(error.message)) fail(409, "REVISION_CONFLICT");
      throw error;
    }
  }

  private async source(artifactId: string): Promise<SourceRow & { readonly feature_id: TextFeatureId }> {
    const rows = await this.database.prepare(`SELECT rr.run_id, rr.organization_id, rr.user_id,
      rr.result_reference AS artifact_id, r.feature_id, rr.content AS text, rr.retention_expires_at
      FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id
      WHERE rr.result_reference = ? AND rr.user_id = ? AND r.user_id = rr.user_id
        AND r.organization_id = rr.organization_id AND r.result_reference = rr.result_reference
        AND ${settledRun("r")} AND ${liveConversationRow("rr", "?")} LIMIT 2`).bind(artifactId, this.principal.userId, this.now).all<SourceRow>();
    const [row] = rows.results;
    if (rows.results.length !== 1 || row === undefined) {
      const image = await this.database.prepare("SELECT organization_id FROM artifacts WHERE id = ? AND user_id = ? AND retention_expires_at > ?")
        .bind(artifactId, this.principal.userId, this.now).first<{ organization_id: string }>();
      if (image) { await this.authorization(image.organization_id); fail(400, "TEXT_FEATURE_REQUIRED"); }
      fail(404, "CONTENT_NOT_FOUND");
    }
    if (!isTextFeatureId(row.feature_id)) fail(400, "TEXT_FEATURE_REQUIRED");
    const text = savedTextDraft(row.feature_id, row.text);
    if (text === null || decodeTextDraft(row.feature_id, text) === null) fail(503, "CONTENT_UNAVAILABLE");
    return { ...row, feature_id: row.feature_id, text };
  }

  private ownedArtifactStatement(artifactId: string, userId: string): D1PreparedStatement {
    return this.database.prepare(`SELECT rr.result_reference AS id, rr.organization_id, 'text' AS kind, rr.content, NULL AS file_id, r.feature_id
      FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id
      WHERE rr.result_reference = ?1 AND rr.user_id = ?2 AND rr.organization_id = ?3 AND r.user_id = rr.user_id
        AND r.organization_id = rr.organization_id AND r.result_reference = rr.result_reference
        AND ${textFeatureRun("r")} AND ${settledRun("r")} AND ${liveConversationRow("rr", "?4")}
      UNION ALL
      SELECT ar.id, ar.organization_id, 'image' AS kind, NULL AS content, ar.file_id, r.feature_id
      FROM artifacts ar JOIN ai_runs r ON r.id = ar.run_id
      JOIN private_files pf ON pf.id = ar.file_id AND pf.organization_id = ar.organization_id AND pf.owner_user_id = ar.user_id
      WHERE ar.id = ?1 AND ar.user_id = ?2 AND ar.organization_id = ?3 AND ar.kind = 'image' AND ar.content_type = 'image/png'
        AND r.user_id = ar.user_id AND r.organization_id = ar.organization_id AND r.result_reference = ar.id AND ${settledRun("r")}
        AND ar.retention_expires_at > ?4 AND pf.status = 'ready' AND pf.retention_expires_at_ms > ?5
      LIMIT 2`).bind(artifactId, userId, this.selectedOrganizationId, this.now, this.nowEpochMs);
  }

  private ownedArtifact(artifactId: string): OwnedArtifact {
    return { artifactId, organizationId: this.selectedOrganizationId, userId: this.principal.userId };
  }

  private reuse(artifactId: string, event: ArtifactReuseEvent): D1PreparedStatement {
    return artifactReuseStatement(this.database, this.ownedArtifact(artifactId), event, this.nowEpochMs, this.now);
  }

  async recordCopy(artifactId: string): Promise<void> {
    if (await ownedLiveTextArtifactStatement(this.database, this.ownedArtifact(artifactId), this.now).first() === null) fail(404, "CONTENT_NOT_FOUND");
    const auth = await this.authorization();
    await this.protectedBatch(auth, [this.reuse(artifactId, "copy")]);
  }

  async getArtifact(artifactId: string): Promise<Artifact> {
    const located = await this.ownedArtifactStatement(artifactId, this.principal.userId).all();
    const [candidate] = located.results;
    if (located.results.length !== 1) fail(404, "CONTENT_NOT_FOUND");
    const organizationId = artifactOrganizationFromRow(candidate);
    if (organizationId === null) fail(503, "CONTENT_UNAVAILABLE");
    const auth = await this.authorization(organizationId);
    const [guarded] = await this.protectedBatch(auth, [this.ownedArtifactStatement(artifactId, auth.userId)]);
    if (guarded === undefined) fail(503, "CONTENT_UNAVAILABLE");
    const [row] = guarded.results;
    if (guarded.results.length !== 1) fail(404, "CONTENT_NOT_FOUND");
    const artifact = artifactFromRow(row);
    if (artifact === null) fail(503, "CONTENT_UNAVAILABLE");
    return artifact;
  }

  private async ownedDraft(draftId: string): Promise<DraftRow> {
    const row = await this.database.prepare(`SELECT * FROM drafts WHERE id = ? AND user_id = ? AND ${liveConversationRow("drafts", "?")}`)
      .bind(draftId, this.principal.userId, this.now).first<DraftRow>();
    if (!row) fail(404, "CONTENT_NOT_FOUND");
    document(row);
    return row;
  }

  async createDraft(artifactId: string, key: string, initialText?: string): Promise<TextMutationReply> {
    const source = await this.source(artifactId);
    const auth = await this.authorization(source.organization_id);
    if (initialText !== undefined && (decodeTextDraft(source.feature_id as TextFeatureId, initialText) === null
      || !textDraftKeepsSources(source.feature_id as TextFeatureId, initialText, source.text))) fail(400, "INVALID_TEXT_DRAFT");
    return this.mutation(auth, key, ["create_draft", artifactId, initialText ?? null], source.retention_expires_at, async (metadata) => {
      const current = await this.getDraft(String(metadata.id));
      if (current.revision !== metadata.revision) fail(409, "IDEMPOTENCY_RESULT_EXPIRED");
      return current;
    }, async () => {
      const existing = await this.database.prepare("SELECT * FROM drafts WHERE run_id = ? AND user_id = ?")
        .bind(source.run_id, auth.userId).first<DraftRow>();
      const sourceGuard = this.assertion(`EXISTS (SELECT 1 FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id
        WHERE rr.run_id = ? AND rr.organization_id = ? AND rr.user_id = ? AND rr.result_reference = ?
        AND rr.retention_expires_at = ? AND ${liveConversationRow("rr", "?")} AND r.result_reference = rr.result_reference
        AND ${settledRun("r")})`, [source.run_id, auth.organizationId, auth.userId, artifactId, source.retention_expires_at, this.now]);
      if (existing) {
        const stable = this.assertion(`EXISTS (SELECT 1 FROM drafts WHERE id = ? AND revision = ? AND ${liveConversationRow("drafts", "?")})`, [existing.id, existing.revision, this.now]);
        return { statements: [...sourceGuard, ...stable], reply: { status: 201, body: document(existing) } };
      }
      const row: DraftRow = { ...source, text: initialText ?? source.text, feature_id: source.feature_id as TextFeatureId, id: crypto.randomUUID(), revision: 1, last_version: 0, created_at: this.now, updated_at: this.now };
      const insert = this.database.prepare(`INSERT INTO drafts
        (id, run_id, organization_id, user_id, artifact_id, feature_id, revision, last_version, text, retention_expires_at, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?, ?, ?)`)
        .bind(row.id, row.run_id, row.organization_id, row.user_id, artifactId, row.feature_id, row.text, row.retention_expires_at, this.now, this.now);
      return { statements: [...sourceGuard, insert], reply: { status: 201, body: document(row) } };
    });
  }

  async getDraft(draftId: string): Promise<TextDocument> {
    const draft = await this.ownedDraft(draftId);
    const auth = await this.authorization(draft.organization_id);
    const result = await this.protectedBatch(auth, [this.database.prepare(`SELECT * FROM drafts WHERE id = ? AND user_id = ? AND ${liveConversationRow("drafts", "?")}`)
      .bind(draftId, auth.userId, this.now)]);
    const row = result[0]?.results[0] as DraftRow | undefined;
    if (!row) fail(404, "CONTENT_NOT_FOUND");
    return document(row);
  }

  private async keepsSources(draft: DraftRow, text: string): Promise<boolean> {
    if (textDraftKeepsSources(draft.feature_id, text, draft.text)) return true;
    const result = await this.database.prepare("SELECT content FROM ai_run_results WHERE run_id = ? AND user_id = ? AND organization_id = ? AND result_reference = ?")
      .bind(draft.run_id, draft.user_id, draft.organization_id, draft.artifact_id).first<{ content: string }>();
    const original = result === null ? null : savedTextDraft(draft.feature_id, result.content);
    return original !== null && textDraftKeepsSources(draft.feature_id, text, original);
  }

  async saveDraft(draftId: string, key: string, expectedRevision: number, text: string, createVersion: boolean): Promise<TextMutationReply> {
    const draft = await this.ownedDraft(draftId);
    const auth = await this.authorization(draft.organization_id);
    if (decodeTextDraft(draft.feature_id, text) === null || !await this.keepsSources(draft, text)) fail(400, "INVALID_TEXT_DRAFT");
    return this.mutation(auth, key, ["save_draft", draftId, expectedRevision, text, createVersion], draft.retention_expires_at,
      async (metadata) => ({ ...metadata, text }), async () => {
      const row = { ...draft, revision: expectedRevision + 1, text };
      if (draft.revision !== expectedRevision) fail(409, "REVISION_CONFLICT");
      const statements: D1PreparedStatement[] = [...this.assertion(
        `EXISTS (SELECT 1 FROM drafts WHERE id = ? AND user_id = ? AND revision = ? AND ${liveConversationRow("drafts", "?")})`,
        [draftId, auth.userId, expectedRevision, this.now]),
      this.database.prepare("UPDATE drafts SET text = ?, revision = revision + 1, last_version = last_version + ?, updated_at = ? WHERE id = ? AND revision = ?")
        .bind(text, createVersion ? 1 : 0, this.now, draftId, expectedRevision)];
      if (createVersion) {
        statements.push(this.database.prepare("INSERT INTO artifact_versions (draft_id, version, text, saved_by, saved_at) SELECT id, last_version, text, user_id, ? FROM drafts WHERE id = ?")
          .bind(this.now, draftId));
        statements.push(this.database.prepare("DELETE FROM artifact_versions WHERE draft_id = ? AND version NOT IN (SELECT version FROM artifact_versions WHERE draft_id = ? ORDER BY version DESC LIMIT 20)")
          .bind(draftId, draftId));
        statements.push(this.reuse(draft.artifact_id, "save"));
      }
      return { statements, reply: { status: 200, body: document(row) } };
    });
  }

  async listVersions(draftId: string): Promise<{ items: TextVersion[] }> {
    const draft = await this.ownedDraft(draftId);
    const auth = await this.authorization(draft.organization_id);
    const results = await this.protectedBatch(auth, [this.database.prepare(`SELECT v.version, v.text, v.saved_at FROM artifact_versions v
      JOIN drafts d ON d.id = v.draft_id WHERE d.id = ? AND d.user_id = ? AND ${liveConversationRow("d", "?")} ORDER BY v.version DESC LIMIT 20`)
      .bind(draftId, auth.userId, this.now)]);
    const rows = results[0]?.results;
    const items = rows?.map(textVersionFromRow);
    if (!items || !items.every((item): item is TextVersion => item !== null && decodeTextDraft(draft.feature_id, item.text) !== null)) fail(503, "CONTENT_UNAVAILABLE");
    return { items };
  }

  async restoreVersion(draftId: string, version: number, key: string, expectedRevision: number): Promise<TextMutationReply> {
    const draft = await this.ownedDraft(draftId);
    const auth = await this.authorization(draft.organization_id);
    return this.mutation(auth, key, ["restore_version", draftId, version, expectedRevision], draft.retention_expires_at, async (metadata) => {
      const results = await this.protectedBatch(auth, [this.database.prepare("SELECT text FROM artifact_versions WHERE draft_id = ? AND version = ?")
        .bind(draftId, version)]);
      const saved = results[0]?.results[0] as { text: string } | undefined;
      if (!saved) fail(409, "RESTORE_RECEIPT_EXPIRED");
      return { ...metadata, text: saved.text };
    }, async () => {
      if (draft.revision !== expectedRevision) fail(409, "REVISION_CONFLICT");
      const saved = await this.database.prepare("SELECT text FROM artifact_versions WHERE draft_id = ? AND version = ?")
        .bind(draftId, version).first<{ text: string }>();
      if (!saved) fail(404, "CONTENT_NOT_FOUND");
      const row = { ...draft, text: saved.text, revision: expectedRevision + 1 };
      const statements = [...this.assertion(`EXISTS (SELECT 1 FROM drafts d JOIN artifact_versions v ON v.draft_id = d.id
        WHERE d.id = ? AND d.user_id = ? AND d.revision = ? AND ${liveConversationRow("d", "?")} AND v.version = ? AND v.text = ?)`,
      [draftId, auth.userId, expectedRevision, this.now, version, saved.text]),
      this.database.prepare("UPDATE drafts SET text = ?, revision = revision + 1, updated_at = ? WHERE id = ? AND revision = ?")
        .bind(saved.text, this.now, draftId, expectedRevision)];
      return { statements, reply: { status: 200, body: document(row) } };
    });
  }

  async createShare(artifactId: string, key: string, visibility: TextShareVisibility, draftRevision: number, draftId?: string): Promise<TextMutationReply> {
    const source = await this.source(artifactId);
    const auth = await this.authorization(source.organization_id);
    if (!TEXT_SHARE_VISIBILITIES[source.feature_id].includes(visibility)) fail(400, "SHARE_VISIBILITY_NOT_ALLOWED");
    const retention = await advanceDueConversationRetentionThenRead(this.database, auth.organizationId, this.nowEpochMs);
    const shareRetentionExpiresAt = retention.expiresAt;
    return this.mutation(auth, key, ["create_share", artifactId, visibility, draftRevision, draftId ?? null],
      shareRetentionExpiresAt,
      async (metadata) => this.getShare(String(metadata.id)), async () => {
      const draft = await this.database.prepare(`SELECT * FROM drafts WHERE run_id = ? AND user_id = ? AND ${liveConversationRow("drafts", "?")}`)
        .bind(source.run_id, auth.userId, this.now).first<DraftRow>();
      if (!draft || (draftId !== undefined && draft.id !== draftId)) fail(404, "CONTENT_NOT_FOUND");
      if (draft.revision !== draftRevision) fail(409, "REVISION_CONFLICT");
      document(draft);
      const author = await this.database.prepare("SELECT name FROM user WHERE id = ?").bind(auth.userId).first<{ name: string }>();
      const row: ShareRow = { id: crypto.randomUUID(), organization_id: auth.organizationId, author_user_id: auth.userId,
        author_member_id: auth.memberId, feature_id: draft.feature_id, visibility, status: "active", text: draft.text,
        created_at: this.now, retention_expires_at: shareRetentionExpiresAt,
        author_name: author?.name ?? null, author_current_member_id: auth.memberId };
      const retentionUnchanged = retentionDaysStillEffective({ organizationId: auth.organizationId, days: retention.days, decidedAt: retention.decidedAt });
      const statements = [...this.assertion(`EXISTS (SELECT 1 FROM drafts WHERE id = ? AND user_id = ? AND revision = ? AND ${liveConversationRow("drafts", "?")})`,
        [draft.id, auth.userId, draftRevision, this.now]),
      ...this.assertion(retentionUnchanged.text, [...retentionUnchanged.bindings]),
      this.database.prepare(`INSERT INTO shared_artifacts
        (id, organization_id, author_user_id, author_member_id, feature_id, visibility, status, text, created_at, retention_expires_at)
        SELECT ?, organization_id, user_id, ?, feature_id, ?, 'active', text, ?, ? FROM drafts WHERE id = ? AND revision = ?`)
        .bind(row.id, auth.memberId, visibility, this.now, row.retention_expires_at, draft.id, draftRevision),
      this.reuse(artifactId, "share")];
      return { statements, reply: { status: 201, body: share(row, auth) } };
    });
  }

  private sharePredicate(): string {
    return `s.status = 'active' AND ${liveConversationRow("s", "?")} AND (s.visibility = 'organization'
      OR EXISTS (SELECT 1 FROM member actor WHERE actor.id = ? AND actor.role IN ('owner', 'admin'))
      OR (s.author_user_id = ? AND s.author_member_id = ?))`;
  }
  async getShare(shareId: string): Promise<TextShare> {
    const auth = await this.authorization();
    const results = await this.protectedBatch(auth, [this.database.prepare(`${SHARE_SELECT} WHERE s.id = ? AND s.organization_id = ? AND ${this.sharePredicate()}`)
      .bind(shareId, auth.organizationId, this.now, auth.memberId, auth.userId, auth.memberId)]);
    const row = results[0]?.results[0] as ShareRow | undefined;
    if (!row) fail(404, "CONTENT_NOT_FOUND");
    return share(row, auth);
  }

  async listShares(organizationId: string, visibility?: TextShareVisibility, cursor?: ShareCursor): Promise<{ items: TextShare[]; next_cursor: string | null }> {
    const auth = await this.authorization(organizationId);
    const results = await this.protectedBatch(auth, [this.database.prepare(`${SHARE_SELECT}
      WHERE s.organization_id = ? AND ${this.sharePredicate()} AND (? IS NULL OR s.visibility = ?)
      AND (? IS NULL OR s.created_at < ? OR (s.created_at = ? AND s.id < ?)) ORDER BY s.created_at DESC, s.id DESC LIMIT 21`)
      .bind(organizationId, this.now, auth.memberId, auth.userId, auth.memberId, visibility ?? null, visibility ?? null,
        cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.createdAt ?? null, cursor?.id ?? null)]);
    const rows = results[0]?.results as ShareRow[] | undefined;
    if (!rows) fail(503, "CONTENT_UNAVAILABLE");
    const page = rows.slice(0, 20);
    const last = page.at(-1);
    return { items: page.map((row) => share(row, auth)), next_cursor: rows.length > 20 && last ? btoa(`${last.created_at}|${last.id}`).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "") : null };
  }

  async removeShare(shareId: string, key: string, reason?: string): Promise<TextMutationReply> {
    const auth = await this.authorization();
    const deleteAfter = new Date(this.nowEpochMs + REVOKED_SHARE_GRACE_DAYS * DAY_MS).toISOString();
    return this.mutation(auth, key, ["remove_share", shareId, reason ?? null], deleteAfter, async () => {
      const results = await this.protectedBatch(auth, [this.database.prepare(`${SHARE_SELECT} WHERE s.id = ? AND s.organization_id = ?
        AND s.status = 'revoked' AND ${liveConversationRow("s", "?")} AND ((s.author_user_id = ? AND s.author_member_id = ?)
        OR EXISTS (SELECT 1 FROM member actor WHERE actor.id = ? AND actor.role IN ('owner', 'admin')))`)
        .bind(shareId, auth.organizationId, this.now, auth.userId, auth.memberId, auth.memberId)]);
      const row = results[0]?.results[0] as ShareRow | undefined;
      if (!row) fail(409, "IDEMPOTENCY_RESULT_EXPIRED");
      return share(row, auth);
    }, async () => {
      const results = await this.protectedBatch(auth, [this.database.prepare(`${SHARE_SELECT} WHERE s.id = ? AND s.organization_id = ? AND s.status = 'active' AND ${liveConversationRow("s", "?")}`)
        .bind(shareId, auth.organizationId, this.now), this.database.prepare("SELECT role FROM member WHERE id = ?").bind(auth.memberId)]);
      const row = results[0]?.results[0] as ShareRow | undefined;
      const role = (results[1]?.results[0] as { role: string } | undefined)?.role;
      if (!row) fail(404, "CONTENT_NOT_FOUND");
      const own = row.author_user_id === auth.userId && row.author_member_id === auth.memberId;
      if (!own && role !== "owner" && role !== "admin") fail(404, "CONTENT_NOT_FOUND");
      if (!own && !reason?.trim()) fail(400, "REMOVAL_REASON_REQUIRED");
      const statements = [...this.assertion(`EXISTS (SELECT 1 FROM shared_artifacts s WHERE s.id = ? AND s.organization_id = ?
        AND s.status = 'active' AND ${liveConversationRow("s", "?")} AND ((s.author_user_id = ? AND s.author_member_id = ?)
        OR EXISTS (SELECT 1 FROM member actor WHERE actor.id = ? AND actor.role IN ('owner', 'admin'))))`,
      [shareId, auth.organizationId, this.now, auth.userId, auth.memberId, auth.memberId]),
      this.database.prepare("UPDATE shared_artifacts SET status = 'revoked', revoked_at = ?, delete_after = ? WHERE id = ? AND status = 'active'")
        .bind(this.now, deleteAfter, shareId),
      this.database.prepare(`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
        VALUES (?, ?, ?, 'shared_artifact.revoked', 'shared_artifact', ?, ?, ?)`)
        .bind(crypto.randomUUID(), auth.organizationId, auth.userId, shareId, JSON.stringify({ status: "success", reason: reason ?? null, management: !own }), this.nowEpochMs)];
      return { statements, reply: { status: 200, body: share({ ...row, status: "revoked" }, auth) } };
    });
  }
}
