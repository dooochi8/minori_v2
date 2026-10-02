import {
  ORGANIZATION_SESSION_ABSOLUTE_MS,
  ORGANIZATION_SESSION_IDLE_MS,
} from "../tenancy/organization-service.js";

const IDENTIFIER_MAX_LENGTH = 128;
const TENANT_ROLES = new Set(["owner", "admin", "member"]);

export interface AiAuthorizationRequest {
  readonly sessionId: string;
  readonly userId: string;
  readonly organizationId: string;
  readonly nowEpochMs: number;
}

export interface AiAuthorizationSnapshot extends AiAuthorizationRequest {
  readonly sessionExpiresAt: number;
  readonly sessionCreatedAt: number;
  readonly sessionUpdatedAt: number;
  readonly userStateVersion: number;
  readonly organizationStateVersion: number;
  readonly memberId: string;
  readonly membershipStateVersion: number;
}

export type AiAuthorizationResult =
  | Readonly<{ ok: true; snapshot: AiAuthorizationSnapshot }>
  | Readonly<{
      ok: false;
      reason: "session_invalid" | "membership_inactive" | "state_invalid";
    }>;

export interface AiDispatchPrincipalStateRequest {
  readonly userId: string;
  readonly organizationId: string;
  readonly nowEpochMs: number;
}

export type AiDispatchPrincipalStateResult =
  | Readonly<{
      ok: true;
      userStatus: "active";
      organizationStatus: "active";
      membershipStatus: "active";
      memberId: string;
      userStateVersion: number;
      organizationStateVersion: number;
      membershipStateVersion: number;
    }>
  | Readonly<{
      ok: false;
      reason:
        | "user_inactive"
        | "organization_inactive"
        | "membership_inactive"
        | "state_invalid";
      userStatus: string | null;
      organizationStatus: string | null;
      membershipStatus: string | null;
    }>;

interface SessionRow {
  readonly session_id: string;
  readonly session_user_id: string;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly email_verified: number;
  readonly user_status: string | null;
  readonly user_state_version: number | null;
}

interface MembershipRow {
  readonly organization_id: string;
  readonly organization_status: string | null;
  readonly organization_state_version: number | null;
  readonly member_id: string | null;
  readonly member_organization_id: string | null;
  readonly member_user_id: string | null;
  readonly member_role: string | null;
  readonly membership_status: string | null;
  readonly membership_state_version: number | null;
  readonly member_count: number;
  readonly membership_state_count: number;
}

interface DispatchPrincipalStateRow {
  readonly user_status: string | null;
  readonly user_state_version: number | null;
  readonly organization_status: string | null;
  readonly organization_state_version: number | null;
  readonly member_id: string | null;
  readonly member_organization_id: string | null;
  readonly member_user_id: string | null;
  readonly member_role: string | null;
  readonly membership_status: string | null;
  readonly membership_state_version: number | null;
  readonly member_count: number;
  readonly membership_state_count: number;
}

function validIdentifier(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= IDENTIFIER_MAX_LENGTH &&
    value.trim() === value
  );
}

