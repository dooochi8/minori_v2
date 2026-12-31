import assert from "node:assert/strict";
import test from "node:test";
import { format } from "node:util";

import { CURRENT_CONSENT_VERSIONS as consents, publishFeatures, SUPPORT_VIEW_CONSENT_VERSION } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { base32SecretFrom, secretFrom, totpAt, wrongCode } from "./helpers/totp.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";

const origin = "http://minori.test";
const organizationId = "garden-log";
const sessionCookieName = "better-auth.session_token";
const challengeCookieName = "better-auth.two_factor";
const sources = ["console", "request-url", "error-response", "sse", "audit-log", "ops-response", "usage-event"];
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

function asciiJson(value) {
  return JSON.stringify(value).slice(1, -1).replace(/[^\x20-\x7e]/gu, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function uriDecoded(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function secretForms(value) {
  const encoded = encodeURIComponent(value);
  const forms = new Set([
    value,
    encoded,
    encoded.replace(/%[0-9A-F]{2}/gu, (escape) => escape.toLowerCase()),
    JSON.stringify(value).slice(1, -1),
    asciiJson(value),
    Buffer.from(value).toString("base64"),
    Buffer.from(value).toString("base64url"),
    uriDecoded(value),
  ]);
  return [...forms];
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

function createObservationLog(t) {
  const entries = [];
  const originals = Object.entries(console).filter(([, value]) => typeof value === "function");
  for (const [method] of originals) {
    console[method] = (...values) => {
      entries.push({ source: "console", label: `console.${method}`, text: format(...values) });
    };
  }
  t.after(() => Object.assign(console, Object.fromEntries(originals)));
  return {
    entries,
    observeRequest(method, url) {
      entries.push({ source: "request-url", label: `${method} ${new URL(url).pathname}`, text: url });
    },
    async observeResponse(label, response) {
      if (response.status < 400) return;
      const headers = [...response.headers].map(([key, value]) => `${key}: ${value}`).join("\n");
      entries.push({ source: "error-response", label: `${response.status} ${label}`, text: `${headers}\n${await response.clone().text()}` });
    },
    async observeOpsResponse(label, response) {
      entries.push({ source: "ops-response", label, text: await response.clone().text() });
    },
    async observeEvents(label, response) {
      const text = await response.text();
      entries.push({ source: "sse", label, text });
      return text;
    },
  };
}

async function createObservedFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "no-body-observation");
  const verificationDeliveries = [];
  const invitationDeliveries = [];
  const log = createObservationLog(t);
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationDeliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: mailAcceptance } },
      invitations: { deliverInvitation: async (delivery) => invitationDeliveries.push(delivery) },
    },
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
  async function call(path, { method, body, cookie, headers: extraHeaders = {}, rawBody } = {}) {
    const headers = new Headers({ "cf-connecting-ip": nextSourceAddress(), ...extraHeaders });
    headers.set("origin", origin);
    const hasBody = body !== undefined || rawBody !== undefined;
    if (hasBody) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    const request = new Request(`${origin}${path}`, {
      method: method ?? (hasBody ? "POST" : "GET"),
      headers,
      ...(hasBody ? { body: rawBody ?? JSON.stringify(body) } : {}),
    });
    log.observeRequest(request.method, request.url);
    const response = await app.request(request, undefined, bindings);
    await log.observeResponse(path, response);
    return response;
  }
  async function readEvents(path, cookie) {
    const response = await call(path, { cookie });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/u);
    return log.observeEvents(path, response);
  }
  async function register(email, password) {
    const registration = await call("/api/auth/sign-up/email", { body: { name: "T-LOG-01 合成利用者", email, password, consents } });
    assert.equal(registration.status, 202);
    const verificationToken = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.ok(verificationToken);
    assert.equal((await call("/api/auth/verify-email", { body: { token: verificationToken, returnTo: "/login" } })).status, 200);
    const signedIn = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${sessionCookieName}=`));
    assert.ok(cookie);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    const session = await database.prepare("SELECT token FROM session WHERE user_id = ?").bind(user.id).first();
    assert.ok(session.token);
    return { userId: user.id, cookie, sessionToken: session.token, verificationToken };
  }
  async function observations() {
    const audit = await database.prepare("SELECT * FROM audit_logs").all();
    const operatorAudit = await database.prepare("SELECT * FROM operator_audit_logs").all();
    const usageEvents = await database.prepare("SELECT * FROM artifact_usage_events").all();
    return [
      ...log.entries,
      ...[...audit.results, ...operatorAudit.results].map((row) => ({ source: "audit-log", label: String(row.action), text: JSON.stringify(row) })),
      ...usageEvents.results.map((row) => ({ source: "usage-event", label: String(row.event), text: JSON.stringify(row) })),
    ];
  }
  return { database, call, readEvents, register, observations, log, invitationDeliveries };
}

async function expectRejected(fixture, expected, path, options) {
  const response = await fixture.call(path, options);
  assert.equal(response.status, expected, `${path} は ${expected} を返す`);
}

async function finishRun(database, runId, userId, outcome) {
  const repository = createDurableAiRepository(database);
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  assert.ok(claim);
  const attempt = await database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  const providerRequestId = `synthetic-t-log-01-${outcome}`;
  const providerUsage = { status: "known", cost: {
    providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
    pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
    nativeCostMicros: 1, jpyCostMicros: 1,
  } };
  const usageBase = { organizationId, userId, featureId: "mail", runId, attemptId: attempt.id, providerRequestId, occurredAt: now, providerUsage };
  const finalization = outcome === "completed"
    ? {
      outcome: { kind: "completed", code: null },
      result: { reference: `result-${runId}`, content: "T-LOG-01 合成の確定結果", retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
      usageEvent: { ...usageBase, type: "settle", sourceEventKey: `result-settle:${runId}`, consumedUserCredits: 1 },
    }
    : {
      outcome: { kind: "failed", code: "temporary_failure" },
      usageEvent: { ...usageBase, type: "release", sourceEventKey: `reservation:${runId}:release:${attempt.id}`, reason: "failed" },
    };
  assert.equal(await repository.finalizeDispatch({ dispatchKey, claimToken: claim.claimToken, now, providerRequestId, ...finalization }), true);
}

async function joinAsOwner(database, userId) {
  const now = Date.now();
  const memberId = `${organizationId}-${userId}`;
  await database.batch([
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, now),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, userId, now),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, userId, now, now),
    externalAiConsentStatement(database, userId, now),
  ]);
}

async function inviteAndAccept(fixture, owner, member, marker) {
  const path = `/api/v1/organizations/${organizationId}/invitations`;
  const body = { email: "t-log-01-member@example.test", role: "member" };
  await expectRejected(fixture, 403, path, { cookie: member.cookie, body, headers: { "idempotency-key": "t-log-01-flow-invite-denied" } });
  await expectRejected(fixture, 400, path, { cookie: owner.cookie, body: { ...body, note: marker }, headers: { "idempotency-key": "t-log-01-flow-invite-invalid" } });
  const created = await fixture.call(path, { cookie: owner.cookie, body, headers: { "idempotency-key": "t-log-01-flow-invite-create" } });
  assert.equal(created.status, 201);
  const invitation = await created.json();
  const invitationToken = fixture.invitationDeliveries.at(-1).token;
  assert.ok(invitationToken);
  const acceptPath = `/api/v1/invitations/${invitation.id}/accept`;
  await expectRejected(fixture, 403, acceptPath, { cookie: owner.cookie, body: { token: invitationToken }, headers: { "idempotency-key": "t-log-01-flow-accept-denied" } });
  assert.equal((await fixture.call(acceptPath, { cookie: member.cookie, body: { token: invitationToken }, headers: { "idempotency-key": "t-log-01-flow-accept" } })).status, 200);
  const membership = await fixture.database.prepare("SELECT id FROM member WHERE user_id=? AND organization_id=?").bind(member.userId, organizationId).first();
  assert.equal((await fixture.call(`/api/v1/organizations/${organizationId}/members/${membership.id}/role`, {
    method: "PATCH", cookie: owner.cookie, body: { role: "admin", operationId: "t-log-01-flow-role-change" },
  })).status, 200);
  return { invitationToken, membershipId: membership.id };
}

async function uploadWithRejections(fixture, member, filename) {
  const path = `/api/v1/organizations/${organizationId}/uploads`;
  const body = { feature_id: "unlimited", filename, mime_type: "image/png", size_bytes: 68 };
  await expectRejected(fixture, 400, path, { cookie: member.cookie, body: { ...body, mime_type: "text/plain" }, headers: { "idempotency-key": "t-log-01-flow-upload-invalid" } });
  await expectRejected(fixture, 400, path, { cookie: member.cookie, body: { ...body, size_bytes: 5 * 1024 * 1024 + 1 }, headers: { "idempotency-key": "t-log-01-flow-upload-too-large" } });
  await expectRejected(fixture, 403, "/api/v1/organizations/garden-other/uploads", { cookie: member.cookie, body, headers: { "idempotency-key": "t-log-01-flow-upload-denied" } });
  assert.equal((await fixture.call(path, { cookie: member.cookie, body, headers: { "idempotency-key": "t-log-01-flow-upload" } })).status, 201);
}

async function acceptRun(fixture, owner, body, idempotencyKey) {
  const accepted = await fixture.call(`/api/v1/organizations/${organizationId}/ai-runs`, { cookie: owner.cookie, body, headers: { "idempotency-key": idempotencyKey } });
  assert.equal(accepted.status, 202);
  return (await accepted.json()).run_id;
}

async function runAiWithRejections(fixture, owner, member, marker) {
  const path = `/api/v1/organizations/${organizationId}/ai-runs`;
  const body = { feature_id: "mail", input: { message: marker } };
  await expectRejected(fixture, 400, path, { cookie: owner.cookie, body: { ...body, input: { ...body.input, provider_id: marker } }, headers: { "idempotency-key": "t-log-01-flow-ai-invalid" } });
  await expectRejected(fixture, 400, path, { cookie: owner.cookie, rawBody: " ".repeat(128 * 1024) + JSON.stringify(body), headers: { "idempotency-key": "t-log-01-flow-ai-oversized" } });
  await expectRejected(fixture, 403, "/api/v1/organizations/garden-other/ai-runs", { cookie: owner.cookie, body, headers: { "idempotency-key": "t-log-01-flow-ai-denied" } });
  const failedRunId = await acceptRun(fixture, owner, body, "t-log-01-flow-ai-failed");
  await expectRejected(fixture, 409, path, { cookie: owner.cookie, body: { feature_id: "mail", input: { message: `${marker}-別入力` } }, headers: { "idempotency-key": "t-log-01-flow-ai-failed" } });
  await expectRejected(fixture, 429, path, { cookie: owner.cookie, body, headers: { "idempotency-key": "t-log-01-flow-ai-over-limit" } });
  await finishRun(fixture.database, failedRunId, owner.userId, "failed");
  assert.match(await fixture.readEvents(`/api/v1/ai-runs/${failedRunId}/events`, owner.cookie), /event: failed/u);
  const completedRunId = await acceptRun(fixture, owner, body, "t-log-01-flow-ai-completed");
  await finishRun(fixture.database, completedRunId, owner.userId, "completed");
  assert.match(await fixture.readEvents(`/api/v1/ai-runs/${completedRunId}/events`, owner.cookie), /event: completed/u);
  await expectRejected(fixture, 403, `/api/v1/ai-runs/${completedRunId}`, { cookie: member.cookie });
  await expectRejected(fixture, 403, `/api/v1/ai-runs/${completedRunId}/events`, { cookie: member.cookie });
  return completedRunId;
}

async function copyResultWithRejections(fixture, owner, runId, marker, filename) {
  const headers = { "x-minori-organization-id": organizationId };
  const artifactId = `result-${runId}`;
  await expectRejected(fixture, 400, "/api/v1/usage-events", { cookie: owner.cookie, headers, body: { event: "copy", artifact_id: artifactId, text: marker, filename } });
  assert.equal((await fixture.call("/api/v1/usage-events", { cookie: owner.cookie, headers, body: { event: "copy", artifact_id: artifactId } })).status, 204);
}

async function viewOpsOverview(fixture, member, operatorPassword) {
  const operator = await fixture.register("t-log-01-operator@example.test", operatorPassword);
  await grantOperatorStatement(fixture.database, operator.userId).run();
  await expectRejected(fixture, 404, "/api/v1/ops/overview", { cookie: member.cookie });
  const response = await fixture.call("/api/v1/ops/overview", { cookie: operator.cookie });
  assert.equal(response.status, 200);
  await fixture.log.observeOpsResponse("/api/v1/ops/overview", response);
  const overview = await response.json();
  assert.ok(overview.organizations.some((organization) => organization.id === organizationId));
  assert.ok(overview.errors.some((group) => group.feature_id === "mail" && group.outcome_kind === "failed"));
  return operator;
}

async function viewSupportedRun(fixture, owner, member, operator, runId, marker) {
  const path = "/api/v1/support-access-grants";
  const body = {
    organization_id: organizationId, resource_type: "ai_run", resource_ids: [runId], operator_id: operator.userId,
    reason: marker, expires_at: new Date(Date.now() + 86_400_000).toISOString(), consent_version: SUPPORT_VIEW_CONSENT_VERSION,
  };
  await expectRejected(fixture, 404, path, { cookie: member.cookie, body, headers: { "idempotency-key": "t-log-01-flow-support-denied" } });
  const created = await fixture.call(path, { cookie: owner.cookie, body, headers: { "idempotency-key": "t-log-01-flow-support" } });
  assert.equal(created.status, 201);
  const { grant_id: grantId } = await created.json();
  assert.equal((await fixture.call("/api/v1/ops/support-access-grants", { cookie: operator.cookie })).status, 200);
  const viewPath = `/api/v1/ops/support-access-grants/${grantId}/resources/${runId}`;
  const viewed = await fixture.call(viewPath, { cookie: operator.cookie });
  assert.equal(viewed.status, 200);
  const resource = await viewed.json();
  assert.equal(resource.input.message, marker, "許可した入力の本文は、運営の画面にだけ届く");
  assert.equal((await fixture.call(`${path}/${grantId}`, { method: "DELETE", cookie: owner.cookie, headers: { "idempotency-key": "t-log-01-flow-support-revoke" } })).status, 200);
  await expectRejected(fixture, 404, viewPath, { cookie: operator.cookie });
}

function cookiePair(response, name) {
  return response.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${name}=`) && pair.length > name.length + 1);
}

