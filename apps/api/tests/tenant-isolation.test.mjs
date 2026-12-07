import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";

import { CONSENT_REQUIRED_CODE, CURRENT_CONSENT_VERSIONS as consents, publishFeatures } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { INVITATION_RESEND_INTERVAL_MS } from "../dist/domain/tenancy/invitation-service.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const origin = "http://minori.test";
const apiPrefix = "/api/v1";
const gardenA = "garden-tenant-a";
const gardenB = "garden-tenant-b";
const sessionCookieName = "better-auth.session_token";
const deniedStatuses = [403, 404];
const preRouteCodes = [CONSENT_REQUIRED_CODE, "UNTRUSTED_ORIGIN", "VERIFIED_SESSION_REQUIRED", "INVALID_REQUEST"];
const tablePath = "apps/api/tests/tenant-isolation.test.mjs の tenantRoutes";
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
  userCreditLimit: 100, providerCostJpyMicrosLimit: 10_000,
  validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
};

const exemptRoutes = new Map([
  ["ALL /api/v1/*", "同意の確認のミドルウェア（個々のルートは表で試す）"],
  ["ALL /api/auth/*", "本人の認証（Better Auth）"],
  ["ALL /api/auth/organization/*", "Better Auth の園 API を閉じるための入口"],
  ["GET /api/health", "園に結び付かない死活確認"],
  ["POST /api/auth/sign-up/email", "園に属する前の本人の登録"],
  ["POST /api/auth/send-verification-email", "本人のメール確認"],
  ["POST /api/auth/verify-email", "本人のメール確認"],
  ["GET /api/auth/verify-email", "本人のメール確認"],
  ["HEAD /api/auth/verify-email", "本人のメール確認"],
  ["POST /api/auth/sign-in/email", "本人のログイン"],
  ["GET /api/auth/get-session", "本人のセッション"],
  ["POST /api/auth/session/activity", "本人のセッション"],
  ["POST /api/auth/revoke-all", "本人のセッション"],
  ["POST /api/auth/sign-out", "本人のセッション"],
  ["GET /api/v1/consents", "本人の同意だけを返す（他人の同意の取消は consents/:consentId/withdraw の行で試す）"],
  ["POST /api/v1/consents", "本人の同意を記録する"],
  ["GET /api/v1/features", "園に結び付かない公開の機能一覧"],
]);

const orgHeader = (organizationId) => ({ "x-minori-organization-id": organizationId });

