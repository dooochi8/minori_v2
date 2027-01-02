import { AI_KEY_PROVIDERS, isManagedAiKeyStatus, type AiKeyProvider, type ManagedAiKeyStatus, type ShownAiKeyStatus } from "./ai-keys.js";
import { isOpsClientErrorGroup, OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS, type OpsClientErrorGroup } from "./client-errors.js";
import type { Core6FeatureId } from "./features.js";
import { isCore6FeatureId } from "./feature-manifest.js";
import { jstDateAfterDays, jstDayEndEpochMs } from "./jst-date.js";
import { validateReasonBody, type ReasonBodyValidation } from "./reason-text.js";
import { hasExactKeys, isBoundedList, isBoundedText, isOneOf, isRecord, isRecordOf } from "./record.js";
import { isSupportResourceType, type SupportResourceType } from "./support-resource.js";
import { isApiIdentifier, isUtcTimestamp } from "./wire.js";

export const OPS_ORGANIZATIONS_MAX_ITEMS = 200;
export const OPS_USERS_MAX_ITEMS = 200;
export const OPS_MEMBERSHIPS_MAX_ITEMS = 2000;
export const OPS_ERROR_GROUPS_MAX_ITEMS = 200;
export const OPS_AUDIT_LOGS_MAX_ITEMS = 100;
export const OPS_NAME_MAX_LENGTH = 256;
export const OPS_EMAIL_MAX_LENGTH = 254;
export const OPS_RESPONSE_MAX_BYTES = 1024 * 1024;
export const OPS_CHANGE_REASON_MAX_LENGTH = 500;
export const OPS_CHANGE_REASON_MESSAGE = `理由を入力してください（${OPS_CHANGE_REASON_MAX_LENGTH}文字以内）。`;
export const AI_FEATURE_SUSPENDED_CODE = "AI_FEATURE_SUSPENDED";
export const AI_FEATURE_SUSPENDED_MESSAGE = "この園では、このAI Appを一時的に止めています。";
export const OPS_FEATURE_SUSPENSION_CHANGES = ["suspend", "resume"] as const;
export type OpsFeatureSuspensionChange = (typeof OPS_FEATURE_SUSPENSION_CHANGES)[number];
export const OPS_CHANGE_RESPONSE_MAX_BYTES = 64 * 1024;
export const OPS_QUOTA_GRANT_MAX_CREDITS = 1000;
export const OPS_QUOTA_GRANT_MAX_DAYS = 92;
export const OPS_QUOTA_GRANTS_MAX_ITEMS = 20;
export const OPS_QUOTA_GRANT_INPUT_MESSAGE =
  `追加する回数は1〜${OPS_QUOTA_GRANT_MAX_CREDITS}、期限は明日から${OPS_QUOTA_GRANT_MAX_DAYS}日以内の日付、理由は${OPS_CHANGE_REASON_MAX_LENGTH}文字以内で入力してください。`;

export const OPS_LIFECYCLE_STATUSES = ["active", "suspended", "deleted", "unrecorded"] as const;
export type OpsLifecycleStatus = (typeof OPS_LIFECYCLE_STATUSES)[number];

export type OpsAiKeyStatuses<Status extends ShownAiKeyStatus = ManagedAiKeyStatus> = Readonly<Record<AiKeyProvider, Status>>;

export const OPS_MEMBERSHIP_STATUSES = ["active", "suspended", "unrecorded"] as const;
export type OpsMembershipStatus = (typeof OPS_MEMBERSHIP_STATUSES)[number];

export const OPS_MEMBERSHIP_ROLES = ["owner", "admin", "member"] as const;
export type OpsMembershipRole = (typeof OPS_MEMBERSHIP_ROLES)[number];

export const OPS_ERROR_OUTCOME_KINDS = ["failed", "refused", "empty"] as const;
export type OpsErrorOutcomeKind = (typeof OPS_ERROR_OUTCOME_KINDS)[number];

