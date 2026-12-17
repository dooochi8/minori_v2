import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createApp,
  createAuthRuntime,
} from "../dist/index.js";
import {
  AUTH_RATE_LIMIT_CLEANUP_MAX_ROWS,
  AUTH_EMAIL_RATE_LIMIT,
  AUTH_SOURCE_RATE_LIMIT,
  consumeAuthEmailRateLimit,
  trustedAuthRequestSource,
} from "../dist/auth-rate-limit.js";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-386";

const authMigrationNames = [
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0008_auth-email-rate-limits.sql",
  "0022_consent-records.sql",
  "0025_two-factor.sql",
  "0032_feedback-submissions.sql",
  "0033_account-deletion.sql",
];

async function applyAuthMigrations(database) {
  for (const name of authMigrationNames) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
}

async function createFixture({ onDelivery } = {}) {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "registration-test",
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: {
              "index.js": {
                type: "esm",
                contents:
                  "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", name: "registration-test" } },
        },
      },
    ],
  });
  const database = await miniflare.getD1Database("DB");
  try {
    await applyAuthMigrations(database);
  } catch (error) {
    await miniflare.dispose();
    throw error;
  }

  const deliveries = [];
  const app = createApp({
    sendVerificationEmail: async (delivery) => {
      deliveries.push(delivery);
      await onDelivery?.(delivery, deliveries.length);
    },
  });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
  };

  return { app, bindings, database, deliveries, miniflare };
}

function tokenFrom(delivery) {
  return new URL(delivery.verificationUrl).searchParams.get("token");
}

function verifyRequest(delivery, returnTo = "/") {
  return postJson("/api/auth/verify-email", {
    token: tokenFrom(delivery),
    returnTo,
  });
}

async function withoutExpectedServerError(run) {
  const original = console.error;
  console.error = () => undefined;
  try {
    return await run();
  } finally {
    console.error = original;
  }
}

