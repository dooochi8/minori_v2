import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import {
  EMAIL_MAX_LENGTH,
  fingerprint,
  hasControlCharacter,
  normalizeEmail,
  sha256,
} from "./input-validation.js";
import type { TenantRole } from "./policy.js";

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1_000;
export const INVITATION_RESEND_INTERVAL_MS = 60 * 1_000;
export const INVITATION_EMAIL_MAX_LENGTH = EMAIL_MAX_LENGTH;
export const INVITATION_TOKEN_MAX_LENGTH = 512;

const roles = new Set<TenantRole>(["admin", "member"]);

export type InvitationStatus = "pending" | "accepted" | "expired" | "revoked";
export type InvitationDeliveryStatus = "queued" | "sent" | "failed" | "unknown";
export type InvitationOperationKind = "create" | "resend" | "accept" | "revoke";

export interface InvitationPublic {
  readonly id: string;
  readonly organizationId: string;
  readonly status: InvitationStatus;
  readonly expiresAtEpochMs: number;
  readonly deliveryStatus?: InvitationDeliveryStatus;
}

export interface InvitationDelivery {
  readonly invitationId: string;
  readonly organizationId: string;
  readonly email: string;
  readonly role: "admin" | "member";
  /** The raw token is only available to the injected delivery adapter. */
  readonly token: string;
  readonly tokenVersion: number;
  readonly expiresAtEpochMs: number;
}

export type InvitationDeliverySender = (
  delivery: InvitationDelivery,
) => Promise<void>;

export interface InvitationMutationBase {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly operationId: string;
  readonly nowEpochMs?: number;
}

export interface CreateInvitationRequest extends InvitationMutationBase {
  readonly organizationId: string;
  readonly email: string;
  readonly role: "admin" | "member";
}

export interface ResendInvitationRequest extends InvitationMutationBase {
  readonly invitationId: string;
}

export interface AcceptInvitationRequest extends InvitationMutationBase {
  readonly invitationId: string;
  readonly token: string;
}

export interface RevokeInvitationRequest extends InvitationMutationBase {
  readonly invitationId: string;
}

type InvitationFailureReason =
  | "invalid_input"
  | "session_inactive"
  | "session_expired"
  | "identity_not_verified"
  | "identity_inactive"
  | "organization_inactive"
  | "membership_inactive"
  | "role_insufficient"
  | "state_invalid"
  | "invitation_not_found"
  | "invitation_forbidden"
  | "invitation_expired"
  | "invitation_revoked"
  | "invitation_accepted"
  | "invitation_pending"
  | "already_member"
  | "operation_conflict"
  | "rate_limited"
  | "delivery_failed"
  | "delivery_unknown"
  | "unavailable";

export type InvitationMutationResult =
  | Readonly<{ ok: true; invitation: InvitationPublic; replayed?: true }>
  | Readonly<{ ok: false; reason: InvitationFailureReason }>;

interface AuthIdentity {
  readonly email: string;
  readonly userStateVersion: number;
}

interface InvitationRow {
  readonly id: string;
  readonly organization_id: string;
  readonly recipient_email: string;
  readonly role: string;
  readonly status: string;
  readonly token_hash: string;
  readonly token_version: number;
  readonly expires_at_ms: number;
  readonly created_at_ms: number;
  readonly updated_at_ms: number;
  readonly inviter_id: string;
  readonly accepted_at_ms: number | null;
  readonly revoked_at_ms: number | null;
}

interface OperationRow {
  readonly invitation_id: string;
  readonly organization_id: string;
  readonly actor_user_id: string;
  readonly operation_id: string;
  readonly operation_kind: string;
  readonly token_version: number;
  readonly status: string | null;
  readonly payload_hash: string;
}

interface MembershipRow {
  readonly member_id: string;
  readonly role: string;
  readonly membership_status: string | null;
  readonly membership_state_version: number | null;
  readonly membership_state_count: number;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 &&
    value.trim() === value && /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function validOperationId(value: unknown): value is string {
  return validIdentifier(value) && value.length >= 16;
}

function validTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function validRole(value: unknown): value is "admin" | "member" {
  return roles.has(value as TenantRole);
}

function validStatus(value: unknown): value is InvitationStatus {
  return value === "pending" || value === "accepted" || value === "expired" || value === "revoked";
}

function validToken(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= INVITATION_TOKEN_MAX_LENGTH &&
    value.trim() === value && !hasControlCharacter(value);
}

function validBase(request: InvitationMutationBase, nowEpochMs: number): boolean {
  return validIdentifier(request.sessionId) && validIdentifier(request.actorUserId) &&
    validOperationId(request.operationId) && validTimestamp(nowEpochMs);
}

function publicInvitation(row: InvitationRow, deliveryStatus?: InvitationDeliveryStatus): InvitationPublic {
  const base = {
    id: row.id,
    organizationId: row.organization_id,
    status: row.status as InvitationStatus,
    expiresAtEpochMs: row.expires_at_ms,
  };
  return deliveryStatus === undefined ? base : { ...base, deliveryStatus };
}

function randomToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, "-").replace(/\//gu, "_").replace(/=+$/u, "");
}