async function twoFactorWithRejections(fixture, password) {
  const user = await fixture.register("t-log-01-2fa@example.test", password);
  const enabled = await fixture.call("/api/auth/two-factor/enable", { cookie: user.cookie, body: { password } });
  assert.equal(enabled.status, 200);
  const { totpUri, recoveryCodes } = await enabled.json();
  const secret = secretFrom(totpUri);
  await expectRejected(fixture, 401, "/api/auth/two-factor/confirm", { cookie: user.cookie, body: { code: wrongCode(secret, Date.now()) } });
  const confirmed = await fixture.call("/api/auth/two-factor/confirm", { cookie: user.cookie, body: { code: totpAt(secret, Date.now()) } });
  assert.equal(confirmed.status, 200);
  const sessionCookie = cookiePair(confirmed, sessionCookieName);
  assert.ok(sessionCookie);
  await expectRejected(fixture, 403, "/api/auth/two-factor/disable", { cookie: sessionCookie, body: { password: `${password}-wrong` } });

  const challenged = await fixture.call("/api/auth/sign-in/email", { body: { email: "t-log-01-2fa@example.test", password } });
  assert.equal(challenged.status, 200);
  const challengeCookie = cookiePair(challenged, challengeCookieName);
  assert.ok(challengeCookie);
  await expectRejected(fixture, 401, "/api/auth/two-factor/verify-totp", { cookie: challengeCookie, body: { code: wrongCode(secret, Date.now()) } });
  await expectRejected(fixture, 401, "/api/auth/two-factor/verify-recovery-code", { cookie: challengeCookie, body: { code: "zzzzz-00000" } });
  assert.equal((await fixture.call("/api/auth/two-factor/verify-recovery-code", { cookie: challengeCookie, body: { code: recoveryCodes[0] } })).status, 200);
  await expectRejected(fixture, 401, "/api/auth/two-factor/verify-recovery-code", { cookie: challengeCookie, body: { code: recoveryCodes[1] } });
  return {
    twoFactorSecret: secret.toString("utf8"),
    twoFactorSecretBase32: base32SecretFrom(totpUri),
    twoFactorChallengeCookie: challengeCookie.slice(challengeCookieName.length + 1),
    ...Object.fromEntries(recoveryCodes.map((code, index) => [`recoveryCode${index}`, code])),
  };
}

