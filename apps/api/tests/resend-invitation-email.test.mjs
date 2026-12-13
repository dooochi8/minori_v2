import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { format } from "node:util";

import { Miniflare } from "miniflare";

import worker from "../dist/index.js";
import { InvitationDeliveryUnknownError } from "../dist/domain/tenancy/invitation-service.js";
import {
  INVITATION_EMAIL_SUBJECT,
  RESEND_EMAILS_ENDPOINT,
  createResendInvitationEmailSender,
} from "../dist/resend-email.js";

const origin = "http://minori.test";
const trustedOrigin = "http://localhost:5173";
const password = "safe-test-password-670";
const apiKey = "re_test_only_key_670";
const from = "minori <onboarding@resend.dev>";
const organizationId = "garden-670";
const resendIntervalMs = 60_000;
const workerContext = { waitUntil() {}, passThroughOnException() {} };

function bindingsWith(database, overrides = {}) {
  return {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "resend",
    AUTH_SECRET: "test-only-auth-secret-with-at-least-32-characters",
    AUTH_TRUSTED_ORIGIN: trustedOrigin,
    RESEND_API_KEY: apiKey,
    AUTH_EMAIL_FROM: from,
    DB: database,
    FILES: {},
    ...overrides,
  };
}

function recordingFetch() {
  const calls = [];
  const state = { respond: () => new Response(JSON.stringify({ id: "synthetic" }), { status: 200 }) };
  const send = async (url, init) => {
    calls.push({ url, init });
    return state.respond();
  };
  return { calls, send, state };
}

function invitationCalls(calls) {
  return calls.filter(({ init }) => JSON.parse(init.body).subject === INVITATION_EMAIL_SUBJECT);
}

function linkFrom(text) {
  const match = text.match(/https?:\/\/\S+/u);
  assert.ok(match, "the email text contains a link");
  return new URL(match[0]);
}

function tokenFrom(link) {
  return new URLSearchParams(link.hash.slice(1)).get("token");
}

const delivery = {
  invitationId: "invitation-670",
  organizationId,
  email: "recipient670@example.test",
  role: "member",
  token: "synthetic-invitation-token-670",
  tokenVersion: 1,
  expiresAtEpochMs: Date.UTC(2026, 11, 20, 3, 0, 0),
};

test("Resend invitation sender posts one email whose link opens the invitation screen", async () => {
  const { calls, send } = recordingFetch();
  const sender = createResendInvitationEmailSender(send);

  await sender(delivery, { bindings: bindingsWith({}) });

  assert.equal(calls.length, 1);
  const [{ url, init }] = calls;
  assert.equal(url, RESEND_EMAILS_ENDPOINT);
  assert.equal(init.method, "POST");
  assert.equal(init.headers.authorization, `Bearer ${apiKey}`);
  assert.ok(init.signal instanceof AbortSignal);
  const body = JSON.parse(init.body);
  assert.deepEqual(Object.keys(body).sort(), ["from", "subject", "text", "to"]);
  assert.equal(body.from, from);
  assert.deepEqual(body.to, [delivery.email]);
  assert.equal(body.subject, INVITATION_EMAIL_SUBJECT);
  const link = linkFrom(body.text);
  assert.equal(link.origin, trustedOrigin);
  assert.equal(link.pathname, `/invitation/${delivery.invitationId}`);
  assert.equal(link.search, "");
  assert.equal(tokenFrom(link), delivery.token);
  assert.match(body.text, /2026年12月20日 12:00/u);
  assert.doesNotMatch(body.text, new RegExp(apiKey, "u"));
});

test("Resend invitation sender refuses to send when a setting is missing", async () => {
  for (const overrides of [
    { AUTH_EMAIL_DELIVERY: "unavailable" },
    { RESEND_API_KEY: "" },
    { AUTH_EMAIL_FROM: undefined },
    { AUTH_TRUSTED_ORIGIN: undefined },
    { AUTH_TRUSTED_ORIGIN: "not a url" },
    { AUTH_TRUSTED_ORIGIN: "ftp://minori.example" },
  ]) {
    const { calls, send } = recordingFetch();
    const sender = createResendInvitationEmailSender(send);
    await assert.rejects(
      sender(delivery, { bindings: bindingsWith({}, overrides) }),
      { message: "EMAIL_DELIVERY_NOT_CONFIGURED" },
    );
    assert.equal(calls.length, 0);
  }
});

