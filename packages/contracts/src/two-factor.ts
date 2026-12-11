export const TWO_FACTOR_LIMITS = {
  codeDigits: 6,
  recoveryCodeCount: 10,
  recoveryCodeLength: 10,
  betterAuthChallengeAttempts: 5,
  lockoutFailures: 10,
  lockoutSeconds: 15 * 60,
  challengeSeconds: 10 * 60,
} as const;

const TOTP_CODE_PATTERN = /^\d{6}$/u;
const RECOVERY_CODE_HALF = TWO_FACTOR_LIMITS.recoveryCodeLength / 2;
const RECOVERY_CODE_PATTERN = new RegExp(`^[A-Za-z0-9]{${RECOVERY_CODE_HALF}}-[A-Za-z0-9]{${RECOVERY_CODE_HALF}}$`, "u");
const COMPACT_RECOVERY_CODE_PATTERN = new RegExp(`^[A-Za-z0-9]{${TWO_FACTOR_LIMITS.recoveryCodeLength}}$`, "u");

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

export function validateTotpCodeInput(input: unknown): TwoFactorCodeInput | null {
  if (typeof input !== "object" || input === null) return null;
  const code = (input as { code?: unknown }).code;
  if (typeof code !== "string") return null;
  const normalized = code.replace(/\s/gu, "");
  return TOTP_CODE_PATTERN.test(normalized) ? { code: normalized } : null;
}

export function validateRecoveryCodeInput(input: unknown): TwoFactorCodeInput | null {
  if (typeof input !== "object" || input === null) return null;
  const code = (input as { code?: unknown }).code;
  if (typeof code !== "string") return null;
  const trimmed = code.replace(/\s/gu, "");
  const normalized = COMPACT_RECOVERY_CODE_PATTERN.test(trimmed)
    ? `${trimmed.slice(0, RECOVERY_CODE_HALF)}-${trimmed.slice(RECOVERY_CODE_HALF)}`
    : trimmed;
  return RECOVERY_CODE_PATTERN.test(normalized) ? { code: normalized } : null;
}

export function isTwoFactorRequiredResponse(value: unknown): value is TwoFactorRequiredResponse {
  return typeof value === "object" && value !== null &&
    (value as Partial<TwoFactorRequiredResponse>).status === "two_factor_required";
}

export function isTwoFactorStatusResponse(value: unknown): value is TwoFactorStatusResponse {
  return typeof value === "object" && value !== null &&
    typeof (value as Partial<TwoFactorStatusResponse>).enabled === "boolean";
}

export function isTwoFactorEnrollmentResponse(value: unknown): value is TwoFactorEnrollmentResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<TwoFactorEnrollmentResponse>;
  return candidate.status === "confirmation_required" &&
    typeof candidate.totpUri === "string" &&
    candidate.totpUri.startsWith("otpauth://totp/") &&
    Array.isArray(candidate.recoveryCodes) &&
    candidate.recoveryCodes.length > 0 &&
    candidate.recoveryCodes.every((code) => typeof code === "string" && RECOVERY_CODE_PATTERN.test(code));
}

export function isTwoFactorDisabledResponse(value: unknown): value is TwoFactorDisabledResponse {
  return typeof value === "object" && value !== null &&
    (value as Partial<TwoFactorDisabledResponse>).status === "disabled";
}
