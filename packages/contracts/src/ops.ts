import type { Core6FeatureId } from "./features.js";
import { isCore6FeatureId } from "./feature-manifest.js";
import { validateReasonBody, type ReasonBodyValidation } from "./reason-text.js";
import { hasExactKeys, isRecord } from "./record.js";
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
export const OPS_FEATURE_SUSPENSION_RESPONSE_MAX_BYTES = 64 * 1024;

export const OPS_LIFECYCLE_STATUSES = ["active", "suspended", "deleted", "unrecorded"] as const;
export type OpsLifecycleStatus = (typeof OPS_LIFECYCLE_STATUSES)[number];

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

export interface OpsOrganization {
  readonly id: string;
  readonly name: string;
  readonly status: OpsLifecycleStatus;
  readonly active_member_count: number;
  readonly estimated_cost_jpy_micros: number | null;
  readonly unsettled_reservation_jpy_micros: number | null;
  readonly feature_suspensions: readonly OpsFeatureSuspension[];
}

export interface OpsOrganizationFeatureSuspensions {
  readonly organization_id: string;
  readonly feature_suspensions: readonly OpsFeatureSuspension[];
}

export function validateOpsChangeReason(value: unknown): ReasonBodyValidation {
  return validateReasonBody(value, OPS_CHANGE_REASON_MAX_LENGTH);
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

export interface OpsOrganizationAuditLog extends OpsAuditLogBase {
  readonly scope: "organization";
  readonly organization_id: string;
  readonly actor_user_id: string | null;
  readonly target_type: string | null;
  readonly target_id: string | null;
  readonly feature_id: null;
  readonly result: string | null;
}

export interface OpsOperatorAuditLog extends OpsAuditLogBase {
  readonly scope: "operator";
  readonly organization_id: null;
  readonly actor_user_id: string;
  readonly target_type: "organization_application" | typeof OPS_FEATURE_AUDIT_TARGET | null;
  readonly target_id: string | null;
  readonly feature_id: Core6FeatureId | null;
  readonly result: null;
}

export type OpsAuditLog = OpsOrganizationAuditLog | OpsOperatorAuditLog;

export interface OpsOverview {
  readonly operator_user_id: string;
  readonly as_of: string;
  readonly period: string;
  readonly organizations: readonly OpsOrganization[];
  readonly organizations_truncated: boolean;
  readonly users: readonly OpsUser[];
  readonly users_truncated: boolean;
  readonly errors: readonly OpsErrorGroup[];
  readonly errors_truncated: boolean;
  readonly audit_logs: readonly OpsAuditLog[];
  readonly skipped_rows: number;
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNullableCount(value: unknown): value is number | null {
  return value === null || isCount(value);
}

function isNullableIdentifier(value: unknown): value is string | null {
  return value === null || isApiIdentifier(value);
}

function isBoundedText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

function isBoundedList<T>(value: unknown, maxItems: number, isItem: (item: unknown) => item is T): value is readonly T[] {
  return Array.isArray(value) && value.length <= maxItems && value.every(isItem);
}

export function isOpsPeriod(value: unknown): value is string {
  return typeof value === "string" && /^[0-9]{4}-(0[1-9]|1[0-2])$/u.test(value);
}

export function isOpsFeatureSuspension(value: unknown): value is OpsFeatureSuspension {
  if (!isRecord(value) || !hasExactKeys(value, ["feature_id", "reason", "suspended_at"])) return false;
  const reason = validateOpsChangeReason({ reason: value.reason });
  return isCore6FeatureId(value.feature_id) && reason.ok && reason.value.reason === value.reason &&
    isUtcTimestamp(value.suspended_at);
}

function isFeatureSuspensionList(value: unknown): value is readonly OpsFeatureSuspension[] {
  if (!Array.isArray(value) || !value.every(isOpsFeatureSuspension)) return false;
  const suspensions: readonly OpsFeatureSuspension[] = value;
  return new Set(suspensions.map((suspension) => suspension.feature_id)).size === suspensions.length;
}

export function isOpsOrganization(value: unknown): value is OpsOrganization {
  if (!isRecord(value) || !hasExactKeys(value, [
    "id", "name", "status", "active_member_count", "estimated_cost_jpy_micros", "unsettled_reservation_jpy_micros",
    "feature_suspensions",
  ])) return false;
  return isApiIdentifier(value.id) && isBoundedText(value.name, OPS_NAME_MAX_LENGTH) &&
    isOneOf(OPS_LIFECYCLE_STATUSES, value.status) && isCount(value.active_member_count) &&
    isNullableCount(value.estimated_cost_jpy_micros) && isNullableCount(value.unsettled_reservation_jpy_micros) &&
    isFeatureSuspensionList(value.feature_suspensions);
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

export function isOpsAuditLog(value: unknown): value is OpsAuditLog {
  if (!isRecord(value) || !hasExactKeys(value, [
    "id", "scope", "organization_id", "actor_user_id", "action", "target_type", "target_id", "feature_id", "result", "created_at",
  ])) return false;
  const scopeShape = value.scope === "organization"
    ? isApiIdentifier(value.organization_id) && value.feature_id === null
    : value.scope === "operator" && value.organization_id === null && isApiIdentifier(value.actor_user_id) &&
      (value.target_type === OPS_FEATURE_AUDIT_TARGET ? isCore6FeatureId(value.feature_id)
        : (value.target_type === null || value.target_type === "organization_application") && value.feature_id === null) &&
      value.result === null;
  return scopeShape && isApiIdentifier(value.id) && isNullableIdentifier(value.actor_user_id) &&
    isApiIdentifier(value.action) && isNullableIdentifier(value.target_type) && isNullableIdentifier(value.target_id) &&
    (value.target_type === null) === (value.target_id === null) &&
    isNullableIdentifier(value.result) && isUtcTimestamp(value.created_at);
}

export function isOpsOverview(value: unknown): value is OpsOverview {
  if (!isRecord(value) || !hasExactKeys(value, [
    "operator_user_id", "as_of", "period", "organizations", "organizations_truncated",
    "users", "users_truncated", "errors", "errors_truncated", "audit_logs", "skipped_rows",
  ])) return false;
  const users: unknown = value.users;
  if (!Array.isArray(users) || users.length > OPS_USERS_MAX_ITEMS) return false;
  const typedUsers: unknown[] = users;
  if (!typedUsers.every(isOpsUser)) return false;
  const membershipCount = typedUsers.reduce((total, user) => total + user.memberships.length, 0);
  return isApiIdentifier(value.operator_user_id) && isUtcTimestamp(value.as_of) && isOpsPeriod(value.period) &&
    isBoundedList(value.organizations, OPS_ORGANIZATIONS_MAX_ITEMS, isOpsOrganization) &&
    typeof value.organizations_truncated === "boolean" &&
    membershipCount <= OPS_MEMBERSHIPS_MAX_ITEMS && typeof value.users_truncated === "boolean" &&
    isBoundedList(value.errors, OPS_ERROR_GROUPS_MAX_ITEMS, isOpsErrorGroup) &&
    typeof value.errors_truncated === "boolean" &&
    isBoundedList(value.audit_logs, OPS_AUDIT_LOGS_MAX_ITEMS, isOpsAuditLog) &&
    isCount(value.skipped_rows);
}