export interface OpsFeatureSuspension {
  readonly feature_id: Core6FeatureId;
  readonly reason: string;
  readonly suspended_at: string;
}

export interface OpsQuotaGrant {
  readonly id: string;
  readonly feature_id: Core6FeatureId;
  readonly user_credits: number;
  readonly reason: string;
  readonly granted_at: string;
  readonly expires_at: string;
}

export interface OpsOrganization<Status extends ShownAiKeyStatus = ManagedAiKeyStatus> {
  readonly id: string;
  readonly name: string;
  readonly status: OpsLifecycleStatus;
  readonly active_member_count: number;
  readonly estimated_cost_jpy_micros: number | null;
  readonly unsettled_reservation_jpy_micros: number | null;
  readonly ai_keys: OpsAiKeyStatuses<Status>;
  readonly feature_suspensions: readonly OpsFeatureSuspension[];
  readonly quota_grants: readonly OpsQuotaGrant[];
}

export interface OpsOrganizationFeatureSuspensions {
  readonly organization_id: string;
  readonly feature_suspensions: readonly OpsFeatureSuspension[];
}

export interface OpsOrganizationQuotaGrants {
  readonly organization_id: string;
  readonly quota_grants: readonly OpsQuotaGrant[];
}

export type OpsOrganizationChange = OpsOrganizationFeatureSuspensions | OpsOrganizationQuotaGrants;

export function validateOpsChangeReason(value: unknown): ReasonBodyValidation {
  return validateReasonBody(value, OPS_CHANGE_REASON_MAX_LENGTH);
}

export type OpsQuotaGrantInputValidation =
  | Readonly<{ ok: true; value: Readonly<{ userCredits: number; expiresAtMs: number; reason: string }> }>
  | Readonly<{ ok: false }>;

export function validateOpsQuotaGrantInput(value: unknown, nowEpochMs: number): OpsQuotaGrantInputValidation {
  if (!isRecord(value) || !hasExactKeys(value, ["user_credits", "expires_on", "reason"])) return { ok: false };
  const { user_credits: userCredits, expires_on: expiresOn } = value;
  if (typeof userCredits !== "number" || !Number.isSafeInteger(userCredits) || userCredits < 1 ||
    userCredits > OPS_QUOTA_GRANT_MAX_CREDITS || typeof expiresOn !== "string") return { ok: false };
  const expiresAtMs = jstDayEndEpochMs(expiresOn);
  if (expiresAtMs === null || expiresOn < jstDateAfterDays(nowEpochMs, 1) ||
    expiresOn > jstDateAfterDays(nowEpochMs, OPS_QUOTA_GRANT_MAX_DAYS)) return { ok: false };
  const reason = validateOpsChangeReason({ reason: value.reason });
  return reason.ok ? { ok: true, value: { userCredits, expiresAtMs, reason: reason.value.reason } } : { ok: false };
}

export interface OpsMembership {
  readonly organization_id: string;
  readonly role: OpsMembershipRole;
  readonly status: OpsMembershipStatus;
}

export interface OpsUser {
  readonly id: string;
  readonly email: string;
  readonly email_verified: boolean;
  readonly account_status: OpsLifecycleStatus;
  readonly memberships: readonly OpsMembership[];
}

export interface OpsErrorGroup {
  readonly feature_id: string;
  readonly outcome_kind: OpsErrorOutcomeKind;
  readonly outcome_code: string | null;
  readonly count: number;
}

interface OpsAuditLogBase {
  readonly id: string;
  readonly action: string;
  readonly created_at: string;
}

export const OPS_FEATURE_AUDIT_TARGET = "organization_feature";

export interface OpsAuditQuotaGrant {
  readonly id: string;
  readonly user_credits: number;
  readonly expires_at: string;
}

