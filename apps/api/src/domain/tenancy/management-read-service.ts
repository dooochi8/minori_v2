import { type TenantRole, TENANT_ROLES } from "./policy.js";

const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000;
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
const LIFECYCLE_STATUS_MAX_LENGTH = 16;
const DELIVERY_STATUS_MAX_LENGTH = 16;

/** Transport safety limits, not business membership or invitation quotas. */
export const MANAGEMENT_LIST_MAX_ITEMS = 128;
export const MANAGEMENT_IDENTIFIER_MAX_LENGTH = 128;
export const MANAGEMENT_NAME_MAX_LENGTH = 256;
export const MANAGEMENT_EMAIL_MAX_LENGTH = 254;

const tenantRoles = new Set<string>(TENANT_ROLES);
const membershipStatuses = new Set(["active", "suspended"]);
const accountStatuses = new Set(["active", "suspended", "deleted"]);
const invitationStatuses = new Set(["pending", "accepted", "expired", "revoked"]);
const deliveryStatuses = new Set(["queued", "sent", "failed", "unknown"]);

export interface ManagementVerifiedSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface ManagementMember {
  readonly membershipId: string;
  readonly userId: string;
  readonly name: string;
  readonly email: string;
  readonly role: TenantRole;
  readonly status: "active" | "suspended";
}

export interface ManagementInvitation {
  readonly id: string;
  readonly email: string;
  readonly role: "admin" | "member";
  readonly status: "pending" | "accepted" | "expired" | "revoked";
  readonly expiresAtEpochMs: number;
  readonly deliveryStatus?: "queued" | "sent" | "failed" | "unknown";
}

export type ManagementReadFailureReason =
  | "session_invalid"
  | "state_invalid"
  | "organization_inactive"
  | "membership_inactive"
  | "role_insufficient";

export type ListManagementMembersResult =
  | Readonly<{
      ok: true;
      userId: string;
      organizationId: string;
      members: readonly ManagementMember[];
    }>
  | Readonly<{ ok: false; reason: ManagementReadFailureReason }>;

export type ListManagementInvitationsResult =
  | Readonly<{
      ok: true;
      userId: string;
      organizationId: string;
      invitations: readonly ManagementInvitation[];
    }>
  | Readonly<{ ok: false; reason: ManagementReadFailureReason }>;

interface ManagerAuthRow {
  readonly session_id: string;
  readonly session_user_id: string;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly email_verified: number;
  readonly user_state_user_id: string | null;
  readonly user_status: string | null;
  readonly user_status_length: number | null;
  readonly user_state_version: number | null;
  readonly user_state_count: number;
  readonly organization_id: string | null;
  readonly organization_id_length: number | null;
  readonly organization_state_organization_id: string | null;
  readonly organization_status: string | null;
  readonly organization_status_length: number | null;
  readonly organization_state_version: number | null;
  readonly organization_state_count: number;
  readonly actor_member_id: string | null;
  readonly actor_organization_id: string | null;
  readonly actor_user_id: string | null;
  readonly actor_role: string | null;
  readonly actor_state_member_id: string | null;
  readonly actor_state_organization_id: string | null;
  readonly actor_state_user_id: string | null;
  readonly actor_status: string | null;
  readonly actor_state_version: number | null;
  readonly actor_member_count: number;
  readonly actor_state_count: number;
}

interface MemberRow {
  readonly membership_id: string;
  readonly membership_id_length: number;
  readonly member_organization_id: string;
  readonly member_organization_id_length: number;
  readonly member_user_id: string;
  readonly member_user_id_length: number;
  readonly member_role: string;
  readonly member_role_length: number;
  readonly member_status: string | null;
  readonly member_status_length: number | null;
  readonly membership_state_member_id: string | null;
  readonly membership_state_organization_id: string | null;
  readonly membership_state_user_id: string | null;
  readonly membership_state_version: number | null;
  readonly membership_state_count: number;
  readonly user_id: string;
  readonly user_id_length: number;
  readonly user_name: string;
  readonly user_name_length: number;
  readonly user_email: string;
  readonly user_email_length: number;
  readonly user_status: string | null;
  readonly user_status_length: number | null;
  readonly user_state_version: number | null;
  readonly user_state_count: number;
}