const tenantRoutes = [
  {
    route: "GET /api/v1/organizations", actor: "owner", ownList: true,
    request: () => ({ path: "/organizations" }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/members", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/members` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/management/members", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/management/members` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/invitations", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/invitations` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/usage", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/usage` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/retention-policy", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/retention-policy` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/shared-artifacts", actor: "owner", organizationByHeader: true,
    request: () => ({ path: `/organizations/${gardenB}/shared-artifacts` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/ai-runs", actor: "owner",
    request: () => ({ path: `/organizations/${gardenB}/ai-runs` }),
  },
  {
    route: "GET /api/v1/ai-runs/:runId", actor: "owner",
    request: (resources) => ({ path: `/ai-runs/${resources.runId}` }),
  },
  {
    route: "GET /api/v1/ai-runs/:runId/events", actor: "owner",
    request: (resources) => ({ path: `/ai-runs/${resources.runId}/events` }),
  },
  {
    route: "GET /api/v1/files/:fileId/content", actor: "owner",
    request: (resources) => ({ path: `/files/${resources.fileId}/content` }),
  },
  {
    route: "GET /api/v1/drafts/:draftId", actor: "owner", organizationByHeader: true,
    request: (resources) => ({ path: `/drafts/${resources.draftId}` }),
  },
  {
    route: "GET /api/v1/drafts/:draftId/versions", actor: "owner", organizationByHeader: true,
    request: (resources) => ({ path: `/drafts/${resources.draftId}/versions` }),
  },
  {
    route: "GET /api/v1/shared-artifacts/:shareId", actor: "owner", organizationByHeader: true,
    request: (resources) => ({ path: `/shared-artifacts/${resources.shareId}` }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/retention-policy/preview", actor: "owner",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy/preview`, key, body: { data_type: "conversation", days: 30 } }),
  },
  {
    route: "PATCH /api/v1/organizations/:organizationId/retention-policy", actor: "owner",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy`, key, body: { data_type: "conversation", days: 30 } }),
  },
  {
    route: "DELETE /api/v1/organizations/:organizationId/retention-policy/pending", actor: "owner",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy/pending`, key }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/invitations", actor: "owner",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/invitations`, key, body: { email: `tenant-b-new-${key}@example.test`, role: "member" } }),
  },
  {
    route: "POST /api/v1/invitations/:invitationId/resend", actor: "owner",
    request: (resources, key) => ({ path: `/invitations/${resources.resendInvitationId}/resend`, key }),
  },
  {
    route: "POST /api/v1/invitations/:invitationId/accept", actor: "invitee",
    request: (resources, key) => ({ path: `/invitations/${resources.acceptInvitationId}/accept`, key, body: { token: resources.acceptInvitationToken } }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/uploads", actor: "owner",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/uploads`, key, body: { feature_id: "unlimited", filename: `${resources.marker}.png`, mime_type: "image/png", size_bytes: resources.png.byteLength } }),
  },
  {
    route: "POST /api/v1/files/:fileId/complete", actor: "owner",
    request: (resources, key) => ({ path: `/files/${resources.pendingFileId}/complete`, key }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/ai-runs", actor: "owner",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/ai-runs`, key, body: { feature_id: "mail", input: { message: resources.marker } } }),
  },
  {
    route: "POST /api/v1/ai-runs/:runId/regenerations", actor: "owner",
    request: (resources, key) => ({ path: `/ai-runs/${resources.runId}/regenerations`, key, body: {} }),
  },
  {
    route: "POST /api/v1/artifacts/:artifactId/drafts", actor: "owner", organizationByHeader: true,
    request: (resources, key) => ({ path: `/artifacts/${resources.artifactId}/drafts`, key }),
  },
  {
    route: "PUT /api/v1/drafts/:draftId", actor: "owner", organizationByHeader: true,
    request: (resources, key) => ({ path: `/drafts/${resources.draftId}`, key, body: { expected_revision: resources.draftRevision, text: resources.draftText, create_version: true } }),
    afterControl: (resources, result) => ({ ...resources, draftRevision: result.revision }),
  },
  {
    route: "POST /api/v1/drafts/:draftId/versions/:version/restore", actor: "owner", organizationByHeader: true,
    request: (resources, key) => ({ path: `/drafts/${resources.draftId}/versions/${resources.draftVersion}/restore`, key, body: { expected_revision: resources.draftRevision } }),
    afterControl: (resources, result) => ({ ...resources, draftRevision: result.revision }),
  },
  {
    route: "POST /api/v1/artifacts/:artifactId/shares", actor: "owner", organizationByHeader: true,
    request: (resources, key) => ({ path: `/artifacts/${resources.artifactId}/shares`, key, body: { visibility: "organization", draft_revision: resources.draftRevision, draft_id: resources.draftId } }),
  },
  {
    route: "PATCH /api/v1/organizations/:organizationId/members/:membershipId/role", actor: "owner",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/members/${resources.memberMembershipId}/role`, body: { role: "admin", operationId: `operation-${key}` } }),
  },
  {
    route: "POST /api/v1/consents/:consentId/withdraw", actor: "member",
    request: (resources, key) => ({ path: `/consents/${resources.memberConsentId}/withdraw`, key, body: {} }),
  },
  {
    route: "DELETE /api/v1/shared-artifacts/:shareId", actor: "owner", organizationByHeader: true, destructive: true,
    request: (resources, key) => ({ path: `/shared-artifacts/${resources.shareId}`, key, body: {} }),
  },
  {
    route: "DELETE /api/v1/invitations/:invitationId", actor: "owner", destructive: true,
    request: (resources, key) => ({ path: `/invitations/${resources.resendInvitationId}`, key }),
  },
  {
    route: "DELETE /api/v1/organizations/:organizationId/members/:membershipId", actor: "owner", destructive: true,
    request: (resources, key) => ({ path: `/organizations/${gardenB}/members/${resources.memberMembershipId}`, body: { operationId: `operation-${key}` } }),
  },
];

function routeKeys(routes) {
  return [...new Set(routes.map((route) => `${route.method} ${route.path}`))];
}

function uncoveredRoutes(keys, table, exempt) {
  const listed = new Set([...table.map((entry) => entry.route), ...exempt.keys()]);
  return keys.filter((key) => !listed.has(key)).map((key) =>
    `${key} が他園の拒否の表にない。園に結び付くなら ${tablePath} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`);
}

function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + data.length)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
}

function validPng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 12, 34, 56, 255]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]));
}

async function createFixture(t, extendApp) {
  const { database, bucket } = await createMigratedLocalStorage(t, "tenant-isolation");
  const verificationDeliveries = [];
  const invitationDeliveries = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationDeliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: mailAcceptance } },
      invitations: { deliverInvitation: async (delivery) => invitationDeliveries.push(delivery) },
    },
  );
  extendApp?.(app);
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-tenant-isolation-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    ...syntheticR2Bindings,
  };
  async function call(path, { method, body, cookie, key, headers: extraHeaders = {} } = {}) {
    const headers = new Headers(extraHeaders);
    headers.set("origin", origin);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (key) headers.set("idempotency-key", key);
    return app.request(new Request(`${origin}${path}`, {
      method: method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }), undefined, bindings);
  }
  async function register(email, name) {
    const password = `tenant-isolation-password-${crypto.randomUUID()}`;
    assert.equal((await call("/api/auth/sign-up/email", { body: { name, email, password, consents } })).status, 202);
    const token = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const signedIn = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${sessionCookieName}=`));
    assert.ok(cookie);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    return { userId: user.id, cookie, email, name };
  }
  return { app, database, bucket, call, register, invitationDeliveries };
}