function postJson(path, body, headers = {}) {
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

function postStream(path, stream, headers = {}) {
  return new Request(`${origin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin,
      ...headers,
    },
    body: stream,
    duplex: "half",
  });
}

function oversizedStream({ close = false, chunkSize = 1_024 } = {}) {
  let pulls = 0;
  let cancelled = false;
  const stream = new ReadableStream({
    pull(controller) {
      pulls += 1;
      controller.enqueue(new Uint8Array(chunkSize).fill(0x20));
      if (close && pulls >= 40) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  return {
    stream,
    state: () => ({ pulls, cancelled }),
  };
}

test("registration creates only an unverified user and keeps protected routes closed", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  const capturedLogs = [];
  const originalConsole = {
    debug: console.debug,
    error: console.error,
    info: console.info,
    warn: console.warn,
  };
  for (const level of Object.keys(originalConsole)) {
    console[level] = (...values) => capturedLogs.push({ level, values });
  }
  t.after(() => {
    for (const [level, logger] of Object.entries(originalConsole)) {
      console[level] = logger;
    }
  });

  const input = {
    name: "Test Teacher",
    email: "teacher386@example.test",
    password,
    consents,
  };
  const response = await fixture.app.request(
    postJson("/api/auth/sign-up/email", input),
    undefined,
    fixture.bindings,
  );
  const body = await response.json();

  assert.equal(response.status, 202);
  assert.deepEqual(body, {
    status: "verification_required",
    emailDelivery: "test-only",
    resendAvailable: true,
    message: "登録を受け付けました。テスト用の確認手段で確認してください。",
  });
  assert.equal(response.headers.get("set-cookie"), null);
  assert.doesNotMatch(JSON.stringify(body), /teacher386|safe-test-password|token/iu);

  const user = await fixture.database
    .prepare("SELECT id, email, email_verified FROM user WHERE email = ?")
    .bind(input.email)
    .first();
  const account = await fixture.database
    .prepare("SELECT password FROM account WHERE user_id = ?")
    .bind(user.id)
    .first();
  const sessionsAfterSignUp = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();

  assert.equal(user.email_verified, 0);
  assert.notEqual(account.password, password);
  assert.ok(account.password.length > password.length);
  assert.equal(sessionsAfterSignUp.count, 0);
  assert.equal(fixture.deliveries.length, 1);
  assert.equal(fixture.deliveries[0].to, input.email);
  assert.equal(new URL(fixture.deliveries[0].verificationUrl).pathname, "/verify-email");
  const firstToken = tokenFrom(fixture.deliveries[0]);
  assert.match(firstToken, /^[a-f0-9]{64}$/u);
  const storedChallenge = await fixture.database
    .prepare(
      "SELECT active_token_hash, pending_token_hash, consumed_at_ms FROM email_verification_challenges WHERE user_id = ?",
    )
    .bind(user.id)
    .first();
  assert.notEqual(storedChallenge.active_token_hash, firstToken);
  assert.equal(storedChallenge.pending_token_hash, null);
  assert.equal(storedChallenge.consumed_at_ms, null);

  const duplicate = await fixture.app.request(
    postJson("/api/auth/sign-up/email", input),
    undefined,
    fixture.bindings,
  );
  assert.equal(duplicate.status, 202);
  assert.deepEqual(await duplicate.json(), body);
  const userCount = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM user")
    .first();
  assert.equal(userCount.count, 1);
  const consentRows = await fixture.database
    .prepare("SELECT * FROM consent_records ORDER BY resource_scope")
    .all();
  assert.deepEqual(
    consentRows.results.map(({ id: _id, recorded_at_ms: _recordedAt, ...row }) => row),
    [
      { user_id: user.id, purpose: "terms_privacy", resource_scope: "privacy", consent_version: consents.privacy, withdrawn_at_ms: null },
      { user_id: user.id, purpose: "terms_privacy", resource_scope: "terms", consent_version: consents.terms, withdrawn_at_ms: null },
    ],
  );
  assert.ok(consentRows.results.every((row) => Number.isSafeInteger(row.recorded_at_ms)));

  const auth = createAuthRuntime(fixture.bindings, {
    sendVerificationEmail: async (delivery) => {
      fixture.deliveries.push(delivery);
    },
  });
  const unverifiedSignIn = await auth.handler(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
  );
  const unverifiedBody = await unverifiedSignIn.text();
  assert.equal(unverifiedSignIn.status, 403);
  assert.equal(unverifiedSignIn.headers.get("set-cookie"), null);
  assert.doesNotMatch(unverifiedBody, /safe-test-password|session_token|"token"/iu);
  const sessionsAfterRejectedSignIn = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();
  assert.equal(sessionsAfterRejectedSignIn.count, 0);

  const protectedResponse = await fixture.app.request(
    new Request(`${origin}/api/v1/features`),
    undefined,
    fixture.bindings,
  );
  assert.equal(protectedResponse.status, 401);
  assert.equal((await protectedResponse.json()).code, "VERIFIED_SESSION_REQUIRED");

  const organizationResponse = await fixture.app.request(
    postJson("/api/auth/organization/create", {
      name: "Blocked Kindergarten",
      slug: "blocked-kindergarten",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(organizationResponse.status, 401);
  const organizationCount = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM organization")
    .first();
  assert.equal(organizationCount.count, 0);

  const publicSignIn = await fixture.app.request(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
    undefined,
    fixture.bindings,
  );
  const publicSignInBody = await publicSignIn.text();
  assert.equal(publicSignIn.status, 403);
  assert.doesNotMatch(publicSignInBody, /safe-test-password|session_token|"token"/iu);

  for (const method of ["GET", "HEAD"]) {
    const scan = await fixture.app.request(
      new Request(`${origin}/api/auth/verify-email`, {
        method,
        headers: { origin },
      }),
      undefined,
      fixture.bindings,
    );
    assert.equal(scan.status, 405);
  }
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT email_verified FROM user WHERE id = ?")
        .bind(user.id)
        .first()
    ).email_verified,
    0,
  );

  const verification = await fixture.app.request(
    verifyRequest(fixture.deliveries[0], "https://attacker.example/steal"),
    undefined,
    fixture.bindings,
  );
  assert.equal(verification.status, 200);
  assert.deepEqual(await verification.json(), {
    status: "verified",
    continueTo: "/",
  });
  assert.equal(verification.headers.get("set-cookie"), null);
  const sessionsAfterVerification = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM session")
    .first();
  assert.equal(sessionsAfterVerification.count, 0);

  const replay = await fixture.app.request(
    verifyRequest(fixture.deliveries[0]),
    undefined,
    fixture.bindings,
  );
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).code, "VERIFICATION_LINK_INVALID");

  const verifiedSignIn = await auth.handler(
    postJson("/api/auth/sign-in/email", {
      email: input.email,
      password,
    }),
  );
  assert.equal(verifiedSignIn.status, 200);
  const setCookie = verifiedSignIn.headers.get("set-cookie");
  assert.ok(setCookie);
  const cookie = setCookie.split(";")[0];

  const verifiedButClosedOrganization = await fixture.app.request(
    postJson(
      "/api/auth/organization/create",
      { name: "Approval Required", slug: "approval-required" },
      { cookie },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(verifiedButClosedOrganization.status, 404);
  assert.equal(
    (await verifiedButClosedOrganization.json()).code,
    "ORGANIZATION_ROUTE_NOT_AVAILABLE",
  );

  const pluginCreation = await auth.handler(
    postJson(
      "/api/auth/organization/create",
      { name: "Plugin Closed", slug: "plugin-closed" },
      { cookie },
    ),
  );
  assert.ok(pluginCreation.status >= 400);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM organization").first())
      .count,
    0,
  );

  await fixture.database
    .prepare("UPDATE user SET email_verified = 0 WHERE id = ?")
    .bind(user.id)
    .run();
  const forgedUnverifiedOrganization = await fixture.app.request(
    postJson(
      "/api/auth/organization/create",
      { name: "Still Blocked", slug: "still-blocked" },
      { cookie },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(forgedUnverifiedOrganization.status, 401);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM organization").first())
      .count,
    0,
  );

  const serializedLogs = JSON.stringify(capturedLogs);
  assert.doesNotMatch(serializedLogs, /teacher386@example\.test|safe-test-password|session_token/iu);
  assert.equal(serializedLogs.includes(firstToken), false);
});

test("public validation, origin checks and unavailable resend fail safely", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  const invalid = await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "",
      email: "invalid",
      password: "short",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(invalid.status, 400);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM user").first()).count,
    0,
  );

  for (const missingConsent of [
    undefined,
    { terms: consents.terms },
    { terms: "2000-01-01", privacy: consents.privacy },
    { terms: true, privacy: true },
  ]) {
    const rejected = await fixture.app.request(
      postJson("/api/auth/sign-up/email", {
        name: "Consent Teacher",
        email: "consent386@example.test",
        password,
        ...(missingConsent === undefined ? {} : { consents: missingConsent }),
      }),
      undefined,
      fixture.bindings,
    );
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), {
      code: "INVALID_REGISTRATION",
      message: "利用規約とプライバシーポリシーの最新版に同意してください。",
    });
  }
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM user").first()).count,
    0,
  );

  const wrongOrigin = await fixture.app.request(
    new Request(`${origin}/api/auth/sign-up/email`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "https://attacker.example",
      },
      body: JSON.stringify({
        name: "Blocked",
        email: "blocked@example.test",
        password,
      }),
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(wrongOrigin.status, 403);

  const proxiedBody = JSON.stringify({
    name: "Proxy Teacher",
    email: "proxy386@example.test",
    password,
    consents,
  });
  const proxyRequest = () =>
    new Request("http://127.0.0.1:8787/api/auth/sign-up/email", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost:5173",
      },
      body: proxiedBody,
    });
  const allowedDevelopmentProxy = await fixture.app.request(
    proxyRequest(),
    undefined,
    fixture.bindings,
  );
  assert.equal(allowedDevelopmentProxy.status, 202);

  const missingSecretVerification = await fixture.app.request(
    verifyRequest(fixture.deliveries.at(-1)),
    undefined,
    { ...fixture.bindings, AUTH_SECRET: undefined },
  );
  assert.equal(missingSecretVerification.status, 503);
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT email_verified FROM user WHERE email = ?")
        .bind("proxy386@example.test")
        .first()
    ).email_verified,
    0,
  );

  for (const bindings of [
    { ...fixture.bindings, APP_ENV: "production" },
    { ...fixture.bindings, AUTH_TRUSTED_ORIGIN: undefined },
  ]) {
    const blockedProxy = await fixture.app.request(
      proxyRequest(),
      undefined,
      bindings,
    );
    assert.equal(blockedProxy.status, 403);
  }

  const runtimeApp = createApp();
  const resend = await runtimeApp.request(
    postJson("/api/auth/send-verification-email", {
      email: "unknown@example.test",
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(resend.status, 503);
  assert.deepEqual(await resend.json(), {
    code: "EMAIL_DELIVERY_UNAVAILABLE",
    message: "確認メールの再送は現在利用できません。",
  });
});

test("resend rotates the active generation even within the same second and expiry fails closed", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "resend387@example.test";

  const registration = await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Resend Teacher",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(registration.status, 202);
  const firstDelivery = fixture.deliveries[0];

  const resend = await fixture.app.request(
    postJson("/api/auth/send-verification-email", { email, returnTo: "/welcome" }),
    undefined,
    fixture.bindings,
  );
  assert.equal(resend.status, 200);
  assert.equal(fixture.deliveries.length, 2);
  const secondDelivery = fixture.deliveries[1];
  assert.notEqual(tokenFrom(firstDelivery), tokenFrom(secondDelivery));
  assert.equal(
    new URL(secondDelivery.verificationUrl).searchParams.get("returnTo"),
    "/welcome",
  );

  const oldLink = await fixture.app.request(
    verifyRequest(firstDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(oldLink.status, 400);

  await fixture.database
    .prepare(
      "UPDATE email_verification_challenges SET active_expires_at_ms = ? WHERE email = ?",
    )
    .bind(Date.now() - 1, email)
    .run();
  const expired = await fixture.app.request(
    verifyRequest(secondDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(expired.status, 400);
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT email_verified FROM user WHERE email = ?")
        .bind(email)
        .first()
    ).email_verified,
    0,
  );
});

test("simultaneous confirmation has one winner and response loss cannot replay", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "race387@example.test";
  await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Race Teacher",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  const delivery = fixture.deliveries[0];

  const responses = await Promise.all([
    fixture.app.request(verifyRequest(delivery), undefined, fixture.bindings),
    fixture.app.request(verifyRequest(delivery), undefined, fixture.bindings),
  ]);
  assert.deepEqual(
    responses.map(({ status }) => status).sort((left, right) => left - right),
    [200, 400],
  );
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT email_verified FROM user WHERE email = ?")
        .bind(email)
        .first()
    ).email_verified,
    1,
  );

  const lostResponseRetry = await fixture.app.request(
    verifyRequest(delivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(lostResponseRetry.status, 400);
});

test("user binding mismatch aborts and rolls back challenge consumption", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "rollback387@example.test";
  await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Rollback Teacher",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  const delivery = fixture.deliveries[0];
  await fixture.database
    .prepare("UPDATE email_verification_challenges SET email = ? WHERE email = ?")
    .bind("mismatch@example.test", email)
    .run();

  const rejected = await fixture.app.request(
    verifyRequest(delivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(rejected.status, 503);
  const state = await fixture.database
    .prepare(
      `SELECT challenge.consumed_at_ms, user.email_verified
       FROM email_verification_challenges AS challenge
       JOIN user ON user.id = challenge.user_id
       WHERE user.email = ?`,
    )
    .bind(email)
    .first();
  assert.equal(state.consumed_at_ms, null);
  assert.equal(state.email_verified, 0);
});

test("delivery failure preserves the prior active link", async (t) => {
  let failNext = false;
  const fixture = await createFixture({
    onDelivery: async () => {
      if (failNext) throw new Error("synthetic delivery failure");
    },
  });
  t.after(() => fixture.miniflare.dispose());
  const email = "delivery-failure387@example.test";
  await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Delivery Teacher",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  const priorDelivery = fixture.deliveries[0];
  failNext = true;
  const failedResend = await withoutExpectedServerError(() =>
    fixture.app.request(
      postJson("/api/auth/send-verification-email", { email }),
      undefined,
      fixture.bindings,
    ),
  );
  assert.equal(failedResend.status, 200);
  assert.deepEqual(await failedResend.json(), { status: "accepted" });

  const priorStillWorks = await fixture.app.request(
    verifyRequest(priorDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(priorStillWorks.status, 200);
});

test("a pending resend cannot reactivate after the prior link verifies", async (t) => {
  let releaseDelivery;
  let deliveryCount = 0;
  const blockedDelivery = new Promise((resolve) => {
    releaseDelivery = resolve;
  });
  const fixture = await createFixture({
    onDelivery: async () => {
      deliveryCount += 1;
      if (deliveryCount === 2) await blockedDelivery;
    },
  });
  t.after(() => fixture.miniflare.dispose());
  const email = "resend-confirm-race387@example.test";
  await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Resend Race Teacher",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  const activeDelivery = fixture.deliveries[0];
  const resendPromise = fixture.app.request(
    postJson("/api/auth/send-verification-email", { email }),
    undefined,
    fixture.bindings,
  );
  while (fixture.deliveries.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
  const pendingDelivery = fixture.deliveries[1];

  const verified = await fixture.app.request(
    verifyRequest(activeDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(verified.status, 200);
  releaseDelivery();
  const resend = await withoutExpectedServerError(() => resendPromise);
  assert.equal(resend.status, 200);
  assert.deepEqual(await resend.json(), { status: "accepted" });

  const pendingRejected = await fixture.app.request(
    verifyRequest(pendingDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(pendingRejected.status, 400);
});

test("concurrent resends keep only the newest pending generation active", async (t) => {
  const releases = [];
  let deliveryCount = 0;
  const fixture = await createFixture({
    onDelivery: async () => {
      deliveryCount += 1;
      if (deliveryCount <= 1) return;
      await new Promise((resolve) => releases.push(resolve));
    },
  });
  t.after(() => fixture.miniflare.dispose());
  const email = "concurrent-resend387@example.test";
  await fixture.app.request(
    postJson("/api/auth/sign-up/email", {
      name: "Concurrent Resend",
      email,
      password,
      consents,
    }),
    undefined,
    fixture.bindings,
  );
  const initialDelivery = fixture.deliveries[0];

  const firstResend = fixture.app.request(
    postJson("/api/auth/send-verification-email", { email }),
    undefined,
    fixture.bindings,
  );
  while (releases.length < 1) await new Promise((resolve) => setTimeout(resolve, 0));
  const firstResendDelivery = fixture.deliveries[1];
  const secondResend = fixture.app.request(
    postJson("/api/auth/send-verification-email", { email }),
    undefined,
    fixture.bindings,
  );
  while (releases.length < 2) await new Promise((resolve) => setTimeout(resolve, 0));
  const secondResendDelivery = fixture.deliveries[2];

  releases[1]();
  assert.equal((await secondResend).status, 200);
  releases[0]();
  const firstResponse = await withoutExpectedServerError(() => firstResend);
  assert.equal(firstResponse.status, 200);
  assert.deepEqual(await firstResponse.json(), { status: "accepted" });

  for (const invalidDelivery of [initialDelivery, firstResendDelivery]) {
    const rejected = await fixture.app.request(
      verifyRequest(invalidDelivery),
      undefined,
      fixture.bindings,
    );
    assert.equal(rejected.status, 400);
  }
  const accepted = await fixture.app.request(
    verifyRequest(secondResendDelivery),
    undefined,
    fixture.bindings,
  );
  assert.equal(accepted.status, 200);
});

test("email and trusted source rate limits reject without revealing state or sending", async (t) => {
  const nowMs = Date.now();
  t.mock.method(Date, "now", () => nowMs);
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "RateLimit387@example.test";
  const headers = { "cf-connecting-ip": "203.0.113.7" };

  const registration = await fixture.app.request(
    postJson(
      "/api/auth/sign-up/email",
      { name: "Rate Limit Teacher", email, password, consents },
      headers,
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(registration.status, 202);

  for (let attempt = 1; attempt < AUTH_EMAIL_RATE_LIMIT.limit; attempt += 1) {
    const resend = await fixture.app.request(
      postJson(
        "/api/auth/send-verification-email",
        { email: ` ${email.toUpperCase()} ` },
        headers,
      ),
      undefined,
      fixture.bindings,
    );
    assert.equal(resend.status, 200);
    assert.deepEqual(await resend.json(), { status: "accepted" });
  }
  assert.equal(fixture.deliveries.length, AUTH_EMAIL_RATE_LIMIT.limit);

  const emailLimited = await fixture.app.request(
    postJson(
      "/api/auth/send-verification-email",
      { email },
      headers,
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(emailLimited.status, 200);
  assert.deepEqual(await emailLimited.json(), { status: "accepted" });
  assert.equal(fixture.deliveries.length, AUTH_EMAIL_RATE_LIMIT.limit);

  const sourceHeaders = { "cf-connecting-ip": "203.0.113.8" };
  for (let index = 0; index < AUTH_SOURCE_RATE_LIMIT.limit; index += 1) {
    const sourceLimitedRegistration = await fixture.app.request(
      postJson(
        "/api/auth/sign-up/email",
        {
          name: `Source ${index}`,
          email: `source-${index}@example.test`,
          password,
          consents,
        },
        sourceHeaders,
      ),
      undefined,
      fixture.bindings,
    );
    assert.equal(sourceLimitedRegistration.status, 202);
  }
  const sourceLimited = await fixture.app.request(
    postJson(
      "/api/auth/sign-up/email",
      { name: "Source Blocked", email: "source-blocked@example.test", password, consents },
      { ...sourceHeaders, "x-forwarded-for": "198.51.100.42" },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(sourceLimited.status, 202);
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT COUNT(*) AS count FROM user WHERE email = ?")
        .bind("source-blocked@example.test")
        .first()
    ).count,
    0,
  );

  const rows = await fixture.database
    .prepare("SELECT dimension, key_hash FROM auth_rate_limit_counters")
    .all();
  assert.ok(rows.results.length >= 2);
  for (const row of rows.results) {
    assert.match(row.key_hash, /^[a-f0-9]{64}$/u);
    assert.equal(row.key_hash.includes("ratelimit387"), false);
    assert.equal(row.key_hash.includes("203.0.113"), false);
  }
  assert.equal(
    trustedAuthRequestSource(
      new Request(origin, {
        headers: { "x-forwarded-for": "198.51.100.42" },
      }),
    ),
    "unknown",
  );
});

test("valid unknown and verified email requests share the generic acceptance response", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const headers = { "cf-connecting-ip": "203.0.113.11" };
  const unknown = await fixture.app.request(
    postJson(
      "/api/auth/send-verification-email",
      { email: "unknown-state@example.test" },
      headers,
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(unknown.status, 200);
  assert.deepEqual(await unknown.json(), { status: "accepted" });
  assert.equal(fixture.deliveries.length, 0);

  const email = "verified-state@example.test";
  const registration = await fixture.app.request(
    postJson(
      "/api/auth/sign-up/email",
      { name: "Verified State", email, password, consents },
      headers,
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(registration.status, 202);
  const verified = await fixture.app.request(
    verifyRequest(fixture.deliveries[0]),
    undefined,
    fixture.bindings,
  );
  assert.equal(verified.status, 200);

  const resend = await fixture.app.request(
    postJson("/api/auth/send-verification-email", { email }, headers),
    undefined,
    fixture.bindings,
  );
  assert.equal(resend.status, 200);
  assert.deepEqual(await resend.json(), { status: "accepted" });

  const duplicate = await fixture.app.request(
    postJson(
      "/api/auth/sign-up/email",
      { name: "Verified State Again", email: email.toUpperCase(), password, consents },
      headers,
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(duplicate.status, 202);
  assert.deepEqual(await duplicate.json(), {
    status: "verification_required",
    emailDelivery: "test-only",
    resendAvailable: true,
    message: "登録を受け付けました。テスト用の確認手段で確認してください。",
  });
  assert.equal(fixture.deliveries.length, 1);
});

test("rate limit windows recover and concurrent requests have one atomic quota", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const firstWindow = 1_000;
  const attempts = await Promise.all(
    Array.from({ length: AUTH_EMAIL_RATE_LIMIT.limit + 3 }, (_, index) =>
      consumeAuthEmailRateLimit({
        database: fixture.database,
        email: "concurrent-rate-limit@example.test",
        source: `203.0.113.${index + 10}`,
        secret,
        nowMs: firstWindow,
      }),
    ),
  );
  assert.equal(
    attempts.filter(({ allowed }) => allowed).length,
    AUTH_EMAIL_RATE_LIMIT.limit,
  );
  assert.equal(
    attempts.filter(({ allowed }) => !allowed).length,
    3,
  );

  const recovered = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "concurrent-rate-limit@example.test",
    source: "203.0.113.10",
    secret,
    nowMs: AUTH_EMAIL_RATE_LIMIT.windowMs + 1_000,
  });
  assert.equal(recovered.allowed, true);

  const newerWindow = AUTH_EMAIL_RATE_LIMIT.windowMs + 1_000;
  const oldWindow = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "concurrent-rate-limit@example.test",
    source: "203.0.113.10",
    secret,
    nowMs: firstWindow,
  });
  assert.equal(oldWindow.allowed, false);
  const newestWindow = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "concurrent-rate-limit@example.test",
    source: "203.0.113.10",
    secret,
    nowMs: newerWindow,
  });
  assert.equal(newestWindow.allowed, true);
});

test("source exhaustion does not create counters for attacker-chosen emails", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const source = "203.0.113.12";
  for (let index = 0; index < AUTH_SOURCE_RATE_LIMIT.limit; index += 1) {
    const result = await consumeAuthEmailRateLimit({
      database: fixture.database,
      email: `source-exhaustion-${index}@example.test`,
      source,
      secret,
      nowMs: 1_000,
    });
    assert.equal(result.allowed, true);
  }
  const before = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters")
    .first();
  const blocked = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "random-attacker-email@example.test",
    source,
    secret,
    nowMs: 1_000,
  });
  assert.equal(blocked.allowed, false);
  const after = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters")
    .first();
  assert.equal(after.count, before.count);
});

test("rate limit cleanup is bounded and retains the current and prior two windows", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const windowMs = AUTH_EMAIL_RATE_LIMIT.windowMs;
  const currentWindowStart = windowMs * 5;
  const cutoff = currentWindowStart - windowMs * 2;
  const insert = fixture.database.prepare(
    "INSERT INTO auth_rate_limit_counters (dimension, key_hash, window_start_ms, request_count) VALUES ('email', ?, ?, 1)",
  );
  const expiredRows = [];
  for (const [windowStart, base] of [
    [currentWindowStart - windowMs * 3, 0],
    [currentWindowStart - windowMs * 4, 1_000],
    [currentWindowStart - windowMs * 5, 2_000],
  ]) {
    for (let index = 0; index < 44; index += 1) {
      expiredRows.push(
        insert.bind(
          `${(base + index).toString(16).padStart(64, "0")}`,
          windowStart,
        ),
      );
    }
  }
  for (let offset = 0; offset < expiredRows.length; offset += 50) {
    await fixture.database.batch(expiredRows.slice(offset, offset + 50));
  }
  await fixture.database.batch(
    [
      currentWindowStart - windowMs * 2,
      currentWindowStart - windowMs,
      currentWindowStart,
    ].map((windowStart, index) =>
      insert.bind(`${(10_000 + index).toString(16).padStart(64, "0")}`, windowStart),
    ),
  );

  const before = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters WHERE window_start_ms < ?")
    .bind(cutoff)
    .first();
  assert.equal(before.count, 132);
  const cleanupPlan = await fixture.database
    .prepare(
      `EXPLAIN QUERY PLAN
         SELECT rowid
           FROM auth_rate_limit_counters INDEXED BY auth_rate_limit_counters_window_start_idx
          WHERE window_start_ms < ?
          ORDER BY window_start_ms ASC
          LIMIT ?`,
    )
    .bind(cutoff, AUTH_RATE_LIMIT_CLEANUP_MAX_ROWS)
    .all();
  const cleanupPlanDetails = cleanupPlan.results.map(({ detail }) => detail);
  assert.ok(
    cleanupPlanDetails.some((detail) =>
      /USING (?:COVERING )?INDEX auth_rate_limit_counters_window_start_idx/u.test(detail),
    ),
    cleanupPlanDetails.join(" | "),
  );
  assert.equal(
    cleanupPlanDetails.some((detail) => /USE TEMP B-TREE FOR ORDER BY/u.test(detail)),
    false,
  );

  const first = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "cleanup-cardinality@example.test",
    source: "203.0.113.14",
    secret,
    nowMs: currentWindowStart + 1_000,
  });
  assert.equal(first.allowed, true);

  const afterFirst = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters WHERE window_start_ms < ?")
    .bind(cutoff)
    .first();
  assert.equal(afterFirst.count, 4);
  for (const [windowStart, expectedCount] of [
    [currentWindowStart - windowMs * 2, 1],
    [currentWindowStart - windowMs, 1],
    [currentWindowStart, 3],
  ]) {
    const retained = await fixture.database
      .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters WHERE window_start_ms = ?")
      .bind(windowStart)
      .first();
    assert.equal(retained.count, expectedCount);
  }

  const second = await consumeAuthEmailRateLimit({
    database: fixture.database,
    email: "cleanup-cardinality@example.test",
    source: "203.0.113.14",
    secret,
    nowMs: currentWindowStart + 1_000,
  });
  assert.equal(second.allowed, true);
  const afterSecond = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM auth_rate_limit_counters WHERE window_start_ms < ?")
    .bind(cutoff)
    .first();
  assert.equal(afterSecond.count, 0);
});

test("malformed rate-limit results fail closed", async () => {
  const statement = { bind() { return statement; } };
  const malformedDatabase = {
    prepare() {
      return statement;
    },
    async batch() {
      return [
        { success: true, results: [] },
        { success: true, results: [] },
        { success: true, results: [] },
        {
          success: true,
          results: [{ window_start_ms: 0, request_count: Number.MAX_SAFE_INTEGER + 1 }],
        },
        { success: true, results: [] },
      ];
    },
  };
  await assert.rejects(
    consumeAuthEmailRateLimit({
      database: malformedDatabase,
      email: "malformed-result@example.test",
      source: "203.0.113.13",
      secret,
      nowMs: 1_000,
    }),
    /AUTH_RATE_LIMIT_RESULT_INVALID/u,
  );
});

test("cleanup failure fails closed before invoking the delivery adapter", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const unavailableDatabase = {
    prepare() {
      return { bind() { return this; } };
    },
    async batch() {
      return [{ success: false, results: [] }];
    },
  };
  const response = await fixture.app.request(
    postJson(
      "/api/auth/sign-up/email",
      {
        name: "Unavailable Limiter",
        email: "unavailable-rate-limit@example.test",
        password,
        consents,
      },
      { "cf-connecting-ip": "203.0.113.9" },
    ),
    undefined,
    { ...fixture.bindings, DB: unavailableDatabase },
  );
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    code: "AUTH_RUNTIME_UNAVAILABLE",
    message: "認証サービスを現在利用できません。",
  });
  assert.equal(fixture.deliveries.length, 0);
});

test("registration body limit stops streaming input before buffering the full body", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  for (const headers of [{}, { "content-length": "1" }]) {
    const source = oversizedStream({ close: true });
    const response = await fixture.app.request(
      postStream("/api/auth/sign-up/email", source.stream, headers),
      undefined,
      fixture.bindings,
    );
    assert.equal(response.status, 400);
    assert.equal(source.state().cancelled, true);
    assert.ok(source.state().pulls < 40);
  }

  const oneLargeChunk = oversizedStream({ close: true, chunkSize: 4_097 });
  const largeResponse = await fixture.app.request(
    postStream("/api/auth/sign-up/email", oneLargeChunk.stream),
    undefined,
    fixture.bindings,
  );
  assert.equal(largeResponse.status, 400);
  assert.equal(oneLargeChunk.state().cancelled, true);
  assert.ok(oneLargeChunk.state().pulls <= 2);

  const neverEnding = oversizedStream({ chunkSize: 4_097 });
  const neverEndingResponse = await fixture.app.request(
    postStream("/api/auth/sign-up/email", neverEnding.stream),
    undefined,
    fixture.bindings,
  );
  assert.equal(neverEndingResponse.status, 400);
  assert.equal(neverEnding.state().cancelled, true);
  assert.ok(neverEnding.state().pulls <= 2);

  const prefix = JSON.stringify({
    name: "Boundary",
    email: "boundary@example.test",
    password,
    consents,
    pad: "",
  });
  const exactBody = prefix.replace('""}', `"${"x".repeat(4_096 - prefix.length)}"}`);
  assert.equal(new TextEncoder().encode(exactBody).byteLength, 4_096);
  const boundaryResponse = await fixture.app.request(
    postStream(
      "/api/auth/sign-up/email",
      new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(exactBody));
          controller.close();
        },
      }),
      { "content-length": "4096" },
    ),
    undefined,
    fixture.bindings,
  );
  assert.equal(boundaryResponse.status, 202);
});

test("Wrangler bundle runs registration inside workerd with local D1", async (t) => {
  const bundle = await readFile(
    new URL("../dist/test-worker/index.js", import.meta.url),
    "utf8",
  );
  const textBinding = (value) => ({ type: "text", value });
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "registration-worker-test",
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: { "index.js": { type: "esm", contents: bundle } },
          },
          env: {
            DB: { type: "d1", name: "registration-worker-test" },
            APP_ENV: textBinding("test"),
            AUTH_EMAIL_DELIVERY: textBinding("unavailable"),
            AUTH_SECRET: textBinding(secret),
          },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyAuthMigrations(database);

  const response = await miniflare.dispatchFetch(
    `${origin}/api/auth/sign-up/email`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({
      name: "Workerd Teacher",
      email: "workerd386@example.test",
      password,
      consents,
      }),
    },
  );
  assert.equal(response.status, 202);
  assert.deepEqual(await response.json(), {
    status: "verification_required",
    emailDelivery: "unavailable",
    resendAvailable: false,
    message: "登録を受け付けました。確認メールの配送は現在準備中です。",
  });
  const user = await database
    .prepare("SELECT email_verified FROM user WHERE email = ?")
    .bind("workerd386@example.test")
    .first();
  assert.equal(user.email_verified, 0);
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});

test("test-delivery Wrangler bundle verifies exactly once inside workerd with local D1", async (t) => {
  const bundle = await readFile(
    new URL("../dist/email-test-worker/test-entry.js", import.meta.url),
    "utf8",
  );
  const textBinding = (value) => ({ type: "text", value });
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "email-verification-worker-test",
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: { "index.js": { type: "esm", contents: bundle } },
          },
          env: {
            DB: { type: "d1", name: "email-verification-worker-test" },
            APP_ENV: textBinding("test"),
            AUTH_EMAIL_DELIVERY: textBinding("test-only"),
            AUTH_SECRET: textBinding(secret),
          },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyAuthMigrations(database);
  await database
    .prepare(
      "CREATE TABLE email_test_deliveries (email text NOT NULL, verification_url text NOT NULL)",
    )
    .run();

  const email = "workerd-verify387@example.test";
  const registration = await miniflare.dispatchFetch(
    `${origin}/api/auth/sign-up/email`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ name: "Workerd Verify", email, password, consents }),
    },
  );
  assert.equal(registration.status, 202);
  assert.equal((await registration.json()).emailDelivery, "test-only");
  const captured = await database
    .prepare("SELECT verification_url FROM email_test_deliveries WHERE email = ?")
    .bind(email)
    .first();
  const token = new URL(captured.verification_url).searchParams.get("token");
  assert.match(token, /^[a-f0-9]{64}$/u);

  const scan = await miniflare.dispatchFetch(`${origin}/api/auth/verify-email`, {
    method: "GET",
    headers: { origin },
  });
  assert.equal(scan.status, 405);
  const verification = await miniflare.dispatchFetch(
    `${origin}/api/auth/verify-email`,
    {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ token, returnTo: "/" }),
    },
  );
  assert.equal(verification.status, 200);
  assert.equal(verification.headers.get("set-cookie"), null);
  const replay = await miniflare.dispatchFetch(`${origin}/api/auth/verify-email`, {
    method: "POST",
    headers: { "content-type": "application/json", origin },
    body: JSON.stringify({ token, returnTo: "/" }),
  });
  assert.equal(replay.status, 400);
  assert.deepEqual(
    await database
      .prepare(
        "SELECT email_verified, (SELECT COUNT(*) FROM session) AS session_count FROM user WHERE email = ?",
      )
      .bind(email)
      .first(),
    { email_verified: 1, session_count: 0 },
  );
});