async function readIdentity(
  database: D1Database,
  request: InvitationMutationBase,
  nowEpochMs: number,
): Promise<AuthIdentity | InvitationMutationResult> {
  const row = await database
    .prepare(
      `SELECT user.email AS email,
              user.email_verified AS email_verified,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user_state.user_id AS user_state_user_id,
              user_state.status AS user_status,
              user_state.version AS user_state_version
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states AS user_state ON user_state.user_id = user.id
       WHERE session.id = ? AND session.user_id = ?`,
    )
    .bind(request.sessionId, request.actorUserId)
    .first<{
      email: string;
      email_verified: number;
      session_expires_at: number;
      session_created_at: number;
      session_updated_at: number;
      user_state_user_id: string | null;
      user_status: string | null;
      user_state_version: number | null;
    }>();

  if (row === null) return { ok: false, reason: "session_inactive" };
  if (row.email_verified !== 1) return { ok: false, reason: "identity_not_verified" };
  if (
    !validTimestamp(row.session_expires_at) ||
    !validTimestamp(row.session_created_at) ||
    !validTimestamp(row.session_updated_at) ||
    row.session_expires_at <= nowEpochMs ||
    row.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) return { ok: false, reason: "session_expired" };
  if (
    row.user_state_user_id !== request.actorUserId ||
    row.user_status === null ||
    row.user_state_version === null ||
    !validVersion(row.user_state_version)
  ) return { ok: false, reason: "state_invalid" };
  if (row.user_status !== "active") return { ok: false, reason: "identity_inactive" };
  const email = normalizeEmail(row.email);
  return email === null ? { ok: false, reason: "state_invalid" } : {
    email,
    userStateVersion: row.user_state_version,
  };
}

async function authorizeOrganization(
  database: D1Database,
  request: InvitationMutationBase,
  organizationId: string,
  requireManager: boolean,
): Promise<InvitationMutationResult | null> {
  const organization = await database
    .prepare("SELECT status, version FROM organization_states WHERE organization_id = ?")
    .bind(organizationId)
    .first<{ status: string; version: number }>();
  if (organization === null || !validVersion(organization.version) ||
      !["active", "suspended", "deleted"].includes(organization.status)) {
    return { ok: false, reason: "state_invalid" };
  }
  if (organization.status !== "active") return { ok: false, reason: "organization_inactive" };

  const rows = await database
    .prepare(
      `SELECT member.id AS member_id,
              member.role AS role,
              membership_states.status AS membership_status,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*) FROM membership_states AS duplicate_state
               WHERE duplicate_state.organization_id = member.organization_id
                 AND duplicate_state.user_id = member.user_id) AS membership_state_count
       FROM member
       LEFT JOIN membership_states ON membership_states.member_id = member.id
       WHERE member.organization_id = ? AND member.user_id = ?`,
    )
    .bind(organizationId, request.actorUserId)
    .all<MembershipRow>();
  if (rows.results.length !== 1) {
    return rows.results.length === 0
      ? { ok: false, reason: "membership_inactive" }
      : { ok: false, reason: "state_invalid" };
  }
  const row = rows.results[0];
  if (
    row === undefined ||
    !validIdentifier(row.member_id) ||
    row.membership_state_count !== 1 ||
    row.membership_status === null ||
    !validVersion(row.membership_state_version) ||
    !["active", "suspended"].includes(row.membership_status) ||
    !["owner", "admin", "member"].includes(row.role)
  ) return { ok: false, reason: "state_invalid" };
  if (row.membership_status !== "active") return { ok: false, reason: "membership_inactive" };
  if (requireManager && row.role !== "owner" && row.role !== "admin") {
    return { ok: false, reason: "role_insufficient" };
  }
  return null;
}

async function authorizeManager(
  database: D1Database,
  request: InvitationMutationBase,
  organizationId: string,
  nowEpochMs: number,
): Promise<InvitationMutationResult | null> {
  const identity = await readIdentity(database, request, nowEpochMs);
  if (!("email" in identity)) return identity;
  return authorizeOrganization(database, request, organizationId, true);
}

