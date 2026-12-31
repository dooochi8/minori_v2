import { isOneOf, type SupportResourceType } from "@minori/contracts";

import { liveRunResult, liveConversationRow } from "../retention/visibility.js";
import { identifier, joinSql, sql, sqlText, staticSql, type SqlFragment } from "../retention/sql.js";
import { TENANT_ACTION_ROLES, type TenantRole } from "../tenancy/policy.js";

export const SUPPORT_VIEW_ROLES: readonly TenantRole[] = TENANT_ACTION_ROLES.grant_support_view_of_organization;

export const SUPPORT_VIEW_ROLES_SQL = joinSql(SUPPORT_VIEW_ROLES.map((role) => sql`${role}`), ", ");

export function maySupportViewBeGranted(resourceType: SupportResourceType, role: TenantRole): boolean {
  return resourceType === "ai_run" || isOneOf(SUPPORT_VIEW_ROLES, role);
}

export interface SupportResourceOwner {
  readonly organizationId: SqlFragment;
  readonly grantorUserId: SqlFragment;
}

type ResourceVisibility = (resourceId: SqlFragment, owner: SupportResourceOwner) => SqlFragment;

const RESOURCE_VISIBILITY: Readonly<Record<SupportResourceType, ResourceVisibility>> = {
  ai_run: (resourceId, owner) => sql`EXISTS (SELECT 1 FROM ai_runs AS run
    WHERE run.id = ${resourceId} AND run.organization_id = ${owner.organizationId} AND run.user_id = ${owner.grantorUserId}
      AND ${staticSql(liveRunResult("run", "support_clock.at"))})`,
  shared_artifact: (resourceId, owner) => sql`EXISTS (SELECT 1 FROM shared_artifacts AS share
    WHERE share.id = ${resourceId} AND share.organization_id = ${owner.organizationId} AND share.status = 'active'
      AND ${staticSql(liveConversationRow("share", "support_clock.at"))}
      AND NOT EXISTS (SELECT 1 FROM user_account_states AS author
        WHERE author.user_id = share.author_user_id AND author.status = 'deleted'))`,
  organization_settings: (resourceId, owner) => sql`${resourceId} = ${owner.organizationId}`,
};

export function supportResourceIsVisible(
  resourceType: SupportResourceType,
  resourceId: SqlFragment,
  owner: SupportResourceOwner,
  nowEpochMs: number,
): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM (SELECT ${new Date(nowEpochMs).toISOString()} AS at) AS support_clock
    WHERE ${RESOURCE_VISIBILITY[resourceType](resourceId, owner)})`;
}

export function activeOperator(operatorUserId: SqlFragment): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM platform_operators
    JOIN user_account_states AS operator_account ON operator_account.user_id = platform_operators.user_id AND operator_account.status = 'active'
    WHERE platform_operators.user_id = ${operatorUserId})`;
}

export function activeMembershipOf(memberAlias: string): SqlFragment {
  const member = sqlText(identifier(memberAlias));
  return staticSql(`EXISTS (SELECT 1 FROM membership_states AS membership
    WHERE membership.member_id = ${member}.id AND membership.organization_id = ${member}.organization_id
      AND membership.user_id = ${member}.user_id AND membership.status = 'active')`);
}

export function supportGrantIsOpen(nowEpochMs: number): SqlFragment {
  return sql`(support_grant.granted_at_ms <= ${nowEpochMs} AND support_grant.expires_at_ms > ${nowEpochMs}
    AND EXISTS (SELECT 1 FROM consent_records AS support_consent
      WHERE support_consent.id = support_grant.consent_id AND support_consent.user_id = support_grant.grantor_user_id
        AND support_consent.purpose = 'support_view' AND support_consent.resource_scope = support_grant.id
        AND support_consent.withdrawn_at_ms IS NULL))`;
}

export function supportGrantIsInEffect(nowEpochMs: number): SqlFragment {
  return sql`(${supportGrantIsOpen(nowEpochMs)} AND ${activeOperator(staticSql("support_grant.operator_user_id"))}
    AND EXISTS (SELECT 1 FROM member AS grantor
      JOIN user_account_states AS grantor_account ON grantor_account.user_id = grantor.user_id AND grantor_account.status = 'active'
      JOIN organization_states AS granting_organization ON granting_organization.organization_id = grantor.organization_id
        AND granting_organization.status = 'active'
      WHERE grantor.id = support_grant.grantor_member_id AND grantor.organization_id = support_grant.organization_id
        AND grantor.user_id = support_grant.grantor_user_id AND ${activeMembershipOf("grantor")}
        AND (support_grant.resource_type = 'ai_run' OR grantor.role IN (${SUPPORT_VIEW_ROLES_SQL}))))`;
}

export const SUPPORT_GRANT_RESOURCE_IDS = staticSql(`(SELECT json_group_array(resource_id) FROM (
  SELECT resource_id FROM support_access_grant_resources WHERE grant_id = support_grant.id ORDER BY resource_id))`);
