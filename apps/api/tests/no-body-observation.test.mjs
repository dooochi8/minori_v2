import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents, publishFeatures } from "@minori/contracts";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";

const origin = "http://minori.test";
const consoleMethods = ["log", "info", "warn", "error", "debug", "trace"];
const syntheticR2Bindings = {
  FILE_UPLOAD_ACCOUNT_ID: "a".repeat(32),
  FILE_UPLOAD_BUCKET_NAME: "synthetic-local-files",
  FILE_UPLOAD_ACCESS_KEY_ID: "b".repeat(32),
  FILE_UPLOAD_SECRET_ACCESS_KEY: "c".repeat(64),
  FILE_UPLOAD_FEATURES: "unlimited",
};
const mailAcceptance = {
  providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
  reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
  userCreditLimit: 1, providerCostJpyMicrosLimit: 100,
  validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
};

function secretForms(value) {
  const forms = new Set([value, encodeURIComponent(value), JSON.stringify(value).slice(1, -1)]);
  try {
    forms.add(decodeURIComponent(value));
  } catch {
    forms.add(value);
  }
  return [...forms].filter((form) => form.length >= 8);
}

function findLeaks(observations, secrets) {
  const leaks = [];
  for (const observation of observations) {
    for (const [name, value] of Object.entries(secrets)) {
      if (secretForms(value).some((form) => observation.text.includes(form))) {
        leaks.push({ source: observation.source, label: observation.label, secret: name });
      }
    }
  }
  return leaks;
}

function captureConsole(t) {
  const lines = [];
  const originals = Object.fromEntries(consoleMethods.map((method) => [method, console[method]]));
  for (const method of consoleMethods) {
    console[method] = (...values) => {
      lines.push(values.map((value) => (typeof value === "string" ? value : JSON.stringify(value) ?? String(value))).join(" "));
    };
  }
  t.after(() => Object.assign(console, originals));
  return lines;
}

async function createObservedFixture(t, serviceOptions) {
  const name = `no-body-observation-${crypto.randomUUID()}`;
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
        env: { DB: { type: "d1", name }, FILES: { type: "r2", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const bucket = await miniflare.getR2Bucket("FILES");
  const migrationDirectory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const file of (await readdir(migrationDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, migrationDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const verificationDeliveries = [];
  const invitationDeliveries = [];
  const consoleLines = captureConsole(t);
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationDeliveries.push(delivery) },
    { ...serviceOptions, invitations: { deliverInvitation: async (delivery) => invitationDeliveries.push(delivery) } },
  );
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-no-body-observation-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    ...syntheticR2Bindings,
  };
  const errorResponses = [];
  const sseStreams = [];
  async function call(path, { method, body, cookie, requestOrigin = origin, headers: extraHeaders = {}, rawBody } = {}) {
    const headers = new Headers(extraHeaders);
    if (requestOrigin !== null) headers.set("origin", requestOrigin);
    if (body !== undefined || rawBody !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    const hasBody = body !== undefined || rawBody !== undefined;
    const response = await app.request(new Request(`${origin}${path}`, {
      method: method ?? (hasBody ? "POST" : "GET"),
      headers,
      ...(hasBody ? { body: rawBody ?? JSON.stringify(body) } : {}),
    }), undefined, bindings);
    if (response.status >= 400) {
      const text = await response.clone().text();
      errorResponses.push({ source: "error-response", label: `${response.status} ${path}`, text: `${[...response.headers].map(([key, value]) => `${key}: ${value}`).join("\n")}\n${text}` });
    }
    return response;
  }
  async function readEvents(path, cookie) {
    const response = await call(path, { cookie });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/u);
    const text = await response.text();
    sseStreams.push({ source: "sse", label: path, text });
    return text;
  }
  async function register(email, password) {
    const registration = await call("/api/auth/sign-up/email", { body: { name: "T-LOG-01 合成利用者", email, password, consents } });
    assert.equal(registration.status, 202);
    const verificationToken = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.ok(verificationToken);
    assert.equal((await call("/api/auth/verify-email", { body: { token: verificationToken, returnTo: "/login" } })).status, 200);
    const signedIn = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    return { userId: user.id, cookie, verificationToken };
  }
  async function observations() {
    const audit = await database.prepare("SELECT * FROM audit_logs").all();
    return [
      ...consoleLines.map((text, index) => ({ source: "console", label: `line ${index + 1}`, text })),
      ...errorResponses,
      ...sseStreams,
      ...audit.results.map((row) => ({ source: "audit-log", label: String(row.action), text: JSON.stringify(row) })),
    ];
  }
  return { database, bucket, call, readEvents, register, observations, invitationDeliveries, consoleLines, errorResponses, sseStreams };
}

async function completeRunSynthetically(database, runId, userId) {
  const repository = createDurableAiRepository(database);
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  assert.ok(claim);
  const attempt = await database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  assert.equal(await repository.finalizeDispatch({
    dispatchKey, claimToken: claim.claimToken, now, outcome: { kind: "completed", code: null }, providerRequestId: "synthetic-t-log-01",
    result: { reference: `result-${runId}`, content: "T-LOG-01 合成の確定結果", retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    usageEvent: {
      type: "settle", organizationId: "garden-log", userId, featureId: "mail", runId,
      attemptId: attempt.id, providerRequestId: "synthetic-t-log-01", sourceEventKey: `result-settle:${runId}`,
      occurredAt: now, consumedUserCredits: 1,
      providerUsage: { status: "known", cost: {
        providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
        pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
        usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
        nativeCostMicros: 1, jpyCostMicros: 1,
      } },
    },
  }), true);
}

async function joinAsOwner(database, userId, organizationId) {
  const now = Date.now();
  const memberId = `${organizationId}-${userId}`;
  await database.batch([
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, now),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, userId, now),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, userId, now, now),
  ]);
}