async function readInvitation(
  database: D1Database,
  invitationId: string,
  nowEpochMs: number,
): Promise<InvitationRow | InvitationMutationResult> {
  const row = await database
    .prepare(
      `SELECT id, organization_id, recipient_email, role, status,
              token_hash, token_version, expires_at_ms, created_at_ms,
              updated_at_ms, inviter_id, accepted_at_ms, revoked_at_ms
       FROM tenant_invitations WHERE id = ?`,
    )
    .bind(invitationId)
    .first<InvitationRow>();
  if (row === null) return { ok: false, reason: "invitation_not_found" };
  if (
    row.id !== invitationId ||
    !validIdentifier(row.organization_id) ||
    normalizeEmail(row.recipient_email) === null ||
    !validRole(row.role) ||
    !validStatus(row.status) ||
    typeof row.token_hash !== "string" || row.token_hash.length !== 64 ||
    !validVersion(row.token_version) ||
    !validTimestamp(row.expires_at_ms) ||
    !validTimestamp(row.created_at_ms) ||
    !validTimestamp(row.updated_at_ms) ||
    !validIdentifier(row.inviter_id)
  ) return { ok: false, reason: "state_invalid" };
  if (row.status === "pending" && row.expires_at_ms <= nowEpochMs) {
    await database
      .prepare(
        `UPDATE tenant_invitations SET status = 'expired', updated_at_ms = ?
         WHERE id = ? AND status = 'pending' AND expires_at_ms <= ?`,
      )
      .bind(nowEpochMs, invitationId, nowEpochMs)
      .run();
    return { ...row, status: "expired", updated_at_ms: nowEpochMs };
  }
  return row;
}

async function readOperation(
  database: D1Database,
  operationId: string,
): Promise<OperationRow | null> {
  return database
    .prepare(
      `SELECT invitation_id, organization_id, actor_user_id, operation_id,
              operation_kind, token_version, status, payload_hash
       FROM tenant_invitation_deliveries WHERE operation_id = ?`,
    )
    .bind(operationId)
    .first<OperationRow>();
}

function operationMatches(
  row: OperationRow,
  operationKind: InvitationOperationKind,
  invitationId: string,
  organizationId: string,
  actorUserId: string,
  payloadHash: string,
): boolean {
  return row.operation_kind === operationKind &&
    row.invitation_id === invitationId &&
    row.organization_id === organizationId &&
    row.actor_user_id === actorUserId &&
    row.payload_hash === payloadHash;
}

async function replayOperation(
  database: D1Database,
  row: OperationRow,
  operationKind: InvitationOperationKind,
  invitationId: string,
  organizationId: string,
  actorUserId: string,
  payloadHash: string,
  nowEpochMs: number,
): Promise<InvitationMutationResult> {
  if (!operationMatches(row, operationKind, invitationId, organizationId, actorUserId, payloadHash)) {
    return { ok: false, reason: "operation_conflict" };
  }
  const invitation = await readInvitation(database, invitationId, nowEpochMs);
  if (!("id" in invitation)) return invitation;
  if (operationKind === "create" || operationKind === "resend") {
    if (row.status === "failed") return { ok: false, reason: "delivery_failed" };
    if (row.status === "unknown" || row.status === "queued") {
      return { ok: false, reason: "delivery_unknown" };
    }
    if (row.status !== "sent") return { ok: false, reason: "state_invalid" };
    return { ok: true, invitation: publicInvitation(invitation, "sent"), replayed: true };
  }
  return { ok: true, invitation: publicInvitation(invitation), replayed: true };
}

async function markDelivery(
  database: D1Database,
  operationId: string,
  status: InvitationDeliveryStatus,
  nowEpochMs: number,
): Promise<void> {
  await database
    .prepare(
      `UPDATE tenant_invitation_deliveries
       SET status = ?, updated_at_ms = ?
       WHERE operation_id = ? AND status = 'queued'`,
    )
    .bind(status, nowEpochMs, operationId)
    .run();
}

