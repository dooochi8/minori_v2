import {
  isAuthenticatedSessionResponse,
  isPublicApiError,
  isTwoFactorDisabledResponse,
  isTwoFactorEnrollmentResponse,
  isTwoFactorStatusResponse,
  validateRecoveryCodeInput,
  isTwoFactorErrorCode,
  validateTotpCodeInput,
  type AuthenticatedSessionResponse,
  type TwoFactorErrorCode,
} from "@minori/contracts";

import { readBoundedJson } from "../bounded-json.js";
import { apiFetch } from "../platform/api-fetch.js";

export type TwoFactorRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export type SignInCodeKind = "totp" | "recovery";

export type TwoFactorFailure =
  | "signed_out"
  | "reauthentication_failed"
  | "already_enabled"
  | "not_enabled"
  | "setup_required"
  | "code_rejected"
  | "recovery_rejected"
  | "challenge_expired"
  | "code_reused"
  | "account_unavailable"
  | "already_signed_in"
  | "locked"
  | "rate_limited"
  | "invalid_code"
  | "unavailable";

export type TwoFactorStatusResult = Readonly<{ kind: "ready"; enabled: boolean }> | Readonly<{ kind: TwoFactorFailure }>;
export type TwoFactorEnrollmentResult =
  | Readonly<{ kind: "enrollment"; totpUri: string; setupKey: string; recoveryCodes: readonly string[] }>
  | Readonly<{ kind: TwoFactorFailure }>;
export type TwoFactorConfirmResult = Readonly<{ kind: "enabled" }> | Readonly<{ kind: TwoFactorFailure }>;
export type TwoFactorDisableResult = Readonly<{ kind: "disabled" }> | Readonly<{ kind: TwoFactorFailure }>;
export type SignInCodeResult =
  | Readonly<{ kind: "authenticated"; session: AuthenticatedSessionResponse }>
  | Readonly<{ kind: TwoFactorFailure }>;

export const TWO_FACTOR_FAILURE_MESSAGES: Readonly<Record<TwoFactorFailure, string>> = {
  signed_out: "ログインの有効期限が切れました。ログインし直してください。",
  reauthentication_failed: "パスワードを確認してください。",
  already_enabled: "2段階認証はすでに有効です。",
  not_enabled: "2段階認証は有効になっていません。",
  setup_required: "設定の有効期限が切れました。はじめからやり直してください。",
  code_rejected: "コードが正しくありません。認証アプリに表示されている最新のコードを入力してください。",
  recovery_rejected: "回復コードが正しくないか、すでに使われています。ほかの回復コードを入力してください。",
  challenge_expired: "確認の有効期限が切れたか、間違いが続きました。メールアドレスとパスワードからログインし直してください。",
  code_reused: "このコードはすでに使われました。認証アプリに次のコードが表示されてから、メールアドレスとパスワードからログインし直してください。",
  account_unavailable: "このアカウントではログインできません。",
  already_signed_in: "すでにログインしています。",
  locked: "間違いが続いたため、しばらくコードを受け付けません。15分ほどおいてからログインし直してください。",
  rate_limited: "短い間に入力が続いたため、まだ確認していません。10秒ほど待ってから、もう一度お試しください。",
  invalid_code: "コードの形式を確認してください。",
  unavailable: "2段階認証を現在利用できません。時間をおいて再度お試しください。",
};

const LIMITS = { maxBytes: 4_096, tooLargeError: "TWO_FACTOR_RESPONSE_TOO_LARGE", missingBodyError: "TWO_FACTOR_RESPONSE_MISSING" };

const FAILURE_BY_CODE: Readonly<Record<TwoFactorErrorCode, TwoFactorFailure>> = {
  AUTHENTICATED_SESSION_REQUIRED: "signed_out",
  UNTRUSTED_ORIGIN: "unavailable",
  INVALID_REQUEST: "unavailable",
  REAUTHENTICATION_FAILED: "reauthentication_failed",
  INVALID_TWO_FACTOR_CODE: "invalid_code",
  TWO_FACTOR_ALREADY_ENABLED: "already_enabled",
  TWO_FACTOR_NOT_ENABLED: "not_enabled",
  TWO_FACTOR_SETUP_REQUIRED: "setup_required",
  TWO_FACTOR_CODE_REJECTED: "code_rejected",
  TWO_FACTOR_RECOVERY_CODE_REJECTED: "recovery_rejected",
  TWO_FACTOR_CODE_REUSED: "code_reused",
  TWO_FACTOR_CHALLENGE_EXPIRED: "challenge_expired",
  TWO_FACTOR_LOCKED: "locked",
  TWO_FACTOR_RATE_LIMITED: "rate_limited",
  ALREADY_SIGNED_IN: "already_signed_in",
  ACCOUNT_UNAVAILABLE: "account_unavailable",
  TWO_FACTOR_UNAVAILABLE: "unavailable",
};

type Sent = Readonly<{ ok: true; body: unknown }> | Readonly<{ ok: false; failure: TwoFactorFailure }>;