test("a Resend 4xx is a known failure and anything else is an unknown outcome", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (...values) => { warnings.push(format(...values)); });
  const secrets = new RegExp(`${apiKey}|${delivery.token}`, "u");
  for (const status of [400, 401, 403, 422, 429]) {
    const stub = recordingFetch();
    stub.state.respond = () => new Response("{}", { status });
    await assert.rejects(
      createResendInvitationEmailSender(stub.send)(delivery, { bindings: bindingsWith({}) }),
      (error) => {
        assert.equal(error instanceof InvitationDeliveryUnknownError, false);
        assert.equal(error.message, `EMAIL_DELIVERY_FAILED_${status}`);
        assert.doesNotMatch(String(error.stack), secrets);
        return true;
      },
    );
  }
  const leaking = new TypeError(`invalid header value "Bearer ${apiKey}" for ${delivery.token}`);
  for (const respond of [
    () => new Response("{}", { status: 500 }),
    () => new Response("{}", { status: 503 }),
    () => { throw leaking; },
    () => { throw new DOMException("timed out", "TimeoutError"); },
  ]) {
    const stub = recordingFetch();
    stub.state.respond = respond;
    await assert.rejects(
      createResendInvitationEmailSender(stub.send)(delivery, { bindings: bindingsWith({}) }),
      (error) => {
        assert.ok(error instanceof InvitationDeliveryUnknownError);
        assert.equal(error.cause, undefined);
        assert.doesNotMatch(String(error.stack), secrets);
        return true;
      },
    );
  }
  assert.equal(warnings.length, 9);
  assert.deepEqual(JSON.parse(warnings[0]), { event: "invitation_email_not_sent", outcome: { kind: "rejected", status: 400 } });
  assert.deepEqual(JSON.parse(warnings.at(-1)), { event: "invitation_email_not_sent", outcome: { kind: "unreachable" } });
  for (const warning of warnings) assert.doesNotMatch(warning, secrets);
});

async function createFixture(t, overrides = {}) {
  const name = `resend-invitation-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const migrationDirectory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const file of (await readdir(migrationDirectory)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, migrationDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }

  const stub = recordingFetch();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = stub.send;
  const observed = [];
  const originalConsole = {};
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    originalConsole[level] = console[level];
    console[level] = (...values) => { observed.push(format(...values)); };
  }
  t.after(() => {
    globalThis.fetch = originalFetch;
    Object.assign(console, originalConsole);
  });

  const signedInBindings = bindingsWith(database);
  const bindings = bindingsWith(database, overrides);
  async function call(path, { method, body, cookie, operationId, env = bindings } = {}) {
    const headers = new Headers({ origin });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (operationId) headers.set("idempotency-key", operationId);
    const response = await worker.fetch(new Request(`${origin}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), env, workerContext);
    const text = await response.text();
    observed.push(text, JSON.stringify([...response.headers]));
    return { status: response.status, body: text.length > 0 ? JSON.parse(text) : null };
  }
  async function signIn(email) {
    const registration = await call("/api/auth/sign-up/email", {
      body: { name: "招待メール試験", email, password, consents },
      env: signedInBindings,
    });
    assert.equal(registration.status, 202);
    const verificationUrl = linkFrom(JSON.parse(stub.calls.at(-1).init.body).text);
    const verified = await call("/api/auth/verify-email", {
      body: { token: verificationUrl.searchParams.get("token"), returnTo: "/login" },
      env: signedInBindings,
    });
    assert.equal(verified.status, 200);
    const response = await worker.fetch(new Request(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password }),
    }), signedInBindings, workerContext);
    assert.equal(response.status, 200);
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    return { userId: user.id, cookie };
  }
  async function joinAsOwner(userId) {
    const now = Date.now();
    const memberId = `${organizationId}-${userId}`;
    await database.batch([
      database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, now),
      database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, userId, now),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, userId, now, now),
    ]);
  }
  async function deliveryStatuses() {
    const rows = await database
      .prepare("SELECT operation_kind, status FROM tenant_invitation_deliveries ORDER BY created_at_ms, operation_kind")
      .all();
    return rows.results.map((row) => `${row.operation_kind}:${row.status}`);
  }
  async function count(table) {
    return (await database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count;
  }
  return { database, stub, observed, call, signIn, joinAsOwner, deliveryStatuses, count };
}

const invitationsPath = `/api/v1/organizations/${organizationId}/invitations`;