function managerGuardStatement(
  database: D1Database,
  guardId: string,
  request: InvitationMutationBase,
  organizationId: string,
  nowEpochMs: number,
  recipientEmail?: string,
): D1PreparedStatement {
  const recipientPredicate = recipientEmail === undefined
    ? ""
    : `AND NOT EXISTS (
         SELECT 1
         FROM member AS recipient_member
         JOIN user AS recipient_user ON recipient_user.id = recipient_member.user_id
         WHERE recipient_member.organization_id = ?
           AND lower(recipient_user.email) = lower(?)
       )`;
  const bindings: Array<string | number> = [
    request.sessionId,
    request.actorUserId,
    nowEpochMs,
    nowEpochMs - SESSION_ABSOLUTE_MS,
    nowEpochMs - SESSION_IDLE_MS,
    organizationId,
    organizationId,
    request.actorUserId,
    organizationId,
    request.actorUserId,
    organizationId,
    request.actorUserId,
  ];
  if (recipientEmail !== undefined) bindings.push(organizationId, recipientEmail);
  bindings.push(guardId);
  return database
    .prepare(
      `UPDATE tenant_transaction_guards
       SET assertion = CASE WHEN EXISTS (
         SELECT 1
         FROM session
         JOIN user ON user.id = session.user_id
         JOIN user_account_states AS user_state ON user_state.user_id = user.id
         WHERE session.id = ? AND session.user_id = ?
           AND user.email_verified = 1
           AND session.expires_at > ?
           AND session.created_at > ?
           AND session.updated_at > ?
           AND user_state.status = 'active'
           AND typeof(user_state.version) = 'integer' AND user_state.version >= 1
       )
       AND EXISTS (
         SELECT 1 FROM organization_states AS organization_state
         WHERE organization_state.organization_id = ?
           AND organization_state.status = 'active'
           AND typeof(organization_state.version) = 'integer'
           AND organization_state.version >= 1
       )
       AND (
         SELECT COUNT(*)
         FROM member AS actor
         JOIN membership_states AS actor_state ON actor_state.member_id = actor.id
         WHERE actor.organization_id = ? AND actor.user_id = ?
           AND actor_state.organization_id = actor.organization_id
           AND actor_state.user_id = actor.user_id
           AND actor_state.status = 'active'
           AND typeof(actor_state.version) = 'integer' AND actor_state.version >= 1
           AND actor.role IN ('owner', 'admin')
       ) = 1
       AND (
         SELECT COUNT(*) FROM member AS actor_identity
         WHERE actor_identity.organization_id = ?
           AND actor_identity.user_id = ?
       ) = 1
       AND (
         SELECT COUNT(*) FROM membership_states AS actor_state_identity
         WHERE actor_state_identity.organization_id = ?
           AND actor_state_identity.user_id = ?
       ) = 1
       ${recipientPredicate}
       THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .bind(...bindings);
}

function acceptGuardStatement(
  database: D1Database,
  guardId: string,
  request: AcceptInvitationRequest,
  organizationId: string,
  email: string,
  tokenHash: string,
  nowEpochMs: number,
): D1PreparedStatement {
  return database
    .prepare(
      `UPDATE tenant_transaction_guards
       SET assertion = CASE WHEN EXISTS (
         SELECT 1
         FROM session
         JOIN user ON user.id = session.user_id
         JOIN user_account_states AS user_state ON user_state.user_id = user.id
         WHERE session.id = ? AND session.user_id = ?
           AND user.email_verified = 1
           AND lower(user.email) = lower(?)
           AND session.expires_at > ?
           AND session.created_at > ?
           AND session.updated_at > ?
           AND user_state.status = 'active'
           AND typeof(user_state.version) = 'integer' AND user_state.version >= 1
       )
       AND EXISTS (
         SELECT 1 FROM organization_states AS organization_state
         WHERE organization_state.organization_id = ?
           AND organization_state.status = 'active'
           AND typeof(organization_state.version) = 'integer'
           AND organization_state.version >= 1
       )
       AND EXISTS (
         SELECT 1 FROM tenant_invitations AS invitation
         WHERE invitation.id = ? AND invitation.organization_id = ?
           AND invitation.status = 'pending'
           AND invitation.token_hash = ?
           AND invitation.expires_at_ms > ?
       )
       THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .bind(
      request.sessionId,
      request.actorUserId,
      email,
      nowEpochMs,
      nowEpochMs - SESSION_ABSOLUTE_MS,
      nowEpochMs - SESSION_IDLE_MS,
      organizationId,
      request.invitationId,
      organizationId,
      tokenHash,
      nowEpochMs,
      guardId,
    );
}

async function sendDelivery(
  database: D1Database,
  delivery: InvitationDelivery,
  operationId: string,
  nowEpochMs: number,
  sender: InvitationDeliverySender,
  invitation: InvitationRow,
): Promise<InvitationMutationResult> {
  try {
    await sender(delivery);
  } catch (error) {
    const status: InvitationDeliveryStatus = error instanceof InvitationDeliveryUnknownError
      ? "unknown"
      : "failed";
    try {
      await markDelivery(database, operationId, status, nowEpochMs);
    } catch {
      return { ok: false, reason: "unavailable" };
    }
    return { ok: false, reason: status === "unknown" ? "delivery_unknown" : "delivery_failed" };
  }
  try {
    await markDelivery(database, operationId, "sent", nowEpochMs);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  return { ok: true, invitation: publicInvitation(invitation, "sent") };
}

export class InvitationDeliveryUnknownError extends Error {
  constructor() {
    super("INVITATION_DELIVERY_UNKNOWN");
    this.name = "InvitationDeliveryUnknownError";
  }
}

async function readExistingMember(
  database: D1Database,
  organizationId: string,
  email: string,
): Promise<"member" | "invalid" | null> {
  const rows = await database
    .prepare(
      `SELECT member.id AS member_id,
              membership_states.status AS membership_status,
              (SELECT COUNT(*) FROM member AS duplicate
               WHERE duplicate.organization_id = member.organization_id
                 AND duplicate.user_id = member.user_id) AS member_count,
              (SELECT COUNT(*) FROM membership_states AS state_duplicate
               WHERE state_duplicate.organization_id = member.organization_id
                 AND state_duplicate.user_id = member.user_id) AS membership_state_count
       FROM member
       JOIN user ON user.id = member.user_id
       LEFT JOIN membership_states ON membership_states.member_id = member.id
       WHERE member.organization_id = ? AND lower(user.email) = lower(?)`,
    )
    .bind(organizationId, email)
    .all<{
      member_id: string;
      membership_status: string | null;
      member_count: number;
      membership_state_count: number;
    }>();
  if (rows.results.length === 0) return null;
  if (rows.results.length !== 1) return "invalid";
  const row = rows.results[0];
  if (row === undefined || !validIdentifier(row.member_id) || row.member_count !== 1 ||
      row.membership_state_count !== 1 || row.membership_status === null ||
      !["active", "suspended"].includes(row.membership_status)) return "invalid";
  return "member";
}

async function expireLapsedPendingInvitations(
  database: D1Database,
  organizationId: string,
  email: string,
  nowEpochMs: number,
): Promise<void> {
  await database
    .prepare(
      `UPDATE tenant_invitations SET status = 'expired', updated_at_ms = ?
       WHERE organization_id = ? AND recipient_email = ? AND status = 'pending' AND expires_at_ms <= ?`,
    )
    .bind(nowEpochMs, organizationId, email, nowEpochMs)
    .run();
}

async function hasPendingInvitation(
  database: D1Database,
  organizationId: string,
  email: string,
): Promise<boolean> {
  const row = await database
    .prepare(
      `SELECT id FROM tenant_invitations
       WHERE organization_id = ? AND recipient_email = ? AND status = 'pending'
       LIMIT 1`,
    )
    .bind(organizationId, email)
    .first<{ id: string }>();
  return row !== null;
}

async function latestDelivery(
  database: D1Database,
  invitationId: string,
): Promise<number | null> {
  const row = await database
    .prepare(
      `SELECT created_at_ms FROM tenant_invitation_deliveries
       WHERE invitation_id = ? AND operation_kind IN ('create', 'resend')
       ORDER BY created_at_ms DESC LIMIT 1`,
    )
    .bind(invitationId)
    .first<{ created_at_ms: number }>();
  return row === null || !validTimestamp(row.created_at_ms) ? null : row.created_at_ms;
}

export async function createInvitation(
  database: D1Database,
  request: CreateInvitationRequest,
  sender: InvitationDeliverySender,
): Promise<InvitationMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? Date.now();
  const email = normalizeEmail(request.email);
  if (!validIdentifier(request.organizationId) || !validBase(request, nowEpochMs) ||
      email === null || !validRole(request.role)) return { ok: false, reason: "invalid_input" };

  const authorization = await authorizeManager(database, request, request.organizationId, nowEpochMs);
  if (authorization !== null) return authorization;
  const payloadHash = await fingerprint(["create", request.organizationId, request.actorUserId, email, request.role]);
  const previousOperation = await readOperation(database, request.operationId);
  if (previousOperation !== null) {
    return replayOperation(
      database,
      previousOperation,
      "create",
      previousOperation.invitation_id,
      request.organizationId,
      request.actorUserId,
      payloadHash,
      nowEpochMs,
    );
  }

  const existingMember = await readExistingMember(database, request.organizationId, email);
  if (existingMember === "invalid") return { ok: false, reason: "state_invalid" };
  if (existingMember === "member") return { ok: false, reason: "already_member" };
  await expireLapsedPendingInvitations(database, request.organizationId, email, nowEpochMs);
  if (await hasPendingInvitation(database, request.organizationId, email)) return { ok: false, reason: "invitation_pending" };

  const invitationId = crypto.randomUUID();
  const token = randomToken();
  const tokenHash = await sha256(token);
  const expiresAtEpochMs = nowEpochMs + INVITATION_TTL_MS;
  const operationRowId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, 1)").bind(operationRowId),
      managerGuardStatement(
        database,
        operationRowId,
        request,
        request.organizationId,
        nowEpochMs,
        email,
      ),
      database.prepare(
        `INSERT INTO tenant_invitations
         (id, organization_id, recipient_email, role, status, token_hash,
          token_version, expires_at_ms, created_at_ms, updated_at_ms, inviter_id,
          accepted_at_ms, revoked_at_ms)
         VALUES (?, ?, ?, ?, 'pending', ?, 1, ?, ?, ?, ?, NULL, NULL)`,
      ).bind(
        invitationId,
        request.organizationId,
        email,
        request.role,
        tokenHash,
        expiresAtEpochMs,
        nowEpochMs,
        nowEpochMs,
        request.actorUserId,
      ),
      database.prepare(
        `INSERT INTO tenant_invitation_deliveries
         (id, invitation_id, organization_id, actor_user_id, operation_id,
          operation_kind, token_version, status, provider_id, payload_hash,
          created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, 'create', 1, 'queued', NULL, ?, ?, ?)`,
      ).bind(
        operationRowId,
        invitationId,
        request.organizationId,
        request.actorUserId,
        request.operationId,
        payloadHash,
        nowEpochMs,
        nowEpochMs,
      ),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(operationRowId),
    ]);
  } catch {
    const retry = await readOperation(database, request.operationId);
    if (retry !== null) {
      return replayOperation(database, retry, "create", retry.invitation_id, request.organizationId, request.actorUserId, payloadHash, nowEpochMs);
    }
    const reauthorization = await authorizeManager(database, request, request.organizationId, nowEpochMs);
    if (reauthorization !== null) return reauthorization;
    return await hasPendingInvitation(database, request.organizationId, email)
      ? { ok: false, reason: "invitation_pending" }
      : { ok: false, reason: "operation_conflict" };
  }

  const invitation: InvitationRow = {
    id: invitationId,
    organization_id: request.organizationId,
    recipient_email: email,
    role: request.role,
    status: "pending",
    token_hash: tokenHash,
    token_version: 1,
    expires_at_ms: expiresAtEpochMs,
    created_at_ms: nowEpochMs,
    updated_at_ms: nowEpochMs,
    inviter_id: request.actorUserId,
    accepted_at_ms: null,
    revoked_at_ms: null,
  };
  return sendDelivery(
    database,
    {
      invitationId,
      organizationId: request.organizationId,
      email,
      role: request.role,
      token,
      tokenVersion: 1,
      expiresAtEpochMs,
    },
    request.operationId,
    nowEpochMs,
    sender,
    invitation,
  );
}