async function send(request: TwoFactorRequest, path: string, body?: unknown, signal?: AbortSignal): Promise<Sent> {
  const response = await request(path, {
    credentials: "same-origin",
    cache: "no-store",
    ...(signal ? { signal } : {}),
    ...(body === undefined
      ? {}
      : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  });
  const parsed = await readBoundedJson(response, LIMITS).catch(() => null);
  if (response.ok) return { ok: true, body: parsed };
  if (isPublicApiError(parsed) && isTwoFactorErrorCode(parsed.code)) return { ok: false, failure: FAILURE_BY_CODE[parsed.code] };
  return { ok: false, failure: response.status === 401 ? "signed_out" : "unavailable" };
}

export function setupKeyFrom(totpUri: string): string | null {
  try {
    const url = new URL(totpUri);
    const secret = url.protocol === "otpauth:" ? url.searchParams.get("secret") : null;
    return secret !== null && /^[A-Z2-7]+$/u.test(secret) ? secret.replace(/(.{4})(?=.)/gu, "$1 ") : null;
  } catch {
    return null;
  }
}

export async function fetchTwoFactorStatus(signal?: AbortSignal, request: TwoFactorRequest = apiFetch): Promise<TwoFactorStatusResult> {
  const sent = await send(request, "/api/auth/two-factor/status", undefined, signal);
  if (!sent.ok) return { kind: sent.failure };
  return isTwoFactorStatusResponse(sent.body) ? { kind: "ready", enabled: sent.body.enabled } : { kind: "unavailable" };
}

export async function startTwoFactorEnrollment(password: string, request: TwoFactorRequest = apiFetch): Promise<TwoFactorEnrollmentResult> {
  const sent = await send(request, "/api/auth/two-factor/enable", { password });
  if (!sent.ok) return { kind: sent.failure };
  if (!isTwoFactorEnrollmentResponse(sent.body)) return { kind: "unavailable" };
  const setupKey = setupKeyFrom(sent.body.totpUri);
  if (setupKey === null) return { kind: "unavailable" };
  return { kind: "enrollment", totpUri: sent.body.totpUri, setupKey, recoveryCodes: sent.body.recoveryCodes };
}

export async function confirmTwoFactorEnrollment(code: string, request: TwoFactorRequest = apiFetch): Promise<TwoFactorConfirmResult> {
  const input = validateTotpCodeInput({ code });
  if (input === null) return { kind: "invalid_code" };
  const sent = await send(request, "/api/auth/two-factor/confirm", input);
  if (!sent.ok) return { kind: sent.failure };
  return isTwoFactorStatusResponse(sent.body) && sent.body.enabled ? { kind: "enabled" } : { kind: "unavailable" };
}

export async function disableTwoFactor(password: string, request: TwoFactorRequest = apiFetch): Promise<TwoFactorDisableResult> {
  const sent = await send(request, "/api/auth/two-factor/disable", { password });
  if (!sent.ok) return { kind: sent.failure };
  return isTwoFactorDisabledResponse(sent.body) ? { kind: "disabled" } : { kind: "unavailable" };
}

const SIGN_IN_CODE: Readonly<Record<SignInCodeKind, { path: string; validate: (input: unknown) => { code: string } | null }>> = {
  totp: { path: "/api/auth/two-factor/verify-totp", validate: validateTotpCodeInput },
  recovery: { path: "/api/auth/two-factor/verify-recovery-code", validate: validateRecoveryCodeInput },
};

export async function verifySignInCode(kind: SignInCodeKind, code: string, request: TwoFactorRequest = apiFetch): Promise<SignInCodeResult> {
  const { path, validate } = SIGN_IN_CODE[kind];
  const input = validate({ code });
  if (input === null) return { kind: "invalid_code" };
  const sent = await send(request, path, input);
  if (!sent.ok) return { kind: sent.failure === "signed_out" ? "challenge_expired" : sent.failure };
  return isAuthenticatedSessionResponse(sent.body) ? { kind: "authenticated", session: sent.body } : { kind: "unavailable" };
}

export type CodeShake = "odd" | "even";
export type CodeError = Readonly<{ message: string; shake: CodeShake | null }>;

export const REJECTED_CODE_FAILURES = {
  signed_out: false,
  reauthentication_failed: false,
  already_enabled: false,
  not_enabled: false,
  setup_required: false,
  code_rejected: true,
  recovery_rejected: true,
  challenge_expired: false,
  code_reused: false,
  account_unavailable: false,
  already_signed_in: false,
  locked: false,
  rate_limited: false,
  invalid_code: true,
  unavailable: false,
} as const satisfies Record<TwoFactorFailure, boolean>;

export const SIGN_IN_NETWORK_ERROR: CodeError = { message: "通信できませんでした。接続を確認してください。", shake: null };

export function codeError(failure: TwoFactorFailure, attempt: number): CodeError {
  return {
    message: TWO_FACTOR_FAILURE_MESSAGES[failure],
    shake: REJECTED_CODE_FAILURES[failure] ? attempt % 2 === 0 ? "even" : "odd" : null,
  };
}
