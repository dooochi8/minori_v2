import assert from "node:assert/strict";
import {
  APP_UPDATE_REQUIRED_CODE,
  CURRENT_CONSENT_VERSIONS as consents,
  MAINTENANCE_CODE,
  NATIVE_BRIDGE_CREDENTIAL_KEYS,
  NATIVE_BRIDGE_ERROR_STATUSES,
  NATIVE_BRIDGE_OPERATIONS,
  NATIVE_CLIENT_HEADER,
  NATIVE_CLIENT_ID,
  NATIVE_SESSION_TOKEN_HEADER,
} from "@minori/contracts";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { issuedBearerSession } from "../dist/native-client.js";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { applyAllMigrations } from "./helpers/migrations.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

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
  await applyAllMigrations(database);
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = { APP_ENV: "production", AUTH_EMAIL_DELIVERY: "unavailable", AUTH_SECRET: secret, DB: database, FILES: {} };
  const send = (request, extraBindings = {}) => app.request(request, undefined, { ...bindings, ...extraBindings });
  return { send, database, deliveries };
}

function webRequest(path, { body, cookie, method = body ? "POST" : "GET" } = {}) {
  const headers = new Headers({ origin, "cf-connecting-ip": nextSourceAddress() });
  if (body) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  return new Request(`${origin}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

function nativeRequest(path, { body, token, method = body ? "POST" : "GET", extraHeaders = {} } = {}) {
  const headers = new Headers({ [NATIVE_CLIENT_HEADER]: NATIVE_CLIENT_ID, "cf-connecting-ip": nextSourceAddress(), ...extraHeaders });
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

async function nativeSignIn(fixture, email, expectedStatus = 200) {
  const response = await fixture.send(nativeRequest("/api/auth/sign-in/email", { body: { email, password } }));
  const text = await response.text();
  assert.equal(response.status, expectedStatus, `ログインの応答: ${text}`);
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
  const stored = await fixture.database.prepare("SELECT token FROM session").all();
  assert.deepEqual(stored.results.map((row) => row.token), [decodeURIComponent(token).split(".")[0]]);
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
  const { response, text, token } = await nativeSignIn(fixture, "twofactor769@example.test", 403);
  assert.equal(JSON.parse(text).code, "NATIVE_TWO_FACTOR_UNAVAILABLE");
  assert.equal(token, null);
  assert.equal(response.headers.get("set-cookie"), null);
});

const CREDENTIAL_KEYS = new Set(NATIVE_BRIDGE_CREDENTIAL_KEYS);

function credentialKey(value) {
  if (Array.isArray(value)) return value.map(credentialKey).find(Boolean);
  if (value === null || typeof value !== "object") return undefined;
  for (const [key, nested] of Object.entries(value)) {
    if (CREDENTIAL_KEYS.has(key.toLowerCase())) return key;
    const found = credentialKey(nested);
    if (found) return found;
  }
  return undefined;
}

function operationPath(operation) {
  return `/${operation.path.map((part) => (typeof part === "string" ? part : "missing-769")).join("/")}`;
}

test("every bridged operation answers the native client with a status, content type and keys the iOS projection accepts", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "sweep769@example.test");
  const { token } = await nativeSignIn(fixture, "sweep769@example.test");
  const sessionOps = new Set(["session-issue", "session-end"]);
  for (const operation of NATIVE_BRIDGE_OPERATIONS.filter((candidate) => !sessionOps.has(candidate.response))) {
    const extraHeaders = {};
    if (operation.headers.includes("x-minori-organization-id")) extraHeaders["x-minori-organization-id"] = "missing-769";
    if (operation.headers.includes("idempotency-key")) extraHeaders["idempotency-key"] = crypto.randomUUID();
    const query = Object.entries(operation.query).map(([name, values]) => `${name}=${values[0]}`).join("&");
    const path = `${operationPath(operation)}${query ? `?${query}` : ""}`;
    const response = await fixture.send(
      nativeRequest(path, { token, method: operation.method, extraHeaders, ...(operation.body === "json" ? { body: {} } : {}) }),
    );
    const text = await response.text();
    const label = `${operation.id} ${operation.method} ${path}`;
    assert.ok(
      response.status === operation.successStatus || NATIVE_BRIDGE_ERROR_STATUSES.includes(response.status),
      `${label} が ${response.status} を返した（iOS は ${operation.successStatus} と決まったエラーしか通さない）: ${text}`,
    );
    assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/u, label);
    assert.equal(credentialKey(JSON.parse(text)), undefined, `${label} の本文に資格情報の名前のキーがある`);
    assertNoToken(text, token, label);
  }
});

test("the issued bearer session is the part before the signature, and malformed tokens have none", () => {
  assert.equal(issuedBearerSession("session-id.c2lnbmF0dXJl"), "session-id");
  assert.equal(issuedBearerSession("session-id%2Ec2ln"), "session-id");
  assert.equal(issuedBearerSession("session-id"), "session-id");
  assert.equal(issuedBearerSession(null), null);
  assert.equal(issuedBearerSession(".c2lnbmF0dXJl"), null);
  assert.equal(issuedBearerSession("%E0%A4%A"), null);
});

test("a native bearer session reads, edits and restores its own draft, and the replies pass the iOS projection", async (t) => {
  const fixture = await createFixture(t);
  await createVerifiedUser(fixture, "draft769@example.test");
  const { token } = await nativeSignIn(fixture, "draft769@example.test");
  const { id: userId } = await fixture.database.prepare("SELECT id FROM user WHERE email = ?").bind("draft769@example.test").first();
  const now = Date.now();
  const iso = (ms) => new Date(ms).toISOString();
  await fixture.database.batch([
    ...gardenMemberStatements(fixture.database, { organizationId: "garden-769", userId, role: "owner", now }),
    fixture.database.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES ('run-769','garden-769',?,'mail','run','run-769-key','fingerprint','succeeded','settled','result-769',?,?)").bind(userId, iso(now), iso(now)),
    fixture.database.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES ('run-769','garden-769',?,'result-769',?,?,?)").bind(userId, JSON.stringify({ subject: "件名", body: "本文" }), iso(now + 86_400_000), iso(now)),
  ]);
  const operations = new Map(NATIVE_BRIDGE_OPERATIONS.map((operation) => [operation.id, operation]));
  const call = async (id, path, body) => {
    const operation = operations.get(id);
    const extraHeaders = { "x-minori-organization-id": "garden-769", ...(operation.headers.includes("idempotency-key") ? { "idempotency-key": crypto.randomUUID() } : {}) };
    const response = await fixture.send(nativeRequest(path, { token, method: operation.method, extraHeaders, ...(body ? { body } : {}) }));
    const text = await response.text();
    assert.equal(response.status, operation.successStatus, `${id}: ${text}`);
    assert.ok(text.length <= operation.maxResponseBytes, id);
    assert.equal(credentialKey(JSON.parse(text)), undefined, `${id} の本文に資格情報の名前のキーがある`);
    assertNoToken(text, token, id);
    return JSON.parse(text);
  };
  const created = await call("drafts.create", "/api/v1/artifacts/result-769/drafts");
  const edited = await call("drafts.update", `/api/v1/drafts/${created.id}`, { expected_revision: created.revision, text: JSON.stringify({ subject: "直した件名", body: "本文" }), create_version: true });
  assert.equal(edited.revision, created.revision + 1);
  await call("drafts.update", `/api/v1/drafts/${created.id}`, { expected_revision: edited.revision, text: JSON.stringify({ subject: "二度目の件名", body: "本文" }) });
  const read = await call("drafts.get", `/api/v1/drafts/${created.id}`);
  assert.equal(JSON.parse(read.text).subject, "二度目の件名");
  const restored = await call("drafts.restore", `/api/v1/drafts/${created.id}/versions/1/restore`, { expected_revision: read.revision });
  assert.equal(JSON.parse(restored.text).subject, "直した件名");
});

test("the API checks maintenance first, answers health without the source check, and rejects a browser-context native call before the iOS release gate", async (t) => {
  const fixture = await createFixture(t);
  const browserContext = { cookie: "a=b", "x-minori-ios-version": "1.0", "x-minori-ios-build": "1" };
  const maintenance = await fixture.send(nativeRequest("/api/auth/get-session", { extraHeaders: browserContext }), { MAINTENANCE_MODE: "on" });
  assert.equal(maintenance.status, 503);
  assert.equal((await maintenance.json()).code, MAINTENANCE_CODE);
  const health = await fixture.send(nativeRequest("/api/health", { extraHeaders: browserContext }), { IOS_MIN_APP_RELEASE: "1.2 (30)" });
  assert.deepEqual(Object.keys((await health.json()).checks).toSorted(), ["database", "files"]);
  const rejected = await fixture.send(nativeRequest("/api/auth/get-session", { extraHeaders: browserContext }), { IOS_MIN_APP_RELEASE: "1.2 (30)" });
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).code, "NATIVE_CLIENT_BROWSER_CONTEXT");
  const outdated = await fixture.send(nativeRequest("/api/auth/get-session", { extraHeaders: { "x-minori-ios-version": "1.0", "x-minori-ios-build": "1" } }), { IOS_MIN_APP_RELEASE: "1.2 (30)" });
  assert.equal(outdated.status, 403);
  assert.equal((await outdated.json()).code, APP_UPDATE_REQUIRED_CODE);
});
