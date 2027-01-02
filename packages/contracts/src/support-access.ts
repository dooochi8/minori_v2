import { isNonNegativeInteger, isPositiveInteger } from "./integer.js";
import {
  isOpsAiKeyStatuses,
  OPS_EMAIL_MAX_LENGTH,
  OPS_MEMBERSHIP_ROLES,
  OPS_NAME_MAX_LENGTH,
  type OpsAiKeyStatuses,
  type OpsMembershipRole,
} from "./ops.js";
import { validateReasonBody } from "./reason-text.js";
import { hasExactKeys, isBoundedList, isBoundedText, isDistinctList, isRecord, isRecordOf } from "./record.js";
import { isConversationRetentionDays, type ConversationRetentionDays } from "./retention.js";
import { parseRunInputRecord, type RunInputRecord } from "./run-input.js";
import { isSupportResourceType, type SupportResourceType } from "./support-resource.js";
import { holdsUnknownId, isApiIdentifier, isUtcTimestamp, skipRowsWithUnknownIds } from "./wire.js";

export const SUPPORT_VIEW_CONSENT_VERSION = "2026-12-31";
export const SUPPORT_VIEW_EXPLANATION = {
  viewer: "コードの担当者1人だけが見られます。",
  limits: "期限が過ぎるか、許可を取り消すと、担当者は新しく開けなくなります。すでに開いている画面には、閉じるまで残ることがあります。担当者が開くたびに、minoriに記録が残ります。",
  shows: {
    ai_run: "このAI結果の入力内容と、作られた文章または画像",
    shared_artifact: "この共有の内容",
    organization_settings: "園の名前、会話の保持期間、知らせる額と止める額、APIキーの状態（キーそのものは見せません）、役割ごとの人数",
  },
} as const satisfies { readonly viewer: string; readonly limits: string; readonly shows: Readonly<Record<SupportResourceType, string>> };
export const SUPPORT_GRANT_MAX_DAYS = 7;
export const SUPPORT_GRANT_MAX_MS = SUPPORT_GRANT_MAX_DAYS * 86_400_000;
export const SUPPORT_GRANT_REASON_MAX_LENGTH = 500;
export const SUPPORT_GRANT_REASON_RETENTION_DAYS = 90;
export const SUPPORT_GRANT_REASON_RETENTION_MS = SUPPORT_GRANT_REASON_RETENTION_DAYS * 86_400_000;
export const SUPPORT_GRANT_RESOURCES_MAX_ITEMS = 20;
export const SUPPORT_GRANTS_ACTIVE_MAX_ITEMS = 20;
export const SUPPORT_GRANT_REQUEST_MAX_BYTES = 16 * 1024;
export const SUPPORT_GRANT_LIST_MAX_ITEMS = 100;
export const SUPPORT_GRANT_LIST_MAX_BYTES = 512 * 1024;
export const SUPPORT_RESOURCE_MAX_BYTES = 2 * 1024 * 1024;

export const SUPPORT_GRANT_ERROR_CODES = [
  "INVALID_REQUEST",
  "INVALID_SUPPORT_GRANT_REASON",
  "INVALID_SUPPORT_GRANT_EXPIRY",
  "VERIFIED_SESSION_REQUIRED",
  "UNTRUSTED_ORIGIN",
  "SUPPORT_GRANT_FORBIDDEN",
  "ORGANIZATION_NOT_FOUND",
  "SUPPORT_RESOURCE_NOT_FOUND",
  "SUPPORT_OPERATOR_NOT_FOUND",
  "SUPPORT_GRANT_NOT_FOUND",
  "IDEMPOTENCY_PAYLOAD_CONFLICT",
  "CONSENT_VERSION_OUTDATED",
  "AUTHORIZATION_CHANGED",
  "SUPPORT_GRANT_ENDED",
  "SUPPORT_GRANT_LIMIT_REACHED",
  "SUPPORT_GRANT_UNAVAILABLE",
] as const;
export type SupportGrantErrorCode = (typeof SUPPORT_GRANT_ERROR_CODES)[number];

export interface SupportGrantInput {
  readonly organization_id: string;
  readonly resource_type: SupportResourceType;
  readonly resource_ids: readonly string[];
  readonly operator_id: string;
  readonly reason: string;
  readonly expires_at: string;
  readonly consent_version: typeof SUPPORT_VIEW_CONSENT_VERSION;
}

export interface CreatedSupportGrant {
  readonly grant_id: string;
  readonly consent_id: string;
  readonly expires_at: string;
}

export interface SupportGrantRevocation {
  readonly revoked: boolean;
}

interface SupportGrantBase {
  readonly id: string;
  readonly organization_id: string;
  readonly resource_type: SupportResourceType;
  readonly resource_ids: readonly string[];
  readonly reason: string;
  readonly granted_at: string;
  readonly expires_at: string;
}