async function createGarden(database, organizationId, ownerUserId) {
  const now = Date.now();
  const memberId = `${organizationId}-${ownerUserId}`;
  await database.batch([
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, `${organizationId} 表示名`, organizationId, now),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, ownerUserId, now),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, ownerUserId, now, now),
  ]);
}

async function finishRun(database, runId, organizationId, userId, content) {
  const repository = createDurableAiRepository(database);
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  assert.ok(claim);
  const attempt = await database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  const providerRequestId = `synthetic-tenant-${runId}`;
  const providerUsage = { status: "known", cost: {
    providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
    pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
    nativeCostMicros: 1, jpyCostMicros: 1,
  } };
  const resultReference = `result-${runId}`;
  assert.equal(await repository.finalizeDispatch({
    dispatchKey, claimToken: claim.claimToken, now, providerRequestId,
    outcome: { kind: "completed", code: null },
    result: { reference: resultReference, content, retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    usageEvent: {
      organizationId, userId, featureId: "mail", runId, attemptId: attempt.id, providerRequestId, occurredAt: now, providerUsage,
      type: "settle", sourceEventKey: `result-settle:${runId}`, consumedUserCredits: 1,
    },
  }), true);
  return resultReference;
}

async function json(response, expected, label) {
  const text = await response.text();
  assert.equal(response.status, expected, `${label}: ${text}`);
  return JSON.parse(text);
}

async function inviteAndAccept(fixture, owner, invitee, key) {
  const created = await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: owner.cookie, key, body: { email: invitee.email, role: "member" },
  }), 201, "園B の招待");
  const token = fixture.invitationDeliveries.at(-1).token;
  await json(await fixture.call(`${apiPrefix}/invitations/${created.id}/accept`, {
    cookie: invitee.cookie, key: `${key}-accept`, body: { token },
  }), 200, "園B の招待の受け入れ");
  return (await fixture.database.prepare("SELECT id FROM member WHERE user_id=? AND organization_id=?").bind(invitee.userId, gardenB).first()).id;
}

