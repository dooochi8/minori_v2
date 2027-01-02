import { isManagedAiKeyStatus, isShownAiKeyStatus } from "./ai-keys.js";
import { hasUnknownClientErrorId } from "./client-errors.js";
import { isCore6FeatureId } from "./feature-manifest.js";
import { isNonNegativeInteger } from "./integer.js";
import {
  isOpsOrganizationFeatureSuspensions,
  isOpsOrganizationQuotaGrants,
  isOpsOverviewWith,
  OPS_ERROR_OUTCOME_KINDS,
  OPS_FEATURE_AUDIT_TARGET,
  OPS_LIFECYCLE_STATUSES,
  OPS_MEMBERSHIP_ROLES,
  OPS_MEMBERSHIP_STATUSES,
  type OpsOrganizationFeatureSuspensions,
  type OpsOrganizationQuotaGrants,
  type ShownOpsOverview,
} from "./ops.js";
import { isOneOf, isRecord } from "./record.js";
import { isSupportResourceType } from "./support-resource.js";
import { holdsUnknownId, isUnknownId, skipRowsWithUnknownIds } from "./wire.js";

const isLifecycleStatus = (value: unknown) => isOneOf(OPS_LIFECYCLE_STATUSES, value);
const hasUnknownFeature = (row: unknown) => holdsUnknownId(row, { feature_id: isCore6FeatureId });

function hasUnknownUserId(row: unknown): boolean {
  return holdsUnknownId(row, { account_status: isLifecycleStatus }) || (isRecord(row) && Array.isArray(row.memberships) && row.memberships.some((membership) =>
    holdsUnknownId(membership, {
      role: (role) => isOneOf(OPS_MEMBERSHIP_ROLES, role),
      status: (status) => isOneOf(OPS_MEMBERSHIP_STATUSES, status),
    })));
}

function isOperatorAuditTargetType(value: unknown): boolean {
  return value === "organization_application" || value === OPS_FEATURE_AUDIT_TARGET || isSupportResourceType(value);
}

function hasUnknownAuditId(row: unknown): boolean {
  if (holdsUnknownId(row, { scope: (scope) => scope === "organization" || scope === "operator", feature_id: isCore6FeatureId })) return true;
  return isRecord(row) && row.scope === "operator" && holdsUnknownId(row, { target_type: isOperatorAuditTargetType });
}

interface ReadField {
  readonly value: unknown;
  readonly skipped: number;
}

function skipUnknownRows(value: unknown, hasUnknownId: (row: unknown) => boolean): ReadField {
  if (!Array.isArray(value)) return { value, skipped: 0 };
  const { rows, skipped } = skipRowsWithUnknownIds(value, hasUnknownId);
  return { value: rows, skipped };
}

function shownAiKeyStatuses(value: unknown): unknown {
  if (!isRecord(value)) return value;
  return Object.fromEntries(Object.entries(value).map(([provider, status]) => [provider, isUnknownId(status, isManagedAiKeyStatus) ? "unknown" : status]));
}

function readOrganization(value: unknown): ReadField {
  if (!isRecord(value)) return { value, skipped: 0 };
  const suspensions = skipUnknownRows(value.feature_suspensions, hasUnknownFeature);
  const grants = skipUnknownRows(value.quota_grants, hasUnknownFeature);
  return {
    value: { ...value, ai_keys: shownAiKeyStatuses(value.ai_keys), feature_suspensions: suspensions.value, quota_grants: grants.value },
    skipped: suspensions.skipped + grants.skipped,
  };
}

function readOrganizations(value: unknown): ReadField {
  const known = skipUnknownRows(value, (row) => holdsUnknownId(row, { status: isLifecycleStatus }));
  if (!Array.isArray(known.value)) return known;
  const organizations = known.value.map(readOrganization);
  return { value: organizations.map((organization) => organization.value), skipped: organizations.reduce((total, { skipped }) => total + skipped, known.skipped) };
}

export function decodeOpsOverview(value: unknown): ShownOpsOverview | null {
  if (!isRecord(value) || !isNonNegativeInteger(value.skipped_rows)) return null;
  const organizations = readOrganizations(value.organizations);
  const users = skipUnknownRows(value.users, hasUnknownUserId);
  const errors = skipUnknownRows(value.errors, (row) => holdsUnknownId(row, { outcome_kind: (kind) => isOneOf(OPS_ERROR_OUTCOME_KINDS, kind) }));
  const clientErrors = skipUnknownRows(value.client_errors, hasUnknownClientErrorId);
  const auditLogs = skipUnknownRows(value.audit_logs, hasUnknownAuditId);
  const overview = {
    ...value,
    organizations: organizations.value,
    users: users.value,
    errors: errors.value,
    client_errors: clientErrors.value,
    audit_logs: auditLogs.value,
    skipped_rows: value.skipped_rows + organizations.skipped + users.skipped + errors.skipped + clientErrors.skipped + auditLogs.skipped,
  };
  return isOpsOverviewWith(overview, isShownAiKeyStatus) ? overview : null;
}

export function decodeOpsOrganizationFeatureSuspensions(value: unknown): OpsOrganizationFeatureSuspensions | null {
  if (!isRecord(value)) return null;
  const changed = { ...value, feature_suspensions: skipUnknownRows(value.feature_suspensions, hasUnknownFeature).value };
  return isOpsOrganizationFeatureSuspensions(changed) ? changed : null;
}

export function decodeOpsOrganizationQuotaGrants(value: unknown): OpsOrganizationQuotaGrants | null {
  if (!isRecord(value)) return null;
  const changed = { ...value, quota_grants: skipUnknownRows(value.quota_grants, hasUnknownFeature).value };
  return isOpsOrganizationQuotaGrants(changed) ? changed : null;
}
