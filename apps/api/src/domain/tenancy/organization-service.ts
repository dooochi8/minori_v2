import { type TenantRole, TENANT_ROLES } from "./policy.js";

const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000;
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
const tenantRoles = new Set<string>(TENANT_ROLES);

export interface VerifiedTenantSession {
  readonly sessionId: string;
  readonly userId: string;
}

export interface OrganizationSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: TenantRole;
}

export type ListOrganizationsResult =
  | Readonly<{ ok: true; organizations: readonly OrganizationSummary[] }>
  | Readonly<{ ok: false; reason: "session_invalid" | "state_invalid" }>;

interface SessionRow {
  readonly session_id: string;
  readonly session_user_id: string;
  readonly session_expires_at: number;
  readonly session_created_at: number;
  readonly session_updated_at: number;
  readonly email_verified: number;
  readonly user_status: string | null;
}

interface OrganizationMembershipRow {
  readonly member_id: string;
  readonly member_organization_id: string;
  readonly member_user_id: string;
  readonly member_role: string;
  readonly organization_id: string;
  readonly organization_name: string;
  readonly organization_slug: string;
  readonly organization_status: string | null;
  readonly organization_state_version: number | null;
  readonly membership_state_member_id: string | null;
  readonly membership_state_organization_id: string | null;
  readonly membership_state_user_id: string | null;
  readonly membership_status: string | null;
  readonly membership_state_version: number | null;
  readonly member_count: number;
  readonly membership_state_count: number;
}

function validIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function validTimestamp(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

function validVersion(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 1;
}

async function readVerifiedSession(
  database: D1Database,
  session: VerifiedTenantSession,
  nowEpochMs: number,
): Promise<SessionRow | null> {
  if (!validIdentifier(session.sessionId) || !validIdentifier(session.userId)) return null;

  const row = await database
    .prepare(
      `SELECT session.id AS session_id,
              session.user_id AS session_user_id,
              session.expires_at AS session_expires_at,
              session.created_at AS session_created_at,
              session.updated_at AS session_updated_at,
              user.email_verified AS email_verified,
              user_account_states.status AS user_status
       FROM session
       JOIN user ON user.id = session.user_id
       LEFT JOIN user_account_states
         ON user_account_states.user_id = user.id
       WHERE session.id = ? AND session.user_id = ?`,
    )
    .bind(session.sessionId, session.userId)
    .first<SessionRow>();

  if (row === null) return null;
  if (
    row.session_id !== session.sessionId ||
    row.session_user_id !== session.userId ||
    row.email_verified !== 1 ||
    row.user_status !== "active" ||
    !validTimestamp(row.session_expires_at) ||
    !validTimestamp(row.session_created_at) ||
    !validTimestamp(row.session_updated_at) ||
    row.session_expires_at <= nowEpochMs ||
    row.session_created_at <= nowEpochMs - SESSION_ABSOLUTE_MS ||
    row.session_updated_at <= nowEpochMs - SESSION_IDLE_MS
  ) {
    return null;
  }
  return row;
}

function readOrganizationSummary(
  row: OrganizationMembershipRow,
  userId: string,
): OrganizationSummary | "skip" | null {
  if (
    !validIdentifier(row.member_id) ||
    !validIdentifier(row.member_organization_id) ||
    row.member_user_id !== userId ||
    !validIdentifier(row.organization_id) ||
    row.organization_id !== row.member_organization_id ||
    !validIdentifier(row.organization_name) ||
    !validIdentifier(row.organization_slug) ||
    row.member_count !== 1 ||
    row.membership_state_count !== 1 ||
    row.membership_state_member_id !== row.member_id ||
    row.membership_state_organization_id !== row.member_organization_id ||
    row.membership_state_user_id !== row.member_user_id ||
    !validVersion(row.organization_state_version) ||
    !validVersion(row.membership_state_version) ||
    !tenantRoles.has(row.member_role)
  ) {
    return null;
  }

  if (row.organization_status !== "active") {
    if (row.organization_status === "suspended" || row.organization_status === "deleted") {
      return "skip";
    }
    return null;
  }
  if (row.membership_status !== "active") {
    if (row.membership_status === "suspended") return "skip";
    return null;
  }

  return {
    id: row.organization_id,
    name: row.organization_name,
    slug: row.organization_slug,
    role: row.member_role as TenantRole,
  };
}

/**
 * Read the caller's current organization memberships.
 *
 * The caller-provided session is only a lookup hint. Every lifecycle row is
 * read again from D1 before any organization is returned. A missing or
 * ambiguous lifecycle row therefore never becomes an empty successful list.
 */
export async function listUserOrganizations(
  database: D1Database,
  session: VerifiedTenantSession,
  nowEpochMs = Date.now(),
): Promise<ListOrganizationsResult> {
  if (!validTimestamp(nowEpochMs)) return { ok: false, reason: "state_invalid" };
  const verifiedSession = await readVerifiedSession(database, session, nowEpochMs);
  if (verifiedSession === null) return { ok: false, reason: "session_invalid" };

  const result = await database
    .prepare(
      `SELECT member.id AS member_id,
              member.organization_id AS member_organization_id,
              member.user_id AS member_user_id,
              member.role AS member_role,
              organization.id AS organization_id,
              organization.name AS organization_name,
              organization.slug AS organization_slug,
              organization_states.status AS organization_status,
              organization_states.version AS organization_state_version,
              membership_states.member_id AS membership_state_member_id,
              membership_states.organization_id AS membership_state_organization_id,
              membership_states.user_id AS membership_state_user_id,
              membership_states.status AS membership_status,
              membership_states.version AS membership_state_version,
              (SELECT COUNT(*)
                 FROM member AS duplicate_member
                WHERE duplicate_member.organization_id = member.organization_id
                  AND duplicate_member.user_id = member.user_id) AS member_count,
              (SELECT COUNT(*)
                 FROM membership_states AS duplicate_state
                WHERE duplicate_state.member_id = member.id) AS membership_state_count
       FROM member
       JOIN organization ON organization.id = member.organization_id
       LEFT JOIN organization_states
         ON organization_states.organization_id = organization.id
       LEFT JOIN membership_states
         ON membership_states.member_id = member.id
       WHERE member.user_id = ?
       ORDER BY member.created_at ASC, member.id ASC`,
    )
    .bind(verifiedSession.session_user_id)
    .all<OrganizationMembershipRow>();

  const organizations: OrganizationSummary[] = [];
  for (const row of result.results) {
    const summary = readOrganizationSummary(row, verifiedSession.session_user_id);
    if (summary === null) return { ok: false, reason: "state_invalid" };
    if (summary !== "skip") organizations.push(summary);
  }

  return { ok: true, organizations };
}

export const ORGANIZATION_SESSION_IDLE_MS = SESSION_IDLE_MS;
export const ORGANIZATION_SESSION_ABSOLUTE_MS = SESSION_ABSOLUTE_MS;