async function runObservedFlow(t) {
  const fixture = await createObservedFixture(t);
  const randomParts = { body: crypto.randomUUID(), filename: crypto.randomUUID(), ownerPassword: crypto.randomUUID(), memberPassword: crypto.randomUUID(), operatorPassword: crypto.randomUUID(), twoFactorPassword: crypto.randomUUID() };
  const marker = `T-LOG-01本文目印-${randomParts.body}`;
  const filename = `t-log-01-目印-${randomParts.filename}.png`;
  const ownerPassword = `t-log-01-owner-password-${randomParts.ownerPassword}`;
  const memberPassword = `t-log-01-member-password-${randomParts.memberPassword}`;
  const operatorPassword = `t-log-01-operator-password-${randomParts.operatorPassword}`;

  const owner = await fixture.register("t-log-01-owner@example.test", ownerPassword);
  await joinAsOwner(fixture.database, owner.userId);
  const member = await fixture.register("t-log-01-member@example.test", memberPassword);
  await expectRejected(fixture, 400, "/api/auth/verify-email", { body: { token: member.verificationToken, returnTo: "/login" } });
  await expectRejected(fixture, 401, "/api/auth/sign-in/email", { body: { email: "t-log-01-member@example.test", password: `${memberPassword}-wrong` } });
  const { invitationToken, membershipId } = await inviteAndAccept(fixture, owner, member, marker);
  await uploadWithRejections(fixture, member, filename);
  const runId = await runAiWithRejections(fixture, owner, member, marker);
  await copyResultWithRejections(fixture, owner, runId, marker, filename);
  const operator = await viewOpsOverview(fixture, member, operatorPassword);
  await viewSupportedRun(fixture, owner, member, operator, runId, marker);
  assert.equal((await fixture.call(`/api/v1/organizations/${organizationId}/members/${membershipId}`, {
    method: "DELETE", cookie: member.cookie, body: { operationId: "t-log-01-flow-leave" },
  })).status, 200);
  await fixture.database.prepare("UPDATE session SET updated_at=? WHERE user_id=?").bind(Date.now() - 14 * 86_400_000, owner.userId).run();
  await expectRejected(fixture, 401, `/api/v1/ai-runs/${runId}`, { cookie: owner.cookie });
  const twoFactorSecrets = await twoFactorWithRejections(fixture, `t-log-01-2fa-password-${randomParts.twoFactorPassword}`);

  const secrets = {
    body: marker,
    bodyRandomPart: randomParts.body,
    filename,
    filenameRandomPart: randomParts.filename,
    ownerSessionCookie: owner.cookie.slice(sessionCookieName.length + 1),
    ownerSessionToken: owner.sessionToken,
    memberSessionCookie: member.cookie.slice(sessionCookieName.length + 1),
    memberSessionToken: member.sessionToken,
    invitationToken,
    ownerVerificationToken: owner.verificationToken,
    memberVerificationToken: member.verificationToken,
    ownerPassword,
    ownerPasswordRandomPart: randomParts.ownerPassword,
    memberPassword,
    memberPasswordRandomPart: randomParts.memberPassword,
    operatorSessionCookie: operator.cookie.slice(sessionCookieName.length + 1),
    operatorSessionToken: operator.sessionToken,
    operatorVerificationToken: operator.verificationToken,
    operatorPassword,
    operatorPasswordRandomPart: randomParts.operatorPassword,
    twoFactorPasswordRandomPart: randomParts.twoFactorPassword,
    ...twoFactorSecrets,
  };
  return { fixture, secrets };
}