interface InvitationRow {
  readonly invitation_id: string;
  readonly invitation_id_length: number;
  readonly invitation_organization_id: string;
  readonly invitation_organization_id_length: number;
  readonly recipient_email: string;
  readonly recipient_email_length: number;
  readonly invitation_role: string;
  readonly invitation_role_length: number;
  readonly invitation_status: string;
  readonly invitation_status_length: number;
  readonly expires_at_ms: number;
  readonly created_at_ms: number;
  readonly token_version: number;
  readonly delivery_status: string | null;
  readonly delivery_status_length: number | null;
  readonly delivery_count: number;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" &&
    value.length > 0 &&
    value.length <= MANAGEMENT_IDENTIFIER_MAX_LENGTH &&
    value.trim() === value &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u.test(value);
}

function validFieldLength(value: unknown, maxLength: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= maxLength;
}

function validTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function validVersion(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function validText(value: unknown, length: unknown, maxLength: number): value is string {
  if (
    typeof value !== "string" ||
    !validFieldLength(length, maxLength) ||
    Array.from(value).length !== length
  ) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code <= 31 || code === 127) return false;
  }
  return value.trim() === value;
}

function validRole(value: unknown): value is TenantRole {
  return typeof value === "string" && tenantRoles.has(value);
}

function validInvitationRole(value: unknown): value is "admin" | "member" {
  return value === "admin" || value === "member";
}

function validManagerAuthRow(
  row: ManagerAuthRow,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs: number,
): ManagementReadFailureReason | null {
  if (
    !validIdentifier(row.session_id) ||
    row.session_id !== session.sessionId ||
    !validIdentifier(row.session_user_id) ||
    row.session_user_id !== session.userId ||
    row.email_verified !== 1 ||
    !validTimestamp(row.session_expires_at) ||
    !validTimestamp(row.session_created_at) ||
    !validTimestamp(row.session_updated_at)
  ) return "session_invalid";

  if (
    row.session_expires_at <= nowEpochMs ||
    row.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) return "session_invalid";

  if (
    row.user_state_count !== 1 ||
    row.user_state_user_id !== session.userId ||
    row.user_status !== "active" ||
    row.user_status_length !== "active".length ||
    !validVersion(row.user_state_version)
  ) return "state_invalid";

  if (row.organization_id === null) return "organization_inactive";
  if (
    !validIdentifier(row.organization_id) ||
    row.organization_id !== organizationId ||
    row.organization_id_length !== row.organization_id.length
  ) return "state_invalid";

  if (
    row.organization_state_count !== 1 ||
    row.organization_state_organization_id !== organizationId ||
    row.organization_status !== "active" ||
    row.organization_status_length !== "active".length ||
    !validVersion(row.organization_state_version)
  ) return row.organization_status === "suspended" || row.organization_status === "deleted"
    ? "organization_inactive"
    : "state_invalid";

  if (row.actor_member_count === 0) return "membership_inactive";
  if (
    row.actor_member_count !== 1 ||
    row.actor_state_count !== 1 ||
    row.actor_member_id === null ||
    row.actor_organization_id !== organizationId ||
    row.actor_user_id !== session.userId ||
    row.actor_state_member_id !== row.actor_member_id ||
    row.actor_state_organization_id !== organizationId ||
    row.actor_state_user_id !== session.userId ||
    !validIdentifier(row.actor_member_id) ||
    !validRole(row.actor_role) ||
    !membershipStatuses.has(row.actor_status ?? "") ||
    !validVersion(row.actor_state_version)
  ) return "state_invalid";

  if (row.actor_status !== "active") return "membership_inactive";
  if (row.actor_role !== "owner" && row.actor_role !== "admin") return "role_insufficient";
  return null;
}

