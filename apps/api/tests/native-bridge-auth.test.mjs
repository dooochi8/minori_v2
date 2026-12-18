import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents, NATIVE_CLIENT_HEADER, NATIVE_CLIENT_ID, NATIVE_SESSION_TOKEN_HEADER } from "@minori/contracts";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";

const origin = "https://minori.test";
const secret = "test-only-auth-secret-with-at-least-32-characters";
const password = "safe-test-password-769";

async function createFixture(t) {
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name: "native-bridge-auth-test",
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name: "native-bridge-auth-test" } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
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
    const migration = await readFile(new URL(`../../../packages/db/drizzle/${name}`, import.meta.url), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = { APP_ENV: "production", AUTH_EMAIL_DELIVERY: "unavailable", AUTH_SECRET: secret, DB: database, FILES: {} };
  const send = (request) => app.request(request, undefined, bindings);
  return { send, database, deliveries };
}

function webRequest(path, { body, cookie, method = body ? "POST" : "GET" } = {}) {
  const headers = new Headers({ origin });
  if (body) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return new Request(`${origin}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

function nativeRequest(path, { body, token, method = body ? "POST" : "GET", extraHeaders = {} } = {}) {
  const headers = new Headers({ [NATIVE_CLIENT_HEADER]: NATIVE_CLIENT_ID, ...extraHeaders });
  if (body) headers.set("content-type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  return new Request(`${origin}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

async function createVerifiedUser(fixture, email) {
  const registration = await fixture.send(webRequest("/api/auth/sign-up/email", { body: { name: "Native Teacher", email, password, consents } }));
  assert.equal(registration.status, 202);
  const token = new URL(fixture.deliveries.at(-1).verificationUrl).searchParams.get("token");
  const verification = await fixture.send(webRequest("/api/auth/verify-email", { body: { token, returnTo: "/login" } }));
  assert.equal(verification.status, 200);
}

async function nativeSignIn(fixture, email) {
  const response = await fixture.send(nativeRequest("/api/auth/sign-in/email", { body: { email, password } }));
  const text = await response.text();
  return { response, text, token: response.headers.get(NATIVE_SESSION_TOKEN_HEADER) };
}

function assertNoToken(text, token, label) {
  const unsigned = token.split(".")[0];
  for (const value of [token, decodeURIComponent(token), unsigned]) {
    assert.equal(text.includes(value), false, `${label} の本文に Token が出ている`);
  }
}

test("native sign-in returns the session token only in set-auth-token, never as a cookie or in the body", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "native769@example.test");
  const { response, text, token } = await nativeSignIn(fixture, "native769@example.test");
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.match(token ?? "", /^[^.\s]+\.[^.\s]+$/u);
  const body = JSON.parse(text);
  assert.deepEqual(Object.keys(body).sort(), ["status", "user"]);
  assert.deepEqual(Object.keys(body.user).sort(), ["email", "id", "name"]);
  assertNoToken(text, token, "sign-in");
});

test("web sign-in keeps the cookie session and never exposes set-auth-token", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "web769@example.test");
  const response = await fixture.send(webRequest("/api/auth/sign-in/email", { body: { email: "web769@example.test", password } }));
  assert.equal(response.status, 200);
  assert.match(response.headers.get("set-cookie") ?? "", /better-auth\.session_token=/u);
  assert.equal(response.headers.get(NATIVE_SESSION_TOKEN_HEADER), null);
  assert.equal(response.headers.get("access-control-expose-headers"), null);
});

