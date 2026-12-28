import assert from "node:assert/strict";
import test, { mock } from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents, TWO_FACTOR_LIMITS } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";
import { secretFrom, TOTP_PERIOD_MS as PERIOD_MS, totpAt, wrongCode } from "./helpers/totp.mjs";
import { assertAuthenticated, assertSignedOut } from "./helpers/session-assertions.mjs";

const origin = "http://minori.test";
const password = "safe-test-password-634";
const sessionCookieName = "better-auth.session_token";
const challengeCookieName = "better-auth.two_factor";

function timeWithDistinctStaleCode(secret, startMs) {
  for (let timeMs = startMs; ; timeMs += PERIOD_MS) {
    const window = new Set([-1, 0, 1].map((step) => totpAt(secret, timeMs + step * PERIOD_MS)));
    if (!window.has(totpAt(secret, timeMs - 2 * PERIOD_MS))) return timeMs;
  }
}

class CookieJar {
  #cookies = new Map();

  absorb(response) {
    for (const header of response.headers.getSetCookie()) {
      const [pair, ...attributes] = header.split(";");
      const separator = pair.indexOf("=");
      const name = pair.slice(0, separator).trim();
      const value = pair.slice(separator + 1);
      const expired = attributes.some((attribute) => /^\s*max-age=0\s*$/iu.test(attribute)) || value === "";
      if (expired) this.#cookies.delete(name);
      else this.#cookies.set(name, value);
    }
  }

  has(name) {
    return this.#cookies.has(name);
  }

  get(name) {
    return this.#cookies.get(name);
  }