export interface OpsOrganizationAuditLog extends OpsAuditLogBase {
  readonly scope: "organization";
  readonly organization_id: string;
  readonly actor_user_id: string | null;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly feature_id: null;
  readonly reason: null;
  readonly quota_grant: null;
  readonly support_grant_id: null;
  readonly result: string | null;
}

export interface OpsOperatorAuditLog extends OpsAuditLogBase {
  readonly scope: "operator";
  readonly organization_id: null;
  readonly actor_user_id: string;
  readonly target_type: "organization_application" | typeof OPS_FEATURE_AUDIT_TARGET | SupportResourceType | null;
  readonly target_id: string | null;
  readonly feature_id: Core6FeatureId | null;
  readonly reason: string | null;
  readonly quota_grant: OpsAuditQuotaGrant | null;
  readonly support_grant_id: string | null;
  readonly result: null;
}

export type OpsAuditLog = OpsOrganizationAuditLog | OpsOperatorAuditLog;

export interface OpsOverview<Status extends ShownAiKeyStatus = ManagedAiKeyStatus> {
  readonly operator_user_id: string;
  readonly as_of: string;
  readonly period: string;
  readonly organizations: readonly OpsOrganization<Status>[];
  readonly organizations_truncated: boolean;
  readonly users: readonly OpsUser[];
  readonly users_truncated: boolean;
  readonly errors: readonly OpsErrorGroup[];
  readonly errors_truncated: boolean;
  readonly client_errors: readonly OpsClientErrorGroup[];
  readonly client_errors_truncated: boolean;
  readonly audit_logs: readonly OpsAuditLog[];
  readonly skipped_rows: number;
}

export type ShownOpsOrganization = OpsOrganization<ShownAiKeyStatus>;
export type ShownOpsOverview = OpsOverview<ShownAiKeyStatus>;

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNullableCount(value: unknown): value is number | null {
  return value === null || isCount(value);
}

function isNullableIdentifier(value: unknown): value is string | null {
  return value === null || isApiIdentifier(value);
}

export function isOpsPeriod(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4}-(0[1-9]|1[0-2])$/u.test(value);
}

function isOpsChangeReason(value: unknown): value is string {
  const reason = validateOpsChangeReason({ reason: value });
  return reason.ok && reason.value.reason === value;
}

export function isOpsFeatureSuspension(value: unknown): value is OpsFeatureSuspension {
  if (!isRecord(value) || !hasExactKeys(value, ["feature_id", "reason", "suspended_at"])) return false;
  return isCore6FeatureId(value.feature_id) && isOpsChangeReason(value.reason) && isUtcTimestamp(value.suspended_at);
}

function isFeatureSuspensionList(value: unknown): value is readonly OpsFeatureSuspension[] {
  if (!Array.isArray(value) || !value.every(isOpsFeatureSuspension)) return false;
  const suspensions: readonly OpsFeatureSuspension[] = value;
  return new Set(suspensions.map((suspension) => suspension.feature_id)).size === suspensions.length;
}

export function isOpsQuotaGrant(value: unknown): value is OpsQuotaGrant {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "feature_id", "user_credits", "reason", "granted_at", "expires_at"])) return false;
  return isApiIdentifier(value.id) && isCore6FeatureId(value.feature_id) && isCount(value.user_credits) &&
    value.user_credits >= 1 && value.user_credits <= OPS_QUOTA_GRANT_MAX_CREDITS && isOpsChangeReason(value.reason) &&
    isUtcTimestamp(value.granted_at) && isUtcTimestamp(value.expires_at) && value.granted_at < value.expires_at;
}

function isQuotaGrantList(value: unknown): value is readonly OpsQuotaGrant[] {
  if (!isBoundedList(value, OPS_QUOTA_GRANTS_MAX_ITEMS, isOpsQuotaGrant)) return false;
  return new Set(value.map((grant) => grant.id)).size === value.length;
}