export interface SupportGrant extends SupportGrantBase {
  readonly granted_by_viewer: boolean;
  readonly in_effect: boolean;
}

export interface SupportGrantList {
  readonly organization_id: string;
  readonly grants: readonly SupportGrant[];
}

export interface OpsSupportGrant extends SupportGrantBase {
  readonly organization_name: string;
  readonly grantor_email: string;
}

export interface OpsSupportGrantList {
  readonly operator_id: string;
  readonly grants: readonly OpsSupportGrant[];
  readonly truncated: boolean;
  readonly skipped_rows: number;
}

interface OpsSupportResourceBase {
  readonly grant_id: string;
  readonly resource_id: string;
}

export type OpsSupportRunResult = Readonly<{ kind: "text"; content: string }> | Readonly<{ kind: "image" }>;

export interface OpsSupportRun extends OpsSupportResourceBase {
  readonly resource_type: "ai_run";
  readonly feature_id: string;
  readonly created_at: string;
  readonly input: RunInputRecord | null;
  readonly result: OpsSupportRunResult;
}

export interface OpsSupportShare extends OpsSupportResourceBase {
  readonly resource_type: "shared_artifact";
  readonly feature_id: string;
  readonly created_at: string;
  readonly content: string;
}

export interface OpsSupportSettings extends OpsSupportResourceBase {
  readonly resource_type: "organization_settings";
  readonly organization_name: string;
  readonly retention_days: ConversationRetentionDays;
  readonly pending_retention: Readonly<{ days: ConversationRetentionDays; effective_at: string }> | null;
  readonly warning_jpy: number;
  readonly stop_jpy: number;
  readonly ai_keys: OpsAiKeyStatuses;
  readonly active_members: Readonly<Record<OpsMembershipRole, number>>;
}

export type OpsSupportResource = OpsSupportRun | OpsSupportShare | OpsSupportSettings;

export type SupportGrantInputValidation =
  | Readonly<{ ok: true; value: SupportGrantInput }>
  | Readonly<{ ok: false; reason: "invalid" | "invalid_operator" | "invalid_reason" | "invalid_expiry" | "stale_version" }>;

const INPUT_KEYS = ["organization_id", "resource_type", "resource_ids", "operator_id", "reason", "expires_at", "consent_version"] as const;

function isResourceIdList(value: unknown): value is readonly string[] {
  return isDistinctList(value, isApiIdentifier) && value.length >= 1 && value.length <= SUPPORT_GRANT_RESOURCES_MAX_ITEMS;
}

function normalizedReason(value: unknown): string | null {
  const validation = validateReasonBody({ reason: value }, SUPPORT_GRANT_REASON_MAX_LENGTH);
  return validation.ok ? validation.value.reason : null;
}

export function validateSupportGrantInput(value: unknown, nowEpochMs: number): SupportGrantInputValidation {
  if (!isRecord(value) || !hasExactKeys(value, INPUT_KEYS)) return { ok: false, reason: "invalid" };
  const {
    organization_id: organizationId, resource_type: resourceType, resource_ids: resourceIds,
    operator_id: operatorId, expires_at: expiresAt, consent_version: consentVersion,
  } = value;
  if (!isApiIdentifier(organizationId) || !isSupportResourceType(resourceType) || !isResourceIdList(resourceIds) ||
    typeof consentVersion !== "string") return { ok: false, reason: "invalid" };
  if (!isApiIdentifier(operatorId)) return { ok: false, reason: "invalid_operator" };
  const reason = normalizedReason(value.reason);
  if (reason === null) return { ok: false, reason: "invalid_reason" };
  if (!isUtcTimestamp(expiresAt)) return { ok: false, reason: "invalid_expiry" };
  const remainingMs = Date.parse(expiresAt) - nowEpochMs;
  if (remainingMs <= 0 || remainingMs > SUPPORT_GRANT_MAX_MS) return { ok: false, reason: "invalid_expiry" };
  if (consentVersion !== SUPPORT_VIEW_CONSENT_VERSION) return { ok: false, reason: "stale_version" };
  return {
    ok: true,
    value: {
      organization_id: organizationId, resource_type: resourceType, resource_ids: resourceIds, operator_id: operatorId,
      reason, expires_at: expiresAt, consent_version: SUPPORT_VIEW_CONSENT_VERSION,
    },
  };
}

export function isCreatedSupportGrant(value: unknown): value is CreatedSupportGrant {
  return isRecord(value) && hasExactKeys(value, ["grant_id", "consent_id", "expires_at"]) &&
    isApiIdentifier(value.grant_id) && isApiIdentifier(value.consent_id) && isUtcTimestamp(value.expires_at);
}

export function isSupportGrantRevocation(value: unknown): value is SupportGrantRevocation {
  return isRecord(value) && hasExactKeys(value, ["revoked"]) && typeof value.revoked === "boolean";
}

const GRANT_KEYS = ["id", "organization_id", "resource_type", "resource_ids", "reason", "granted_at", "expires_at"] as const;