export async function resendInvitation(
  database: D1Database,
  request: ResendInvitationRequest,
  sender: InvitationDeliverySender,
): Promise<InvitationMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? Date.now();
  if (!validIdentifier(request.invitationId) || !validBase(request, nowEpochMs)) return { ok: false, reason: "invalid_input" };
  const initial = await readInvitation(database, request.invitationId, nowEpochMs);
  if (!("id" in initial)) return initial;
  const authorization = await authorizeManager(database, request, initial.organization_id, nowEpochMs);
  if (authorization !== null) return authorization;
  const payloadHash = await fingerprint(["resend", initial.organization_id, request.actorUserId, request.invitationId]);
  const previousOperation = await readOperation(database, request.operationId);
  if (previousOperation !== null) {
    return replayOperation(database, previousOperation, "resend", request.invitationId, initial.organization_id, request.actorUserId, payloadHash, nowEpochMs);
  }
  if (initial.status === "revoked") return { ok: false, reason: "invitation_revoked" };
  if (initial.status === "accepted") return { ok: false, reason: "invitation_accepted" };
  const lastDelivery = await latestDelivery(database, request.invitationId);
  if (lastDelivery !== null && nowEpochMs - lastDelivery < INVITATION_RESEND_INTERVAL_MS) {
    return { ok: false, reason: "rate_limited" };
  }
  const token = randomToken();
  const tokenHash = await sha256(token);
  const tokenVersion = initial.token_version + 1;
  const expiresAtEpochMs = nowEpochMs + INVITATION_TTL_MS;
  const guardId = crypto.randomUUID();
  const deliveryId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, 1)").bind(guardId),
      managerGuardStatement(
        database,
        guardId,
        request,
        initial.organization_id,
        nowEpochMs,
      ),
      database.prepare(
        `UPDATE tenant_invitations
         SET status = 'pending', token_hash = ?, token_version = ?,
             expires_at_ms = ?, updated_at_ms = ?, accepted_at_ms = NULL,
             revoked_at_ms = NULL
         WHERE id = ? AND status IN ('pending', 'expired')
           AND token_version = ? AND token_hash = ?`,
      ).bind(tokenHash, tokenVersion, expiresAtEpochMs, nowEpochMs, request.invitationId, initial.token_version, initial.token_hash),
      database.prepare(
        `UPDATE tenant_transaction_guards
         SET assertion = CASE WHEN assertion = 1 AND changes() = 1 THEN 1 ELSE 0 END
         WHERE id = ?`,
      ).bind(guardId),
      database.prepare(
        `INSERT INTO tenant_invitation_deliveries
         (id, invitation_id, organization_id, actor_user_id, operation_id,
          operation_kind, token_version, status, provider_id, payload_hash,
          created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, 'resend', ?, 'queued', NULL, ?, ?, ?)`,
      ).bind(
        deliveryId,
        request.invitationId,
        initial.organization_id,
        request.actorUserId,
        request.operationId,
        tokenVersion,
        payloadHash,
        nowEpochMs,
        nowEpochMs,
      ),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch {
    const retry = await readOperation(database, request.operationId);
    if (retry !== null) {
      return replayOperation(database, retry, "resend", request.invitationId, initial.organization_id, request.actorUserId, payloadHash, nowEpochMs);
    }
    return { ok: false, reason: "operation_conflict" };
  }
  const invitation: InvitationRow = {
    ...initial,
    status: "pending",
    token_hash: tokenHash,
    token_version: tokenVersion,
    expires_at_ms: expiresAtEpochMs,
    updated_at_ms: nowEpochMs,
    accepted_at_ms: null,
    revoked_at_ms: null,
  };
  return sendDelivery(
    database,
    {
      invitationId: request.invitationId,
      organizationId: initial.organization_id,
      email: normalizeEmail(initial.recipient_email) as string,
      role: initial.role as "admin" | "member",
      token,
      tokenVersion,
      expiresAtEpochMs,
    },
    request.operationId,
    nowEpochMs,
    sender,
    invitation,
  );
}