async function readManagerAuth(
  database: D1Database,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs: number,
): Promise<ManagementReadFailureReason | ManagerAuthRow> {
  if (!validIdentifier(session.sessionId) || !validIdentifier(session.userId) || !validIdentifier(organizationId)) {
    return "session_invalid";
  }
  const row = await database
    .prepare(
      `SELECT session.id AS session_id,
              session.user_id AS session_user_id,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user.email_verified AS email_verified,
              substr(user_account_states.user_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS user_state_user_id,
              substr(user_account_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS user_status,
              length(user_account_states.status) AS user_status_length,
              user_account_states.version AS user_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM user_account_states AS user_state_count_row
                  WHERE user_state_count_row.user_id = session.user_id
                  LIMIT 2
              )) AS user_state_count,
              substr(organization.id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS organization_id,
              length(organization.id) AS organization_id_length,
              substr(organization_states.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS organization_state_organization_id,
              substr(organization_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS organization_status,
              length(organization_states.status) AS organization_status_length,
              organization_states.version AS organization_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM organization_states AS organization_state_count_row
                  WHERE organization_state_count_row.organization_id = ?1
                  LIMIT 2
              )) AS organization_state_count,
              substr(actor.id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_member_id,
              substr(actor.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_organization_id,
              substr(actor.user_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_user_id,
              substr(actor.role, 1, 17) AS actor_role,
              substr(actor_state.member_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_state_member_id,
              substr(actor_state.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_state_organization_id,
              substr(actor_state.user_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS actor_state_user_id,
              substr(actor_state.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS actor_status,
              actor_state.version AS actor_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM member AS actor_member_count_row
                  WHERE actor_member_count_row.organization_id = ?1
                    AND actor_member_count_row.user_id = session.user_id
                  LIMIT 2
              )) AS actor_member_count,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM membership_states AS actor_state_count_row
                  WHERE actor_state_count_row.member_id = actor.id
                  LIMIT 2
              )) AS actor_state_count
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states
         ON user_account_states.user_id = session.user_id
       LEFT JOIN organization
         ON organization.id = ?1
       LEFT JOIN organization_states
         ON organization_states.organization_id = organization.id
       LEFT JOIN member AS actor
         ON actor.organization_id = organization.id
        AND actor.user_id = session.user_id
       LEFT JOIN membership_states AS actor_state
         ON actor_state.member_id = actor.id
       WHERE session.id = ?2 AND session.user_id = ?3`,
    )
    .bind(organizationId, session.sessionId, session.userId)
    .first<ManagerAuthRow>();
  if (row === null) return "session_invalid";
  const failure = validManagerAuthRow(row, session, organizationId, nowEpochMs);
  return failure ?? row;
}

function readMember(row: MemberRow, organizationId: string): ManagementMember | null {
  if (
    !validIdentifier(row.membership_id) ||
    row.membership_id.length !== row.membership_id_length ||
    !validIdentifier(row.member_organization_id) ||
    row.member_organization_id !== organizationId ||
    row.member_organization_id.length !== row.member_organization_id_length ||
    !validIdentifier(row.member_user_id) ||
    row.member_user_id !== row.user_id ||
    row.member_user_id.length !== row.member_user_id_length ||
    !validRole(row.member_role) ||
    row.member_role.length !== row.member_role_length ||
    row.membership_state_count !== 1 ||
    row.membership_state_member_id !== row.membership_id ||
    row.membership_state_organization_id !== organizationId ||
    row.membership_state_user_id !== row.user_id ||
    !membershipStatuses.has(row.member_status ?? "") ||
    row.member_status_length !== (row.member_status?.length ?? null) ||
    !validVersion(row.membership_state_version) ||
    row.user_state_count !== 1 ||
    !validIdentifier(row.user_id) ||
    row.user_id.length !== row.user_id_length ||
    !validText(row.user_name, row.user_name_length, MANAGEMENT_NAME_MAX_LENGTH) ||
    !validText(row.user_email, row.user_email_length, MANAGEMENT_EMAIL_MAX_LENGTH) ||
    !accountStatuses.has(row.user_status ?? "") ||
    row.user_status_length !== (row.user_status?.length ?? null) ||
    !validVersion(row.user_state_version)
  ) return null;

  return {
    membershipId: row.membership_id,
    userId: row.user_id,
    name: row.user_name,
    email: row.user_email,
    role: row.member_role,
    status: row.member_status as "active" | "suspended",
  };
}

