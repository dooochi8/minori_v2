import { isAiKeyProvider, isManagedAiKeyStatus, isShownAiKeyStatus, type ShownAiKeyStatus } from "./ai-keys.js";
import { hasUnknownClientErrorId } from "./client-errors.js";
import { isCore6FeatureId } from "./feature-manifest.js";
import {
  isOperatorAuditTargetType,
  isOpsOrganizationFeatureSuspensions,
  isOpsOrganizationQuotaGrants,
  isOpsOrganizationWith,
  isOpsOverview,
  isQuotaGrantAuditAction,
  OPS_AUDIT_SCOPES,
  OPS_ERROR_OUTCOME_KINDS,
  OPS_LIFECYCLE_STATUSES,
  OPS_MEMBERSHIP_ROLES,
  OPS_MEMBERSHIP_STATUSES,
  OPS_ORGANIZATIONS_MAX_ITEMS,
  type OpsOrganization,
  type OpsOrganizationFeatureSuspensions,
  type OpsOrganizationQuotaGrants,
  type OpsOverview,
} from "./ops.js";
import { isOneOf, isRecord } from "./record.js";
import { holdsUnknownId, isUnknownId, skipRowsWithUnknownIds } from "./wire.js";

export interface ShownOpsFeatureSuspensions extends OpsOrganizationFeatureSuspensions {
  readonly skipped_feature_suspensions: number;
}

export interface ShownOpsQuotaGrants extends OpsOrganizationQuotaGrants {
  readonly skipped_quota_grants: number;
}

export type ShownOpsOrganizationChange = ShownOpsFeatureSuspensions | ShownOpsQuotaGrants;

export interface ShownOpsOrganization extends OpsOrganization<ShownAiKeyStatus> {
  readonly skipped_feature_suspensions: number;
  readonly skipped_quota_grants: number;
}

export interface ShownOpsOverview extends Omit<OpsOverview, "organizations"> {
  readonly organizations: readonly ShownOpsOrganization[];
  readonly skipped_organizations: number;
  readonly skipped_users: number;
  readonly skipped_errors: number;
  readonly skipped_client_errors: number;
  readonly skipped_audit_logs: number;
}

const isLifecycleStatus = (value: unknown) => isOneOf(OPS_LIFECYCLE_STATUSES, value);
const hasUnknownFeature = (row: unknown) => holdsUnknownId(row, { feature_id: isCore6FeatureId });

function hasUnknownUserId(row: unknown): boolean {
  return holdsUnknownId(row, { account_status: isLifecycleStatus }) || (isRecord(row) && Array.isArray(row.memberships) && row.memberships.some((membership) =>
    holdsUnknownId(membership, {
      role: (role) => isOneOf(OPS_MEMBERSHIP_ROLES, role),
      status: (status) => isOneOf(OPS_MEMBERSHIP_STATUSES, status),
    })));
}

function hasUnknownAuditId(row: unknown): boolean {
  if (holdsUnknownId(row, { scope: (scope) => isOneOf(OPS_AUDIT_SCOPES, scope), feature_id: isCore6FeatureId })) return true;
  if (!isRecord(row) || row.scope !== "operator") return false;
  return holdsUnknownId(row, { target_type: isOperatorAuditTargetType }) || (isRecord(row.quota_grant) && holdsUnknownId(row, { action: isQuotaGrantAuditAction }));
}

interface ReadRows {
  readonly rows: unknown;
  readonly skipped: number;
}

function skipUnknownRows(value: unknown, hasUnknownId: (row: unknown) => boolean): ReadRows {
  return Array.isArray(value) ? skipRowsWithUnknownIds(value, hasUnknownId) : { rows: value, skipped: 0 };
}

function shownAiKeyStatuses(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value)
    .filter(([provider]) => !isUnknownId(provider, isAiKeyProvider))
    .map(([provider, status]) => [provider, isUnknownId(status, isManagedAiKeyStatus) ? "unknown" : status]));
}

function decodeOrganization(value: unknown): ShownOpsOrganization | null {
  if (!isRecord(value)) return null;
  const suspensions = skipUnknownRows(value.feature_suspensions, hasUnknownFeature);
  const grants = skipUnknownRows(value.quota_grants, hasUnknownFeature);
  const organization = { ...value, ai_keys: shownAiKeyStatuses(value.ai_keys), feature_suspensions: suspensions.rows, quota_grants: grants.rows };
  if (!isOpsOrganizationWith(organization, isShownAiKeyStatus)) return null;
  return { ...organization, skipped_feature_suspensions: suspensions.skipped, skipped_quota_grants: grants.skipped };
}

export function decodeOpsOverview(value: unknown): ShownOpsOverview | null {
  if (!isRecord(value) || !Array.isArray(value.organizations) || value.organizations.length > OPS_ORGANIZATIONS_MAX_ITEMS) return null;
  const knownOrganizations = skipRowsWithUnknownIds(value.organizations, (row) => holdsUnknownId(row, { status: isLifecycleStatus }));
  const organizations = knownOrganizations.rows.map(decodeOrganization).filter((organization) => organization !== null);
  if (organizations.length !== knownOrganizations.rows.length) return null;
  const users = skipUnknownRows(value.users, hasUnknownUserId);
  const errors = skipUnknownRows(value.errors, (row) => holdsUnknownId(row, { outcome_kind: (kind) => isOneOf(OPS_ERROR_OUTCOME_KINDS, kind) }));
  const clientErrors = skipUnknownRows(value.client_errors, hasUnknownClientErrorId);
  const auditLogs = skipUnknownRows(value.audit_logs, hasUnknownAuditId);
  const overview = { ...value, organizations: [], users: users.rows, errors: errors.rows, client_errors: clientErrors.rows, audit_logs: auditLogs.rows };
  if (!isOpsOverview(overview)) return null;
  return {
    ...overview,
    organizations,
    skipped_organizations: knownOrganizations.skipped,
    skipped_users: users.skipped,
    skipped_errors: errors.skipped,
    skipped_client_errors: clientErrors.skipped,
    skipped_audit_logs: auditLogs.skipped,
  };
}

export function decodeOpsOrganizationFeatureSuspensions(value: unknown): ShownOpsFeatureSuspensions | null {
  if (!isRecord(value)) return null;
  const { rows, skipped } = skipUnknownRows(value.feature_suspensions, hasUnknownFeature);
  const changed = { ...value, feature_suspensions: rows };
  return isOpsOrganizationFeatureSuspensions(changed) ? { ...changed, skipped_feature_suspensions: skipped } : null;
}

export function decodeOpsOrganizationQuotaGrants(value: unknown): ShownOpsQuotaGrants | null {
  if (!isRecord(value)) return null;
  const { rows, skipped } = skipUnknownRows(value.quota_grants, hasUnknownFeature);
  const changed = { ...value, quota_grants: rows };
  return isOpsOrganizationQuotaGrants(changed) ? { ...changed, skipped_quota_grants: skipped } : null;
}
