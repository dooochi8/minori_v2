import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { withOverrides } from "./helpers/failing-bindings.mjs";
import { assertAuthenticated, assertSessionRejected, assertSignedOut } from "./helpers/session-assertions.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-388";

async function createFixture() {
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "session-test",
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name: "session-test" } },
      },
    }],
  });
  const database = await miniflare.getD1Database("DB");
  for (const name of [
    "0003_better-auth-organization.sql",
    "0004_email-verification-challenges.sql",
    "0005_quick_wallflower.sql",
    "0008_auth-email-rate-limits.sql",
    "0022_consent-records.sql",
    "0025_two-factor.sql",
    "0033_account-deletion.sql",
  ]) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const deliveries = [];
  const app = createApp({
    sendVerificationEmail: async (delivery) => deliveries.push(delivery),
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

function request(path, { body, cookie, method = body ? "POST" : "GET", requestOrigin = origin } = {}) {
  const headers = new Headers({ origin: requestOrigin, "cf-connecting-ip": nextSourceAddress() });
  if (body) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  const init = {
    method,
    headers,
  };
  if (body) init.body = JSON.stringify(body);
  return new Request(`${origin}${path}`, init);
}

async function createVerifiedUser(fixture, email) {
  const registration = await fixture.app.request(
    request("/api/auth/sign-up/email", {
      body: { name: "Session Teacher", email, password, consents },
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(registration.status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  const verification = await fixture.app.request(
    request("/api/auth/verify-email", { body: { token, returnTo: "/login" } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(verification.status, 200);
}

async function signIn(fixture, email) {
  const response = await fixture.app.request(
    request("/api/auth/sign-in/email", { body: { email, password } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(response.status, 200);
  return response.headers.get("set-cookie")?.split(";")[0];
}

test("verified user signs in, restores the session, and signs out without exposing a token", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "session388@example.test";
  await createVerifiedUser(fixture, email);

  const signIn = await fixture.app.request(
    request("/api/auth/sign-in/email", { body: { email, password } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(signIn.status, 200);
  const signInBody = await signIn.json();
  const user = await fixture.database
    .prepare("SELECT id FROM user WHERE email = ?")
    .bind(email)
    .first();
  assert.deepEqual(signInBody, {
    status: "authenticated",
    user: { id: user.id, name: "Session Teacher", email },
  });
  assert.doesNotMatch(JSON.stringify(signInBody), /token/iu);
  const cookie = signIn.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const setCookie = signIn.headers.get("set-cookie") ?? "";
  assert.match(setCookie, /HttpOnly/iu);
  assert.match(setCookie, /SameSite=Lax/iu);

  const restored = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(restored.status, 200);
  assert.deepEqual(await restored.json(), signInBody);
  assert.equal(restored.headers.get("set-cookie"), null);

  const signOut = await fixture.app.request(
    request("/api/auth/sign-out", { body: {}, cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(signOut.status, 200);
  assert.deepEqual(await signOut.json(), { status: "signed_out" });
  assert.match(signOut.headers.get("set-cookie") ?? "", /Max-Age=0/iu);

  const rejected = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  await assertSignedOut(rejected);
});

test("get-session reports a visitor without a session as signed out, not as an error", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  for (const cookie of [undefined, "better-auth.session_token=unknown.signature"]) {
    const response = await fixture.app.request(
      request("/api/auth/get-session", { cookie }),
      undefined,
      fixture.bindings,
    );
    await assertSignedOut(response);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(response.headers.get("set-cookie"), null);
  }
});

test("a session check that fails is reported as 503, not as a signed-out visitor", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "session674@example.test";
  await createVerifiedUser(fixture, email);
  const cookie = await signIn(fixture, email);
  await fixture.database.prepare("ALTER TABLE session RENAME TO session_unreachable").run();

  const unavailable = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).code, "SESSION_UNAVAILABLE");
  assert.equal(unavailable.headers.get("cache-control"), "no-store");
  assert.equal(unavailable.headers.get("set-cookie"), null);

  for (const [path, body] of [
    ["/api/auth/session/activity", {}],
    ["/api/auth/revoke-all", { password }],
    ["/api/auth/two-factor/status", undefined],
    ["/api/auth/two-factor/verify-totp", { code: "123456" }],
    ["/api/auth/organization/list", undefined],
    ["/api/v1/features", undefined],
  ]) {
    const response = await fixture.app.request(
      request(path, { body, cookie }),
      undefined,
      fixture.bindings,
    );
    assert.equal(response.status, 503, path);
    assert.equal((await response.json()).code, "SESSION_UNAVAILABLE", path);
  }

  await fixture.database.prepare("ALTER TABLE session_unreachable RENAME TO session").run();
  const recovered = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  await assertAuthenticated(recovered, "the session survives the outage");
});

async function sessionCount(fixture) {
  return (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count;
}

async function postAuth(fixture, path, body, cookie) {
  return fixture.app.request(request(path, { body, cookie }), undefined, fixture.bindings);
}

async function assertUnavailable(response, code, label) {
  assert.equal(response.status, 503, label);
  assert.equal((await response.json()).code, code, label);
  assert.equal(response.headers.get("cache-control"), "no-store", label);
  assert.equal(response.headers.get("set-cookie"), null, label);
}

test("sign-in reports an auth store outage as 503 and keeps wrong passwords as 401", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "signin800@example.test";
  await createVerifiedUser(fixture, email);

  for (const table of ["account", "user"]) {
    await fixture.database.prepare(`ALTER TABLE ${table} RENAME TO ${table}_unreachable`).run();
    for (const candidate of [password, "wrong-test-password-800"]) {
      await assertUnavailable(
        await postAuth(fixture, "/api/auth/sign-in/email", { email, password: candidate }),
        "SIGN_IN_UNAVAILABLE",
        `${table} outage`,
      );
    }
    await fixture.database.prepare(`ALTER TABLE ${table}_unreachable RENAME TO ${table}`).run();
  }
  assert.equal(await sessionCount(fixture), 0);

  for (const body of [
    { email, password: "wrong-test-password-800" },
    { email: "unknown800@example.test", password },
  ]) {
    const rejected = await postAuth(fixture, "/api/auth/sign-in/email", body);
    assert.equal(rejected.status, 401, body.email);
    assert.equal((await rejected.json()).code, "SIGN_IN_REJECTED", body.email);
    assert.equal(rejected.headers.get("set-cookie"), null, body.email);
  }
  assert.equal(await sessionCount(fixture), 0);

  const recovered = await postAuth(fixture, "/api/auth/sign-in/email", { email, password });
  assert.equal(recovered.status, 200);
  assert.equal(await sessionCount(fixture), 1);
});

test("revoke-all reports a password check outage as 503 and keeps wrong passwords as 403", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "revoke800@example.test";
  await createVerifiedUser(fixture, email);
  const firstCookie = await signIn(fixture, email);
  const secondCookie = await signIn(fixture, email);

  await fixture.database.prepare("ALTER TABLE account RENAME TO account_unreachable").run();
  for (const candidate of [password, "wrong-test-password-800"]) {
    await assertUnavailable(
      await postAuth(fixture, "/api/auth/revoke-all", { password: candidate }, firstCookie),
      "REAUTHENTICATION_UNAVAILABLE",
      "account outage",
    );
  }
  await fixture.database.prepare("ALTER TABLE account_unreachable RENAME TO account").run();
  assert.equal(await sessionCount(fixture), 2);

  const rejected = await postAuth(fixture, "/api/auth/revoke-all", { password: "wrong-test-password-800" }, firstCookie);
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, "REAUTHENTICATION_FAILED");
  assert.equal(await sessionCount(fixture), 2);

  const revoked = await postAuth(fixture, "/api/auth/revoke-all", { password }, secondCookie);
  assert.equal(revoked.status, 200);
  assert.equal(await sessionCount(fixture), 0);
});

test("session mutations reject a mismatched origin without changing sessions", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "origin388@example.test";
  await createVerifiedUser(fixture, email);
  const cookie = await signIn(fixture, email);
  const before = await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first();

  for (const [path, body] of [
    ["/api/auth/sign-in/email", { email, password }],
    ["/api/auth/sign-out", {}],
    ["/api/auth/session/activity", {}],
    ["/api/auth/revoke-all", { password }],
  ]) {
    const response = await fixture.app.request(
      request(path, {
        body,
        cookie,
        requestOrigin: "https://attacker.example",
      }),
      undefined,
      fixture.bindings,
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "UNTRUSTED_ORIGIN");
  }
  const after = await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first();
  assert.equal(after.count, before.count);
});

test("Hono経由のsign-inは未確認ユーザーを拒否しSessionとCookieを残さない", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "unverified-entry388@example.test";
  const registration = await fixture.app.request(
    request("/api/auth/sign-up/email", {
      body: { name: "Unverified Teacher", email, password, consents },
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(registration.status, 202);

  const signIn = await fixture.app.request(
    request("/api/auth/sign-in/email", { body: { email, password } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(signIn.status, 403);
  assert.equal(signIn.headers.get("set-cookie"), null);
  assert.doesNotMatch(await signIn.text(), /token|session/iu);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});

test("session polling does not count as activity and idle and absolute boundaries fail closed", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "boundaries388@example.test";
  await createVerifiedUser(fixture, email);
  const cookie = await signIn(fixture, email);
  const initial = await fixture.database
    .prepare("SELECT id, created_at, updated_at FROM session")
    .first();

  for (let index = 0; index < 3; index += 1) {
    const poll = await fixture.app.request(
      request("/api/auth/get-session", { cookie }),
      undefined,
      fixture.bindings,
    );
    await assertAuthenticated(poll);
  }
  const afterPoll = await fixture.database
    .prepare("SELECT updated_at FROM session WHERE id = ?")
    .bind(initial.id)
    .first();
  assert.equal(afterPoll.updated_at, initial.updated_at);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1_000;
  const beforeIdleBoundary = Date.now();
  await fixture.database
    .prepare("UPDATE session SET updated_at = ? WHERE id = ?")
    .bind(beforeIdleBoundary - fourteenDaysMs + 1_000, initial.id)
    .run();
  const validBeforeIdleBoundary = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  await assertAuthenticated(validBeforeIdleBoundary);

  await fixture.database
    .prepare("UPDATE session SET updated_at = ? WHERE id = ?")
    .bind(Date.now() - fourteenDaysMs, initial.id)
    .run();
  const protectedAfterIdle = await fixture.app.request(
    request("/api/v1/features", { cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(protectedAfterIdle.status, 401);
  const idleExpired = await fixture.app.request(
    request("/api/auth/get-session", { cookie }),
    undefined,
    fixture.bindings,
  );
  await assertSignedOut(idleExpired);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );

  const secondCookie = await signIn(fixture, email);
  const current = await fixture.database.prepare("SELECT id FROM session").first();
  const thirtyDaysMs = 30 * 24 * 60 * 60 * 1_000;
  const beforeAbsoluteBoundary = Date.now();
  await fixture.database
    .prepare("UPDATE session SET created_at = ?, updated_at = ? WHERE id = ?")
    .bind(
      beforeAbsoluteBoundary - thirtyDaysMs + 1_000,
      beforeAbsoluteBoundary,
      current.id,
    )
    .run();
  const validBeforeAbsoluteBoundary = await fixture.app.request(
    request("/api/auth/get-session", { cookie: secondCookie }),
    undefined,
    fixture.bindings,
  );
  await assertAuthenticated(validBeforeAbsoluteBoundary);
  await fixture.database
    .prepare("UPDATE session SET created_at = ?, updated_at = ? WHERE id = ?")
    .bind(Date.now() - thirtyDaysMs, Date.now(), current.id)
    .run();
  const absoluteExpired = await fixture.app.request(
    request("/api/auth/get-session", { cookie: secondCookie }),
    undefined,
    fixture.bindings,
  );
  await assertSessionRejected(absoluteExpired, "SESSION_EXPIRED");
});

test("explicit activity extends idle use but cannot recreate a revoked session", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "activity388@example.test";
  await createVerifiedUser(fixture, email);
  const cookie = await signIn(fixture, email);
  const session = await fixture.database
    .prepare("SELECT id, updated_at FROM session")
    .first();

  const activity = await fixture.app.request(
    request("/api/auth/session/activity", { body: {}, cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(activity.status, 200);
  assert.equal((await activity.json()).status, "active");
  const touched = await fixture.database
    .prepare("SELECT updated_at FROM session WHERE id = ?")
    .bind(session.id)
    .first();
  assert.ok(touched.updated_at >= session.updated_at);

  await fixture.database.prepare("DELETE FROM session WHERE id = ?").bind(session.id).run();
  const afterRevocation = await fixture.app.request(
    request("/api/auth/session/activity", { body: {}, cookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(afterRevocation.status, 401);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});

test("activity reports a session that ends between the check and the record as signed out", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "activity921@example.test";
  await createVerifiedUser(fixture, email);
  const cookie = await signIn(fixture, email);
  const signOutBeforeRecord = (statement) => withOverrides(statement, {
    bind: (original) => (...values) => signOutBeforeRecord(original.bind(...values)),
    run: (original) => async () => {
      await fixture.database.prepare("DELETE FROM session").run();
      return original.run();
    },
  });
  const database = withOverrides(fixture.database, {
    prepare: (original) => (query) => {
      const statement = original.prepare(query);
      return query.startsWith("UPDATE session SET updated_at") ? signOutBeforeRecord(statement) : statement;
    },
  });

  const response = await fixture.app.request(
    request("/api/auth/session/activity", { body: {}, cookie }),
    undefined,
    { ...fixture.bindings, DB: database },
  );
  assert.equal(response.status, 401);
  assert.equal((await response.json()).code, "AUTHENTICATED_SESSION_REQUIRED");
  assert.equal(await sessionCount(fixture), 0);
});

test("revoke-all requires the current password and invalidates every session", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "revoke388@example.test";
  await createVerifiedUser(fixture, email);
  const firstCookie = await signIn(fixture, email);
  const secondCookie = await signIn(fixture, email);

  const rejected = await fixture.app.request(
    request("/api/auth/revoke-all", {
      body: { password: "wrong-test-password-388" },
      cookie: firstCookie,
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(rejected.status, 403);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    2,
  );

  const revoked = await fixture.app.request(
    request("/api/auth/revoke-all", { body: { password }, cookie: firstCookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(revoked.status, 200);
  assert.deepEqual(await revoked.json(), { status: "all_sessions_revoked" });
  assert.match(revoked.headers.get("set-cookie") ?? "", /Max-Age=0/iu);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
  for (const cookie of [firstCookie, secondCookie]) {
    const restore = await fixture.app.request(
      request("/api/auth/get-session", { cookie }),
      undefined,
      fixture.bindings,
    );
    await assertSignedOut(restore);
  }
});

test("account lifecycle is required and inactive accounts cannot sign in, restore, touch, or revoke", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "lifecycle388@example.test";
  await createVerifiedUser(fixture, email);
  const user = await fixture.database
    .prepare("SELECT id FROM user WHERE email = ?")
    .bind(email)
    .first();
  assert.equal(
    (
      await fixture.database
        .prepare("SELECT status FROM user_account_states WHERE user_id = ?")
        .bind(user.id)
        .first()
    ).status,
    "active",
  );
  const firstCookie = await signIn(fixture, email);
  const secondCookie = await signIn(fixture, email);

  await fixture.database
    .prepare("UPDATE user_account_states SET status = 'suspended', version = version + 1, updated_at_ms = ? WHERE user_id = ?")
    .bind(Date.now(), user.id)
    .run();
  for (const [path, body, cookie] of [
    ["/api/auth/get-session", undefined, firstCookie],
    ["/api/auth/session/activity", {}, secondCookie],
    ["/api/auth/revoke-all", { password }, secondCookie],
  ]) {
    const response = await fixture.app.request(
      request(path, { body, cookie }),
      undefined,
      fixture.bindings,
    );
    assert.equal(response.status, 401);
  }
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );

  await fixture.database
    .prepare("DELETE FROM user_account_states WHERE user_id = ?")
    .bind(user.id)
    .run();
  const missingStateSignIn = await fixture.app.request(
    request("/api/auth/sign-in/email", { body: { email, password } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(missingStateSignIn.status, 403);
  assert.equal(missingStateSignIn.headers.get("set-cookie"), null);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});

test("inactive sign-in revokes older device sessions before an account can reactivate", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "inactive-signin388@example.test";
  await createVerifiedUser(fixture, email);
  const user = await fixture.database
    .prepare("SELECT id FROM user WHERE email = ?")
    .bind(email)
    .first();
  const oldCookies = [await signIn(fixture, email), await signIn(fixture, email)];

  await fixture.database
    .prepare("UPDATE user_account_states SET status = 'suspended', version = version + 1, updated_at_ms = ? WHERE user_id = ?")
    .bind(Date.now(), user.id)
    .run();
  const rejected = await fixture.app.request(
    request("/api/auth/sign-in/email", { body: { email, password } }),
    undefined,
    fixture.bindings,
  );
  assert.equal(rejected.status, 403);
  assert.equal(rejected.headers.get("set-cookie"), null);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );

  await fixture.database
    .prepare("UPDATE user_account_states SET status = 'active', version = version + 1, updated_at_ms = ? WHERE user_id = ?")
    .bind(Date.now(), user.id)
    .run();
  for (const cookie of oldCookies) {
    const restored = await fixture.app.request(
      request("/api/auth/get-session", { cookie }),
      undefined,
      fixture.bindings,
    );
    await assertSignedOut(restored);
  }
});

test("an expired device activity cannot revoke another active device", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "expired-activity388@example.test";
  await createVerifiedUser(fixture, email);
  const expiredCookie = await signIn(fixture, email);
  const expiredSession = await fixture.database.prepare("SELECT id FROM session").first();
  const activeCookie = await signIn(fixture, email);
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1_000;

  await fixture.database
    .prepare("UPDATE session SET updated_at = ? WHERE id = ?")
    .bind(Date.now() - fourteenDaysMs, expiredSession.id)
    .run();
  const activity = await fixture.app.request(
    request("/api/auth/session/activity", { body: {}, cookie: expiredCookie }),
    undefined,
    fixture.bindings,
  );
  assert.equal(activity.status, 401);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    1,
  );
  const restored = await fixture.app.request(
    request("/api/auth/get-session", { cookie: activeCookie }),
    undefined,
    fixture.bindings,
  );
  await assertAuthenticated(restored);
});

test("an expired device cannot revoke another active device with a wrong password", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "expired-revoke388@example.test";
  await createVerifiedUser(fixture, email);
  const expiredCookie = await signIn(fixture, email);
  const expiredSession = await fixture.database.prepare("SELECT id FROM session").first();
  const activeCookie = await signIn(fixture, email);
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1_000;

  await fixture.database
    .prepare("UPDATE session SET updated_at = ? WHERE id = ?")
    .bind(Date.now() - fourteenDaysMs, expiredSession.id)
    .run();
  const rejected = await fixture.app.request(
    request("/api/auth/revoke-all", {
      body: { password: "wrong-test-password-388" },
      cookie: expiredCookie,
    }),
    undefined,
    fixture.bindings,
  );
  assert.equal(rejected.status, 401);
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    1,
  );
  const restored = await fixture.app.request(
    request("/api/auth/get-session", { cookie: activeCookie }),
    undefined,
    fixture.bindings,
  );
  await assertAuthenticated(restored);
});

test("inactive account cleanup takes precedence over an expired presented session", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());
  const email = "inactive-expired388@example.test";
  await createVerifiedUser(fixture, email);
  const expiredCookie = await signIn(fixture, email);
  const expiredSession = await fixture.database.prepare("SELECT id, user_id FROM session").first();
  await signIn(fixture, email);
  const fourteenDaysMs = 14 * 24 * 60 * 60 * 1_000;

  await fixture.database
    .prepare("UPDATE session SET updated_at = ? WHERE id = ?")
    .bind(Date.now() - fourteenDaysMs, expiredSession.id)
    .run();
  await fixture.database
    .prepare("UPDATE user_account_states SET status = 'suspended', version = version + 1, updated_at_ms = ? WHERE user_id = ?")
    .bind(Date.now(), expiredSession.user_id)
    .run();
  const rejected = await fixture.app.request(
    request("/api/auth/get-session", { cookie: expiredCookie }),
    undefined,
    fixture.bindings,
  );
  await assertSessionRejected(rejected, "ACCOUNT_UNAVAILABLE");
  assert.equal(
    (await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first()).count,
    0,
  );
});

test("twenty synthetic verified users complete sign-in, restore, and sign-out", async (t) => {
  const fixture = await createFixture();
  t.after(() => fixture.miniflare.dispose());

  for (let index = 1; index <= 20; index += 1) {
    const email = `flow-${index}-388@example.test`;
    await createVerifiedUser(fixture, email);
    const cookie = await signIn(fixture, email);
    assert.ok(cookie, `flow ${index} issued a cookie`);

    const restored = await fixture.app.request(
      request("/api/auth/get-session", { cookie }),
      undefined,
      fixture.bindings,
    );
    await assertAuthenticated(restored, `flow ${index} restored`);

    const signedOut = await fixture.app.request(
      request("/api/auth/sign-out", { body: {}, cookie }),
      undefined,
      fixture.bindings,
    );
    assert.equal(signedOut.status, 200, `flow ${index} signed out`);
  }
});