test("the native bearer session reads the session and the API, and sign-out revokes it on the server", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "bearer769@example.test");
  const { token } = await nativeSignIn(fixture, "bearer769@example.test");

  const session = await fixture.send(nativeRequest("/api/auth/get-session", { token }));
  const sessionText = await session.text();
  assert.equal(session.status, 200);
  assert.equal(JSON.parse(sessionText).status, "authenticated");
  assertNoToken(sessionText, token, "get-session");

  const features = await fixture.send(nativeRequest("/api/v1/features", { token }));
  const featuresText = await features.text();
  assert.equal(features.status, 200, featuresText);
  assertNoToken(featuresText, token, "features");

  const activity = await fixture.send(nativeRequest("/api/auth/session/activity", { token, body: {} }));
  assert.equal(activity.status, 200);

  const signOut = await fixture.send(nativeRequest("/api/auth/sign-out", { token, body: {} }));
  assert.equal(signOut.status, 200);
  assert.equal(signOut.headers.get("set-cookie"), null);
  assert.deepEqual(await signOut.json(), { status: "signed_out" });

  const after = await fixture.send(nativeRequest("/api/auth/get-session", { token }));
  assert.deepEqual(await after.json(), { status: "signed_out" });
  const rows = await fixture.database.prepare("SELECT COUNT(*) AS count FROM session").first();
  assert.equal(rows.count, 0);
});

test("a bearer token is honoured only for the native client", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "boundary769@example.test");
  const { token } = await nativeSignIn(fixture, "boundary769@example.test");

  const withoutMarker = new Request(`${origin}/api/auth/get-session`, { headers: { authorization: `Bearer ${token}` } });
  const rejected = await fixture.send(withoutMarker);
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).code, "BEARER_REQUIRES_NATIVE_CLIENT");

  for (const [header, value, code] of [
    ["cookie", "a=b", "NATIVE_CLIENT_BROWSER_CONTEXT"],
    ["origin", origin, "NATIVE_CLIENT_BROWSER_CONTEXT"],
    ["sec-fetch-site", "same-origin", "NATIVE_CLIENT_BROWSER_CONTEXT"],
    ["sec-fetch-mode", "cors", "NATIVE_CLIENT_BROWSER_CONTEXT"],
  ]) {
    const response = await fixture.send(nativeRequest("/api/auth/get-session", { token, extraHeaders: { [header]: value } }));
    assert.equal(response.status, 400, header);
    assert.equal((await response.json()).code, code, header);
  }
  const unknown = await fixture.send(new Request(`${origin}/api/auth/get-session`, { headers: { [NATIVE_CLIENT_HEADER]: "android" } }));
  assert.equal(unknown.status, 400);
  assert.equal((await unknown.json()).code, "NATIVE_CLIENT_UNKNOWN");
});

test("an unsigned or forged bearer token does not resolve a session", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "forged769@example.test");
  const { token } = await nativeSignIn(fixture, "forged769@example.test");
  const [unsigned, signature] = decodeURIComponent(token).split(".");
  for (const candidate of [unsigned, `${unsigned}.${signature.slice(1)}A`, `other.${signature}`]) {
    const response = await fixture.send(nativeRequest("/api/auth/get-session", { token: candidate }));
    assert.deepEqual(await response.json(), { status: "signed_out" }, candidate === unsigned ? "unsigned" : "forged");
  }
});

test("native requests stay out of web-only auth routes", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "webonly769@example.test");
  const { token } = await nativeSignIn(fixture, "webonly769@example.test");
  const revokeAll = await fixture.send(nativeRequest("/api/auth/revoke-all", { token, body: { password } }));
  assert.equal(revokeAll.status, 403);
  assert.equal((await revokeAll.json()).code, "UNTRUSTED_ORIGIN");
  const signUp = await fixture.send(nativeRequest("/api/auth/sign-up/email", { body: { name: "x", email: "new769@example.test", password, consents } }));
  assert.equal(signUp.status, 403);
});

test("a two-factor account is told to sign in on the web instead of receiving a partial native session", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "twofactor769@example.test");
  await fixture.database.prepare("UPDATE user SET two_factor_enabled = 1 WHERE email = ?").bind("twofactor769@example.test").run();
  const { response, text, token } = await nativeSignIn(fixture, "twofactor769@example.test");
  assert.equal(response.status, 403);
  assert.equal(JSON.parse(text).code, "NATIVE_TWO_FACTOR_UNAVAILABLE");
  assert.equal(token, null);
  assert.equal(response.headers.get("set-cookie"), null);
});