async function listMembersAfterAuth(
  database: D1Database,
  organizationId: string,
): Promise<readonly ManagementMember[] | null> {
  const result = await database
    .prepare(
      `SELECT substr(member.id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS membership_id,
              length(member.id) AS membership_id_length,
              substr(member.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS member_organization_id,
              length(member.organization_id) AS member_organization_id_length,
              substr(member.user_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS member_user_id,
              length(member.user_id) AS member_user_id_length,
              substr(member.role, 1, 17) AS member_role,
              length(member.role) AS member_role_length,
              substr(membership_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS member_status,
              length(membership_states.status) AS member_status_length,
              substr(membership_states.member_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_member_id,
              substr(membership_states.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_organization_id,
              substr(membership_states.user_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS membership_state_user_id,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM membership_states AS state_count_row
                  WHERE state_count_row.member_id = member.id
                  LIMIT 2
              )) AS membership_state_count,
              substr(user.id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS user_id,
              length(user.id) AS user_id_length,
              substr(user.name, 1, ${MANAGEMENT_NAME_MAX_LENGTH + 1}) AS user_name,
              length(user.name) AS user_name_length,
              substr(user.email, 1, ${MANAGEMENT_EMAIL_MAX_LENGTH + 1}) AS user_email,
              length(user.email) AS user_email_length,
              substr(user_account_states.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS user_status,
              length(user_account_states.status) AS user_status_length,
              user_account_states.version AS user_state_version,
              (SELECT COUNT(*) FROM (
                 SELECT 1 FROM user_account_states AS user_state_count_row
                  WHERE user_state_count_row.user_id = member.user_id
                  LIMIT 2
              )) AS user_state_count
       FROM member
       JOIN user ON user.id = member.user_id
       LEFT JOIN membership_states
         ON membership_states.member_id = member.id
       LEFT JOIN user_account_states
         ON user_account_states.user_id = member.user_id
       WHERE member.organization_id = ?
       ORDER BY member.created_at ASC, member.id ASC
       LIMIT ${MANAGEMENT_LIST_MAX_ITEMS + 1}`,
    )
    .bind(organizationId)
    .all<MemberRow>();

  if (result.results.length > MANAGEMENT_LIST_MAX_ITEMS) return null;
  const members: ManagementMember[] = [];
  const membershipIds = new Set<string>();
  const userIds = new Set<string>();
  for (const row of result.results) {
    const member = readMember(row, organizationId);
    if (member === null || membershipIds.has(member.membershipId) || userIds.has(member.userId)) return null;
    membershipIds.add(member.membershipId);
    userIds.add(member.userId);
    members.push(member);
  }
  return members;
}

function readInvitation(row: InvitationRow, organizationId: string, nowEpochMs: number): ManagementInvitation | null {
  if (
    !validIdentifier(row.invitation_id) ||
    row.invitation_id.length !== row.invitation_id_length ||
    !validIdentifier(row.invitation_organization_id) ||
    row.invitation_organization_id !== organizationId ||
    row.invitation_organization_id.length !== row.invitation_organization_id_length ||
    !validText(row.recipient_email, row.recipient_email_length, MANAGEMENT_EMAIL_MAX_LENGTH) ||
    !validInvitationRole(row.invitation_role) ||
    row.invitation_role.length !== row.invitation_role_length ||
    !invitationStatuses.has(row.invitation_status) ||
    row.invitation_status.length !== row.invitation_status_length ||
    !validTimestamp(row.expires_at_ms) ||
    !validTimestamp(row.created_at_ms) ||
    row.expires_at_ms <= row.created_at_ms ||
    !validVersion(row.token_version) ||
    !Number.isSafeInteger(row.delivery_count) ||
    row.delivery_count < 0 ||
    row.delivery_count > 0 && (
      row.delivery_status === null ||
      !deliveryStatuses.has(row.delivery_status) ||
      row.delivery_status.length !== row.delivery_status_length
    )
  ) return null;

  const status = row.invitation_status === "pending" && row.expires_at_ms <= nowEpochMs
    ? "expired"
    : row.invitation_status as ManagementInvitation["status"];
  const base = {
    id: row.invitation_id,
    email: row.recipient_email,
    role: row.invitation_role,
    status,
    expiresAtEpochMs: row.expires_at_ms,
  } as const;
  return row.delivery_status === null
    ? base
    : {
        ...base,
        deliveryStatus: row.delivery_status as NonNullable<ManagementInvitation["deliveryStatus"]>,
      };
}

