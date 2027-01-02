import { sql, type SqlFragment } from "../retention/sql.js";
import { actorHasRole, sessionIsLive, type OrganizationActor, type SessionActor } from "./organization-actor.js";
import type { TenantRole } from "./policy.js";

export interface SessionSnapshot extends SessionActor {
  readonly nowEpochMs: number;
  readonly sessionExpiresAt: number;
  readonly sessionCreatedAt: number;
  readonly userStateVersion: number;
}

export interface AuthorizationSnapshot extends SessionSnapshot, OrganizationActor {
  readonly organizationStateVersion: number;
  readonly memberId: string;
  readonly membershipStateVersion: number;
}

function sameSession(snapshot: SessionSnapshot): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM session
    JOIN user_account_states AS account ON account.user_id = session.user_id
    WHERE session.id = ${snapshot.sessionId} AND session.user_id = ${snapshot.userId}
      AND session.expires_at = ${snapshot.sessionExpiresAt} AND session.created_at = ${snapshot.sessionCreatedAt}
      AND account.version = ${snapshot.userStateVersion})`;
}

function sameMembershipAndOrganization(snapshot: AuthorizationSnapshot): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM membership_states AS state
    JOIN organization_states AS garden ON garden.organization_id = state.organization_id
    WHERE state.member_id = ${snapshot.memberId} AND state.organization_id = ${snapshot.organizationId} AND state.user_id = ${snapshot.userId}
      AND state.version = ${snapshot.membershipStateVersion} AND garden.version = ${snapshot.organizationStateVersion})`;
}

export function sessionIsUnchanged(snapshot: SessionSnapshot): SqlFragment {
  return sql`${sessionIsLive(snapshot, snapshot.nowEpochMs)} AND ${sameSession(snapshot)}`;
}

export function authorizationIsUnchanged(snapshot: AuthorizationSnapshot, roles: readonly TenantRole[]): SqlFragment {
  return sql`${actorHasRole(snapshot, snapshot.nowEpochMs, roles, "active")} AND ${sameSession(snapshot)} AND ${sameMembershipAndOrganization(snapshot)}`;
}