async function injectLeak(fixture, source, value) {
  if (source === "console") {
    console.error(new Error(`synthetic leak ${value}`));
  } else if (source === "request-url") {
    fixture.log.observeRequest("GET", `${origin}/api/synthetic?value=${encodeURIComponent(value)}`);
  } else if (source === "error-response") {
    await fixture.log.observeResponse("/api/synthetic", new Response(JSON.stringify({ code: "SYNTHETIC" }), { status: 400, headers: { "x-synthetic": encodeURIComponent(value) } }));
  } else if (source === "sse") {
    await fixture.log.observeEvents("/api/synthetic/events", new Response(`id: 9\nevent: failed\ndata: ${JSON.stringify({ value })}\n\n`, { headers: { "content-type": "text/event-stream" } }));
  } else if (source === "ops-response") {
    await fixture.log.observeOpsResponse("/api/synthetic/ops", new Response(JSON.stringify({ organizations: [{ name: value }] })));
  } else if (source === "usage-event") {
    await fixture.database.prepare("INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES (?, ?, 'copy', 'mail', ?)")
      .bind(organizationId, value, Date.now()).run();
  } else {
    await fixture.database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES (?, ?, NULL, 'synthetic.leak', 'synthetic', ?, 'success', ?)")
      .bind(crypto.randomUUID(), organizationId, value, Date.now()).run();
  }
}