async function listInvitationsAfterAuth(
  database: D1Database,
  organizationId: string,
  nowEpochMs: number,
): Promise<readonly ManagementInvitation[] | null> {
  const result = await database
    .prepare(
      `SELECT substr(invitation.id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS invitation_id,
              length(invitation.id) AS invitation_id_length,
              substr(invitation.organization_id, 1, ${MANAGEMENT_IDENTIFIER_MAX_LENGTH + 1}) AS invitation_organization_id,
              length(invitation.organization_id) AS invitation_organization_id_length,
              substr(invitation.recipient_email, 1, ${MANAGEMENT_EMAIL_MAX_LENGTH + 1}) AS recipient_email,
              length(invitation.recipient_email) AS recipient_email_length,
              substr(invitation.role, 1, 17) AS invitation_role,
              length(invitation.role) AS invitation_role_length,
              substr(invitation.status, 1, ${LIFECYCLE_STATUS_MAX_LENGTH + 1}) AS invitation_status,
              length(invitation.status) AS invitation_status_length,
              invitation.expires_at_ms AS expires_at_ms,
              invitation.created_at_ms AS created_at_ms,
              invitation.token_version AS token_version,
              substr((SELECT delivery.status
                FROM tenant_invitation_deliveries AS delivery
               WHERE delivery.invitation_id = invitation.id
                 AND delivery.operation_kind IN ('create', 'resend')
               ORDER BY delivery.created_at_ms DESC, delivery.id DESC
               LIMIT 1), 1, ${DELIVERY_STATUS_MAX_LENGTH + 1}) AS delivery_status,
              (SELECT length(delivery.status)
                FROM tenant_invitation_deliveries AS delivery
               WHERE delivery.invitation_id = invitation.id
                 AND delivery.operation_kind IN ('create', 'resend')
               ORDER BY delivery.created_at_ms DESC, delivery.id DESC
               LIMIT 1) AS delivery_status_length,
              (SELECT COUNT(*) FROM (
                 SELECT 1
                   FROM tenant_invitation_deliveries AS delivery_count_row
                  WHERE delivery_count_row.invitation_id = invitation.id
                    AND delivery_count_row.operation_kind IN ('create', 'resend')
                  LIMIT 2
              )) AS delivery_count
       FROM tenant_invitations AS invitation
       WHERE invitation.organization_id = ?
       ORDER BY invitation.created_at_ms DESC, invitation.id DESC
       LIMIT ${MANAGEMENT_LIST_MAX_ITEMS + 1}`,
    )
    .bind(organizationId)
    .all<InvitationRow>();

  if (result.results.length > MANAGEMENT_LIST_MAX_ITEMS) return null;
  const invitations: ManagementInvitation[] = [];
  const ids = new Set<string>();
  for (const row of result.results) {
    const invitation = readInvitation(row, organizationId, nowEpochMs);
    if (invitation === null || ids.has(invitation.id)) return null;
    ids.add(invitation.id);
    invitations.push(invitation);
  }
  return invitations;
}

/** Reuse the current-session/manager boundary without reading member PII. */
export async function checkManagementReadAccess(
  database: D1Database,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs: number,
): Promise<ManagementReadFailureReason | null> {
  if (!validTimestamp(nowEpochMs) || !validIdentifier(organizationId)) return "state_invalid";
  const auth = await readManagerAuth(database, session, organizationId, nowEpochMs);
  return typeof auth === "string" ? auth : null;
}

export async function listManagementMembers(
  database: D1Database,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs = Date.now(),
): Promise<ListManagementMembersResult> {
  if (!validTimestamp(nowEpochMs) || !validIdentifier(organizationId)) {
    return { ok: false, reason: "state_invalid" };
  }
  const auth = await readManagerAuth(database, session, organizationId, nowEpochMs);
  if (typeof auth === "string") return { ok: false, reason: auth };
  const members = await listMembersAfterAuth(database, organizationId);
  if (members === null) return { ok: false, reason: "state_invalid" };
  const currentAuth = await readManagerAuth(database, session, organizationId, nowEpochMs);
  if (typeof currentAuth === "string") return { ok: false, reason: currentAuth };
  return { ok: true, userId: session.userId, organizationId, members };
}

export async function listManagementInvitations(
  database: D1Database,
  session: ManagementVerifiedSession,
  organizationId: string,
  nowEpochMs = Date.now(),
): Promise<ListManagementInvitationsResult> {
  if (!validTimestamp(nowEpochMs) || !validIdentifier(organizationId)) {
    return { ok: false, reason: "state_invalid" };
  }
  const auth = await readManagerAuth(database, session, organizationId, nowEpochMs);
  if (typeof auth === "string") return { ok: false, reason: auth };
  const invitations = await listInvitationsAfterAuth(database, organizationId, nowEpochMs);
  if (invitations === null) return { ok: false, reason: "state_invalid" };
  const currentAuth = await readManagerAuth(database, session, organizationId, nowEpochMs);
  if (typeof currentAuth === "string") return { ok: false, reason: currentAuth };
  return { ok: true, userId: session.userId, organizationId, invitations };
}

export const MANAGEMENT_SESSION_IDLE_MS = SESSION_IDLE_MS;
export const MANAGEMENT_SESSION_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