test("the worker sends one Resend email per create and resend, and the emailed link is accepted", async (t) => {
  const fixture = await createFixture(t);
  const owner = await fixture.signIn("owner670@example.test");
  const recipient = await fixture.signIn("recipient670@example.test");
  await fixture.joinAsOwner(owner.userId);
  const before = fixture.stub.calls.length;

  const created = await fixture.call(invitationsPath, {
    cookie: owner.cookie,
    body: { email: "recipient670@example.test", role: "member" },
    operationId: "resend-invitation-create-0001",
  });

  assert.equal(created.status, 201);
  assert.equal(created.body.delivery_status, "sent");
  assert.equal(fixture.stub.calls.length, before + 1);
  const [createCall] = invitationCalls(fixture.stub.calls);
  assert.equal(createCall.url, RESEND_EMAILS_ENDPOINT);
  const createMail = JSON.parse(createCall.init.body);
  assert.deepEqual(createMail.to, ["recipient670@example.test"]);
  const createLink = linkFrom(createMail.text);
  assert.equal(createLink.origin, trustedOrigin);
  assert.equal(createLink.pathname, `/invitation/${created.body.id}`);
  const createToken = tokenFrom(createLink);
  assert.ok(createToken);

  await fixture.database
    .prepare("UPDATE tenant_invitation_deliveries SET created_at_ms = created_at_ms - ?")
    .bind(resendIntervalMs + 1)
    .run();
  const resent = await fixture.call(`/api/v1/invitations/${created.body.id}/resend`, {
    method: "POST",
    cookie: owner.cookie,
    operationId: "resend-invitation-resend-0001",
  });

  assert.equal(resent.status, 202);
  assert.equal(resent.body.delivery_status, "sent");
  assert.equal(fixture.stub.calls.length, before + 2);
  assert.equal(invitationCalls(fixture.stub.calls).length, 2);
  const resendToken = tokenFrom(linkFrom(JSON.parse(invitationCalls(fixture.stub.calls)[1].init.body).text));
  assert.ok(resendToken);
  assert.notEqual(resendToken, createToken);
  assert.deepEqual(await fixture.deliveryStatuses(), ["create:sent", "resend:sent"]);

  const acceptPath = `/api/v1/invitations/${created.body.id}/accept`;
  const stale = await fixture.call(acceptPath, {
    cookie: recipient.cookie,
    body: { token: createToken },
    operationId: "resend-invitation-accept-0001",
  });
  assert.equal(stale.status, 403);
  const accepted = await fixture.call(acceptPath, {
    cookie: recipient.cookie,
    body: { token: resendToken },
    operationId: "resend-invitation-accept-0002",
  });
  assert.equal(accepted.status, 200);
  const member = await fixture.database
    .prepare("SELECT role FROM member WHERE user_id = ? AND organization_id = ?")
    .bind(recipient.userId, organizationId)
    .first();
  assert.equal(member.role, "member");

  for (const secret of [apiKey, createToken, resendToken]) {
    assert.equal(fixture.observed.some((entry) => entry.includes(secret)), false);
  }
});

test("the worker records a Resend rejection as failed and an unreachable Resend as unknown", async (t) => {
  const fixture = await createFixture(t);
  const owner = await fixture.signIn("owner-failed670@example.test");
  await fixture.joinAsOwner(owner.userId);
  const tokens = [];
  const leaking = new TypeError(`invalid header value "Bearer ${apiKey}"`);
  const cases = [
    ["rejected", () => new Response(JSON.stringify({ message: `echo ${apiKey}` }), { status: 422 }), "failed"],
    ["unreachable", () => { throw leaking; }, "unknown"],
  ];

  for (const [label, respond, expected] of cases) {
    fixture.stub.state.respond = respond;
    const response = await fixture.call(invitationsPath, {
      cookie: owner.cookie,
      body: { email: `${label}670@example.test`, role: "member" },
      operationId: `resend-invitation-${label}-0001`,
    });
    assert.equal(response.status, 503, label);
    assert.deepEqual(response.body, { code: "INVITATION_UNAVAILABLE", message: "招待機能を現在利用できません。" }, label);
    const row = await fixture.database
      .prepare("SELECT status FROM tenant_invitation_deliveries WHERE operation_id = ?")
      .bind(`resend-invitation-${label}-0001`)
      .first();
    assert.equal(row.status, expected, label);
    tokens.push(tokenFrom(linkFrom(JSON.parse(fixture.stub.calls.at(-1).init.body).text)));
  }

  assert.equal(fixture.observed.some((entry) => entry.includes("invitation_email_not_sent")), true);
  for (const secret of [apiKey, ...tokens]) {
    assert.ok(secret);
    assert.equal(fixture.observed.some((entry) => entry.includes(secret)), false);
  }
});

for (const [label, overrides] of [
  ["unavailable", { AUTH_EMAIL_DELIVERY: "unavailable" }],
  ["no-mode", { AUTH_EMAIL_DELIVERY: undefined }],
  ["no-key", { RESEND_API_KEY: undefined }],
  ["no-from", { AUTH_EMAIL_FROM: "" }],
  ["no-origin", { AUTH_TRUSTED_ORIGIN: undefined }],
  ["invalid-origin", { AUTH_TRUSTED_ORIGIN: "not a url" }],
]) {
  test(`the worker answers 503 and creates no invitation when Resend is not set up (${label})`, async (t) => {
    const fixture = await createFixture(t, overrides);
    const owner = await fixture.signIn(`owner-${label}670@example.test`);
    await fixture.joinAsOwner(owner.userId);
    const before = fixture.stub.calls.length;

    const response = await fixture.call(invitationsPath, {
      cookie: owner.cookie,
      body: { email: "never-sent670@example.test", role: "member" },
      operationId: "resend-invitation-unset-0001",
    });

    assert.equal(response.status, 503);
    assert.deepEqual(response.body, { code: "INVITATION_UNAVAILABLE", message: "招待機能を現在利用できません。" });
    assert.equal(fixture.stub.calls.length, before);
    assert.equal(await fixture.count("tenant_invitations"), 0);
    assert.equal(await fixture.count("tenant_invitation_deliveries"), 0);
  });
}
