import { isOneOf } from "@minori/contracts";

import { joinSql, prepareSql, sql, type SqlFragment } from "../retention/sql.js";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../session-deadlines.js";
import { TENANT_ROLES, type TenantRole } from "./policy.js";

export interface SessionActor {
  readonly sessionId: string;
  readonly userId: string;
}

export interface OrganizationActor extends SessionActor {
  readonly organizationId: string;
}

export type OrganizationAccess =
  | Readonly<{ kind: "session_ended" }>
  | Readonly<{ kind: "no_membership" }>
  | Readonly<{ kind: "member"; role: TenantRole; organizationActive: boolean }>;

export function sessionIsLive(actor: SessionActor, nowEpochMs: number): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM session
    JOIN user ON user.id = session.user_id AND user.email_verified = 1
    JOIN user_account_states AS account ON account.user_id = session.user_id AND account.status = 'active'
    WHERE session.id = ${actor.sessionId} AND session.user_id = ${actor.userId} AND session.expires_at > ${nowEpochMs}
      AND session.created_at > ${nowEpochMs - SESSION_ABSOLUTE_MS} AND session.updated_at > ${nowEpochMs - SESSION_IDLE_MS})`;
}

function activeRole(actor: OrganizationActor): SqlFragment {
  return sql`(SELECT CASE WHEN COUNT(*) = 1 THEN MAX(CASE WHEN state.status = 'active' THEN member.role END) END
    FROM member LEFT JOIN membership_states AS state
      ON state.member_id = member.id AND state.organization_id = member.organization_id AND state.user_id = member.user_id
    WHERE member.organization_id = ${actor.organizationId} AND member.user_id = ${actor.userId})`;
}

function organizationStatus(actor: OrganizationActor): SqlFragment {
  return sql`(SELECT status FROM organization_states WHERE organization_id = ${actor.organizationId})`;
}

export type OrganizationRequirement = "active" | "active_or_suspended";

const ACCEPTED_ORGANIZATION_STATUS: Readonly<Record<OrganizationRequirement, SqlFragment>> = {
  active: sql`('active')`,
  active_or_suspended: sql`('active', 'suspended')`,
};

export function actorHasRole(actor: OrganizationActor, nowEpochMs: number, roles: readonly TenantRole[], organization: OrganizationRequirement): SqlFragment {
  return sql`${sessionIsLive(actor, nowEpochMs)} AND ${activeRole(actor)} IN (${joinSql(roles.map((role) => sql`${role}`), ", ")})
    AND ${organizationStatus(actor)} IN ${ACCEPTED_ORGANIZATION_STATUS[organization]}`;
}

export function actorIsOwner(actor: OrganizationActor, nowEpochMs: number, organization: OrganizationRequirement): SqlFragment {
  return actorHasRole(actor, nowEpochMs, ["owner"], organization);
}

interface AccessRow {
  readonly session_live: number;
  readonly role: string | null;
  readonly organization_status: string | null;
}

export async function readOrganizationAccess(database: D1Database, actor: OrganizationActor, nowEpochMs: number): Promise<OrganizationAccess> {
  const row = await prepareSql(database, sql`SELECT ${sessionIsLive(actor, nowEpochMs)} AS session_live,
    ${activeRole(actor)} AS role, ${organizationStatus(actor)} AS organization_status`).first<AccessRow>();
  if (row?.session_live !== 1) return { kind: "session_ended" };
  const { role, organization_status: status } = row;
  if (!isOneOf(TENANT_ROLES, role) || (status !== "active" && status !== "suspended")) return { kind: "no_membership" };
  if (status === "suspended" && role !== "owner") return { kind: "no_membership" };
  return { kind: "member", role, organizationActive: status === "active" };
}
