import { isApiIdentifier, isUtcTimestamp } from "./wire.js";

export const ORGANIZATION_APPLICATIONS_PATH = "/api/v1/organization-applications";
export const OPS_ORGANIZATION_APPLICATIONS_PATH = "/api/v1/ops/organization-applications";

export const ORGANIZATION_APPLICATION_NAME_MAX_LENGTH = 256;
export const ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH = 40;
export const ORGANIZATION_APPLICATION_EMAIL_MAX_LENGTH = 254;
export const ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH = 500;
export const ORGANIZATION_APPLICATIONS_MINE_MAX_ITEMS = 20;
export const OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS = 100;
export const ORGANIZATION_APPLICATIONS_RESPONSE_MAX_BYTES = 512 * 1024;

export const JAPANESE_PREFECTURES = [
  "北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県",
  "茨城県", "栃木県", "群馬県", "埼玉県", "千葉県", "東京都", "神奈川県",
  "新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県",
  "岐阜県", "静岡県", "愛知県", "三重県",
  "滋賀県", "京都府", "大阪府", "兵庫県", "奈良県", "和歌山県",
  "鳥取県", "島根県", "岡山県", "広島県", "山口県",
  "徳島県", "香川県", "愛媛県", "高知県",
  "福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県",
] as const;
export type JapanesePrefecture = (typeof JAPANESE_PREFECTURES)[number];

export const ORGANIZATION_APPLICATION_STATUSES = ["pending", "approved", "rejected"] as const;
export type OrganizationApplicationStatus = (typeof ORGANIZATION_APPLICATION_STATUSES)[number];

export interface OrganizationApplicationInput {
  readonly organization_name: string;
  readonly prefecture: JapanesePrefecture;
  readonly applicant_role: string;
  readonly contact_email: string;
}

interface OrganizationApplicationBase extends OrganizationApplicationInput {
  readonly id: string;
  readonly created_at: string;
}

export interface PendingOrganizationApplication extends OrganizationApplicationBase {
  readonly status: "pending";
  readonly decided_at: null;
  readonly organization_id: null;
  readonly rejection_reason: null;
}

export interface ApprovedOrganizationApplication extends OrganizationApplicationBase {
  readonly status: "approved";
  readonly decided_at: string;
  readonly organization_id: string;
  readonly rejection_reason: null;
}

export interface RejectedOrganizationApplication extends OrganizationApplicationBase {
  readonly status: "rejected";
  readonly decided_at: string;
  readonly organization_id: null;
  readonly rejection_reason: string;
}

export type OrganizationApplication =
  | PendingOrganizationApplication
  | ApprovedOrganizationApplication
  | RejectedOrganizationApplication;

export interface MyOrganizationApplications {
  readonly accepting: boolean;
  readonly applications: readonly OrganizationApplication[];
}

export type OpsOrganizationApplication = OrganizationApplication & { readonly applicant_user_id: string };

export interface OpsOrganizationApplications {
  readonly applications: readonly OpsOrganizationApplication[];
  readonly truncated: boolean;
}

export interface OrganizationApplicationRejectionInput {
  readonly reason: string;
}

export type OrganizationApplicationInputError =
  | "invalid_shape"
  | "invalid_organization_name"
  | "invalid_prefecture"
  | "invalid_applicant_role"
  | "invalid_contact_email";

export type OrganizationApplicationValidation =
  | { readonly ok: true; readonly value: OrganizationApplicationInput }
  | { readonly ok: false; readonly reason: OrganizationApplicationInputError };

export type RejectionReasonValidation =
  | { readonly ok: true; readonly value: OrganizationApplicationRejectionInput }
  | { readonly ok: false };

type UnknownRecord = Readonly<Record<string, unknown>>;

const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
const EMAIL_SHAPE = /^[^@\s.]+(?:\.[^@\s.]+)*@[^@\s.]+(?:\.[^@\s.]+)+$/u;
const PREFECTURES: ReadonlySet<string> = new Set(JAPANESE_PREFECTURES);
const INPUT_KEYS = ["organization_name", "prefecture", "applicant_role", "contact_email"] as const;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: UnknownRecord, keys: readonly string[]): boolean {
  return Object.keys(value).sort().join(",") === [...keys].sort().join(",");
}

export function isJapanesePrefecture(value: unknown): value is JapanesePrefecture {
  return typeof value === "string" && PREFECTURES.has(value);
}

function codePointLength(value: string): number {
  return [...value].length;
}

function normalizedSingleLine(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.normalize("NFC");
  const length = codePointLength(text);
  if (length === 0 || length > maxLength || text.trim() !== text || INVISIBLE_OR_CONTROL.test(text)) return null;
  return text;
}

function normalizedEmail(value: unknown): string | null {
  if (typeof value !== "string" || INVISIBLE_OR_CONTROL.test(value) || !EMAIL_SHAPE.test(value)) return null;
  const email = value.toLowerCase();
  return codePointLength(email) > ORGANIZATION_APPLICATION_EMAIL_MAX_LENGTH ? null : email;
}