async function seedGardens(fixture) {
  const marker = `T-TENANT-01園B目印-${crypto.randomUUID()}`;
  const ownerB = await fixture.register("tenant-b-owner@example.test", `${marker}-園B owner`);
  const memberB = await fixture.register("tenant-b-member@example.test", `${marker}-園B member`);
  const inviteeB = await fixture.register("tenant-b-invitee@example.test", `${marker}-園B 招待先`);
  const actorA = await fixture.register("tenant-a-owner@example.test", "園A owner");
  await createGarden(fixture.database, gardenB, ownerB.userId);
  await createGarden(fixture.database, gardenA, actorA.userId);
  const memberMembershipId = await inviteAndAccept(fixture, ownerB, memberB, "seed-invite-member-0001");

  const resendInvitation = await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: ownerB.cookie, key: "seed-invite-resend-0001", body: { email: "tenant-b-pending@example.test", role: "member" },
  }), 201, "園B の保留中の招待");
  await fixture.database.prepare("UPDATE tenant_invitation_deliveries SET created_at_ms = created_at_ms - ? WHERE invitation_id = ?").bind(INVITATION_RESEND_INTERVAL_MS + 1, resendInvitation.id).run();
  const acceptInvitation = await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: ownerB.cookie, key: "seed-invite-accept-0001", body: { email: inviteeB.email, role: "member" },
  }), 201, "園B の受け入れ前の招待");
  const acceptInvitationToken = fixture.invitationDeliveries.at(-1).token;

  const png = validPng();
  async function upload(key) {
    const created = await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/uploads`, {
      cookie: ownerB.cookie, key, body: { feature_id: "unlimited", filename: `${marker}.png`, mime_type: "image/png", size_bytes: png.byteLength },
    }), 201, "園B のアップロード");
    const objectKey = decodeURIComponent(new URL(created.upload_url).pathname.slice(`/${syntheticR2Bindings.FILE_UPLOAD_BUCKET_NAME}/`.length));
    await fixture.bucket.put(objectKey, png, { httpMetadata: { contentType: "image/png" } });
    return created.file_id;
  }
  const fileId = await upload("seed-upload-ready-0001");
  await json(await fixture.call(`${apiPrefix}/files/${fileId}/complete`, { cookie: ownerB.cookie, method: "POST", key: "seed-complete-0001" }), 200, "園B のファイル確定");
  const pendingFileId = await upload("seed-upload-pending-0001");

  const accepted = await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/ai-runs`, {
    cookie: ownerB.cookie, key: "seed-ai-run-0001", body: { feature_id: "mail", input: { message: marker } },
  }), 202, "園B の AI 実行");
  const runId = accepted.run_id;
  const resultText = JSON.stringify({ subject: `${marker} 件名`, body: `${marker} 本文` });
  const artifactId = await finishRun(fixture.database, runId, gardenB, ownerB.userId, resultText);
  const draft = await json(await fixture.call(`${apiPrefix}/artifacts/${artifactId}/drafts`, {
    cookie: ownerB.cookie, key: "seed-draft-create-0001", headers: orgHeader(gardenB), method: "POST",
  }), 201, "園B の下書き");
  const draftText = JSON.stringify({ subject: `${marker} 版`, body: `${marker} 版の本文` });
  const versioned = await json(await fixture.call(`${apiPrefix}/drafts/${draft.id}`, {
    cookie: ownerB.cookie, key: "seed-draft-version-0001", method: "PUT", headers: orgHeader(gardenB),
    body: { expected_revision: draft.revision, text: draftText, create_version: true },
  }), 200, "園B の下書きの版");
  const versions = await json(await fixture.call(`${apiPrefix}/drafts/${draft.id}/versions`, { cookie: ownerB.cookie, headers: orgHeader(gardenB) }), 200, "園B の版の一覧");
  const share = await json(await fixture.call(`${apiPrefix}/artifacts/${artifactId}/shares`, {
    cookie: ownerB.cookie, key: "seed-share-create-0001", headers: orgHeader(gardenB),
    body: { visibility: "organization", draft_revision: versioned.revision, draft_id: draft.id },
  }), 201, "園B の共有");
  const memberConsents = await json(await fixture.call(`${apiPrefix}/consents`, { cookie: memberB.cookie }), 200, "園B member の同意");

  const resources = {
    marker, png, runId, fileId, pendingFileId, artifactId, memberMembershipId,
    draftId: draft.id, draftRevision: versioned.revision, draftVersion: versions.items[0].version, draftText,
    shareId: share.id, memberConsentId: memberConsents.consents[0].id,
    resendInvitationId: resendInvitation.id, acceptInvitationId: acceptInvitation.id, acceptInvitationToken,
  };
  const secrets = [marker, ownerB.email, memberB.email, inviteeB.email, "tenant-b-pending@example.test", `${gardenB} 表示名`];
  const identifiers = [gardenB, ownerB.userId, memberB.userId, inviteeB.userId, runId, fileId, pendingFileId, artifactId,
    memberMembershipId, draft.id, share.id, resendInvitation.id, acceptInvitation.id, resources.memberConsentId];
  return { actorA, actors: { owner: ownerB, member: memberB, invitee: inviteeB }, resources, secrets, identifiers };
}