export async function acceptInvitation(
  database: D1Database,
  request: AcceptInvitationRequest,
): Promise<InvitationMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? Date.now();
  if (!validIdentifier(request.invitationId) || !validToken(request.token) || !validBase(request, nowEpochMs)) return { ok: false, reason: "invalid_input" };
  const identity = await readIdentity(database, request, nowEpochMs);
  if (!("email" in identity)) return identity;
  const tokenHash = await sha256(request.token);
  const invitationCandidate = await database
    .prepare("SELECT organization_id FROM tenant_invitations WHERE id = ?")
    .bind(request.invitationId)
    .first<{ organization_id: string }>();
  if (invitationCandidate === null || !validIdentifier(invitationCandidate.organization_id)) return { ok: false, reason: "invitation_not_found" };
  const organizationId = invitationCandidate.organization_id;
  const payloadHash = await fingerprint(["accept", organizationId, request.actorUserId, request.invitationId, tokenHash]);
  const previousOperation = await readOperation(database, request.operationId);
  if (previousOperation !== null) {
    return replayOperation(database, previousOperation, "accept", request.invitationId, organizationId, request.actorUserId, payloadHash, nowEpochMs);
  }
  const invitationValue = await readInvitation(database, request.invitationId, nowEpochMs);
  if (!("id" in invitationValue)) return invitationValue;
  const authorization = await authorizeOrganization(database, request, organizationId, false);
  if (
    authorization !== null &&
    (authorization.ok || authorization.reason !== "membership_inactive")
  ) return authorization;
  const organization = await database.prepare("SELECT status, version FROM organization_states WHERE organization_id = ?").bind(organizationId).first<{ status: string; version: number }>();
  if (organization === null || organization.status !== "active" || !validVersion(organization.version)) return { ok: false, reason: "state_invalid" };
  if (invitationValue.status === "expired") return { ok: false, reason: "invitation_expired" };
  if (invitationValue.status === "revoked") return { ok: false, reason: "invitation_revoked" };
  if (invitationValue.status === "accepted") {
    if (invitationValue.token_hash !== tokenHash || normalizeEmail(invitationValue.recipient_email) !== identity.email) {
      return { ok: false, reason: "invitation_forbidden" };
    }
    const acceptedMember = await readExistingMember(database, organizationId, identity.email);
    if (acceptedMember === "invalid") return { ok: false, reason: "state_invalid" };
    if (acceptedMember === "member") return { ok: false, reason: "already_member" };
    return { ok: false, reason: "invitation_accepted" };
  }
  if (invitationValue.token_hash !== tokenHash || invitationValue.expires_at_ms <= nowEpochMs) return { ok: false, reason: "invitation_forbidden" };
  if (normalizeEmail(invitationValue.recipient_email) !== identity.email) return { ok: false, reason: "invitation_forbidden" };
  const existingMember = await readExistingMember(database, organizationId, identity.email);
  if (existingMember === "invalid") return { ok: false, reason: "state_invalid" };
  if (existingMember === "member") return { ok: false, reason: "already_member" };
  const previousLeft = await database.prepare("SELECT 1 AS found FROM membership_events WHERE organization_id = ? AND subject_user_id = ? AND event_type = 'left' LIMIT 1").bind(organizationId, request.actorUserId).first<{ found: number }>();
  const eventType = previousLeft === null ? "joined" : "rejoined";
  const memberId = crypto.randomUUID();
  const guardId = crypto.randomUUID();
  const receiptId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, 1)").bind(guardId),
      acceptGuardStatement(
        database,
        guardId,
        request,
        organizationId,
        identity.email,
        tokenHash,
        nowEpochMs,
      ),
      database.prepare(
        `UPDATE tenant_invitations SET status = 'accepted', accepted_at_ms = ?, updated_at_ms = ?
         WHERE id = ? AND organization_id = ? AND status = 'pending'
           AND token_hash = ? AND expires_at_ms > ?`,
      ).bind(nowEpochMs, nowEpochMs, request.invitationId, organizationId, tokenHash, nowEpochMs),
      database.prepare(
        `UPDATE tenant_transaction_guards
         SET assertion = CASE WHEN assertion = 1 AND changes() = 1 THEN 1 ELSE 0 END
         WHERE id = ?`,
      ).bind(guardId),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(memberId, organizationId, request.actorUserId, invitationValue.role, nowEpochMs),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, request.actorUserId, nowEpochMs, nowEpochMs),
      database.prepare(
        `INSERT INTO membership_events
         (id, operation_id, payload_hash, organization_id, subject_user_id,
          actor_user_id, member_id_snapshot, event_type, previous_status,
          next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?)`,
      ).bind(
        crypto.randomUUID(),
        `invitation:${request.operationId}`,
        payloadHash,
        organizationId,
        request.actorUserId,
        request.actorUserId,
        memberId,
        eventType,
        eventType === "rejoined" ? "left" : null,
        invitationValue.role,
        nowEpochMs,
        nowEpochMs,
      ),
      database.prepare(
        `INSERT INTO tenant_invitation_deliveries
         (id, invitation_id, organization_id, actor_user_id, operation_id,
          operation_kind, token_version, status, provider_id, payload_hash,
          created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, 'accept', ?, NULL, NULL, ?, ?, ?)`,
      ).bind(receiptId, request.invitationId, organizationId, request.actorUserId, request.operationId, invitationValue.token_version, payloadHash, nowEpochMs, nowEpochMs),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch {
    const retry = await readOperation(database, request.operationId);
    if (retry !== null) return replayOperation(database, retry, "accept", request.invitationId, organizationId, request.actorUserId, payloadHash, nowEpochMs);
    const memberState = await readExistingMember(database, organizationId, identity.email);
    return memberState === "member" ? { ok: false, reason: "already_member" } : { ok: false, reason: "operation_conflict" };
  }
  return {
    ok: true,
    invitation: publicInvitation({ ...invitationValue, status: "accepted", accepted_at_ms: nowEpochMs, updated_at_ms: nowEpochMs }),
  };
}