export function isOpsOrganizationQuotaGrants(value: unknown): value is OpsOrganizationQuotaGrants {
  return isRecord(value) && hasExactKeys(value, ["organization_id", "quota_grants"]) &&
    isApiIdentifier(value.organization_id) && isQuotaGrantList(value.quota_grants);
}

export function isOpsAiKeyStatuses(value: unknown): value is OpsAiKeyStatuses {
  return isRecordOf(value, AI_KEY_PROVIDERS, isManagedAiKeyStatus);
}

function isOrganizationWith<Status extends ShownAiKeyStatus>(value: unknown, isStatus: (status: unknown) => status is Status): value is OpsOrganization<Status> {
  if (!isRecord(value) || !hasExactKeys(value, [
    "id", "name", "status", "active_member_count", "estimated_cost_jpy_micros", "unsettled_reservation_jpy_micros",
    "ai_keys", "feature_suspensions", "quota_grants",
  ])) return false;
  return isApiIdentifier(value.id) && isBoundedText(value.name, OPS_NAME_MAX_LENGTH) &&
    isOneOf(OPS_LIFECYCLE_STATUSES, value.status) && isCount(value.active_member_count) &&
    isNullableCount(value.estimated_cost_jpy_micros) && isNullableCount(value.unsettled_reservation_jpy_micros) &&
    isRecordOf(value.ai_keys, AI_KEY_PROVIDERS, isStatus) &&
    isFeatureSuspensionList(value.feature_suspensions) && isQuotaGrantList(value.quota_grants);
}

export function isOpsOrganization(value: unknown): value is OpsOrganization {
  return isOrganizationWith(value, isManagedAiKeyStatus);
}

export function isOpsOrganizationFeatureSuspensions(value: unknown): value is OpsOrganizationFeatureSuspensions {
  return isRecord(value) && hasExactKeys(value, ["organization_id", "feature_suspensions"]) &&
    isApiIdentifier(value.organization_id) && isFeatureSuspensionList(value.feature_suspensions);
}

export function isOpsMembership(value: unknown): value is OpsMembership {
  if (!isRecord(value) || !hasExactKeys(value, ["organization_id", "role", "status"])) return false;
  return isApiIdentifier(value.organization_id) && isOneOf(OPS_MEMBERSHIP_ROLES, value.role) &&
    isOneOf(OPS_MEMBERSHIP_STATUSES, value.status);
}

export function isOpsUser(value: unknown): value is OpsUser {
  if (!isRecord(value) || !hasExactKeys(value, ["id", "email", "email_verified", "account_status", "memberships"])) return false;
  return isApiIdentifier(value.id) && isBoundedText(value.email, OPS_EMAIL_MAX_LENGTH) &&
    typeof value.email_verified === "boolean" && isOneOf(OPS_LIFECYCLE_STATUSES, value.account_status) &&
    Array.isArray(value.memberships) && value.memberships.every(isOpsMembership);
}

export function isOpsErrorGroup(value: unknown): value is OpsErrorGroup {
  if (!isRecord(value) || !hasExactKeys(value, ["feature_id", "outcome_kind", "outcome_code", "count"])) return false;
  return isApiIdentifier(value.feature_id) && isOneOf(OPS_ERROR_OUTCOME_KINDS, value.outcome_kind) &&
    isNullableIdentifier(value.outcome_code) && isCount(value.count) && value.count > 0;
}

function isOpsAuditQuotaGrant(value: unknown): value is OpsAuditQuotaGrant {
  return isRecord(value) && hasExactKeys(value, ["id", "user_credits", "expires_at"]) && isApiIdentifier(value.id) &&
    isCount(value.user_credits) && value.user_credits >= 1 && value.user_credits <= OPS_QUOTA_GRANT_MAX_CREDITS &&
    isUtcTimestamp(value.expires_at);
}

const QUOTA_GRANT_AUDIT_ACTIONS: ReadonlySet<unknown> = new Set([
  "ops.organization_quota_grant.create",
  "ops.organization_quota_grant.revoke",
]);

