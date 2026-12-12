import { isApiIdentifier, isUtcTimestamp } from "./wire.js";

export const EXPORT_SCOPES = ["own_history", "organization_management"] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];

export const EXPORT_FORMATS = ["json", "markdown"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

export const EXPORT_MAX_SECTION_ROWS = 1000;
export const EXPORT_MAX_TEXT_BYTES = 8 * 1024 * 1024;
export const EXPORT_LIMIT_LABEL = `各項目${EXPORT_MAX_SECTION_ROWS}件・本文の合計${EXPORT_MAX_TEXT_BYTES / 1024 / 1024}MB`;
export const EXPORT_MAX_LIVE_JOBS = 20;

export const EXPORT_ERROR_CODES = [
  "INVALID_REQUEST",
  "UNTRUSTED_ORIGIN",
  "VERIFIED_SESSION_REQUIRED",
  "EXPORT_FORBIDDEN",
  "EXPORT_MEMBERSHIP_CHANGED",
  "EXPORT_NOT_FOUND",
  "EXPORT_TOO_LARGE",
  "EXPORT_QUOTA_EXCEEDED",
  "IDEMPOTENCY_PAYLOAD_CONFLICT",
  "AUTHORIZATION_CHANGED",
  "EXPORT_UNAVAILABLE",
] as const;
export type ExportErrorCode = (typeof EXPORT_ERROR_CODES)[number];

export function isExportErrorCode(value: unknown): value is ExportErrorCode {
  return EXPORT_ERROR_CODES.some((code) => code === value);
}

export interface ExportJob {
  readonly id: string;
  readonly status: "completed";
  readonly expires_at: string;
}

export function isExportScope(value: unknown): value is ExportScope {
  return EXPORT_SCOPES.some((scope) => scope === value);
}

export function isExportFormat(value: unknown): value is ExportFormat {
  return EXPORT_FORMATS.some((format) => format === value);
}

export function decodeExportJob(value: unknown): ExportJob | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  if (Object.keys(value).sort().join(",") !== "expires_at,id,status") return null;
  if (!("id" in value) || !("status" in value) || !("expires_at" in value)) return null;
  const { id, status, expires_at: expiresAt } = value;
  if (!isApiIdentifier(id) || status !== "completed" || !isUtcTimestamp(expiresAt)) return null;
  return { id, status, expires_at: expiresAt };
}