async function snapshot(database) {
  const tables = await database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%'").all();
  const results = await database.batch(tables.results.map(({ name }) => database.prepare(`SELECT * FROM "${name}"`)));
  return new Map(tables.results.map(({ name }, index) => [name, new Set(results[index].results.map((row) => JSON.stringify(row)))]));
}

function changedRows(before, after, identifiers) {
  const changes = [];
  for (const [table, afterRows] of after) {
    const beforeRows = before.get(table) ?? new Set();
    const touched = [...afterRows].filter((row) => !beforeRows.has(row)).concat([...beforeRows].filter((row) => !afterRows.has(row)));
    for (const row of touched) {
      if (identifiers.some((identifier) => row.includes(identifier))) changes.push(`${table}: ${row}`);
    }
  }
  return changes;
}

function secretForms(value) {
  const ascii = JSON.stringify(value).slice(1, -1).replace(/[^\x20-\x7e]/gu, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return [...new Set([value, encodeURIComponent(value), ascii, Buffer.from(value).toString("base64")])];
}

function orderedRoutes(table) {
  return [...table.filter((entry) => !entry.destructive), ...table.filter((entry) => entry.destructive)];
}

function routeRequest(entry, resources, key) {
  const [method, template] = entry.route.split(" ");
  const { path, body, key: idempotencyKey } = entry.request(resources, key);
  assert.equal(typeof path, "string", `${entry.route} の行に path がない`);
  const target = `${apiPrefix}${path}`;
  const pattern = new RegExp(`^${template.replace(/:[A-Za-z]+/gu, "[^/]+")}$`, "u");
  assert.match(target, pattern, `${entry.route} の行が別のパスを呼んでいる`);
  return { method, target, body, idempotencyKey };
}

function headerVariants(entry) {
  return entry.organizationByHeader ? [gardenA, gardenB] : [gardenA];
}

async function attack(fixture, seed, entry, cookie, key) {
  const problems = [];
  for (const headerOrganization of headerVariants(entry)) {
    const { method, target, body, idempotencyKey } = routeRequest(entry, seed.resources, `${key}-${headerOrganization}`);
    const label = `${entry.route}（${method} ${target}、園ヘッダー ${headerOrganization}）`;
    const before = await snapshot(fixture.database);
    const response = await fixture.call(target, { cookie, key: idempotencyKey, body, method, headers: orgHeader(headerOrganization) });
    const text = await response.text();
    if (entry.ownList) {
      if (response.status !== 200) problems.push(`${label} は 200 を返す（実際 ${response.status}）`);
    } else if (!deniedStatuses.includes(response.status)) {
      problems.push(`${label}が園A の本人に ${response.status} を返した。403 か 404 にする`);
    } else if (!(response.headers.get("content-type") ?? "").includes("application/json")) {
      problems.push(`${label}の ${response.status} がルートの応答でない（どのルートにも当たっていない）`);
    } else if (preRouteCodes.includes(JSON.parse(text).code)) {
      problems.push(`${label}がルートの認可より前の検査（${JSON.parse(text).code}）で止まり、他園の拒否を試せていない`);
    }
    const observed = `${[...response.headers].map(([name, value]) => `${name}: ${value}`).join("\n")}\n${text}`;
    for (const value of [...seed.secrets, ...(entry.ownList ? [gardenB] : [])]) {
      if (secretForms(value).some((form) => observed.includes(form))) problems.push(`${label}の応答に園B の値が出た: ${value}`);
    }
    for (const change of changedRows(before, await snapshot(fixture.database), seed.identifiers)) {
      problems.push(`${label}の呼び出しで園B の行が変わった: ${change}`);
    }
  }
  return problems;
}

async function control(fixture, seed, entry, key) {
  const { method, target, body, idempotencyKey } = routeRequest(entry, seed.resources, key);
  const response = await fixture.call(target, { cookie: seed.actors[entry.actor].cookie, key: idempotencyKey, method, body, headers: orgHeader(gardenB) });
  const text = await response.text();
  assert.ok(response.status < 400, `対照: 園B の ${entry.actor} の ${entry.route} は成功する（実際 ${response.status} ${text}）。要求の形が正しいので、園A への 403/404 は他園の拒否による`);
  if (entry.afterControl) seed.resources = entry.afterControl(seed.resources, JSON.parse(text));
}

async function switchIntoGardenBAndLeave(fixture, seed) {
  const leavingMembershipId = await inviteAndAccept(fixture, seed.actors.owner, seed.actorA, "switch-invite-a-0001");
  const listed = await json(await fixture.call(`${apiPrefix}/organizations`, { cookie: seed.actorA.cookie }), 200, "両方に所属した本人の園一覧");
  assert.ok(JSON.stringify(listed).includes(gardenB), "所属中は園B が一覧に出る");
  await json(await fixture.call(`${apiPrefix}/organizations/${gardenB}/members/${leavingMembershipId}`, {
    cookie: seed.actorA.cookie, method: "DELETE", body: { operationId: "operation-switch-leave-0001" },
  }), 200, "園B からの退園");
  seed.identifiers.push(leavingMembershipId);
}

test("T-TENANT-01 表は main の全ルートを覆い、園に結び付くルートは表か理由つきの除外のどちらかにある", () => {
  const keys = routeKeys(createApp().routes);
  assert.deepEqual(uncoveredRoutes(keys, tenantRoutes, exemptRoutes), []);
  assert.deepEqual([...tenantRoutes.map((entry) => entry.route), ...exemptRoutes.keys()].filter((key) => !keys.includes(key)), [], "表に実在しないルートがある");
  assert.equal(new Set(tenantRoutes.map((entry) => entry.route)).size, tenantRoutes.length, "表に同じルートが2回ある");
  assert.deepEqual(tenantRoutes.filter((entry) => !["owner", "member", "invitee"].includes(entry.actor)).map((entry) => entry.route), [], "行に対照の actor がない");
});

test("T-TENANT-01 表にないルートを足すと、足し方つきで失敗する", () => {
  const app = createApp();
  app.get(`${apiPrefix}/organizations/:organizationId/unlisted-report`, (context) => context.json({}));
  app.all(`${apiPrefix}/organizations/:organizationId/unlisted-any`, (context) => context.json({}));
  assert.deepEqual(uncoveredRoutes(routeKeys(app.routes), tenantRoutes, exemptRoutes), [
    `GET ${apiPrefix}/organizations/:organizationId/unlisted-report が他園の拒否の表にない。園に結び付くなら ${tablePath} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`,
    `ALL ${apiPrefix}/organizations/:organizationId/unlisted-any が他園の拒否の表にない。園に結び付くなら ${tablePath} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`,
  ]);
});

test("T-TENANT-01 園A の本人が園B の ID を差し込んでも、全ルートで 403/404 になり、園B の値も行の変化も出ない（退園直後も同じ）", async (t) => {
  const fixture = await createFixture(t);
  const seed = await seedGardens(fixture);
  const routes = orderedRoutes(tenantRoutes);

  const outsiderProblems = [];
  for (const [index, entry] of routes.entries()) {
    outsiderProblems.push(...await attack(fixture, seed, entry, seed.actorA.cookie, `attack-outsider-${String(index).padStart(4, "0")}`));
  }
  assert.deepEqual(outsiderProblems, []);

  await switchIntoGardenBAndLeave(fixture, seed);

  for (const [index, entry] of routes.entries()) {
    assert.deepEqual(await attack(fixture, seed, entry, seed.actorA.cookie, `attack-left-key-${String(index).padStart(4, "0")}`), []);
    await control(fixture, seed, entry, `control-key-${String(index).padStart(4, "0")}`);
  }
});

test("T-TENANT-01 他園の権限検査を外した読み取り・書き込みのルートを表に足すと、試験が失敗する", async (t) => {
  const leakyRead = `GET ${apiPrefix}/organizations/:organizationId/leaky-members`;
  const leakyWrite = `POST ${apiPrefix}/organizations/:organizationId/leaky-rename`;
  const fixture = await createFixture(t, (app) => {
    app.get(`${apiPrefix}/organizations/:organizationId/leaky-members`, async (context) => {
      const rows = await context.env.DB.prepare("SELECT user.name, user.email FROM member JOIN user ON user.id = member.user_id WHERE member.organization_id = ?")
        .bind(context.req.param("organizationId")).all();
      return context.json({ items: rows.results });
    });
    app.post(`${apiPrefix}/organizations/:organizationId/leaky-rename`, async (context) => {
      await context.env.DB.prepare("UPDATE organization SET name = '書き換え' WHERE id = ?").bind(context.req.param("organizationId")).run();
      return context.json({ status: "renamed" });
    });
  });
  const seed = await seedGardens(fixture);
  const readEntry = { route: leakyRead, actor: "owner", request: () => ({ path: `/organizations/${gardenB}/leaky-members` }) };
  const writeEntry = { route: leakyWrite, actor: "owner", request: () => ({ path: `/organizations/${gardenB}/leaky-rename`, body: {} }) };

  const readLabel = `${leakyRead}（GET ${apiPrefix}/organizations/${gardenB}/leaky-members、園ヘッダー ${gardenA}）`;
  const readProblems = await attack(fixture, seed, readEntry, seed.actorA.cookie, "attack-leaky-read");
  assert.ok(readProblems.includes(`${readLabel}が園A の本人に 200 を返した。403 か 404 にする`), readProblems.join("\n"));
  assert.ok(readProblems.includes(`${readLabel}の応答に園B の値が出た: ${seed.actors.owner.email}`), readProblems.join("\n"));
  const writeLabel = `${leakyWrite}（POST ${apiPrefix}/organizations/${gardenB}/leaky-rename、園ヘッダー ${gardenA}）`;
  const writeProblems = await attack(fixture, seed, writeEntry, seed.actorA.cookie, "attack-leaky-write");
  assert.ok(writeProblems.includes(`${writeLabel}が園A の本人に 200 を返した。403 か 404 にする`), writeProblems.join("\n"));
  assert.ok(writeProblems.some((problem) => problem.startsWith(`${writeLabel}の呼び出しで園B の行が変わった: organization: `)), writeProblems.join("\n"));
});