function cookieValue(cookie) {
  return cookie.slice(cookie.indexOf("=") + 1);
}

async function runObservedFlow(t) {
  const fixture = await createObservedFixture(t, { featureManifest: publishFeatures(["mail"]), aiAcceptance: { features: { mail: mailAcceptance } } });
  const marker = `T-LOG-01本文目印-${crypto.randomUUID()}`;
  const filename = `t-log-01-目印-${crypto.randomUUID()}.png`;
  const ownerPassword = `t-log-01-owner-password-${crypto.randomUUID()}`;
  const memberPassword = `t-log-01-member-password-${crypto.randomUUID()}`;

  const owner = await fixture.register("t-log-01-flow-owner@example.test", ownerPassword);
  await joinAsOwner(fixture.database, owner.userId, "garden-log");
  const member = await fixture.register("t-log-01-flow-member@example.test", memberPassword);
  assert.equal((await fixture.call("/api/auth/verify-email", { body: { token: member.verificationToken, returnTo: "/login" } })).status >= 400, true);
  assert.equal((await fixture.call("/api/auth/sign-in/email", { body: { email: "t-log-01-flow-member@example.test", password: `${memberPassword}-wrong` } })).status >= 400, true);

  const invitationPath = "/api/v1/organizations/garden-log/invitations";
  const invitationBody = { email: "t-log-01-flow-member@example.test", role: "member" };
  assert.equal((await fixture.call(invitationPath, { cookie: member.cookie, body: invitationBody, headers: { "idempotency-key": "t-log-01-flow-invite-denied" } })).status, 403);
  assert.equal((await fixture.call(invitationPath, { cookie: owner.cookie, body: { ...invitationBody, note: marker }, headers: { "idempotency-key": "t-log-01-flow-invite-invalid" } })).status, 400);
  const created = await fixture.call(invitationPath, { cookie: owner.cookie, body: invitationBody, headers: { "idempotency-key": "t-log-01-flow-invite-create" } });
  assert.equal(created.status, 201);
  const invitation = await created.json();
  const invitationToken = fixture.invitationDeliveries.at(-1).token;
  assert.ok(invitationToken);
  const acceptPath = `/api/v1/invitations/${invitation.id}/accept`;
  assert.equal((await fixture.call(acceptPath, { cookie: owner.cookie, body: { token: invitationToken }, headers: { "idempotency-key": "t-log-01-flow-accept-denied" } })).status, 403);
  assert.equal((await fixture.call(acceptPath, { cookie: member.cookie, body: { token: invitationToken }, headers: { "idempotency-key": "t-log-01-flow-accept" } })).status, 200);
  const memberRow = await fixture.database.prepare("SELECT id FROM member WHERE user_id=? AND organization_id='garden-log'").bind(member.userId).first();
  assert.equal((await fixture.call(`/api/v1/organizations/garden-log/members/${memberRow.id}/role`, {
    method: "PATCH", cookie: owner.cookie, body: { role: "admin", operationId: "t-log-01-flow-role-change" },
  })).status, 200);

  const uploadPath = "/api/v1/organizations/garden-log/uploads";
  const uploadBody = { feature_id: "unlimited", filename, mime_type: "image/png", size_bytes: 68 };
  assert.equal((await fixture.call(uploadPath, { cookie: member.cookie, body: { ...uploadBody, mime_type: "text/plain" }, headers: { "idempotency-key": "t-log-01-flow-upload-invalid" } })).status, 400);
  assert.equal((await fixture.call(uploadPath, { cookie: member.cookie, body: { ...uploadBody, size_bytes: 5 * 1024 * 1024 + 1 }, headers: { "idempotency-key": "t-log-01-flow-upload-too-large" } })).status, 400);
  assert.equal((await fixture.call("/api/v1/organizations/garden-other/uploads", { cookie: member.cookie, body: uploadBody, headers: { "idempotency-key": "t-log-01-flow-upload-denied" } })).status, 403);
  assert.equal((await fixture.call(uploadPath, { cookie: member.cookie, body: uploadBody, headers: { "idempotency-key": "t-log-01-flow-upload" } })).status, 201);

  const aiPath = "/api/v1/organizations/garden-log/ai-runs";
  const aiBody = { feature_id: "mail", input: { message: marker } };
  assert.equal((await fixture.call(aiPath, { cookie: owner.cookie, body: { ...aiBody, input: { ...aiBody.input, provider_id: marker } }, headers: { "idempotency-key": "t-log-01-flow-ai-invalid" } })).status, 400);
  assert.equal((await fixture.call(aiPath, { cookie: owner.cookie, rawBody: " ".repeat(128 * 1024) + JSON.stringify(aiBody), headers: { "idempotency-key": "t-log-01-flow-ai-oversized" } })).status, 400);
  assert.equal((await fixture.call("/api/v1/organizations/garden-other/ai-runs", { cookie: owner.cookie, body: aiBody, headers: { "idempotency-key": "t-log-01-flow-ai-denied" } })).status, 403);
  const accepted = await fixture.call(aiPath, { cookie: owner.cookie, body: aiBody, headers: { "idempotency-key": "t-log-01-flow-ai-accept" } });
  assert.equal(accepted.status, 202);
  const { run_id: runId } = await accepted.json();
  assert.equal((await fixture.call(aiPath, { cookie: owner.cookie, body: { feature_id: "mail", input: { message: `${marker}-別入力` } }, headers: { "idempotency-key": "t-log-01-flow-ai-accept" } })).status, 409);
  assert.equal((await fixture.call(aiPath, { cookie: owner.cookie, body: aiBody, headers: { "idempotency-key": "t-log-01-flow-ai-over-limit" } })).status, 429);
  await completeRunSynthetically(fixture.database, runId, owner.userId);
  assert.match(await fixture.readEvents(`/api/v1/ai-runs/${runId}/events`, owner.cookie), /event: completed/u);
  assert.equal((await fixture.call(`/api/v1/ai-runs/${runId}`, { cookie: member.cookie })).status, 403);
  assert.equal((await fixture.call(`/api/v1/ai-runs/${runId}/events`, { cookie: member.cookie })).status, 403);

  assert.equal((await fixture.call(`/api/v1/organizations/garden-log/members/${memberRow.id}`, {
    method: "DELETE", cookie: member.cookie, body: { operationId: "t-log-01-flow-leave" },
  })).status, 200);
  await fixture.database.prepare("UPDATE session SET updated_at=? WHERE user_id=?").bind(Date.now() - 14 * 86_400_000, owner.userId).run();
  assert.equal((await fixture.call(`/api/v1/ai-runs/${runId}`, { cookie: owner.cookie })).status, 401);

  const secrets = {
    body: marker,
    filename,
    ownerSessionCookie: cookieValue(owner.cookie),
    memberSessionCookie: cookieValue(member.cookie),
    invitationToken,
    ownerVerificationToken: owner.verificationToken,
    memberVerificationToken: member.verificationToken,
    ownerPassword,
    memberPassword,
  };
  return { fixture, secrets };
}