function validEpochMs(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

function validSessionRow(
  row: SessionRow,
  request: AiAuthorizationRequest,
): row is SessionRow & {
  readonly user_state_version: number;
} {
  return (
    row.session_id === request.sessionId &&
    row.session_user_id === request.userId &&
    row.email_verified === 1 &&
    row.user_status === "active" &&
    validVersion(row.user_state_version) &&
    validEpochMs(row.session_expires_at) &&
    validEpochMs(row.session_created_at) &&
    validEpochMs(row.session_updated_at) &&
    row.session_expires_at > request.nowEpochMs &&
    row.session_created_at >
      request.nowEpochMs - ORGANIZATION_SESSION_ABSOLUTE_MS &&
    row.session_updated_at > request.nowEpochMs - ORGANIZATION_SESSION_IDLE_MS
  );
}

function validMembershipRow(
  row: MembershipRow,
  request: AiAuthorizationRequest,
): row is MembershipRow & {
  readonly organization_state_version: number;
  readonly member_id: string;
  readonly member_organization_id: string;
  readonly member_user_id: string;
  readonly member_role: string;
  readonly membership_state_version: number;
} {
  return (
    row.organization_id === request.organizationId &&
    row.organization_status === "active" &&
    validVersion(row.organization_state_version) &&
    row.member_count === 1 &&
    row.membership_state_count === 1 &&
    validIdentifier(row.member_id) &&
    row.member_organization_id === request.organizationId &&
    row.member_user_id === request.userId &&
    typeof row.member_role === "string" &&
    TENANT_ROLES.has(row.member_role) &&
    row.membership_status === "active" &&
    validVersion(row.membership_state_version)
  );
}

/**
 * Read the current auth and membership snapshot. The returned versions and
 * timestamps are later repeated by the atomic acceptance guard; this read is
 * only a preflight for a useful 401/403/503 response.
 */
export async function readAiAuthorizationSnapshot(
  database: D1Database,
  request: AiAuthorizationRequest,
): Promise<AiAuthorizationResult> {
  if (
    !validIdentifier(request.sessionId) ||
    !validIdentifier(request.userId) ||
    !validIdentifier(request.organizationId) ||
    !validEpochMs(request.nowEpochMs)
  ) {
    return { ok: false, reason: "session_invalid" };
  }

  const session = await database
    .prepare(
      `SELECT session.id AS session_id,
              session.user_id AS session_user_id,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user.email_verified AS email_verified,
              user_account_states.status AS user_status,
              user_account_states.version AS user_state_version
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states
         ON user_account_states.user_id = user.id
       WHERE session.id = ?1 AND session.user_id = ?2`,
    )
    .bind(request.sessionId, request.userId)
    .first<SessionRow>();

  if (session === null || !validSessionRow(session, request)) {
    return { ok: false, reason: "session_invalid" };
  }

  const membership = await database
    .prepare(
      `SELECT organization.id AS organization_id,
              organization_states.status AS organization_status,
              organization_states.version AS organization_state_version,
              member.id AS member_id,
              member.organization_id AS member_organization_id,
              member.user_id AS member_user_id,
              member.role AS member_role,
              membership_states.status AS membership_status,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*)
                 FROM member AS duplicate_member
                WHERE duplicate_member.organization_id = organization.id
                  AND duplicate_member.user_id = ?2) AS member_count,
              (SELECT COUNT(*)
                 FROM membership_states AS duplicate_state
                WHERE duplicate_state.member_id = member.id) AS membership_state_count
       FROM organization
       LEFT JOIN organization_states
         ON organization_states.organization_id = organization.id
       LEFT JOIN member
         ON member.organization_id = organization.id
        AND member.user_id = ?2
       LEFT JOIN membership_states
         ON membership_states.member_id = member.id
       WHERE organization.id = ?1`,
    )
    .bind(request.organizationId, request.userId)
    .first<MembershipRow>();

  if (membership === null || membership.organization_status === null) {
    return { ok: false, reason: "membership_inactive" };
  }
  if (
    membership.organization_status !== "active" ||
    !validVersion(membership.organization_state_version)
  ) {
    return { ok: false, reason: "state_invalid" };
  }
  if (!validMembershipRow(membership, request)) {
    return { ok: false, reason: "membership_inactive" };
  }

  return {
    ok: true,
    snapshot: {
      ...request,
      sessionExpiresAt: session.session_expires_at,
      sessionCreatedAt: session.session_created_at,
      sessionUpdatedAt: session.session_updated_at,
      userStateVersion: session.user_state_version,
      organizationStateVersion: membership.organization_state_version,
      memberId: membership.member_id,
      membershipStateVersion: membership.membership_state_version,
    },
  };
}

/**
 * Reads only the current lifecycle state needed by a durable AI dispatcher.
 * A queued dispatch may outlive the session that accepted it, so this must be
 * called at each provider/finalization boundary instead of reusing a session
 * authorization snapshot.
 */
export async function readCurrentAiDispatchPrincipalState(
  database: D1Database,
  request: AiDispatchPrincipalStateRequest,
): Promise<AiDispatchPrincipalStateResult> {
  if (
    !validIdentifier(request.userId) ||
    !validIdentifier(request.organizationId) ||
    !validEpochMs(request.nowEpochMs)
  ) {
    return {
      ok: false,
      reason: "state_invalid",
      userStatus: null,
      organizationStatus: null,
      membershipStatus: null,
    };
  }

  const row = await database
    .prepare(
      `SELECT user_account_states.status AS user_status,
              user_account_states.version AS user_state_version,
              organization_states.status AS organization_status,
              organization_states.version AS organization_state_version,
              member.id AS member_id,
              member.organization_id AS member_organization_id,
              member.user_id AS member_user_id,
              member.role AS member_role,
              membership_states.status AS membership_status,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*)
                 FROM member AS duplicate_member
                WHERE duplicate_member.organization_id = ?2
                  AND duplicate_member.user_id = ?1) AS member_count,
              (SELECT COUNT(*)
                 FROM membership_states AS duplicate_state
                WHERE duplicate_state.member_id = member.id) AS membership_state_count
       FROM user_account_states
       LEFT JOIN organization_states
         ON organization_states.organization_id = ?2
       LEFT JOIN member
         ON member.organization_id = ?2
        AND member.user_id = ?1
       LEFT JOIN membership_states
         ON membership_states.member_id = member.id
       WHERE user_account_states.user_id = ?1`,
    )
    .bind(request.userId, request.organizationId)
    .first<DispatchPrincipalStateRow>();

  const statuses = {
    userStatus: row?.user_status ?? null,
    organizationStatus: row?.organization_status ?? null,
    membershipStatus: row?.membership_status ?? null,
  };
  if (row === null) return { ok: false, reason: "state_invalid", ...statuses };
  if (row.user_status !== "active") {
    return { ok: false, reason: "user_inactive", ...statuses };
  }
  if (row.organization_status !== "active") {
    return { ok: false, reason: "organization_inactive", ...statuses };
  }
  if (
    row.membership_status !== "active" ||
    row.member_count !== 1 ||
    row.membership_state_count !== 1 ||
    !validIdentifier(row.member_id) ||
    row.member_organization_id !== request.organizationId ||
    row.member_user_id !== request.userId ||
    typeof row.member_role !== "string" ||
    !TENANT_ROLES.has(row.member_role)
  ) {
    return { ok: false, reason: "membership_inactive", ...statuses };
  }
  if (
    !validVersion(row.user_state_version) ||
    !validVersion(row.organization_state_version) ||
    !validVersion(row.membership_state_version)
  ) {
    return { ok: false, reason: "state_invalid", ...statuses };
  }
  return {
    ok: true,
    userStatus: "active",
    organizationStatus: "active",
    membershipStatus: "active",
    memberId: row.member_id,
    userStateVersion: row.user_state_version,
    organizationStateVersion: row.organization_state_version,
    membershipStateVersion: row.membership_state_version,
  };
}

export const AI_SESSION_IDLE_MS = ORGANIZATION_SESSION_IDLE_MS;
export const AI_SESSION_ABSOLUTE_MS = ORGANIZATION_SESSION_ABSOLUTE_MS;
