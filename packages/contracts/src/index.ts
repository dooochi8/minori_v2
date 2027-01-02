export * from "./features.js";
export * from "./feature-manifest.js";
export * from "./image-generation.js";
export { crc32, encodeWhitePngBase64 } from "./png-output.js";
export * from "./mail-reply.js";
export * from "./seisaku.js";
export * from "./nurie.js";
export * from "./illust.js";
export * from "./youroku.js";
export * from "./geki.js";
export * from "./hiyari.js";
export * from "./asobi.js";
export * from "./hattatsu.js";
export * from "./ehon.js";
export * from "./kotoba.js";
export * from "./otayori.js";
export * from "./denwa.js";
export * from "./usage.js";
export * from "./consent.js";
export * from "./ai-result-notice.js";
export * from "./feedback.js";
export * from "./account-deletion.js";
export * from "./maintenance.js";
export * from "./retention.js";
export * from "./ai-keys.js";
export * from "./cost-lines.js";
export * from "./form-run-replay.js";
export * from "./export.js";
export * from "./jst-date.js";
export * from "./ops.js";
export { decodeOpsOrganizationFeatureSuspensions, decodeOpsOrganizationQuotaGrants, decodeOpsOverview } from "./ops-reading.js";
export * from "./support-resource.js";
export * from "./support-access.js";
export * from "./client-errors.js";
export * from "./wire.js";
export * from "./web-search.js";
export * from "./two-factor.js";
export * from "./labels.js";
export * from "./home-preferences.js";
export * from "./run-history.js";
export * from "./native-bridge.js";
export * from "./health.js";
export * from "./ios-app-release.js";
export { isNonNegativeInteger, isPositiveInteger } from "./integer.js";
export { isOneOf, isRecord } from "./record.js";

import { CURRENT_CONSENT_VERSIONS, isCurrentConsentVersions, type ConsentVersions } from "./consent.js";
import { APP_UPDATE_REQUIRED_CODE, APP_UPDATE_REQUIRED_STATUS } from "./ios-app-release.js";

export const MAX_PNG_BYTES = 5 * 1024 * 1024;
export const MAX_PNG_DECODED_BYTES = MAX_PNG_BYTES * 8;

export const REGISTRATION_LIMITS = {
  nameMaxLength: 80,
  emailMaxLength: 254,
  passwordMinLength: 12,
  passwordMaxLength: 128,
} as const;

export interface RegistrationCredentials {
  name: string;
  email: string;
  password: string;
}

export interface RegistrationInput extends RegistrationCredentials {
  consents: ConsentVersions;
}

export type RegistrationField = keyof RegistrationInput;

export type RegistrationValidationResult =
  | { ok: true; value: RegistrationInput }
  | {
      ok: false;
      field: RegistrationField | "request";
      message: string;
    };

export interface RegistrationAcceptedResponse {
  status: "verification_required";
  emailDelivery: "unavailable" | "test-only" | "email";
  resendAvailable: boolean;
  message: string;
}

export interface PublicApiError {
  code: string;
  message: string;
  request_id?: string;
}

export interface SignInInput {
  email: string;
  password: string;
}

export interface AuthenticatedSessionResponse {
  status: "authenticated";
  user: {
    /** Stable database user identifier. Never a token or session secret. */
    id: string;
    name: string;
    email: string;
  };
}

export interface SignedOutResponse {
  status: "signed_out";
}

export interface VerificationEmailRequest {
  email: string;
  returnTo?: string;
}

export interface VerificationEmailInput {
  token: string;
  returnTo?: string;
}

export interface EmailVerificationResponse {
  status: "verified";
  continueTo: string;
}

export interface VerificationEmailAcceptedResponse {
  status: "accepted";
}

const SIMPLE_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const VERIFICATION_TOKEN_PATTERN = /^[a-f0-9]{64}$/u;

function optionalReturnTo(input: unknown): string | undefined | null {
  if (input === undefined) return undefined;
  if (typeof input !== "string" || input.length > 2_048) return null;
  return input;
}

export function validateRegistrationInput(
  input: unknown,
): RegistrationValidationResult {
  if (typeof input !== "object" || input === null) {
    return { ok: false, field: "request", message: "入力内容を確認してください。" };
  }

  const candidate = input as Partial<Record<RegistrationField, unknown>>;
  const name = typeof candidate.name === "string" ? candidate.name.trim() : "";
  const email =
    typeof candidate.email === "string"
      ? candidate.email.trim().toLowerCase()
      : "";
  const password =
    typeof candidate.password === "string" ? candidate.password : "";

  if (name.length === 0 || name.length > REGISTRATION_LIMITS.nameMaxLength) {
    return {
      ok: false,
      field: "name",
      message: `お名前は1〜${REGISTRATION_LIMITS.nameMaxLength}文字で入力してください。`,
    };
  }
  if (
    email.length === 0 ||
    email.length > REGISTRATION_LIMITS.emailMaxLength ||
    !SIMPLE_EMAIL_PATTERN.test(email)
  ) {
    return {
      ok: false,
      field: "email",
      message: "メールアドレスの形式を確認してください。",
    };
  }
  if (
    password.length < REGISTRATION_LIMITS.passwordMinLength ||
    password.length > REGISTRATION_LIMITS.passwordMaxLength
  ) {
    return {
      ok: false,
      field: "password",
      message: `パスワードは${REGISTRATION_LIMITS.passwordMinLength}〜${REGISTRATION_LIMITS.passwordMaxLength}文字で入力してください。`,
    };
  }

  if (!isCurrentConsentVersions(candidate.consents)) {
    return {
      ok: false,
      field: "consents",
      message: "利用規約とプライバシーポリシーの最新版に同意してください。",
    };
  }

  return {
    ok: true,
    value: { name, email, password, consents: CURRENT_CONSENT_VERSIONS },
  };
}

