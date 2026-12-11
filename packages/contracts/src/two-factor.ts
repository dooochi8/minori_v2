export const TWO_FACTOR_LIMITS = {
  codeDigits: 6,
  recoveryCodeCount: 10,
  recoveryCodeLength: 10,
  lockoutFailures: 10,
  lockoutSeconds: 15 * 60,
  challengeSeconds: 10 * 60,
} as const;

const RECOVERY_CODE_HALF = TWO_FACTOR_LIMITS.recoveryCodeLength / 2;

export const TWO_FACTOR_INPUT_LENGTHS = {
  totpCode: TWO_FACTOR_LIMITS.codeDigits + 1,
  recoveryCode: TWO_FACTOR_LIMITS.recoveryCodeLength + 1,
} as const;

const TOTP_CODE_PATTERN = new RegExp(`^\\d{${TWO_FACTOR_LIMITS.codeDigits}}$`, "u");
const RECOVERY_CODE_PATTERN = new RegExp(`^[A-Za-z0-9]{${RECOVERY_CODE_HALF}}-[A-Za-z0-9]{${RECOVERY_CODE_HALF}}$`, "u");
const COMPACT_RECOVERY_CODE_PATTERN = new RegExp(`^[A-Za-z0-9]{${TWO_FACTOR_LIMITS.recoveryCodeLength}}$`, "u");

export const TWO_FACTOR_ERROR_CODES = [
  "AUTHENTICATED_SESSION_REQUIRED",
  "UNTRUSTED_ORIGIN",
  "INVALID_REQUEST",
  "REAUTHENTICATION_FAILED",
  "INVALID_TWO_FACTOR_CODE",
  "TWO_FACTOR_ALREADY_ENABLED",
  "TWO_FACTOR_NOT_ENABLED",
  "TWO_FACTOR_SETUP_REQUIRED",
  "TWO_FACTOR_CODE_REJECTED",
  "TWO_FACTOR_RECOVERY_CODE_REJECTED",
  "TWO_FACTOR_CODE_REUSED",
  "TWO_FACTOR_CHALLENGE_EXPIRED",
  "TWO_FACTOR_LOCKED",
  "ALREADY_SIGNED_IN",
  "ACCOUNT_UNAVAILABLE",
  "TWO_FACTOR_UNAVAILABLE",
] as const;

export type TwoFactorErrorCode = (typeof TWO_FACTOR_ERROR_CODES)[number];

export function isTwoFactorErrorCode(value: unknown): value is TwoFactorErrorCode {
  return TWO_FACTOR_ERROR_CODES.some((code) => code === value);
}

export interface TwoFactorRequiredResponse {
  status: "two_factor_required";
}

export interface TwoFactorStatusResponse {
  enabled: boolean;
}

export interface TwoFactorEnrollmentResponse {
  status: "confirmation_required";
  totpUri: string;
  recoveryCodes: string[];
}

export interface TwoFactorDisabledResponse {
  status: "disabled";
}

export interface TwoFactorCodeInput {
  code: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stringField(input: unknown, field: string): string | null {
  if (!isRecord(input)) return null;
  const value = input[field];
  return typeof value === "string" ? value : null;
}

export function validateTotpCodeInput(input: unknown): TwoFactorCodeInput | null {
  const code = stringField(input, "code")?.replace(/\s/gu, "");
  return code !== undefined && TOTP_CODE_PATTERN.test(code) ? { code } : null;
}

export function validateRecoveryCodeInput(input: unknown): TwoFactorCodeInput | null {
  const compact = stringField(input, "code")?.replace(/\s/gu, "");
  if (compact === undefined) return null;
  const code = COMPACT_RECOVERY_CODE_PATTERN.test(compact)
    ? `${compact.slice(0, RECOVERY_CODE_HALF)}-${compact.slice(RECOVERY_CODE_HALF)}`
    : compact;
  return RECOVERY_CODE_PATTERN.test(code) ? { code } : null;
}

export function isTwoFactorRequiredResponse(value: unknown): value is TwoFactorRequiredResponse {
  return isRecord(value) && value.status === "two_factor_required";
}

export function isTwoFactorStatusResponse(value: unknown): value is TwoFactorStatusResponse {
  return isRecord(value) && typeof value.enabled === "boolean";
}

export function isTwoFactorEnrollmentResponse(value: unknown): value is TwoFactorEnrollmentResponse {
  return isRecord(value) &&
    value.status === "confirmation_required" &&
    typeof value.totpUri === "string" &&
    value.totpUri.startsWith("otpauth://totp/") &&
    Array.isArray(value.recoveryCodes) &&
    value.recoveryCodes.length === TWO_FACTOR_LIMITS.recoveryCodeCount &&
    value.recoveryCodes.every((code) => typeof code === "string" && RECOVERY_CODE_PATTERN.test(code));
}

export function isTwoFactorDisabledResponse(value: unknown): value is TwoFactorDisabledResponse {
  return isRecord(value) && value.status === "disabled";
}