function isOperatorAuditTarget(value: Record<string, unknown>): boolean {
  if (isApiIdentifier(value.support_grant_id) !== isSupportResourceType(value.target_type)) return false;
  if (value.target_type !== OPS_FEATURE_AUDIT_TARGET) {
    return (value.target_type === null || value.target_type === "organization_application" || isSupportResourceType(value.target_type)) &&
      value.feature_id === null && value.reason === null && value.quota_grant === null;
  }
  const quotaGrantShape = QUOTA_GRANT_AUDIT_ACTIONS.has(value.action)
    ? isOpsAuditQuotaGrant(value.quota_grant)
    : value.quota_grant === null;
  return isCore6FeatureId(value.feature_id) && isOpsChangeReason(value.reason) && quotaGrantShape;
}

export function isOpsAuditLog(value: unknown): value is OpsAuditLog {
  if (!isRecord(value) || !hasExactKeys(value, [
    "id", "scope", "organization_id", "actor_user_id", "action", "target_type", "target_id", "feature_id", "reason",
    "quota_grant", "support_grant_id", "result", "created_at",
  ])) return false;
  const scopeShape = value.scope === "organization"
    ? isApiIdentifier(value.organization_id) && value.feature_id === null && value.reason === null && value.quota_grant === null &&
      value.support_grant_id === null
    : value.scope === "operator" && value.organization_id === null && isApiIdentifier(value.actor_user_id) &&
      isOperatorAuditTarget(value) && value.result === null;
  return scopeShape && isApiIdentifier(value.id) && isNullableIdentifier(value.actor_user_id) &&
    isNullableIdentifier(value.support_grant_id) && isApiIdentifier(value.action) &&
    isNullableIdentifier(value.target_type) && isNullableIdentifier(value.target_id) &&
    (value.target_type === null) === (value.target_id === null) &&
    isNullableIdentifier(value.result) && isUtcTimestamp(value.created_at);
}

export function isOpsOverviewWith<Status extends ShownAiKeyStatus>(value: unknown, isStatus: (status: unknown) => status is Status): value is OpsOverview<Status> {
  if (!isRecord(value) || !hasExactKeys(value, [
    "operator_user_id", "as_of", "period", "organizations", "organizations_truncated",
    "users", "users_truncated", "errors", "errors_truncated",
    "client_errors", "client_errors_truncated", "audit_logs", "skipped_rows",
  ])) return false;
  const users: unknown = value.users;
  if (!Array.isArray(users) || users.length > OPS_USERS_MAX_ITEMS) return false;
  const typedUsers: unknown[] = users;
  if (!typedUsers.every(isOpsUser)) return false;
  const membershipCount = typedUsers.reduce((total, user) => total + user.memberships.length, 0);
  return isApiIdentifier(value.operator_user_id) && isUtcTimestamp(value.as_of) && isOpsPeriod(value.period) &&
    isBoundedList(value.organizations, OPS_ORGANIZATIONS_MAX_ITEMS, (organization) => isOrganizationWith(organization, isStatus)) &&
    typeof value.organizations_truncated === "boolean" &&
    membershipCount <= OPS_MEMBERSHIPS_MAX_ITEMS && typeof value.users_truncated === "boolean" &&
    isBoundedList(value.errors, OPS_ERROR_GROUPS_MAX_ITEMS, isOpsErrorGroup) &&
    typeof value.errors_truncated === "boolean" &&
    isBoundedList(value.client_errors, OPS_CLIENT_ERROR_GROUPS_MAX_ITEMS, isOpsClientErrorGroup) &&
    typeof value.client_errors_truncated === "boolean" &&
    isBoundedList(value.audit_logs, OPS_AUDIT_LOGS_MAX_ITEMS, isOpsAuditLog) &&
    isCount(value.skipped_rows);
}

export function isOpsOverview(value: unknown): value is OpsOverview {
  return isOpsOverviewWith(value, isManagedAiKeyStatus);
}