  header() {
    return [...this.#cookies].map(([name, value]) => `${name}=${value}`).join("; ");
  }
}

async function createFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "two-factor");
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-two-factor-secret-with-at-least-32-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
  };
  async function call(path, { body, jar, method = body === undefined ? "GET" : "POST", requestOrigin = origin, source = nextSourceAddress() } = {}) {
    const headers = new Headers({ origin: requestOrigin, "cf-connecting-ip": source });
    if (body !== undefined) headers.set("content-type", "application/json");
    const cookie = jar?.header();
    if (cookie) headers.set("cookie", cookie);
    const response = await app.request(new Request(`${origin}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), undefined, bindings);
    jar?.absorb(response);
    return response;
  }
  async function register(email) {
    const registration = await call("/api/auth/sign-up/email", { body: { name: "2FA 先生", email, password, consents } });
    assert.equal(registration.status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    return user.id;
  }
  async function signIn(email, jar = new CookieJar()) {
    const response = await call("/api/auth/sign-in/email", { body: { email, password }, jar });
    assert.equal(response.status, 200);
    return { jar, body: await response.json() };
  }
  async function enroll(jar) {
    const enabled = await call("/api/auth/two-factor/enable", { body: { password }, jar });
    assert.equal(enabled.status, 200);
    const enrollment = await enabled.json();
    const secret = secretFrom(enrollment.totpUri);
    const confirmed = await call("/api/auth/two-factor/confirm", { body: { code: totpAt(secret, Date.now()) }, jar });
    assert.equal(confirmed.status, 200);
    assert.deepEqual(await confirmed.json(), { enabled: true });
    return { secret, recoveryCodes: enrollment.recoveryCodes };
  }
  async function sessionCount(userId) {
    return (await database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(userId).first()).count;
  }
  return { database, call, register, signIn, enroll, sessionCount };
}

async function errorCode(response) {
  return (await response.json()).code;
}

const BETTER_AUTH_CHALLENGE_ATTEMPTS = 5;
const ATTEMPTS_PER_WINDOW = 3;
const ATTEMPT_WINDOW_MS = 10_000;

async function useUpAttemptsThenWait(send, whenAllowed) {
  for (let attempt = 0; attempt < ATTEMPTS_PER_WINDOW; attempt += 1) {
    const response = await send();
    assert.deepEqual([response.status, await errorCode(response)], whenAllowed);
  }
  const limited = await send();
  assert.deepEqual([limited.status, await errorCode(limited)], [429, "TWO_FACTOR_RATE_LIMITED"]);
  assert.equal(limited.headers.get("retry-after"), "10");
  mock.timers.tick(ATTEMPT_WINDOW_MS);
}

test("T-AUTH-04 有効化は再認証を求め、回復コードを一度だけ返し、確認するまで有効にならない", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("enable634@example.test");
  const anonymous = await fixture.call("/api/auth/two-factor/enable", { body: { password } });
  assert.equal(anonymous.status, 401);

  const { jar } = await fixture.signIn("enable634@example.test");
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: false });
  const wrongPassword = await fixture.call("/api/auth/two-factor/enable", { body: { password: `${password}-wrong` }, jar });
  assert.equal(wrongPassword.status, 403);
  assert.equal(await errorCode(wrongPassword), "REAUTHENTICATION_FAILED");
  const otherOrigin = await fixture.call("/api/auth/two-factor/enable", { body: { password }, jar, requestOrigin: "https://attacker.example" });
  assert.equal(otherOrigin.status, 403);

  const enabled = await fixture.call("/api/auth/two-factor/enable", { body: { password }, jar });
  assert.equal(enabled.status, 200);
  assert.equal(enabled.headers.get("cache-control"), "no-store");
  const enrollment = await enabled.json();
  assert.equal(enrollment.status, "confirmation_required");
  assert.match(enrollment.totpUri, /^otpauth:\/\/totp\/minori:/u);
  assert.equal(enrollment.recoveryCodes.length, TWO_FACTOR_LIMITS.recoveryCodeCount);
  assert.equal(new Set(enrollment.recoveryCodes).size, enrollment.recoveryCodes.length);
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: false });

  const secret = secretFrom(enrollment.totpUri);
  const row = await fixture.database.prepare("SELECT * FROM two_factor WHERE user_id = ?").bind(userId).first();
  const stored = JSON.stringify(row);
  assert.equal(stored.includes(secret.toString("utf8")), false, "TOTP の秘密は暗号化して保存する");
  assert.equal(enrollment.recoveryCodes.some((code) => stored.includes(code)), false, "回復コードは暗号化して保存する");

  const rejected = await fixture.call("/api/auth/two-factor/confirm", { body: { code: wrongCode(secret, Date.now()) }, jar });
  assert.equal(rejected.status, 401);
  assert.equal(await errorCode(rejected), "TWO_FACTOR_CODE_REJECTED");
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: false });

  const confirmed = await fixture.call("/api/auth/two-factor/confirm", { body: { code: totpAt(secret, Date.now()) }, jar });
  assert.equal(confirmed.status, 200);
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: true });
  const again = await fixture.call("/api/auth/two-factor/enable", { body: { password }, jar });
  assert.equal(again.status, 409);
  assert.equal(await errorCode(again), "TWO_FACTOR_ALREADY_ENABLED");
});

test("T-AUTH-04 有効な人はパスワードの後に6桁コードを求められ、正しいコードで初めて Session ができる", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("signin634@example.test");
  const { jar: setupJar } = await fixture.signIn("signin634@example.test");
  const { secret } = await fixture.enroll(setupJar);

  const before = await fixture.sessionCount(userId);
  const { jar, body } = await fixture.signIn("signin634@example.test");
  assert.deepEqual(body, { status: "two_factor_required" });
  assert.equal(jar.has(sessionCookieName), false);
  assert.equal(jar.has(challengeCookieName), true);
  assert.equal(await fixture.sessionCount(userId), before);
  await assertSignedOut(await fixture.call("/api/auth/get-session", { jar }));

  const malformed = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: "12345" }, jar });
  assert.equal(malformed.status, 400);
  const withoutChallenge = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) } });
  assert.equal(withoutChallenge.status, 401);
  assert.equal(await errorCode(withoutChallenge), "TWO_FACTOR_CHALLENGE_EXPIRED");

  const verified = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now() + PERIOD_MS) }, jar });
  assert.equal(verified.status, 200);
  const signedIn = await verified.json();
  assert.equal(signedIn.status, "authenticated");
  assert.equal(signedIn.user.id, userId);
  assert.doesNotMatch(JSON.stringify(signedIn), /token/iu);
  assert.equal(jar.has(sessionCookieName), true);
  assert.equal(jar.has(challengeCookieName), false);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { jar }));

  const whileSignedIn = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar });
  assert.equal(whileSignedIn.status, 409);
});

test("T-AUTH-04 回復コードでログインでき、同じ回復コードは2回目に使えない", async (t) => {
  const fixture = await createFixture(t);
  await fixture.register("recovery634@example.test");
  const { jar: setupJar } = await fixture.signIn("recovery634@example.test");
  const { recoveryCodes } = await fixture.enroll(setupJar);

  const first = await fixture.signIn("recovery634@example.test");
  const used = await fixture.call("/api/auth/two-factor/verify-recovery-code", { body: { code: recoveryCodes[0] }, jar: first.jar });
  assert.equal(used.status, 200);
  assert.equal((await used.json()).status, "authenticated");
  assert.equal(first.jar.has(sessionCookieName), true);

  const second = await fixture.signIn("recovery634@example.test");
  const reused = await fixture.call("/api/auth/two-factor/verify-recovery-code", { body: { code: recoveryCodes[0] }, jar: second.jar });
  assert.equal(reused.status, 401);
  assert.equal(await errorCode(reused), "TWO_FACTOR_RECOVERY_CODE_REJECTED");
  assert.equal(second.jar.has(sessionCookieName), false);
  const another = await fixture.call("/api/auth/two-factor/verify-recovery-code", { body: { code: recoveryCodes[1] }, jar: second.jar });
  assert.equal(another.status, 200);
});

test("T-AUTH-04 有効化を確認すると、ほかの Session は失効し、この端末だけ残る", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("enable-revoke634@example.test");
  const { jar } = await fixture.signIn("enable-revoke634@example.test");
  const other = await fixture.signIn("enable-revoke634@example.test");
  assert.equal(await fixture.sessionCount(userId), 2);

  await fixture.enroll(jar);
  assert.equal(await fixture.sessionCount(userId), 1);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { jar }));
  await assertSignedOut(await fixture.call("/api/auth/get-session", { jar: other.jar }));
});

test("T-AUTH-04 本人が再認証して無効にすると、ほかの Session は失効し、この端末だけ残る", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("disable634@example.test");
  const { jar } = await fixture.signIn("disable634@example.test");
  const { secret } = await fixture.enroll(jar);
  const other = await fixture.signIn("disable634@example.test");
  assert.equal((await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now() + PERIOD_MS) }, jar: other.jar })).status, 200);
  assert.equal(await fixture.sessionCount(userId), 2);

  const wrongPassword = await fixture.call("/api/auth/two-factor/disable", { body: { password: `${password}-wrong` }, jar });
  assert.equal(wrongPassword.status, 403);
  assert.equal(await fixture.sessionCount(userId), 2);

  const disabled = await fixture.call("/api/auth/two-factor/disable", { body: { password }, jar });
  assert.equal(disabled.status, 200);
  assert.deepEqual(await disabled.json(), { status: "disabled" });
  assert.equal(await fixture.sessionCount(userId), 1);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { jar }));
  await assertSignedOut(await fixture.call("/api/auth/get-session", { jar: other.jar }));
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: false });
  assert.equal(await fixture.database.prepare("SELECT COUNT(*) AS count FROM two_factor WHERE user_id = ?").bind(userId).first("count"), 0);

  const plain = await fixture.signIn("disable634@example.test");
  assert.equal(plain.body.status, "authenticated");
  const notEnabled = await fixture.call("/api/auth/two-factor/disable", { body: { password }, jar });
  assert.equal(notEnabled.status, 409);
});

test("T-AUTH-04 時刻のずれは前後30秒まで受け付け、それより古いコードは拒否する（Fake clock）", async (t) => {
  const fixture = await createFixture(t);
  await fixture.register("drift634@example.test");
  const { jar: setupJar } = await fixture.signIn("drift634@example.test");
  const { secret } = await fixture.enroll(setupJar);
  const now = timeWithDistinctStaleCode(secret, Math.floor(Date.UTC(2026, 11, 12, 3, 0, 0) / PERIOD_MS) * PERIOD_MS + 10_000);
  mock.timers.enable({ apis: ["Date"], now });
  t.after(() => mock.timers.reset());

  const late = await fixture.signIn("drift634@example.test");
  const lateCode = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, now - PERIOD_MS) }, jar: late.jar });
  assert.equal(lateCode.status, 200, "1つ前の30秒のコードは受け付ける");

  const early = await fixture.signIn("drift634@example.test");
  const earlyCode = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, now + PERIOD_MS) }, jar: early.jar });
  assert.equal(earlyCode.status, 200, "1つ先の30秒のコードは受け付ける");

  const stale = await fixture.signIn("drift634@example.test");
  const staleResponse = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, now - 2 * PERIOD_MS) }, jar: stale.jar });
  assert.equal(staleResponse.status, 401, "2つ前の30秒のコードは拒否する");
  assert.equal(await errorCode(staleResponse), "TWO_FACTOR_CODE_REJECTED");

  mock.timers.tick(TWO_FACTOR_LIMITS.challengeSeconds * 1_000 + 1_000);
  const expired = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: stale.jar });
  assert.equal(expired.status, 401, "ログインの確認は10分で期限切れになる");
  assert.equal(await errorCode(expired), "TWO_FACTOR_CHALLENGE_EXPIRED");
});

test("T-AUTH-04 間違いが続くと確認をやり直させ、10回で15分止め、時間が過ぎると戻る（Fake clock）", async (t) => {
  const fixture = await createFixture(t);
  await fixture.register("lockout634@example.test");
  const { jar: setupJar } = await fixture.signIn("lockout634@example.test");
  const { secret, recoveryCodes } = await fixture.enroll(setupJar);
  const now = Date.UTC(2026, 11, 12, 4, 0, 0);
  mock.timers.enable({ apis: ["Date"], now });
  t.after(() => mock.timers.reset());

  const first = await fixture.signIn("lockout634@example.test");
  for (let attempt = 0; attempt < BETTER_AUTH_CHALLENGE_ATTEMPTS; attempt += 1) {
    const response = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: wrongCode(secret, Date.now()) }, jar: first.jar });
    assert.equal(response.status, 401);
    assert.equal(await errorCode(response), "TWO_FACTOR_CODE_REJECTED");
  }
  const exhausted = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: first.jar });
  assert.equal(exhausted.status, 401, "5回間違えた確認では正しいコードも通さない");
  assert.equal(await errorCode(exhausted), "TWO_FACTOR_CHALLENGE_EXPIRED");

  const second = await fixture.signIn("lockout634@example.test");
  for (let attempt = BETTER_AUTH_CHALLENGE_ATTEMPTS; attempt < TWO_FACTOR_LIMITS.lockoutFailures; attempt += 1) {
    const response = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: wrongCode(secret, Date.now()) }, jar: second.jar });
    assert.equal(response.status, 401);
  }
  const third = await fixture.signIn("lockout634@example.test");
  const locked = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: third.jar });
  assert.equal(locked.status, 429, "10回間違えたら正しいコードも止める");
  assert.equal(await errorCode(locked), "TWO_FACTOR_LOCKED");
  const lockedRecovery = await fixture.call("/api/auth/two-factor/verify-recovery-code", { body: { code: recoveryCodes[0] }, jar: third.jar });
  assert.equal(lockedRecovery.status, 429, "回復コードも止める");

  mock.timers.tick(TWO_FACTOR_LIMITS.lockoutSeconds * 1_000 - 60_000);
  const stillLocked = await fixture.signIn("lockout634@example.test");
  assert.equal((await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: stillLocked.jar })).status, 429);

  mock.timers.tick(61_000);
  const released = await fixture.signIn("lockout634@example.test");
  const accepted = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: released.jar });
  assert.equal(accepted.status, 200, "15分過ぎたら正しいコードで入れる");
});

test("同じ IP から続けて確認すると「待つ」案内で止め、10秒たてば同じ手順の続きから進める", async (t) => {
  const fixture = await createFixture(t);
  await fixture.register("wait818@example.test");
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  t.after(() => mock.timers.reset());
  const { jar } = await fixture.signIn("wait818@example.test");
  const postFrom = (source, cookies) => (path, body) => fixture.call(`/api/auth/two-factor/${path}`, { body, jar: cookies, source });
  const post = postFrom("203.0.113.80", jar);
  const wrongPassword = { password: `${password}-wrong` };

  await useUpAttemptsThenWait(() => post("enable", wrongPassword), [403, "REAUTHENTICATION_FAILED"]);
  const enabled = await post("enable", { password });
  assert.equal(enabled.status, 200);
  const { totpUri, recoveryCodes } = await enabled.json();
  const secret = secretFrom(totpUri);

  await useUpAttemptsThenWait(() => post("confirm", { code: wrongCode(secret, Date.now()) }), [401, "TWO_FACTOR_CODE_REJECTED"]);
  assert.equal((await post("confirm", { code: totpAt(secret, Date.now()) })).status, 200);

  const { jar: challenge, body } = await fixture.signIn("wait818@example.test");
  assert.deepEqual(body, { status: "two_factor_required" });
  const answer = postFrom("203.0.113.81", challenge);
  await useUpAttemptsThenWait(() => answer("verify-totp", { code: wrongCode(secret, Date.now()) }), [401, "TWO_FACTOR_CODE_REJECTED"]);
  await assertAuthenticated(await answer("verify-totp", { code: totpAt(secret, Date.now() + PERIOD_MS) }));

  const { jar: recoveryChallenge } = await fixture.signIn("wait818@example.test");
  const answerWithRecovery = postFrom("203.0.113.82", recoveryChallenge);
  await useUpAttemptsThenWait(() => answerWithRecovery("verify-recovery-code", { code: "zzzzz-00000" }), [401, "TWO_FACTOR_RECOVERY_CODE_REJECTED"]);
  await assertAuthenticated(await answerWithRecovery("verify-recovery-code", { code: recoveryCodes[0] }));

  await useUpAttemptsThenWait(() => post("disable", wrongPassword), [403, "REAUTHENTICATION_FAILED"]);
  assert.equal((await post("disable", { password })).status, 200);
});

test("T-AUTH-04 運営や他人が本人確認なしで解除・秘密の再取得をする経路を公開しない", async (t) => {
  const fixture = await createFixture(t);
  await fixture.register("routes634@example.test");
  const { jar } = await fixture.signIn("routes634@example.test");
  await fixture.enroll(jar);
  for (const path of [
    "/api/auth/two-factor/get-totp-uri",
    "/api/auth/two-factor/generate-backup-codes",
    "/api/auth/two-factor/view-backup-codes",
    "/api/auth/two-factor/verify-backup-code",
    "/api/auth/two-factor/send-otp",
    "/api/auth/two-factor/verify-otp",
    "/api/auth/admin/remove-user-two-factor",
  ]) {
    const response = await fixture.call(path, { body: { password }, jar });
    assert.equal(response.status, 404, path);
  }
  assert.equal((await fixture.call("/api/auth/two-factor/disable", { body: {}, jar })).status, 403);
  assert.deepEqual(await (await fixture.call("/api/auth/two-factor/status", { jar })).json(), { enabled: true });
});

test("T-AUTH-04 同じ6桁コードは有効化の確認にもログインにも2回目は使えない", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("replay634@example.test");
  const { jar: setupJar } = await fixture.signIn("replay634@example.test");
  const enabled = await fixture.call("/api/auth/two-factor/enable", { body: { password }, jar: setupJar });
  const secret = secretFrom((await enabled.json()).totpUri);
  const now = timeWithDistinctStaleCode(secret, Math.floor(Date.UTC(2026, 11, 12, 5, 0, 0) / PERIOD_MS) * PERIOD_MS + 5_000);
  mock.timers.enable({ apis: ["Date"], now });
  t.after(() => mock.timers.reset());
  const confirmCode = totpAt(secret, now);
  assert.equal((await fixture.call("/api/auth/two-factor/confirm", { body: { code: confirmCode }, jar: setupJar })).status, 200);

  const before = await fixture.sessionCount(userId);
  const replayedConfirm = await fixture.signIn("replay634@example.test");
  const rejected = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: confirmCode }, jar: replayedConfirm.jar });
  assert.equal(rejected.status, 401, "有効化の確認に使ったコードではログインできない");
  assert.equal(await errorCode(rejected), "TWO_FACTOR_CODE_REUSED");
  assert.equal(replayedConfirm.jar.has(sessionCookieName), false);
  assert.equal(await fixture.sessionCount(userId), before, "拒否したときは Session を残さない");

  mock.timers.tick(PERIOD_MS);
  const nextCode = totpAt(secret, Date.now());
  const first = await fixture.signIn("replay634@example.test");
  assert.equal((await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: nextCode }, jar: first.jar })).status, 200);
  const second = await fixture.signIn("replay634@example.test");
  const replayed = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: nextCode }, jar: second.jar });
  assert.equal(replayed.status, 401, "ログインに使ったコードは別のログインに使えない");
  assert.equal(await errorCode(replayed), "TWO_FACTOR_CODE_REUSED");

  mock.timers.tick(PERIOD_MS);
  const third = await fixture.signIn("replay634@example.test");
  assert.equal((await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now()) }, jar: third.jar })).status, 200);
});

test("T-AUTH-04 有効化の確認と無効化で Session の作成日時は変わらず、30日の絶対期限を延ばさない", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("deadline634@example.test");
  const { jar } = await fixture.signIn("deadline634@example.test");
  const original = await fixture.database.prepare("SELECT created_at FROM session WHERE user_id = ?").bind(userId).first("created_at");
  const backdated = original - 86_400_000;
  await fixture.database.prepare("UPDATE session SET created_at = ? WHERE user_id = ?").bind(backdated, userId).run();
  await fixture.enroll(jar);
  assert.equal(await fixture.database.prepare("SELECT created_at FROM session WHERE user_id = ?").bind(userId).first("created_at"), backdated);
  assert.equal((await fixture.call("/api/auth/two-factor/disable", { body: { password }, jar })).status, 200);
  assert.equal(await fixture.database.prepare("SELECT created_at FROM session WHERE user_id = ?").bind(userId).first("created_at"), backdated);
  await assertAuthenticated(await fixture.call("/api/auth/get-session", { jar }));
});

test("T-AUTH-04 停止中のアカウントは、パスワードの後でも2段階目の後でもログインできず、Session Cookie を残さない", async (t) => {
  const fixture = await createFixture(t);
  const userId = await fixture.register("suspended634@example.test");
  const { jar: setupJar } = await fixture.signIn("suspended634@example.test");
  const { secret } = await fixture.enroll(setupJar);
  const challenged = await fixture.signIn("suspended634@example.test");
  await fixture.database.prepare("UPDATE user_account_states SET status = 'suspended' WHERE user_id = ?").bind(userId).run();

  const afterCode = await fixture.call("/api/auth/two-factor/verify-totp", { body: { code: totpAt(secret, Date.now() + PERIOD_MS) }, jar: challenged.jar });
  assert.equal(afterCode.status, 403);
  assert.equal(await errorCode(afterCode), "ACCOUNT_UNAVAILABLE");
  assert.equal(challenged.jar.has(sessionCookieName), false);
  assert.equal(await fixture.sessionCount(userId), 0);

  const afterPassword = await fixture.call("/api/auth/sign-in/email", { body: { email: "suspended634@example.test", password } });
  assert.equal(afterPassword.status, 403);
  assert.equal(await errorCode(afterPassword), "ACCOUNT_UNAVAILABLE");
});
