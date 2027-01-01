import assert from "node:assert/strict";
import test from "node:test";

import {
  validateRecoveryCodeInput,
  validateReauthenticationInput,
  validateTotpCodeInput,
} from "../packages/contracts/dist/index.js";
import {
  REJECTED_CODE_FAILURES,
  SIGN_IN_NETWORK_ERROR,
  TWO_FACTOR_FAILURE_MESSAGES,
  codeError,
  confirmTwoFactorEnrollment,
  disableTwoFactor,
  fetchTwoFactorStatus,
  setupKeyFrom,
  startTwoFactorEnrollment,
  verifySignInCode,
} from "../apps/client/dist/types/app/two-factor/model.js";

const TOTP_URI = "otpauth://totp/minori:teacher%40example.test?secret=GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ&issuer=minori&digits=6&period=30";
const RECOVERY_CODES = Array.from({ length: 10 }, (_, index) => `abcd${index}-1234${index}`);

function recorder(respond) {
  const calls = [];
  const request = async (path, init = {}) => {
    calls.push({ path, init, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    return respond(path, init);
  };
  return { request, calls };
}

const failure = (status, code) => recorder(() => Response.json({ code, message: "" }, { status })).request;

test("2段階認証の入力は6桁コード・回復コード・パスワードの形を境界で確かめる", () => {
  assert.deepEqual(validateTotpCodeInput({ code: " 123 456 " }), { code: "123456" });
  assert.equal(validateTotpCodeInput({ code: "12345" }), null);
  assert.equal(validateTotpCodeInput({ code: "1234567" }), null);
  assert.equal(validateTotpCodeInput({ code: 123456 }), null);
  assert.deepEqual(validateRecoveryCodeInput({ code: " abcde-12345 " }), { code: "abcde-12345" });
  assert.deepEqual(validateRecoveryCodeInput({ code: "abcde12345" }), { code: "abcde-12345" });
  assert.equal(validateRecoveryCodeInput({ code: "abcde1234" }), null);
  assert.equal(validateRecoveryCodeInput({ code: "abcd!-12345" }), null);
  assert.deepEqual(validateReauthenticationInput({ password: "a".repeat(12) }), { password: "a".repeat(12) });
  assert.equal(validateReauthenticationInput({ password: "a".repeat(11) }), null);
  assert.equal(validateReauthenticationInput({ password: "a".repeat(129) }), null);
});

test("設定キーは otpauth の base32 の秘密だけを4文字ずつ区切って返す", () => {
  assert.equal(setupKeyFrom(TOTP_URI), "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ");
  assert.equal(setupKeyFrom("https://example.test/?secret=GEZDGNBV"), null);
  assert.equal(setupKeyFrom("otpauth://totp/minori?secret=not-base32"), null);
  assert.equal(setupKeyFrom("not a url"), null);
});

test("状態の読込は形を検査し、未ログインと失敗を分ける", async () => {
  const ok = recorder(() => Response.json({ enabled: true }));
  assert.deepEqual(await fetchTwoFactorStatus(undefined, ok.request), { kind: "ready", enabled: true });
  assert.equal(ok.calls[0].path, "/api/auth/two-factor/status");
  assert.equal(ok.calls[0].init.credentials, "same-origin");
  assert.equal(ok.calls[0].init.cache, "no-store");
  assert.deepEqual(await fetchTwoFactorStatus(undefined, recorder(() => Response.json({ enabled: "yes" })).request), { kind: "unavailable" });
  assert.deepEqual(await fetchTwoFactorStatus(undefined, failure(401, "AUTHENTICATED_SESSION_REQUIRED")), { kind: "signed_out" });
  assert.deepEqual(await fetchTwoFactorStatus(undefined, failure(503, "INTERNAL_ERROR")), { kind: "unavailable" });
});

test("有効化はパスワードを送り、設定キーと回復コードを返し、失敗を種類で返す", async () => {
  const ok = recorder(() => Response.json({ status: "confirmation_required", totpUri: TOTP_URI, recoveryCodes: RECOVERY_CODES }));
  const started = await startTwoFactorEnrollment("safe-password-1", ok.request);
  assert.deepEqual(started, { kind: "enrollment", totpUri: TOTP_URI, setupKey: "GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ", recoveryCodes: RECOVERY_CODES });
  assert.deepEqual(ok.calls[0].body, { password: "safe-password-1" });
  assert.equal(ok.calls[0].init.method, "POST");
  assert.deepEqual(await startTwoFactorEnrollment("safe-password-1", failure(403, "REAUTHENTICATION_FAILED")), { kind: "reauthentication_failed" });
  assert.deepEqual(await startTwoFactorEnrollment("safe-password-1", failure(409, "TWO_FACTOR_ALREADY_ENABLED")), { kind: "already_enabled" });
  assert.deepEqual(
    await startTwoFactorEnrollment("safe-password-1", recorder(() => Response.json({ status: "confirmation_required", totpUri: "https://example.test", recoveryCodes: RECOVERY_CODES })).request),
    { kind: "unavailable" },
  );
});

test("有効化の確認は6桁でないコードを送らず、拒否と期限切れを分ける", async () => {
  const unused = recorder(() => Response.json({ enabled: true }));
  assert.deepEqual(await confirmTwoFactorEnrollment("12", unused.request), { kind: "invalid_code" });
  assert.equal(unused.calls.length, 0);
  const ok = recorder(() => Response.json({ enabled: true }));
  assert.deepEqual(await confirmTwoFactorEnrollment("123 456", ok.request), { kind: "enabled" });
  assert.deepEqual(ok.calls[0].body, { code: "123456" });
  assert.equal(ok.calls[0].path, "/api/auth/two-factor/confirm");
  assert.deepEqual(await confirmTwoFactorEnrollment("123456", failure(401, "TWO_FACTOR_CODE_REJECTED")), { kind: "code_rejected" });
  assert.deepEqual(await confirmTwoFactorEnrollment("123456", failure(409, "TWO_FACTOR_SETUP_REQUIRED")), { kind: "setup_required" });
});

test("無効化はパスワードを送り、応答の形を検査する", async () => {
  const ok = recorder(() => Response.json({ status: "disabled" }));
  assert.deepEqual(await disableTwoFactor("safe-password-1", ok.request), { kind: "disabled" });
  assert.equal(ok.calls[0].path, "/api/auth/two-factor/disable");
  assert.deepEqual(await disableTwoFactor("safe-password-1", failure(409, "TWO_FACTOR_NOT_ENABLED")), { kind: "not_enabled" });
  assert.deepEqual(await disableTwoFactor("safe-password-1", recorder(() => Response.json({ status: "enabled" })).request), { kind: "unavailable" });
});

test("ログインのコード確認は種類ごとの経路へ送り、期限切れ・制限・拒否を分ける", async () => {
  const session = { status: "authenticated", user: { id: "user-1", name: "先生", email: "teacher@example.test" } };
  const totp = recorder(() => Response.json(session));
  assert.deepEqual(await verifySignInCode("totp", "123456", totp.request), { kind: "authenticated", session });
  assert.equal(totp.calls[0].path, "/api/auth/two-factor/verify-totp");
  const recovery = recorder(() => Response.json(session));
  assert.deepEqual(await verifySignInCode("recovery", "abcde-12345", recovery.request), { kind: "authenticated", session });
  assert.equal(recovery.calls[0].path, "/api/auth/two-factor/verify-recovery-code");
  assert.deepEqual(recovery.calls[0].body, { code: "abcde-12345" });
  assert.deepEqual(await verifySignInCode("recovery", "123456", recovery.request), { kind: "invalid_code" });
  assert.equal(recovery.calls.length, 1);
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(401, "TWO_FACTOR_CODE_REJECTED")), { kind: "code_rejected" });
  assert.deepEqual(await verifySignInCode("recovery", "abcde-12345", failure(401, "TWO_FACTOR_RECOVERY_CODE_REJECTED")), { kind: "recovery_rejected" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(401, "TWO_FACTOR_CHALLENGE_EXPIRED")), { kind: "challenge_expired" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(401, "UNKNOWN")), { kind: "challenge_expired" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(429, "TWO_FACTOR_LOCKED")), { kind: "locked" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(429, "TWO_FACTOR_RATE_LIMITED")), { kind: "rate_limited" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(401, "TWO_FACTOR_CODE_REUSED")), { kind: "code_reused" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(403, "ACCOUNT_UNAVAILABLE")), { kind: "account_unavailable" });
  assert.deepEqual(await verifySignInCode("totp", "123456", failure(409, "ALREADY_SIGNED_IN")), { kind: "already_signed_in" });
  assert.deepEqual(await verifySignInCode("totp", "123456", recorder(() => Response.json({ status: "two_factor_required" })).request), { kind: "unavailable" });
});

test("コードの誤りだけを入力欄の揺れの対象にし、試行ごとに揺れの印を交互に替え、ほかの失敗は文言だけ出す", () => {
  const rejected = ["code_rejected", "recovery_rejected", "invalid_code"];
  assert.deepEqual(Object.keys(REJECTED_CODE_FAILURES).filter((failure) => REJECTED_CODE_FAILURES[failure]).sort(), [...rejected].sort());
  for (const failure of rejected) {
    assert.deepEqual(codeError(failure, 1), { message: TWO_FACTOR_FAILURE_MESSAGES[failure], shake: "odd" });
    assert.deepEqual(codeError(failure, 2), { message: TWO_FACTOR_FAILURE_MESSAGES[failure], shake: "even" });
  }
  for (const failure of Object.keys(TWO_FACTOR_FAILURE_MESSAGES).filter((kind) => !rejected.includes(kind))) {
    assert.deepEqual(codeError(failure, 1), { message: TWO_FACTOR_FAILURE_MESSAGES[failure], shake: null });
  }
  assert.equal(SIGN_IN_NETWORK_ERROR.shake, null);
});
