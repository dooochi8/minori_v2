import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import {
  authorizeMembershipExit,
  authorizeRoleChange,
  type AuthorizationContext,
  type AuthorizationDecision,
  type TenantRole,
} from "./policy.js";
import { systemClock } from "../../platform/clock.js";

const encoder = new TextEncoder();
const roles = new Set<TenantRole>(["owner", "admin", "member"]);
const memberListLimit = 128;
const displayNameMaxLength = 256;
const listIdentifierMaxLength = 128;
const listIdentifierFetchLength = listIdentifierMaxLength + 1;
const displayNameFetchLength = displayNameMaxLength + 1;
const statusFetchLength = 17;
const OWNER_ACCOUNT_ACTIVE = "NOT EXISTS (SELECT 1 FROM user_account_states AS owner_account WHERE owner_account.user_id = owner.user_id AND owner_account.status <> 'active')";

type DenialReason = Exclude<AuthorizationDecision, { allowed: true }>["reason"];
type MutationReason =
  | DenialReason
  | "membership_ambiguous"
  | "state_invalid"
  | "operation_conflict"
  | "role_unchanged"
  | "stale_state";

export type MembershipMutationResult =
  | { readonly ok: true; readonly replayed?: true }
  | { readonly ok: false; readonly reason: MutationReason };

interface MutationBase {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly organizationId: string;
  readonly targetMembershipId: string;
  readonly operationId: string;
  readonly nowEpochMs?: number;
}

export interface ChangeMembershipRoleRequest extends MutationBase {
  readonly nextRole: TenantRole;
}

export type ExitMembershipRequest = MutationBase;

export interface ListMembersRequest {
  readonly sessionId: string;
  readonly actorUserId: string;
  readonly organizationId: string;
  readonly nowEpochMs?: number;
}

export interface ListedMember {
  readonly membership_id: string;
  readonly user_id: string;
  readonly display_name: string | null;
  readonly role: TenantRole;
}

export type ListMembersReason =
  | "invalid_input"
  | "identity_not_verified"
  | "identity_inactive"
  | "session_inactive"
  | "session_expired"
  | "not_found"
  | "organization_inactive"
  | "membership_inactive"
  | "membership_ambiguous"
  | "state_invalid";

export type ListMembersResult =
  | { readonly ok: true; readonly members: readonly ListedMember[] }
  | { readonly ok: false; readonly reason: ListMembersReason };

type MemberListScope = "garden" | "self";

interface ActorListAccess {
  readonly scope: MemberListScope;
  readonly actorMemberId: string;
}

interface AuthSnapshot {
  readonly email_verified: number;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly user_state_user_id: string | null;
  readonly user_status: string | null;
  readonly user_state_version: number | null;
  readonly organization_state_organization_id: string | null;
  readonly organization_status: string | null;
  readonly organization_state_version: number | null;
}

type IdentityStatus = "active" | "suspended" | "deleted";
type OrganizationStatus = IdentityStatus;
type MembershipStatus = "active" | "left" | "suspended";

interface ValidAuthSnapshot extends AuthSnapshot {
  readonly user_state_user_id: string;
  readonly user_status: IdentityStatus;
  readonly user_state_version: number;
  readonly organization_state_organization_id: string;
  readonly organization_status: OrganizationStatus;
  readonly organization_state_version: number;
}

interface MembershipSnapshotRow {
  readonly actor_member_id: string | null;
  readonly actor_user_id: string | null;
  readonly actor_organization_id: string | null;
  readonly actor_role: string | null;
  readonly actor_state_member_id: string | null;
  readonly actor_state_organization_id: string | null;
  readonly actor_state_user_id: string | null;
  readonly actor_status: string | null;
  readonly actor_state_version: number | null;
  readonly target_member_id: string;
  readonly target_user_id: string;
  readonly target_organization_id: string;
  readonly target_role: string;
  readonly target_state_member_id: string | null;
  readonly target_state_organization_id: string | null;
  readonly target_state_user_id: string | null;
  readonly target_status: string | null;
  readonly target_state_version: number | null;
  readonly owner_count: number;
  readonly target_identity_count: number;
}

interface MutationSnapshot {
  readonly context: AuthorizationContext;
  readonly actorMemberId: string;
  readonly actorRole: TenantRole;
  readonly actorStateVersion: number;
  readonly targetMembership: AuthorizationContext["membership"];
  readonly targetMemberId: string;
  readonly targetRole: TenantRole;
  readonly targetStateVersion: number;
  readonly activeOwnerCount: number;
}