function hasGrantFields(value: Readonly<Record<string, unknown>>): boolean {
  return isApiIdentifier(value.id) && isApiIdentifier(value.organization_id) && isSupportResourceType(value.resource_type) &&
    isResourceIdList(value.resource_ids) && normalizedReason(value.reason) === value.reason &&
    isUtcTimestamp(value.granted_at) && isUtcTimestamp(value.expires_at) && value.granted_at < value.expires_at;
}

export function isSupportGrant(value: unknown): value is SupportGrant {
  return isRecord(value) && hasExactKeys(value, [...GRANT_KEYS, "granted_by_viewer", "in_effect"]) &&
    typeof value.granted_by_viewer === "boolean" && typeof value.in_effect === "boolean" && hasGrantFields(value);
}

export function isSupportGrantList(value: unknown): value is SupportGrantList {
  return isRecord(value) && hasExactKeys(value, ["organization_id", "grants"]) && isApiIdentifier(value.organization_id) &&
    isBoundedList(value.grants, SUPPORT_GRANT_LIST_MAX_ITEMS, isSupportGrant) && value.grants.every((grant) => grant.organization_id === value.organization_id);
}

export function isOpsSupportGrant(value: unknown): value is OpsSupportGrant {
  return isRecord(value) && hasExactKeys(value, [...GRANT_KEYS, "organization_name", "grantor_email"]) &&
    isBoundedText(value.organization_name, OPS_NAME_MAX_LENGTH) && isBoundedText(value.grantor_email, OPS_EMAIL_MAX_LENGTH) &&
    hasGrantFields(value);
}

export function isOpsSupportGrantList(value: unknown): value is OpsSupportGrantList {
  return isRecord(value) && hasExactKeys(value, ["operator_id", "grants", "truncated", "skipped_rows"]) && isApiIdentifier(value.operator_id) &&
    isBoundedList(value.grants, SUPPORT_GRANT_LIST_MAX_ITEMS, isOpsSupportGrant) && typeof value.truncated === "boolean" &&
    isNonNegativeInteger(value.skipped_rows);
}

export interface ShownOpsSupportGrantList extends OpsSupportGrantList {
  readonly skipped_grants: number;
}

export function decodeOpsSupportGrantList(value: unknown): ShownOpsSupportGrantList | null {
  if (!isRecord(value) || !Array.isArray(value.grants)) return null;
  const { rows, skipped } = skipRowsWithUnknownIds(value.grants, (row) => holdsUnknownId(row, { resource_type: isSupportResourceType }));
  const list = { ...value, grants: rows };
  return isOpsSupportGrantList(list) ? { ...list, skipped_grants: skipped } : null;
}

function isRunResult(value: unknown): value is OpsSupportRunResult {
  if (!isRecord(value)) return false;
  return value.kind === "text"
    ? hasExactKeys(value, ["kind", "content"]) && typeof value.content === "string"
    : value.kind === "image" && hasExactKeys(value, ["kind"]);
}

export function isPendingRetention(value: unknown): value is OpsSupportSettings["pending_retention"] {
  return value === null || (isRecord(value) && hasExactKeys(value, ["days", "effective_at"]) &&
    isConversationRetentionDays(value.days) && isUtcTimestamp(value.effective_at));
}

const RESOURCE_KEYS = ["grant_id", "resource_id", "resource_type"] as const;

export function isOpsSupportResource(value: unknown): value is OpsSupportResource {
  if (!isRecord(value) || !isApiIdentifier(value.grant_id) || !isApiIdentifier(value.resource_id)) return false;
  switch (value.resource_type) {
    case "ai_run":
      return hasExactKeys(value, [...RESOURCE_KEYS, "feature_id", "created_at", "input", "result"]) &&
        isApiIdentifier(value.feature_id) && isUtcTimestamp(value.created_at) &&
        (value.input === null || parseRunInputRecord(value.input) !== null) && isRunResult(value.result);
    case "shared_artifact":
      return hasExactKeys(value, [...RESOURCE_KEYS, "feature_id", "created_at", "content"]) &&
        isApiIdentifier(value.feature_id) && isUtcTimestamp(value.created_at) && typeof value.content === "string";
    case "organization_settings":
      return hasExactKeys(value, [
        ...RESOURCE_KEYS, "organization_name", "retention_days", "pending_retention", "warning_jpy", "stop_jpy", "ai_keys", "active_members",
      ]) && isBoundedText(value.organization_name, OPS_NAME_MAX_LENGTH) && isConversationRetentionDays(value.retention_days) &&
        isPendingRetention(value.pending_retention) && isPositiveInteger(value.warning_jpy) && isPositiveInteger(value.stop_jpy) &&
        isOpsAiKeyStatuses(value.ai_keys) && isRecordOf(value.active_members, OPS_MEMBERSHIP_ROLES, isNonNegativeInteger);
    default:
      return false;
  }
}