export function validateOrganizationApplicationInput(value: unknown): OrganizationApplicationValidation {
  if (!isRecord(value) || !hasExactKeys(value, INPUT_KEYS)) return { ok: false, reason: "invalid_shape" };
  const organizationName = normalizedSingleLine(value.organization_name, ORGANIZATION_APPLICATION_NAME_MAX_LENGTH);
  if (organizationName === null) return { ok: false, reason: "invalid_organization_name" };
  if (!isJapanesePrefecture(value.prefecture)) return { ok: false, reason: "invalid_prefecture" };
  const applicantRole = normalizedSingleLine(value.applicant_role, ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH);
  if (applicantRole === null) return { ok: false, reason: "invalid_applicant_role" };
  const contactEmail = normalizedEmail(value.contact_email);
  if (contactEmail === null) return { ok: false, reason: "invalid_contact_email" };
  return {
    ok: true,
    value: {
      organization_name: organizationName,
      prefecture: value.prefecture,
      applicant_role: applicantRole,
      contact_email: contactEmail,
    },
  };
}

export function validateRejectionReason(value: unknown): RejectionReasonValidation {
  if (!isRecord(value) || !hasExactKeys(value, ["reason"]) || typeof value.reason !== "string") return { ok: false };
  const reason = value.reason.normalize("NFC").trim();
  const withoutLineBreaks = reason.replace(/\r?\n/gu, "");
  const length = codePointLength(reason);
  if (length === 0 || length > ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH ||
    INVISIBLE_OR_CONTROL.test(withoutLineBreaks)) return { ok: false };
  return { ok: true, value: { reason } };
}

function isBoundedLine(value: unknown, maxLength: number): value is string {
  return normalizedSingleLine(value, maxLength) === value;
}

function hasDecision(value: UnknownRecord): boolean {
  if (value.status === "pending") {
    return value.decided_at === null && value.organization_id === null && value.rejection_reason === null;
  }
  if (value.status === "approved") {
    return isUtcTimestamp(value.decided_at) && isApiIdentifier(value.organization_id) && value.rejection_reason === null;
  }
  return value.status === "rejected" && isUtcTimestamp(value.decided_at) && value.organization_id === null &&
    validateRejectionReason({ reason: value.rejection_reason }).ok;
}

const APPLICATION_KEYS = [
  "id", "status", "created_at", "decided_at", "organization_id", "rejection_reason", ...INPUT_KEYS,
] as const;

function hasApplicationFields(value: UnknownRecord): boolean {
  return isApiIdentifier(value.id) && isUtcTimestamp(value.created_at) &&
    isBoundedLine(value.organization_name, ORGANIZATION_APPLICATION_NAME_MAX_LENGTH) &&
    isJapanesePrefecture(value.prefecture) &&
    isBoundedLine(value.applicant_role, ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH) &&
    normalizedEmail(value.contact_email) === value.contact_email &&
    hasDecision(value);
}

export function isOrganizationApplication(value: unknown): value is OrganizationApplication {
  return isRecord(value) && hasExactKeys(value, APPLICATION_KEYS) && hasApplicationFields(value);
}

export function isOpsOrganizationApplication(value: unknown): value is OpsOrganizationApplication {
  return isRecord(value) && hasExactKeys(value, [...APPLICATION_KEYS, "applicant_user_id"]) &&
    isApiIdentifier(value.applicant_user_id) && hasApplicationFields(value);
}

export function isMyOrganizationApplications(value: unknown): value is MyOrganizationApplications {
  return isRecord(value) && hasExactKeys(value, ["accepting", "applications"]) && typeof value.accepting === "boolean" &&
    Array.isArray(value.applications) && value.applications.length <= ORGANIZATION_APPLICATIONS_MINE_MAX_ITEMS &&
    value.applications.every(isOrganizationApplication);
}

export function isOpsOrganizationApplications(value: unknown): value is OpsOrganizationApplications {
  return isRecord(value) && hasExactKeys(value, ["applications", "truncated"]) && typeof value.truncated === "boolean" &&
    Array.isArray(value.applications) && value.applications.length <= OPS_ORGANIZATION_APPLICATIONS_MAX_ITEMS &&
    value.applications.every(isOpsOrganizationApplication);
}

export const ORGANIZATION_APPLICATION_INPUT_MESSAGES: Readonly<Record<OrganizationApplicationInputError, string>> = {
  invalid_shape: "入力内容を確認してください。",
  invalid_organization_name: `園名を${ORGANIZATION_APPLICATION_NAME_MAX_LENGTH}文字以内で入力してください。`,
  invalid_prefecture: "都道府県を選んでください。",
  invalid_applicant_role: `申請者の役職を${ORGANIZATION_APPLICATION_ROLE_MAX_LENGTH}文字以内で入力してください。`,
  invalid_contact_email: "連絡先のメールアドレスを確認してください。",
};

export const REJECTION_REASON_MESSAGE = `却下の理由を${ORGANIZATION_APPLICATION_REJECTION_REASON_MAX_LENGTH}文字以内で入力してください。`;