export async function revokeInvitation(
  database: D1Database,
  request: RevokeInvitationRequest,
): Promise<InvitationMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? Date.now();
  if (!validIdentifier(request.invitationId) || !validBase(request, nowEpochMs)) return { ok: false, reason: "invalid_input" };
  const initial = await readInvitation(database, request.invitationId, nowEpochMs);
  if (!("id" in initial)) return initial;
  const authorization = await authorizeManager(database, request, initial.organization_id, nowEpochMs);
  if (authorization !== null) return authorization;
  const payloadHash = await fingerprint(["revoke", initial.organization_id, request.actorUserId, request.invitationId]);
  const previousOperation = await readOperation(database, request.operationId);
  if (previousOperation !== null) return replayOperation(database, previousOperation, "revoke", request.invitationId, initial.organization_id, request.actorUserId, payloadHash, nowEpochMs);
  if (initial.status === "accepted") return { ok: false, reason: "invitation_accepted" };
  if (initial.status === "revoked") return { ok: false, reason: "invitation_revoked" };
  const guardId = crypto.randomUUID();
  const receiptId = crypto.randomUUID();
  try {
    await database.batch([
      database.prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, 1)").bind(guardId),
      managerGuardStatement(
        database,
        guardId,
        request,
        initial.organization_id,
        nowEpochMs,
      ),
      database.prepare(
        `UPDATE tenant_invitations
         SET status = 'revoked', revoked_at_ms = ?, updated_at_ms = ?
         WHERE id = ? AND status IN ('pending', 'expired')
           AND token_version = ? AND token_hash = ?`,
      ).bind(nowEpochMs, nowEpochMs, request.invitationId, initial.token_version, initial.token_hash),
      database.prepare(
        `UPDATE tenant_transaction_guards
         SET assertion = CASE WHEN assertion = 1 AND changes() = 1 THEN 1 ELSE 0 END
         WHERE id = ?`,
      ).bind(guardId),
      database.prepare(
        `INSERT INTO tenant_invitation_deliveries
         (id, invitation_id, organization_id, actor_user_id, operation_id,
          operation_kind, token_version, status, provider_id, payload_hash,
          created_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, 'revoke', ?, NULL, NULL, ?, ?, ?)`,
      ).bind(receiptId, request.invitationId, initial.organization_id, request.actorUserId, request.operationId, initial.token_version, payloadHash, nowEpochMs, nowEpochMs),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
  } catch {
    const retry = await readOperation(database, request.operationId);
    if (retry !== null) return replayOperation(database, retry, "revoke", request.invitationId, initial.organization_id, request.actorUserId, payloadHash, nowEpochMs);
    return { ok: false, reason: "operation_conflict" };
  }
  return { ok: true, invitation: publicInvitation({ ...initial, status: "revoked", revoked_at_ms: nowEpochMs, updated_at_ms: nowEpochMs }) };
}
