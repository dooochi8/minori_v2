export const CONVERSATION_RETENTION_DAYS = [30, 90, 180, 365, 730] as const;

export type ConversationRetentionDays = (typeof CONVERSATION_RETENTION_DAYS)[number];

export const DEFAULT_CONVERSATION_RETENTION_DAYS: ConversationRetentionDays = 365;

export const RETENTION_CHANGE_NOTICE_DAYS = 7;

export const RETENTION_DATA_TYPES = ["conversation", "generated_image", "attachment", "audio", "transcript"] as const;

export type RetentionDataType = (typeof RETENTION_DATA_TYPES)[number];

export interface PendingRetentionChange {
  readonly days: ConversationRetentionDays;
  readonly effective_at: string;
  readonly requested_at: string;
}

export interface RetentionPolicy {
  readonly organization_id: string;
  readonly data_type: "conversation";
  readonly days: ConversationRetentionDays;
  readonly options: readonly ConversationRetentionDays[];
  readonly pending: PendingRetentionChange | null;
  readonly can_change: boolean;
}

export interface RetentionPreview {
  readonly affected_count: number;
  readonly immediate_count: number;
  readonly effective_at: string;
}

export interface RetentionChange {
  readonly effective_at: string;
  readonly affected_count: number;
}

export interface RetentionCancellation {
  readonly cancelled: boolean;
}

const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function isUtcTimestamp(value: unknown): value is string {
  return typeof value === "string" && UTC_TIMESTAMP.test(value) && new Date(value).toISOString() === value;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isConversationRetentionDays(value: unknown): value is ConversationRetentionDays {
  return CONVERSATION_RETENTION_DAYS.some((days) => days === value);
}

export function isRetentionDataType(value: unknown): value is RetentionDataType {
  return RETENTION_DATA_TYPES.some((type) => type === value);
}

function decodePending(value: unknown): PendingRetentionChange | null | undefined {
  if (value === null) return null;
  if (!isRecord(value) || !hasExactKeys(value, ["days", "effective_at", "requested_at"])) return undefined;
  const { days, effective_at: effectiveAt, requested_at: requestedAt } = value;
  if (!isConversationRetentionDays(days) || !isUtcTimestamp(effectiveAt) || !isUtcTimestamp(requestedAt) || effectiveAt <= requestedAt) return undefined;
  return { days, effective_at: effectiveAt, requested_at: requestedAt };
}

export function decodeRetentionPolicy(value: unknown): RetentionPolicy | null {
  if (!isRecord(value) || !hasExactKeys(value, ["organization_id", "data_type", "days", "options", "pending", "can_change"])) return null;
  const { organization_id: organizationId, data_type: dataType, days, options, can_change: canChange } = value;
  const pending = decodePending(value.pending);
  if (
    typeof organizationId !== "string" || organizationId.length === 0 ||
    dataType !== "conversation" || !isConversationRetentionDays(days) ||
    !Array.isArray(options) || options.length !== CONVERSATION_RETENTION_DAYS.length ||
    !options.every((option, index) => option === CONVERSATION_RETENTION_DAYS[index]) ||
    pending === undefined || pending?.days === days || typeof canChange !== "boolean"
  ) return null;
  return { organization_id: organizationId, data_type: "conversation", days, options: CONVERSATION_RETENTION_DAYS, pending, can_change: canChange };
}

export function decodeRetentionPreview(value: unknown): RetentionPreview | null {
  if (!isRecord(value) || !hasExactKeys(value, ["affected_count", "immediate_count", "effective_at"])) return null;
  const { affected_count: affected, immediate_count: immediate, effective_at: effectiveAt } = value;
  if (!isCount(affected) || !isCount(immediate) || immediate > affected || !isUtcTimestamp(effectiveAt)) return null;
  return { affected_count: affected, immediate_count: immediate, effective_at: effectiveAt };
}

export function decodeRetentionChange(value: unknown): RetentionChange | null {
  if (!isRecord(value) || !hasExactKeys(value, ["effective_at", "affected_count"])) return null;
  const { effective_at: effectiveAt, affected_count: affected } = value;
  if (!isUtcTimestamp(effectiveAt) || !isCount(affected)) return null;
  return { effective_at: effectiveAt, affected_count: affected };
}

export function decodeRetentionCancellation(value: unknown): RetentionCancellation | null {
  if (!isRecord(value) || !hasExactKeys(value, ["cancelled"]) || typeof value.cancelled !== "boolean") return null;
  return { cancelled: value.cancelled };
}

export const RETENTION_ERROR_CODES = [
  "INVALID_REQUEST",
  "RETENTION_DATA_TYPE_UNSUPPORTED",
  "RETENTION_DAYS_NOT_ALLOWED",
  "UNTRUSTED_ORIGIN",
  "VERIFIED_SESSION_REQUIRED",
  "RETENTION_OWNER_REQUIRED",
  "ORGANIZATION_NOT_FOUND",
  "RETENTION_CHANGE_PENDING",
  "RETENTION_CHANGE_APPLYING",
  "RETENTION_UNCHANGED",
  "RETENTION_CHANGED",
  "IDEMPOTENCY_PAYLOAD_CONFLICT",
  "IDEMPOTENCY_RESULT_EXPIRED",
  "RETENTION_UNAVAILABLE",
] as const;

export type RetentionErrorCode = (typeof RETENTION_ERROR_CODES)[number];

export function isRetentionErrorCode(value: unknown): value is RetentionErrorCode {
  return RETENTION_ERROR_CODES.some((code) => code === value);
}

export interface RetentionChangeRequest {
  readonly data_type: "conversation";
  readonly days: ConversationRetentionDays;
}

export type RetentionChangeRequestDecoding =
  | Readonly<{ ok: true; request: RetentionChangeRequest }>
  | Readonly<{ ok: false; code: "INVALID_REQUEST" | "RETENTION_DATA_TYPE_UNSUPPORTED" | "RETENTION_DAYS_NOT_ALLOWED" }>;

export function decodeRetentionChangeRequest(value: unknown): RetentionChangeRequestDecoding {
  if (!isRecord(value) || !hasExactKeys(value, ["data_type", "days"])) return { ok: false, code: "INVALID_REQUEST" };
  const { data_type: dataType, days } = value;
  if (!isRetentionDataType(dataType)) return { ok: false, code: "INVALID_REQUEST" };
  if (dataType !== "conversation") return { ok: false, code: "RETENTION_DATA_TYPE_UNSUPPORTED" };
  if (!isConversationRetentionDays(days)) return { ok: false, code: "RETENTION_DAYS_NOT_ALLOWED" };
  return { ok: true, request: { data_type: "conversation", days } };
}