async function removeInjectedLeak(fixture, observedCount, value) {
  fixture.log.entries.length = observedCount;
  await fixture.database.prepare("DELETE FROM audit_logs WHERE action = 'synthetic.leak'").run();
  await fixture.database.prepare("DELETE FROM artifact_usage_events WHERE artifact_id = ?").bind(value).run();
}

test("T-LOG-01 登録から AI 実行・コピーの記録・失敗要求・2段階認証までのログ・要求 URL・エラー応答・SSE・監査ログ・利用イベントに本文・ファイル名・Token・パスワード・2段階認証の秘密と回復コードが出ず、出せば検出する", async (t) => {
  const { fixture, secrets } = await runObservedFlow(t);
  const observations = await fixture.observations();
  assert.deepEqual(
    observations.filter((entry) => entry.source === "error-response").map((entry) => entry.label.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gu, ":id")),
    [
      "400 /api/auth/verify-email",
      "401 /api/auth/sign-in/email",
      "403 /api/v1/organizations/garden-log/invitations",
      "400 /api/v1/organizations/garden-log/invitations",
      "403 /api/v1/invitations/:id/accept",
      "400 /api/v1/organizations/garden-log/uploads",
      "400 /api/v1/organizations/garden-log/uploads",
      "403 /api/v1/organizations/garden-other/uploads",
      "400 /api/v1/organizations/garden-log/ai-runs",
      "400 /api/v1/organizations/garden-log/ai-runs",
      "403 /api/v1/organizations/garden-other/ai-runs",
      "409 /api/v1/organizations/garden-log/ai-runs",
      "429 /api/v1/organizations/garden-log/ai-runs",
      "403 /api/v1/ai-runs/:id",
      "403 /api/v1/ai-runs/:id/events",
      "400 /api/v1/usage-events",
      "404 /api/v1/ops/overview",
      "404 /api/v1/support-access-grants",
      "404 /api/v1/ops/support-access-grants/:id/resources/:id",
      "401 /api/v1/ai-runs/:id",
      "401 /api/auth/two-factor/confirm",
      "403 /api/auth/two-factor/disable",
      "401 /api/auth/two-factor/verify-totp",
      "401 /api/auth/two-factor/verify-recovery-code",
      "401 /api/auth/two-factor/verify-recovery-code",
    ],
  );
  assert.equal(observations.filter((entry) => entry.source === "sse").length, 2);
  const auditActions = new Set(observations.filter((entry) => entry.source === "audit-log").map((entry) => entry.label));
  assert.ok(auditActions.has("membership.role_changed") && auditActions.has("membership.left") && auditActions.has("ops.overview.view") &&
    auditActions.has("support_access_grant.created") && auditActions.has("support_access_grant.revoked") &&
    auditActions.has("ops.support_access_grant.list") && auditActions.has("ops.support_access_grant.view"), [...auditActions].join(","));
  assert.equal(observations.filter((entry) => entry.source === "ops-response").length, 1);
  assert.deepEqual(observations.filter((entry) => entry.source === "usage-event").map((entry) => entry.label).sort(), ["copy", "generated"]);
  assert.deepEqual(findLeaks(observations, secrets), []);

  const observedCount = fixture.log.entries.length;
  for (const source of sources) {
    for (const [name, value] of Object.entries(secrets)) {
      await t.test(`${source} に ${name} を1か所出すと検出する`, async () => {
        await injectLeak(fixture, source, value);
        const leaks = findLeaks(await fixture.observations(), secrets);
        await removeInjectedLeak(fixture, observedCount, value);
        assert.ok(leaks.some((leak) => leak.secret === name), JSON.stringify(leaks));
        assert.deepEqual([...new Set(leaks.map((leak) => leak.source))], [source]);
      });
    }
  }
  assert.deepEqual(findLeaks(await fixture.observations(), secrets), []);
});