interface ReceiptRow {
  readonly payload_hash: string;
  readonly organization_id: string;
  readonly actor_user_id: string | null;
  readonly member_id_snapshot: string;
  readonly event_type: string;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validOperationId(value: unknown): value is string {
  return validIdentifier(value) && value.length >= 16 && value.length <= 128;
}

function validNow(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validStateVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function validIdentityStatus(value: unknown): value is IdentityStatus {
  return value === "active" || value === "suspended" || value === "deleted";
}

function validOrganizationStatus(value: unknown): value is OrganizationStatus {
  return validIdentityStatus(value);
}

function validMembershipStatus(value: unknown): value is MembershipStatus {
  return value === "active" || value === "left" || value === "suspended";
}

async function fingerprint(parts: readonly string[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(JSON.stringify(parts)));
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function readAuthSnapshot(
  database: D1Database,
  request: MutationBase,
  nowEpochMs: number,
): Promise<ValidAuthSnapshot | MembershipMutationResult> {
  const snapshot = await database
    .prepare(
      `SELECT user.email_verified,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user_state.user_id AS user_state_user_id,
              user_state.status AS user_status,
              user_state.version AS user_state_version,
              organization_state.organization_id AS organization_state_organization_id,
              organization_state.status AS organization_status,
              organization_state.version AS organization_state_version
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states AS user_state ON user_state.user_id = user.id
       JOIN organization ON organization.id = ?
       LEFT JOIN organization_states AS organization_state
         ON organization_state.organization_id = organization.id
       WHERE session.id = ? AND session.user_id = ?`,
    )
    .bind(request.organizationId, request.sessionId, request.actorUserId)
    .first<AuthSnapshot>();

  if (snapshot === null) return { ok: false, reason: "session_inactive" };
  if (snapshot.email_verified !== 1) return { ok: false, reason: "identity_not_verified" };
  if (
    !validNow(snapshot.session_expires_at) ||
    !validNow(snapshot.session_created_at) ||
    !validNow(snapshot.session_updated_at) ||
    snapshot.session_expires_at <= nowEpochMs ||
    snapshot.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    snapshot.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) {
    return { ok: false, reason: "session_expired" };
  }
  if (
    snapshot.user_state_user_id !== request.actorUserId ||
    !validIdentityStatus(snapshot.user_status) ||
    !validStateVersion(snapshot.user_state_version) ||
    snapshot.organization_state_organization_id !== request.organizationId ||
    !validOrganizationStatus(snapshot.organization_status) ||
    !validStateVersion(snapshot.organization_state_version)
  ) {
    return { ok: false, reason: "state_invalid" };
  }
  if (snapshot.user_status !== "active") return { ok: false, reason: "identity_inactive" };
  if (snapshot.organization_status !== "active") {
    return { ok: false, reason: "organization_inactive" };
  }
  return snapshot as ValidAuthSnapshot;
}

async function readReceipt(
  database: D1Database,
  operationId: string,
): Promise<ReceiptRow | null> {
  return database
    .prepare(
      `SELECT payload_hash, organization_id, actor_user_id,
              member_id_snapshot, event_type
       FROM membership_events
       WHERE operation_id = ?`,
    )
    .bind(operationId)
    .first<ReceiptRow>();
}

function receiptResult(
  receipt: ReceiptRow | null,
  request: MutationBase,
  payloadFingerprint: string,
  eventType: "role_changed" | "left",
): MembershipMutationResult | null {
  if (receipt === null) return null;
  return receipt.payload_hash === payloadFingerprint &&
    receipt.organization_id === request.organizationId &&
    receipt.actor_user_id === request.actorUserId &&
    receipt.member_id_snapshot === request.targetMembershipId &&
    receipt.event_type === eventType
    ? { ok: true, replayed: true }
    : { ok: false, reason: "operation_conflict" };
}

async function readMembershipSnapshot(
  database: D1Database,
  request: MutationBase,
  nowEpochMs: number,
  auth: ValidAuthSnapshot,
): Promise<MutationSnapshot | MembershipMutationResult> {
  const result = await database
    .prepare(
      `SELECT actor.id AS actor_member_id,
              actor.user_id AS actor_user_id,
              actor.organization_id AS actor_organization_id,
              actor.role AS actor_role,
              actor_state.member_id AS actor_state_member_id,
              actor_state.organization_id AS actor_state_organization_id,
              actor_state.user_id AS actor_state_user_id,
              actor_state.status AS actor_status,
              actor_state.version AS actor_state_version,
              target.id AS target_member_id,
              target.user_id AS target_user_id,
              target.organization_id AS target_organization_id,
              target.role AS target_role,
              target_state.member_id AS target_state_member_id,
              target_state.organization_id AS target_state_organization_id,
              target_state.user_id AS target_state_user_id,
              target_state.status AS target_status,
              target_state.version AS target_state_version,
              (SELECT COUNT(*)
               FROM member AS owner
               JOIN membership_states AS owner_state ON owner_state.member_id = owner.id
               WHERE owner.organization_id = ?
                 AND owner.role = 'owner'
                 AND owner_state.organization_id = owner.organization_id
                 AND owner_state.user_id = owner.user_id
                 AND owner_state.status = 'active'
                 AND ${OWNER_ACCOUNT_ACTIVE}) AS owner_count,
              (SELECT COUNT(*) FROM member AS duplicate
               WHERE duplicate.organization_id = target.organization_id
                 AND duplicate.user_id = target.user_id) AS target_identity_count
       FROM member AS target
       LEFT JOIN membership_states AS target_state ON target_state.member_id = target.id
       LEFT JOIN member AS actor
         ON actor.organization_id = ? AND actor.user_id = ?
       LEFT JOIN membership_states AS actor_state ON actor_state.member_id = actor.id
       WHERE target.id = ?`,
    )
    .bind(
      request.organizationId,
      request.organizationId,
      request.actorUserId,
      request.targetMembershipId,
    )
    .all<MembershipSnapshotRow>();

  if (result.results.length === 0) return { ok: false, reason: "membership_inactive" };
  const targetTenant = result.results[0]?.target_organization_id;
  if (targetTenant !== request.organizationId) return { ok: false, reason: "tenant_mismatch" };
  if (result.results.length !== 1) return { ok: false, reason: "membership_ambiguous" };
  const row = result.results[0];
  if (row === undefined || row.target_identity_count !== 1) {
    return { ok: false, reason: "membership_ambiguous" };
  }
  if (
    row.actor_member_id === null ||
    row.actor_user_id !== request.actorUserId ||
    row.actor_organization_id !== request.organizationId
  ) {
    return { ok: false, reason: "membership_inactive" };
  }
  if (
    row.actor_state_member_id !== row.actor_member_id ||
    row.actor_state_organization_id !== row.actor_organization_id ||
    row.actor_state_user_id !== row.actor_user_id ||
    !validMembershipStatus(row.actor_status) ||
    !validStateVersion(row.actor_state_version)
  ) {
    return { ok: false, reason: "state_invalid" };
  }
  if (row.actor_status !== "active") return { ok: false, reason: "membership_inactive" };
  if (!roles.has(row.actor_role as TenantRole)) {
    return { ok: false, reason: "membership_inactive" };
  }
  if (
    row.target_state_member_id !== row.target_member_id ||
    row.target_state_organization_id !== row.target_organization_id ||
    row.target_state_user_id !== row.target_user_id ||
    !validMembershipStatus(row.target_status) ||
    !validStateVersion(row.target_state_version)
  ) {
    return { ok: false, reason: "state_invalid" };
  }
  if (row.target_status !== "active") return { ok: false, reason: "membership_inactive" };
  if (!roles.has(row.target_role as TenantRole)) {
    return { ok: false, reason: "membership_inactive" };
  }

  const actorRole = row.actor_role as TenantRole;
  const targetRole = row.target_role as TenantRole;
  const actorStateVersion = row.actor_state_version;
  const targetStateVersion = row.target_state_version;
  const context: AuthorizationContext = {
    nowEpochMs,
    identity: { userId: request.actorUserId, emailVerified: true, status: "active" },
    session: {
      userId: request.actorUserId,
      status: "active",
      expiresAtEpochMs: auth.session_expires_at,
    },
    organization: { organizationId: request.organizationId, status: "active" },
    membership: {
      userId: request.actorUserId,
      organizationId: request.organizationId,
      role: actorRole,
      status: "active",
    },
  };
  return {
    context,
    actorMemberId: row.actor_member_id,
    actorRole,
    actorStateVersion,
    targetMembership: {
      userId: row.target_user_id,
      organizationId: row.target_organization_id,
      role: targetRole,
      status: "active",
    },
    targetMemberId: row.target_member_id,
    targetRole,
    targetStateVersion,
    activeOwnerCount: row.owner_count,
  };
}

function commonMutationPredicate(): string {
  return `
    AND EXISTS (
      SELECT 1 FROM session
      JOIN user ON user.id = session.user_id
      JOIN user_account_states AS user_state ON user_state.user_id = user.id
      WHERE session.id = ? AND session.user_id = ?
        AND session.expires_at = ? AND session.created_at = ? AND session.updated_at = ?
        AND session.expires_at > ?
        AND session.created_at > ? AND session.updated_at > ?
        AND user.email_verified = 1
        AND user_state.status = 'active' AND user_state.version = ?
    )
    AND EXISTS (
      SELECT 1 FROM organization_states AS organization_state
      WHERE organization_state.organization_id = ?
        AND organization_state.status = 'active'
        AND organization_state.version = ?
    )
    AND EXISTS (
      SELECT 1 FROM member AS actor
      JOIN membership_states AS actor_state ON actor_state.member_id = actor.id
      WHERE actor.id = ? AND actor.organization_id = ? AND actor.user_id = ?
        AND actor.role = ? AND actor_state.organization_id = actor.organization_id
        AND actor_state.user_id = actor.user_id AND actor_state.status = 'active'
        AND actor_state.version = ?
    )
    AND (SELECT COUNT(*) FROM member AS actor_duplicate
         WHERE actor_duplicate.organization_id = ? AND actor_duplicate.user_id = ?) = 1
    AND (SELECT COUNT(*) FROM member AS target_duplicate
         WHERE target_duplicate.organization_id = target.organization_id
           AND target_duplicate.user_id = target.user_id) = 1`;
}

function commonBindings(
  request: MutationBase,
  nowEpochMs: number,
  auth: ValidAuthSnapshot,
  snapshot: MutationSnapshot,
): readonly (string | number)[] {
  return [
    request.sessionId,
    request.actorUserId,
    auth.session_expires_at,
    auth.session_created_at,
    auth.session_updated_at,
    nowEpochMs,
    nowEpochMs - SESSION_ABSOLUTE_MS,
    nowEpochMs - SESSION_IDLE_MS,
    auth.user_state_version,
    request.organizationId,
    auth.organization_state_version,
    snapshot.actorMemberId,
    request.organizationId,
    request.actorUserId,
    snapshot.actorRole,
    snapshot.actorStateVersion,
    request.organizationId,
    request.actorUserId,
  ];
}

function sessionGuardStatement(
  database: D1Database,
  guardId: string,
  request: MutationBase,
  nowEpochMs: number,
  auth: ValidAuthSnapshot,
): D1PreparedStatement {
  return database
    .prepare(
      `UPDATE tenant_transaction_guards
       SET assertion = CASE WHEN EXISTS (
         SELECT 1 FROM session
         JOIN user ON user.id = session.user_id
         JOIN user_account_states AS user_state ON user_state.user_id = user.id
         WHERE session.id = ? AND session.user_id = ?
           AND session.expires_at = ? AND session.created_at = ? AND session.updated_at = ?
           AND session.expires_at > ?
           AND session.created_at > ? AND session.updated_at > ?
           AND user.email_verified = 1 AND user_state.status = 'active'
           AND user_state.version = ?
       ) THEN 1 ELSE 0 END
       WHERE id = ?`,
    )
    .bind(
      request.sessionId,
      request.actorUserId,
      auth.session_expires_at,
      auth.session_created_at,
      auth.session_updated_at,
      nowEpochMs,
      nowEpochMs - SESSION_ABSOLUTE_MS,
      nowEpochMs - SESSION_IDLE_MS,
      auth.user_state_version,
      guardId,
    );
}

function denial(decision: AuthorizationDecision): MembershipMutationResult | null {
  return decision.allowed ? null : { ok: false, reason: decision.reason };
}

function validBase(request: MutationBase, nowEpochMs: number): boolean {
  return validIdentifier(request.sessionId) &&
    validIdentifier(request.actorUserId) &&
    validIdentifier(request.organizationId) &&
    validIdentifier(request.targetMembershipId) &&
    validOperationId(request.operationId) &&
    validNow(nowEpochMs);
}

async function retryResult(
  database: D1Database,
  request: MutationBase,
  payloadFingerprint: string,
  eventType: "role_changed" | "left",
): Promise<MembershipMutationResult> {
  const receipt = receiptResult(
    await readReceipt(database, request.operationId),
    request,
    payloadFingerprint,
    eventType,
  );
  return receipt ?? { ok: false, reason: "stale_state" };
}

export async function changeMembershipRole(
  database: D1Database,
  request: ChangeMembershipRoleRequest,
): Promise<MembershipMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? systemClock.epochMs();
  if (!validBase(request, nowEpochMs) || !roles.has(request.nextRole)) {
    return { ok: false, reason: "invalid_input" };
  }
  const payloadFingerprint = await fingerprint([
    "role_changed",
    request.organizationId,
    request.actorUserId,
    request.targetMembershipId,
    request.nextRole,
  ]);
  const auth = await readAuthSnapshot(database, request, nowEpochMs);
  if ("ok" in auth) return auth;
  const receipt = receiptResult(
    await readReceipt(database, request.operationId),
    request,
    payloadFingerprint,
    "role_changed",
  );
  if (receipt !== null) return receipt;
  const snapshot = await readMembershipSnapshot(database, request, nowEpochMs, auth);
  if ("ok" in snapshot) return snapshot;
  if (snapshot.targetRole === request.nextRole) return { ok: false, reason: "role_unchanged" };
  const rejected = denial(authorizeRoleChange({
    context: snapshot.context,
    targetMembership: snapshot.targetMembership,
    nextRole: request.nextRole,
    activeOwnerCount: snapshot.activeOwnerCount,
  }));
  if (rejected !== null) return rejected;

  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      database
        .prepare(
          `UPDATE member AS target SET role = ?
           WHERE target.id = ? AND target.organization_id = ? AND target.user_id = ?
             AND target.role = ?
             AND EXISTS (
               SELECT 1 FROM membership_states AS target_state
               WHERE target_state.member_id = target.id
                 AND target_state.organization_id = target.organization_id
                 AND target_state.user_id = target.user_id
                 AND target_state.status = 'active' AND target_state.version = ?
             )
             ${commonMutationPredicate()}
             AND (? = 'owner' OR (? = 'admin' AND target.role <> 'owner' AND ? <> 'owner'))
             AND NOT (target.user_id = ? AND ? <> 'owner' AND ? = 'owner')
             AND (target.role <> 'owner' OR ? = 'owner' OR (
               SELECT COUNT(*) FROM member AS owner
               JOIN membership_states AS owner_state ON owner_state.member_id = owner.id
               WHERE owner.organization_id = target.organization_id
                 AND owner.role = 'owner' AND owner_state.status = 'active'
                 AND owner_state.organization_id = owner.organization_id
                 AND owner_state.user_id = owner.user_id
                 AND ${OWNER_ACCOUNT_ACTIVE}
             ) > 1)`,
        )
        .bind(
          request.nextRole,
          snapshot.targetMemberId,
          request.organizationId,
          snapshot.targetMembership.userId,
          snapshot.targetRole,
          snapshot.targetStateVersion,
          ...commonBindings(request, nowEpochMs, auth, snapshot),
          snapshot.actorRole,
          snapshot.actorRole,
          request.nextRole,
          request.actorUserId,
          snapshot.actorRole,
          request.nextRole,
          request.nextRole,
        ),
      database
        .prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, changes())")
        .bind(guardId),
      sessionGuardStatement(database, guardId, request, nowEpochMs, auth),
      database
        .prepare(
          `UPDATE membership_states
           SET version = version + 1, updated_at_ms = ?
           WHERE member_id = ? AND organization_id = ? AND user_id = ?
             AND status = 'active' AND version = ?`,
        )
        .bind(
          nowEpochMs,
          snapshot.targetMemberId,
          request.organizationId,
          snapshot.targetMembership.userId,
          snapshot.targetStateVersion,
        ),
      database
        .prepare("UPDATE tenant_transaction_guards SET assertion = changes() WHERE id = ?")
        .bind(guardId),
      database
        .prepare(
          `INSERT INTO membership_events
             (id, operation_id, payload_hash, organization_id,
              subject_user_id, actor_user_id, member_id_snapshot, event_type,
              previous_status, next_status, previous_role, next_role,
              occurred_at_ms, recorded_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'role_changed', 'active', 'active', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          request.operationId,
          payloadFingerprint,
          request.organizationId,
          snapshot.targetMembership.userId,
          request.actorUserId,
          snapshot.targetMemberId,
          snapshot.targetRole,
          request.nextRole,
          nowEpochMs,
          nowEpochMs,
        ),
      database
        .prepare(
          `INSERT INTO audit_logs
             (id, organization_id, actor_user_id, action, target_type,
              target_id, result, created_at_ms)
           VALUES (?, ?, ?, 'membership.role_changed', 'membership', ?, 'success', ?)`,
        )
        .bind(
          crypto.randomUUID(),
          request.organizationId,
          request.actorUserId,
          snapshot.targetMemberId,
          nowEpochMs,
        ),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
    return { ok: true };
  } catch (error) {
    const retry = await retryResult(
      database,
      request,
      payloadFingerprint,
      "role_changed",
    );
    if (retry.ok || retry.reason === "operation_conflict") return retry;
    if (error instanceof Error && error.message.includes("tenant_transaction_guards")) {
      return retry;
    }
    throw error;
  }
}

export async function exitMembership(
  database: D1Database,
  request: ExitMembershipRequest,
): Promise<MembershipMutationResult> {
  const nowEpochMs = request.nowEpochMs ?? systemClock.epochMs();
  if (!validBase(request, nowEpochMs)) return { ok: false, reason: "invalid_input" };
  const payloadFingerprint = await fingerprint([
    "left",
    request.organizationId,
    request.actorUserId,
    request.targetMembershipId,
  ]);
  const auth = await readAuthSnapshot(database, request, nowEpochMs);
  if ("ok" in auth) return auth;
  const receipt = receiptResult(
    await readReceipt(database, request.operationId),
    request,
    payloadFingerprint,
    "left",
  );
  if (receipt !== null) return receipt;
  const snapshot = await readMembershipSnapshot(database, request, nowEpochMs, auth);
  if ("ok" in snapshot) return snapshot;
  const rejected = denial(authorizeMembershipExit({
    context: snapshot.context,
    targetMembership: snapshot.targetMembership,
    activeOwnerCount: snapshot.activeOwnerCount,
  }));
  if (rejected !== null) return rejected;

  const guardId = crypto.randomUUID();
  try {
    await database.batch([
      database
        .prepare(
          `DELETE FROM member AS target
           WHERE target.id = ? AND target.organization_id = ? AND target.user_id = ?
             AND target.role = ?
             AND EXISTS (
               SELECT 1 FROM membership_states AS target_state
               WHERE target_state.member_id = target.id
                 AND target_state.organization_id = target.organization_id
                 AND target_state.user_id = target.user_id
                 AND target_state.status = 'active' AND target_state.version = ?
             )
             ${commonMutationPredicate()}
             AND (target.user_id = ? OR ? IN ('owner', 'admin'))
             AND NOT (? = 'admin' AND target.role = 'owner')
             AND (target.role <> 'owner' OR (
               SELECT COUNT(*) FROM member AS owner
               JOIN membership_states AS owner_state ON owner_state.member_id = owner.id
               WHERE owner.organization_id = target.organization_id
                 AND owner.role = 'owner' AND owner_state.status = 'active'
                 AND owner_state.organization_id = owner.organization_id
                 AND owner_state.user_id = owner.user_id
                 AND ${OWNER_ACCOUNT_ACTIVE}
             ) > 1)`,
        )
        .bind(
          snapshot.targetMemberId,
          request.organizationId,
          snapshot.targetMembership.userId,
          snapshot.targetRole,
          snapshot.targetStateVersion,
          ...commonBindings(request, nowEpochMs, auth, snapshot),
          request.actorUserId,
          snapshot.actorRole,
          snapshot.actorRole,
        ),
      database
        .prepare("INSERT INTO tenant_transaction_guards (id, assertion) VALUES (?, changes())")
        .bind(guardId),
      sessionGuardStatement(database, guardId, request, nowEpochMs, auth),
      database
        .prepare(
          `INSERT INTO membership_events
             (id, operation_id, payload_hash, organization_id,
              subject_user_id, actor_user_id, member_id_snapshot, event_type,
              previous_status, next_status, previous_role, next_role,
              occurred_at_ms, recorded_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'left', 'active', 'left', ?, ?, ?, ?)`,
        )
        .bind(
          crypto.randomUUID(),
          request.operationId,
          payloadFingerprint,
          request.organizationId,
          snapshot.targetMembership.userId,
          request.actorUserId,
          snapshot.targetMemberId,
          snapshot.targetRole,
          snapshot.targetRole,
          nowEpochMs,
          nowEpochMs,
        ),
      database
        .prepare(
          `INSERT INTO audit_logs
             (id, organization_id, actor_user_id, action, target_type,
              target_id, result, created_at_ms)
           VALUES (?, ?, ?, 'membership.left', 'membership', ?, 'success', ?)`,
        )
        .bind(
          crypto.randomUUID(),
          request.organizationId,
          request.actorUserId,
          snapshot.targetMemberId,
          nowEpochMs,
        ),
      database.prepare("DELETE FROM tenant_transaction_guards WHERE id = ?").bind(guardId),
    ]);
    return { ok: true };
  } catch (error) {
    const retry = await retryResult(database, request, payloadFingerprint, "left");
    if (retry.ok || retry.reason === "operation_conflict") return retry;
    if (error instanceof Error && error.message.includes("tenant_transaction_guards")) {
      return retry;
    }
    throw error;
  }
}

function listFailure(reason: ListMembersReason): Extract<ListMembersResult, { ok: false }> {
  return { ok: false, reason };
}

function memberListScope(role: TenantRole): MemberListScope {
  return role === "member" ? "self" : "garden";
}

function validListIdentifier(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= listIdentifierMaxLength &&
    value.trim() === value;
}

function readBoundedId(value: unknown, length: unknown): string | null {
  if (typeof value !== "string" || typeof length !== "number") return null;
  if (!Number.isSafeInteger(length) || length < 1 || length > listIdentifierMaxLength) return null;
  if (value.length !== length || value.trim() !== value) return null;
  return value;
}

function readVersion(value: unknown): number | null {
  return validStateVersion(value) ? value : null;
}

function statusText(value: unknown, length: unknown): string | null {
  if (typeof value !== "string" || typeof length !== "number") return null;
  if (!Number.isSafeInteger(length) || length < 1 || value.length !== length) return null;
  return value;
}

function readListedRole(value: unknown, length: unknown): TenantRole | null {
  const role = statusText(value, length);
  if (role === "owner" || role === "admin" || role === "member") return role;
  return null;
}

function readDisplayName(value: unknown, length: unknown): string | null | "invalid" {
  if (typeof length !== "number" || !Number.isSafeInteger(length) || length < 0) return "invalid";
  if (length === 0 || length > displayNameMaxLength) return null;
  if (typeof value !== "string" || value.length === 0) return "invalid";
  return value;
}

interface ListSessionRow {
  readonly email_verified: number;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly user_state_user_id: string | null;
  readonly user_status: string | null;
  readonly user_status_length: number | null;
  readonly user_state_version: number | null;
}

type SessionGate = { readonly ready: true } | Extract<ListMembersResult, { ok: false }>;

async function readListedSession(
  database: D1Database,
  request: ListMembersRequest,
  nowEpochMs: number,
): Promise<SessionGate> {
  const snapshot = await database
    .prepare(
      `SELECT user.email_verified AS email_verified,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user_state.user_id AS user_state_user_id,
              substr(user_state.status, 1, ${statusFetchLength}) AS user_status,
              length(user_state.status) AS user_status_length,
              user_state.version AS user_state_version
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states AS user_state ON user_state.user_id = user.id
       WHERE session.id = ? AND session.user_id = ?`,
    )
    .bind(request.sessionId, request.actorUserId)
    .first<ListSessionRow>();

  if (snapshot === null) return listFailure("session_inactive");
  if (snapshot.email_verified !== 1) return listFailure("identity_not_verified");
  if (
    !validNow(snapshot.session_expires_at) ||
    !validNow(snapshot.session_created_at) ||
    !validNow(snapshot.session_updated_at) ||
    snapshot.session_expires_at <= nowEpochMs ||
    snapshot.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    snapshot.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) {
    return listFailure("session_expired");
  }

  const userStatus = statusText(snapshot.user_status, snapshot.user_status_length);
  if (
    snapshot.user_state_user_id !== request.actorUserId ||
    readVersion(snapshot.user_state_version) === null ||
    userStatus === null
  ) {
    return listFailure("state_invalid");
  }
  if (userStatus !== "active") {
    return userStatus === "suspended" || userStatus === "deleted"
      ? listFailure("identity_inactive")
      : listFailure("state_invalid");
  }
  return { ready: true };
}

interface ActorListRow {
  readonly organization_id: string | null;
  readonly organization_id_length: number | null;
  readonly organization_status: string | null;
  readonly organization_status_length: number | null;
  readonly organization_state_version: number | null;
  readonly actor_member_id: string | null;
  readonly actor_member_id_length: number | null;
  readonly actor_user_id: string | null;
  readonly actor_user_id_length: number | null;
  readonly actor_organization_id: string | null;
  readonly actor_organization_id_length: number | null;
  readonly actor_role: string | null;
  readonly actor_role_length: number | null;
  readonly actor_state_member_id: string | null;
  readonly actor_state_member_id_length: number | null;
  readonly actor_state_organization_id: string | null;
  readonly actor_state_organization_id_length: number | null;
  readonly actor_state_user_id: string | null;
  readonly actor_state_user_id_length: number | null;
  readonly actor_status: string | null;
  readonly actor_status_length: number | null;
  readonly actor_state_version: number | null;
  readonly actor_identity_count: number | null;
}

type ActorGate = ActorListAccess | Extract<ListMembersResult, { ok: false }>;

function classifyActor(row: ActorListRow, request: ListMembersRequest): ActorGate {
  if (row.actor_member_id === null || row.actor_user_id === null) {
    return listFailure("not_found");
  }

  const actorMemberId = readBoundedId(row.actor_member_id, row.actor_member_id_length);
  const actorUserId = readBoundedId(row.actor_user_id, row.actor_user_id_length);
  const actorOrganizationId = readBoundedId(row.actor_organization_id, row.actor_organization_id_length);
  const stateMemberId = readBoundedId(row.actor_state_member_id, row.actor_state_member_id_length);
  const stateOrganizationId = readBoundedId(
    row.actor_state_organization_id,
    row.actor_state_organization_id_length,
  );
  const stateUserId = readBoundedId(row.actor_state_user_id, row.actor_state_user_id_length);
  const organizationId = readBoundedId(row.organization_id, row.organization_id_length);
  const role = readListedRole(row.actor_role, row.actor_role_length);
  const membershipStatus = statusText(row.actor_status, row.actor_status_length);
  const organizationStatus = statusText(row.organization_status, row.organization_status_length);
  if (
    actorMemberId === null ||
    actorUserId !== request.actorUserId ||
    actorOrganizationId !== request.organizationId ||
    organizationId !== request.organizationId ||
    stateMemberId !== actorMemberId ||
    stateOrganizationId !== request.organizationId ||
    stateUserId !== request.actorUserId ||
    role === null ||
    readVersion(row.actor_state_version) === null ||
    readVersion(row.organization_state_version) === null ||
    row.actor_identity_count !== 1
  ) {
    return row.actor_identity_count !== 1
      ? listFailure("membership_ambiguous")
      : listFailure("state_invalid");
  }

  if (organizationStatus === "suspended" || organizationStatus === "deleted") {
    return listFailure("organization_inactive");
  }
  if (organizationStatus !== "active") return listFailure("state_invalid");
  if (membershipStatus === "suspended" || membershipStatus === "left") {
    return listFailure("membership_inactive");
  }
  if (membershipStatus !== "active") return listFailure("state_invalid");
  return { scope: memberListScope(role), actorMemberId };
}

async function readActorAccess(
  database: D1Database,
  request: ListMembersRequest,
): Promise<ActorGate> {
  const result = await database
    .prepare(
      `SELECT substr(organization.id, 1, ${listIdentifierFetchLength}) AS organization_id,
              length(organization.id) AS organization_id_length,
              substr(organization_state.status, 1, ${statusFetchLength}) AS organization_status,
              length(organization_state.status) AS organization_status_length,
              organization_state.version AS organization_state_version,
              substr(actor.id, 1, ${listIdentifierFetchLength}) AS actor_member_id,
              length(actor.id) AS actor_member_id_length,
              substr(actor.user_id, 1, ${listIdentifierFetchLength}) AS actor_user_id,
              length(actor.user_id) AS actor_user_id_length,
              substr(actor.organization_id, 1, ${listIdentifierFetchLength}) AS actor_organization_id,
              length(actor.organization_id) AS actor_organization_id_length,
              substr(actor.role, 1, ${statusFetchLength}) AS actor_role,
              length(actor.role) AS actor_role_length,
              substr(actor_state.member_id, 1, ${listIdentifierFetchLength}) AS actor_state_member_id,
              length(actor_state.member_id) AS actor_state_member_id_length,
              substr(actor_state.organization_id, 1, ${listIdentifierFetchLength}) AS actor_state_organization_id,
              length(actor_state.organization_id) AS actor_state_organization_id_length,
              substr(actor_state.user_id, 1, ${listIdentifierFetchLength}) AS actor_state_user_id,
              length(actor_state.user_id) AS actor_state_user_id_length,
              substr(actor_state.status, 1, ${statusFetchLength}) AS actor_status,
              length(actor_state.status) AS actor_status_length,
              actor_state.version AS actor_state_version,
              (SELECT COUNT(*)
                 FROM member AS duplicate
                WHERE duplicate.organization_id = organization.id
                  AND duplicate.user_id = ?) AS actor_identity_count
       FROM organization
       LEFT JOIN organization_states AS organization_state
         ON organization_state.organization_id = organization.id
       LEFT JOIN member AS actor
         ON actor.organization_id = organization.id AND actor.user_id = ?
       LEFT JOIN membership_states AS actor_state
         ON actor_state.member_id = actor.id
       WHERE organization.id = ?`,
    )
    .bind(request.actorUserId, request.actorUserId, request.organizationId)
    .all<ActorListRow>();

  if (result.results.length === 0) return listFailure("not_found");
  if (result.results.length !== 1) return listFailure("membership_ambiguous");
  const row = result.results[0];
  if (row === undefined) return listFailure("state_invalid");
  return classifyActor(row, request);
}

interface VisibleMemberRow {
  readonly membership_id: string | null;
  readonly membership_id_length: number | null;
  readonly user_id: string | null;
  readonly user_id_length: number | null;
  readonly role: string | null;
  readonly role_length: number | null;
  readonly display_name: string | null;
  readonly display_name_length: number | null;
  readonly state_member_id: string | null;
  readonly state_member_id_length: number | null;
  readonly state_organization_id: string | null;
  readonly state_organization_id_length: number | null;
  readonly state_user_id: string | null;
  readonly state_user_id_length: number | null;
  readonly state_status: string | null;
  readonly state_status_length: number | null;
  readonly state_version: number | null;
  readonly joined_user_id: string | null;
  readonly identity_count: number | null;
}

function readVisibleMember(
  row: VisibleMemberRow,
  organizationId: string,
): ListedMember | "invalid" | "ambiguous" {
  if (row.identity_count !== 1) return "ambiguous";
  const membershipId = readBoundedId(row.membership_id, row.membership_id_length);
  const userId = readBoundedId(row.user_id, row.user_id_length);
  const stateMemberId = readBoundedId(row.state_member_id, row.state_member_id_length);
  const stateOrganizationId = readBoundedId(
    row.state_organization_id,
    row.state_organization_id_length,
  );
  const stateUserId = readBoundedId(row.state_user_id, row.state_user_id_length);
  const role = readListedRole(row.role, row.role_length);
  const displayName = readDisplayName(row.display_name, row.display_name_length);
  const membershipStatus = statusText(row.state_status, row.state_status_length);
  if (
    membershipId === null ||
    userId === null ||
    role === null ||
    displayName === "invalid" ||
    membershipStatus !== "active" ||
    stateMemberId !== membershipId ||
    stateOrganizationId !== organizationId ||
    stateUserId !== userId ||
    row.joined_user_id !== userId ||
    readVersion(row.state_version) === null
  ) {
    return "invalid";
  }
  return {
    membership_id: membershipId,
    user_id: userId,
    display_name: displayName,
    role,
  };
}

async function readVisibleMembers(
  database: D1Database,
  request: ListMembersRequest,
  access: ActorListAccess,
): Promise<ListMembersResult> {
  const seeGarden = access.scope === "garden" ? 1 : 0;
  const result = await database
    .prepare(
      `SELECT substr(member.id, 1, ${listIdentifierFetchLength}) AS membership_id,
              length(member.id) AS membership_id_length,
              substr(member.user_id, 1, ${listIdentifierFetchLength}) AS user_id,
              length(member.user_id) AS user_id_length,
              substr(member.role, 1, ${statusFetchLength}) AS role,
              length(member.role) AS role_length,
              substr(user.name, 1, ${displayNameFetchLength}) AS display_name,
              length(user.name) AS display_name_length,
              substr(state.member_id, 1, ${listIdentifierFetchLength}) AS state_member_id,
              length(state.member_id) AS state_member_id_length,
              substr(state.organization_id, 1, ${listIdentifierFetchLength}) AS state_organization_id,
              length(state.organization_id) AS state_organization_id_length,
              substr(state.user_id, 1, ${listIdentifierFetchLength}) AS state_user_id,
              length(state.user_id) AS state_user_id_length,
              substr(state.status, 1, ${statusFetchLength}) AS state_status,
              length(state.status) AS state_status_length,
              state.version AS state_version,
              substr(user.id, 1, ${listIdentifierFetchLength}) AS joined_user_id,
              (SELECT COUNT(*)
                 FROM member AS duplicate
                WHERE duplicate.organization_id = member.organization_id
                  AND duplicate.user_id = member.user_id) AS identity_count
       FROM member
       JOIN membership_states AS state
         ON state.member_id = member.id
        AND state.organization_id = member.organization_id
        AND state.user_id = member.user_id
        AND state.status = 'active'
       LEFT JOIN user ON user.id = member.user_id
       WHERE member.organization_id = ?
         AND (? = 1 OR member.user_id = ?)
         AND NOT EXISTS (SELECT 1 FROM user_account_states AS member_account
           WHERE member_account.user_id = member.user_id AND member_account.status = 'deleted')
       ORDER BY member.created_at ASC, member.id ASC
       LIMIT ?`,
    )
    .bind(request.organizationId, seeGarden, request.actorUserId, memberListLimit + 1)
    .all<VisibleMemberRow>();

  if (result.results.length > memberListLimit) return listFailure("state_invalid");

  const members: ListedMember[] = [];
  for (const row of result.results) {
    const listed = readVisibleMember(row, request.organizationId);
    if (listed === "ambiguous") return listFailure("membership_ambiguous");
    if (listed === "invalid") return listFailure("state_invalid");
    members.push(listed);
  }

  const actorListed = members.some((member) =>
    member.membership_id === access.actorMemberId && member.user_id === request.actorUserId
  );
  if (!actorListed) return listFailure("state_invalid");
  if (access.scope === "self" && members.length !== 1) return listFailure("state_invalid");
  return { ok: true, members };
}

export async function listMembers(
  database: D1Database,
  request: ListMembersRequest,
): Promise<ListMembersResult> {
  const nowEpochMs = request.nowEpochMs ?? systemClock.epochMs();
  if (
    !validListIdentifier(request.sessionId) ||
    !validListIdentifier(request.actorUserId) ||
    !validListIdentifier(request.organizationId) ||
    !validNow(nowEpochMs)
  ) {
    return listFailure("invalid_input");
  }

  const session = await readListedSession(database, request, nowEpochMs);
  if ("reason" in session) return session;
  const access = await readActorAccess(database, request);
  if ("reason" in access) return access;
  return readVisibleMembers(database, request, access);
}