export function isRegistrationAcceptedResponse(
  value: unknown,
): value is RegistrationAcceptedResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<RegistrationAcceptedResponse>;
  return (
    candidate.status === "verification_required" &&
    (candidate.emailDelivery === "unavailable" ||
      candidate.emailDelivery === "test-only" ||
      candidate.emailDelivery === "email") &&
    typeof candidate.resendAvailable === "boolean" &&
    typeof candidate.message === "string"
  );
}

export function isPublicApiError(value: unknown): value is PublicApiError {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<PublicApiError>;
  return (
    typeof candidate.code === "string" &&
    typeof candidate.message === "string" &&
    (candidate.request_id === undefined || typeof candidate.request_id === "string")
  );
}

export function isAppUpdateRequired(status: number, body: unknown): boolean {
  return status === APP_UPDATE_REQUIRED_STATUS && isPublicApiError(body) && body.code === APP_UPDATE_REQUIRED_CODE;
}

export function validateSignInInput(input: unknown): SignInInput | null {
  if (typeof input !== "object" || input === null) return null;
  const candidate = input as Partial<Record<keyof SignInInput, unknown>>;
  const email =
    typeof candidate.email === "string"
      ? candidate.email.trim().toLowerCase()
      : "";
  const password = typeof candidate.password === "string" ? candidate.password : "";
  if (
    email.length === 0 ||
    email.length > REGISTRATION_LIMITS.emailMaxLength ||
    !SIMPLE_EMAIL_PATTERN.test(email) ||
    password.length < REGISTRATION_LIMITS.passwordMinLength ||
    password.length > REGISTRATION_LIMITS.passwordMaxLength
  ) {
    return null;
  }
  return { email, password };
}

export interface ReauthenticationInput {
  password: string;
}

export function validateReauthenticationInput(input: unknown): ReauthenticationInput | null {
  if (typeof input !== "object" || input === null) return null;
  const password = (input as { password?: unknown }).password;
  if (
    typeof password !== "string" ||
    password.length < REGISTRATION_LIMITS.passwordMinLength ||
    password.length > REGISTRATION_LIMITS.passwordMaxLength
  ) {
    return null;
  }
  return { password };
}

export function isAuthenticatedSessionResponse(
  value: unknown,
): value is AuthenticatedSessionResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<AuthenticatedSessionResponse>;
  const user = candidate.user;
  return (
    candidate.status === "authenticated" &&
    typeof user === "object" &&
    user !== null &&
    typeof user.id === "string" &&
    user.id.length > 0 &&
    typeof user.name === "string" &&
    typeof user.email === "string"
  );
}

export function isSignedOutResponse(value: unknown): value is SignedOutResponse {
  return typeof value === "object" && value !== null && "status" in value && value.status === "signed_out";
}

export function validateVerificationEmailRequest(
  input: unknown,
): VerificationEmailRequest | null {
  if (typeof input !== "object" || input === null) return null;
  const candidate = input as Partial<Record<keyof VerificationEmailRequest, unknown>>;
  const email =
    typeof candidate.email === "string"
      ? candidate.email.trim().toLowerCase()
      : "";
  const returnTo = optionalReturnTo(candidate.returnTo);
  if (
    email.length === 0 ||
    email.length > REGISTRATION_LIMITS.emailMaxLength ||
    !SIMPLE_EMAIL_PATTERN.test(email) ||
    returnTo === null
  ) {
    return null;
  }
  return returnTo === undefined ? { email } : { email, returnTo };
}

export function validateEmailVerificationInput(
  input: unknown,
): VerificationEmailInput | null {
  if (typeof input !== "object" || input === null) return null;
  const candidate = input as Partial<Record<keyof VerificationEmailInput, unknown>>;
  const token = typeof candidate.token === "string" ? candidate.token : "";
  const returnTo = optionalReturnTo(candidate.returnTo);
  if (!VERIFICATION_TOKEN_PATTERN.test(token) || returnTo === null) return null;
  return returnTo === undefined ? { token } : { token, returnTo };
}

export function isEmailVerificationResponse(
  value: unknown,
): value is EmailVerificationResponse {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<EmailVerificationResponse>;
  return candidate.status === "verified" && typeof candidate.continueTo === "string";
}

export * from "./text-generation.js";
export * from "./text-run.js";
export * from "./run-input.js";
export * from "./artifact.js";
export * from "./organization-applications.js";
export type { ReasonBodyValidation } from "./reason-text.js";