test("T-LOG-01 登録から AI 実行・失敗要求までのログ・エラー応答・SSE・監査ログに本文・ファイル名・Token・パスワードが出ない", async (t) => {
  const { fixture, secrets } = await runObservedFlow(t);
  const observations = await fixture.observations();
  const counts = Object.fromEntries(["console", "error-response", "sse", "audit-log"].map((source) => [source, observations.filter((entry) => entry.source === source).length]));
  assert.equal(counts["error-response"], 16);
  assert.equal(counts.sse, 1);
  assert.deepEqual(
    (await fixture.database.prepare("SELECT action FROM audit_logs ORDER BY created_at_ms").all()).results.map((row) => row.action).sort(),
    ["membership.left", "membership.role_changed"],
  );
  assert.deepEqual(findLeaks(observations, secrets), []);
});

test("T-LOG-01 目印をどの観測先に1か所出しても走査が検出する", async (t) => {
  const { fixture, secrets } = await runObservedFlow(t);
  assert.deepEqual(findLeaks(await fixture.observations(), secrets), []);
  const organization = "garden-log";
  await fixture.database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES (?, ?, NULL, 'synthetic.leak', 'file', ?, 'success', ?)")
    .bind(crypto.randomUUID(), organization, secrets.filename, Date.now()).run();
  console.warn("synthetic leak", { cookie: secrets.ownerSessionCookie });
  fixture.errorResponses.push({ source: "error-response", label: "synthetic", text: JSON.stringify({ code: "SYNTHETIC", message: secrets.body }) });
  fixture.sseStreams.push({ source: "sse", label: "synthetic", text: `id: 9\nevent: failed\ndata: ${JSON.stringify({ token: secrets.invitationToken })}\n\n` });
  const leaks = findLeaks(await fixture.observations(), secrets);
  assert.deepEqual(
    leaks.map(({ source, secret }) => `${source}:${secret}`).sort(),
    ["audit-log:filename", "console:ownerSessionCookie", "error-response:body", "sse:invitationToken"],
  );
  assert.deepEqual(findLeaks([{ source: "console", label: "encoded", text: encodeURIComponent(secrets.body) }], { body: secrets.body }).length, 1);
});
