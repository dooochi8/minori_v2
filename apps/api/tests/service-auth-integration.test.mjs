import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { publishFeatures } from "@minori/contracts";
import { createApp } from "../dist/index.js";
import { createFileStorageService } from "../dist/domain/files/index.js";
import { createD1FileInitializeIdempotency } from "../dist/domain/files/idempotency.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { connectR2FileUploads } from "../dist/transport/files/upload-dependencies.js";
import { verifySyntheticPut } from "./helpers/files-synthetic-s3.mjs";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const password = "local-only-service-integration-password";

async function createFixture(t, serviceOptions = {}) {
  const name = `service-auth-${crypto.randomUUID()}`;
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
  for (const file of (await readdir(migrationDirectory)).filter((name) => name.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, migrationDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) }, serviceOptions);
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-service-auth-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
  };
  async function call(path, { method, body, cookie, requestOrigin = origin, headers: extraHeaders = {}, rawBody } = {}) {
    const headers = new Headers({ "cf-connecting-ip": nextSourceAddress(), ...extraHeaders });
    if (requestOrigin !== null) headers.set("origin", requestOrigin);
    if (body !== undefined || rawBody !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    return app.request(new Request(`${origin}${path}`, {
      method: method ?? (body === undefined && rawBody === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined && rawBody === undefined ? {} : { body: rawBody ?? JSON.stringify(body) }),
    }), undefined, bindings);
  }
  async function signIn(email) {
    const registration = await call("/api/auth/sign-up/email", { body: { name: "API結合テスト", email, password, consents } });
    assert.equal(registration.status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const response = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(response.status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    return { userId: user.id, cookie };
  }
  async function join(userId, organizationId, role = "member") {
    const now = Date.now();
    const memberId = `${organizationId}-${userId}`;
    await database.batch([
      database.prepare("INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, now),
      database.prepare("INSERT OR IGNORE INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(memberId, organizationId, userId, role, now),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, userId, now, now),
      externalAiConsentStatement(database, userId, now),
    ]);
    return memberId;
  }
  return { database, bucket, call, signIn, join, bindings };
}

const syntheticR2Configuration = {
  accountId: "a".repeat(32), bucketName: "synthetic-local-files",
  accessKeyId: "b".repeat(32), secretAccessKey: "c".repeat(64),
};
const syntheticR2Bindings = {
  FILE_UPLOAD_ACCOUNT_ID: syntheticR2Configuration.accountId,
  FILE_UPLOAD_BUCKET_NAME: syntheticR2Configuration.bucketName,
  FILE_UPLOAD_ACCESS_KEY_ID: syntheticR2Configuration.accessKeyId,
  FILE_UPLOAD_SECRET_ACCESS_KEY: syntheticR2Configuration.secretAccessKey,
  FILE_UPLOAD_FEATURES: "unlimited",
};
const uploadPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPgUbL4DwACCgFmeGgpMwAAAABJRU5ErkJggg==", "base64");
const signedUploadBody = { feature_id: "unlimited", filename: "synthetic.png", mime_type: "image/png", size_bytes: uploadPng.length };
const signedUploadPath = "/api/v1/organizations/garden-a/uploads";

test("署名PUT接続は実Cookieから独立署名検査の合成PUT・確定・本人取得まで通る", async (t) => {
  const fixture = await createFixture(t);
  Object.assign(fixture.bindings, syntheticR2Bindings);
  const alice = await fixture.signIn("signed-upload-owner@example.test");
  const bob = await fixture.signIn("signed-upload-other@example.test");
  await fixture.join(alice.userId, "garden-a", "member");
  await fixture.join(bob.userId, "garden-a", "owner");
  const options = { cookie: alice.cookie, body: signedUploadBody, headers: { "idempotency-key": "signed-upload-flow-0001" } };
  const initialized = await fixture.call(signedUploadPath, options);
  assert.equal(initialized.status, 201);
  assert.equal(initialized.headers.get("cache-control"), "no-store");
  const receipt = await initialized.json();
  assert.deepEqual(await (await fixture.call(signedUploadPath, options)).json(), receipt);
  const row = await fixture.database.prepare("SELECT * FROM private_files WHERE id=?").bind(receipt.file_id).first();
  assert.equal(row.status, "pending");
  const putKey = verifySyntheticPut({ url: receipt.upload_url, method: "PUT", headers: { "content-type": "image/png", "content-length": String(uploadPng.length) }, bytes: uploadPng, now: Date.now(), configuration: syntheticR2Configuration });
  assert.equal(putKey, row.object_key);
  const path = `/api/v1/files/${receipt.file_id}`;
  assert.equal((await fixture.call(`${path}/content`, { cookie: alice.cookie })).status, 409);
  // This is an in-process test receiver, NOT a network PUT to Cloudflare.
  await fixture.bucket.put(putKey, uploadPng, { httpMetadata: { contentType: "image/png" } });
  const complete = { method: "POST", cookie: alice.cookie, headers: { "idempotency-key": "signed-upload-complete-0001" } };
  assert.equal((await fixture.call(`${path}/complete`, { ...complete, cookie: bob.cookie })).status, 403);
  assert.equal((await fixture.call(`${path}/complete`, complete)).status, 200);
  assert.equal((await fixture.call(`${path}/complete`, complete)).status, 200);
  assert.equal((await fixture.call(`${path}/content`, { cookie: bob.cookie })).status, 403);
  const content = await fixture.call(`${path}/content`, { cookie: alice.cookie });
  assert.equal(content.status, 200);
  assert.equal(content.headers.get("cache-control"), "no-store");
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), uploadPng);
  const replayed = await fixture.call(signedUploadPath, options);
  assert.equal(replayed.status, 409);
  assert.equal((await replayed.json()).code, "FILE_NOT_READY");
  await fixture.database.prepare("UPDATE membership_states SET status='suspended',version=version+1 WHERE user_id=?").bind(alice.userId).run();
  assert.equal((await fixture.call(`${path}/content`, { cookie: alice.cookie })).status, 403);
});

test("署名PUTの未設定・不正設定・Feature外・他園・不正入力は保存前に拒否する", async (t) => {
  const fixture = await createFixture(t);
  const alice = await fixture.signIn("signed-upload-denied@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const options = { cookie: alice.cookie, body: signedUploadBody, headers: { "idempotency-key": "signed-upload-denied-0001" } };
  const warnings = [];
  const warn = t.mock.method(console, "warn", (line) => warnings.push(line));
  const invalid = [JSON.stringify({ event: "file_upload_config_invalid" })];
  for (const [label, setting, expected] of [
    ["未設定", {}, []],
    ["Featureを空にして止めた", { ...syntheticR2Bindings, FILE_UPLOAD_FEATURES: "" }, []],
    ["鍵が空", { ...syntheticR2Bindings, FILE_UPLOAD_SECRET_ACCESS_KEY: "" }, invalid],
    ["接続先だけない", { FILE_UPLOAD_FEATURES: "unlimited" }, invalid],
    ["Account IDの形が違う", { ...syntheticR2Bindings, FILE_UPLOAD_ACCOUNT_ID: "https://untrusted.example" }, invalid],
    ["対象外のFeature", { ...syntheticR2Bindings, FILE_UPLOAD_FEATURES: "mail" }, invalid],
  ]) {
    for (const key of Object.keys(syntheticR2Bindings)) delete fixture.bindings[key];
    Object.assign(fixture.bindings, setting);
    assert.equal((await fixture.call(signedUploadPath, options)).status, 503, label);
    assert.deepEqual(warnings.splice(0), expected, label);
  }
  warn.mock.restore();
  Object.assign(fixture.bindings, syntheticR2Bindings);
  assert.equal((await fixture.call(signedUploadPath, { ...options, cookie: undefined })).status, 401);
  assert.equal((await fixture.call(signedUploadPath, { ...options, requestOrigin: "https://untrusted.example" })).status, 403);
  for (const feature_id of ["mail", "nurie", "unknown", "__proto__"]) {
    assert.equal((await fixture.call(signedUploadPath, { ...options, body: { ...signedUploadBody, feature_id } })).status, feature_id === "__proto__" ? 400 : 403);
  }
  assert.equal((await fixture.call("/api/v1/organizations/garden-b/uploads", options)).status, 403);
  for (const bad of [{ size_bytes: 0 }, { size_bytes: 5 * 1024 * 1024 + 1 }, { mime_type: "text/plain" }, { object_key: "forged" }]) {
    assert.equal((await fixture.call(signedUploadPath, { ...options, body: { ...signedUploadBody, ...bad } })).status, 400);
  }
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM file_initialize_idempotency_records").first()).count, 0);
});

test("署名PUT発行中の所属失効はURLを返さずpendingとclaimを掃除する", async (t) => {
  const fixture = await createFixture(t, { files: { connectUploads(bindings) {
    const { kind, dependencies } = connectR2FileUploads(bindings);
    return { kind, dependencies: { ...dependencies, presignedUploadIssuer: { async issue(request) {
      const grant = await dependencies.presignedUploadIssuer.issue(request);
      await bindings.DB.prepare("UPDATE membership_states SET status='suspended',version=version+1 WHERE organization_id='garden-a'").run();
      return grant;
    } } } };
  } } });
  Object.assign(fixture.bindings, syntheticR2Bindings);
  const alice = await fixture.signIn("signed-upload-race@example.test");
  await fixture.join(alice.userId, "garden-a");
  const response = await fixture.call(signedUploadPath, { cookie: alice.cookie, body: signedUploadBody, headers: { "idempotency-key": "signed-upload-race-0001" } });
  assert.equal(response.status, 403);
  assert.equal("upload_url" in await response.json(), false);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM file_initialize_idempotency_records WHERE status='committed'").first()).count, 0);
});

test("署名PUTを通った同容量の偽PNGも完了検証で拒否し取得不能にする", async (t) => {
  const fixture = await createFixture(t);
  Object.assign(fixture.bindings, syntheticR2Bindings);
  const alice = await fixture.signIn("signed-upload-invalid-content@example.test");
  await fixture.join(alice.userId, "garden-a");
  const initialized = await fixture.call(signedUploadPath, { cookie: alice.cookie, body: signedUploadBody, headers: { "idempotency-key": "signed-upload-invalid-png-0001" } });
  assert.equal(initialized.status, 201);
  const receipt = await initialized.json();
  const bytes = Buffer.from(uploadPng); bytes[0] = 0;
  const key = verifySyntheticPut({ url: receipt.upload_url, method: "PUT", headers: { "content-type": "image/png", "content-length": String(bytes.length) }, bytes, now: Date.now(), configuration: syntheticR2Configuration });
  assert.ok(key);
  await fixture.bucket.put(key, bytes, { httpMetadata: { contentType: "image/png" } });
  const completed = await fixture.call(`/api/v1/files/${receipt.file_id}/complete`, { method: "POST", cookie: alice.cookie, headers: { "idempotency-key": "signed-upload-invalid-complete-0001" } });
  assert.equal(completed.status, 409);
  assert.equal((await completed.json()).code, "FILE_REJECTED");
  assert.equal((await fixture.database.prepare("SELECT status FROM private_files WHERE id=?").bind(receipt.file_id).first()).status, "rejected");
  assert.equal((await fixture.call(`/api/v1/files/${receipt.file_id}/content`, { cookie: alice.cookie })).status, 409);
});

test("署名PUTのcommit中にFeatureを停止したらreceiptを保持してURL返却を拒否する", async (t) => {
  const fixture = await createFixture(t, { files: { createInitializeIdempotency(bindings) {
    const port = createD1FileInitializeIdempotency(bindings.DB);
    return { async begin(input) {
      const claim = await port.begin(input);
      return claim.kind !== "new" ? claim : { ...claim, async commit(receipt) {
        await claim.commit(receipt);
        bindings.FILE_UPLOAD_FEATURES = "";
      } };
    } };
  } } });
  Object.assign(fixture.bindings, syntheticR2Bindings);
  const alice = await fixture.signIn("signed-upload-disable@example.test");
  await fixture.join(alice.userId, "garden-a");
  const options = { cookie: alice.cookie, body: signedUploadBody, headers: { "idempotency-key": "signed-upload-disable-0001" } };
  const denied = await fixture.call(signedUploadPath, options);
  assert.equal(denied.status, 403);
  assert.equal("upload_url" in await denied.json(), false);
  const row = await fixture.database.prepare("SELECT file_id,status FROM file_initialize_idempotency_records").first();
  assert.equal(row.status, "committed");
  assert.equal((await fixture.call(signedUploadPath, options)).status, 503);
  fixture.bindings.FILE_UPLOAD_FEATURES = "unlimited";
  const replay = await fixture.call(signedUploadPath, options);
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).file_id, row.file_id);
  await fixture.database.prepare("UPDATE membership_states SET status='suspended',version=version+1 WHERE user_id=?").bind(alice.userId).run();
  assert.equal((await fixture.call(signedUploadPath, options)).status, 403);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 1);
});

function syntheticUploadServices(overrides = {}) {
  return { files: {
    uploadOrigin: "https://uploads.example.test",
    presignedUploadIssuer: { async issue(request) {
      return { ...request, method: "PUT", url: `https://uploads.example.test/${request.objectKey}?synthetic=1` };
    } },
    authorizeFeature: async ({ featureId }) => featureId === "mail",
    ...overrides,
  } };
}

test("園管理一覧は実Cookieの現在の管理者だけに返し招待Tokenを含めない", async (t) => {
  const deliveries = [];
  const fixture = await createFixture(t, { invitations: { deliverInvitation: async (delivery) => deliveries.push(delivery) } });
  const owner = await fixture.signIn("management-owner@example.test");
  const admin = await fixture.signIn("management-admin@example.test");
  const member = await fixture.signIn("management-member@example.test");
  const outsider = await fixture.signIn("management-outsider@example.test");
  await fixture.join(owner.userId, "garden-a", "owner");
  await fixture.join(admin.userId, "garden-a", "admin");
  await fixture.join(member.userId, "garden-a", "member");
  await fixture.join(outsider.userId, "garden-b", "owner");
  const base = "/api/v1/organizations/garden-a";
  const created = await fixture.call(`${base}/invitations`, {
    cookie: owner.cookie,
    body: { email: "management-recipient@example.test", role: "member" },
    headers: { "idempotency-key": "cookie-management-invitation-001" },
  });
  assert.equal(created.status, 201);
  const invitation = await created.json();
  assert.equal(deliveries.length, 1);
  for (const resource of ["management/members", "invitations"]) {
    const path = `${base}/${resource}`;
    assert.equal((await fixture.call(path)).status, 401);
    assert.equal((await fixture.call(path, { cookie: member.cookie })).status, 403);
    assert.equal((await fixture.call(path, { cookie: outsider.cookie })).status, 403);
    assert.equal((await fixture.call(path, { cookie: owner.cookie, requestOrigin: "https://untrusted.example" })).status, 403);
    for (const actor of [owner, admin]) {
      const response = await fixture.call(path, { cookie: actor.cookie, requestOrigin: null });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "no-store");
      const body = await response.json();
      assert.equal(body.userId, actor.userId);
      assert.equal(body.organizationId, "garden-a");
      assert.equal(JSON.stringify(body).includes(deliveries[0].token), false);
      if (resource === "management/members") {
        assert.deepEqual(new Set(body.members.map((item) => item.userId)), new Set([owner.userId, admin.userId, member.userId]));
        assert.equal(body.members.some((item) => item.userId === outsider.userId), false);
      } else {
        assert.equal(body.invitations.length, 1);
        assert.equal(body.invitations[0].id, invitation.id);
        assert.equal(body.invitations[0].status, "pending");
        assert.equal("token" in body.invitations[0], false);
        assert.equal("tokenHash" in body.invitations[0], false);
      }
    }
    await fixture.database.prepare("UPDATE membership_states SET status='suspended',version=version+1 WHERE user_id=?").bind(admin.userId).run();
    assert.equal((await fixture.call(path, { cookie: admin.cookie })).status, 403);
    await fixture.database.prepare("UPDATE membership_states SET status='active',version=version+1 WHERE user_id=?").bind(admin.userId).run();
  }
});

test("実Cookieの招待は受信本人だけが受諾でき、再入園で以前のRoleを復元しない", async (t) => {
  const deliveries = [];
  const fixture = await createFixture(t, { invitations: { deliverInvitation: async (delivery) => deliveries.push(delivery) } });
  const owner = await fixture.signIn("invite-owner@example.test");
  const recipient = await fixture.signIn("invite-recipient@example.test");
  await fixture.join(owner.userId, "garden-a", "owner");
  const path = "/api/v1/organizations/garden-a/invitations";
  const options = {
    cookie: owner.cookie, body: { email: "invite-recipient@example.test", role: "admin" },
    headers: { "idempotency-key": "cookie-invitation-create-001" },
  };
  assert.equal((await fixture.call(path, { ...options, cookie: undefined })).status, 401);
  assert.equal((await fixture.call(path, { ...options, requestOrigin: "https://untrusted.example" })).status, 403);
  assert.equal((await fixture.call(path, { ...options, cookie: recipient.cookie })).status, 403);
  const created = await fixture.call(path, options);
  assert.equal(created.status, 201);
  const invitation = await created.json();
  assert.equal(invitation.delivery_status, "sent");
  assert.equal("token" in invitation, false);
  assert.equal(created.headers.get("cache-control"), "no-store");
  assert.equal((await fixture.call(path, options)).status, 201);
  assert.equal(deliveries.length, 1);
  const acceptPath = `/api/v1/invitations/${invitation.id}/accept`;
  const acceptOptions = { cookie: recipient.cookie, body: { token: deliveries[0].token }, headers: { "idempotency-key": "cookie-invitation-accept-001" } };
  assert.equal((await fixture.call(acceptPath, { ...acceptOptions, cookie: owner.cookie })).status, 403);
  assert.equal((await fixture.call(acceptPath, { cookie: recipient.cookie })).status, 404);
  assert.equal((await fixture.database.prepare("SELECT status FROM tenant_invitations WHERE id=?").bind(invitation.id).first()).status, "pending");
  assert.equal((await fixture.call(acceptPath, acceptOptions)).status, 200);
  assert.equal((await fixture.call(acceptPath, acceptOptions)).status, 200);
  const firstMember = await fixture.database.prepare("SELECT id,role FROM member WHERE user_id=? AND organization_id='garden-a'").bind(recipient.userId).first();
  assert.equal(firstMember.role, "admin");
  const leave = await fixture.call(`/api/v1/organizations/garden-a/members/${firstMember.id}`, {
    method: "DELETE", cookie: owner.cookie, body: { operationId: "cookie-invitation-leave-001" },
  });
  assert.equal(leave.status, 200);
  const second = await fixture.call(path, { ...options, body: { email: "invite-recipient@example.test", role: "member" }, headers: { "idempotency-key": "cookie-invitation-create-002" } });
  assert.equal(second.status, 201);
  const secondInvitation = await second.json();
  assert.equal((await fixture.call(`/api/v1/invitations/${secondInvitation.id}/accept`, {
    cookie: recipient.cookie, body: { token: deliveries[1].token }, headers: { "idempotency-key": "cookie-invitation-accept-002" },
  })).status, 200);
  const secondMember = await fixture.database.prepare("SELECT id,role FROM member WHERE user_id=? AND organization_id='garden-a'").bind(recipient.userId).first();
  assert.notEqual(secondMember.id, firstMember.id);
  assert.equal(secondMember.role, "member");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM membership_events WHERE subject_user_id=? AND event_type='rejoined'").bind(recipient.userId).first()).count, 1);
  await fixture.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(owner.userId).run();
  assert.equal((await fixture.call(path, options)).status, 403);
});

test("招待配送未設定時は認証後503となり招待・receiptを作成しない", async (t) => {
  const fixture = await createFixture(t);
  const owner = await fixture.signIn("invite-disabled@example.test");
  await fixture.join(owner.userId, "garden-a", "owner");
  const response = await fixture.call("/api/v1/organizations/garden-a/invitations", {
    cookie: owner.cookie, body: { email: "not-sent@example.test", role: "member" },
    headers: { "idempotency-key": "cookie-invitation-disabled-001" },
  });
  assert.equal(response.status, 503);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitations").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count, 0);
});

test("実CookieのAI結果GET/SSEは切断後も永続結果を返し、別本人と所属失効を拒否する", async (t) => {
  const fixture = await createFixture(t, { featureManifest: publishFeatures(["mail"]), aiAcceptance: { features: { mail: {
    providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
    reservedUserCredits: 2, reservedProviderCostJpyMicros: 10,
    userCreditLimit: 10, providerCostJpyMicrosLimit: 100,
    validateInput: (input) => typeof input.message === "string",
  } } } });
  const alice = await fixture.signIn("result-reader@example.test");
  const bob = await fixture.signIn("result-other@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  await fixture.join(bob.userId, "garden-a", "owner");
  const acceptance = await fixture.call("/api/v1/organizations/garden-a/ai-runs", {
    body: { feature_id: "mail", input: { message: "合成入力" } },
    headers: { "idempotency-key": "result-read-00000001" }, cookie: alice.cookie,
  });
  assert.equal(acceptance.status, 202);
  const { run_id: runId } = await acceptance.json();
  const repository = createDurableAiRepository(fixture.database);
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  assert.ok(claim);
  const attempt = await fixture.database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  // Synthetic server-side completion only: no external Provider or charge.
  assert.equal(await repository.finalizeDispatch({
    dispatchKey, claimToken: claim.claimToken, now, outcome: { kind: "completed", code: null }, providerRequestId: "synthetic-result-1",
    result: { reference: `result-${runId}`, content: "合成の確定結果", retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    usageEvent: {
      type: "settle", organizationId: "garden-a", userId: alice.userId, featureId: "mail", runId,
      attemptId: attempt.id, providerRequestId: "synthetic-result-1", sourceEventKey: `result-settle:${runId}`,
      occurredAt: now, consumedUserCredits: 1,
      providerUsage: { status: "known", cost: {
        providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
        pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
        usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
        nativeCostMicros: 1, jpyCostMicros: 1,
      } },
    },
  }), true);
  const path = `/api/v1/ai-runs/${runId}`;
  const before = (await fixture.database.prepare("SELECT COUNT(*) AS count FROM usage_event_receipts").first()).count;
  const anonymous = await fixture.call(path);
  assert.equal(anonymous.status, 401);
  const anonymousBody = await anonymous.json();
  assert.equal(anonymousBody.code, "VERIFIED_SESSION_REQUIRED");
  assert.match(anonymousBody.code, /^[A-Z][A-Z0-9_]*$/u);
  assert.equal(typeof anonymousBody.message, "string");
  assert.equal(typeof anonymousBody.request_id, "string");
  assert.equal(anonymousBody.request_id.length > 0, true);
  assert.deepEqual(Object.keys(anonymousBody).sort(), ["code", "message", "request_id"]);
  const denied = await fixture.call(path, { cookie: bob.cookie });
  assert.equal(denied.status, 403);
  const deniedBody = await denied.json();
  assert.equal(deniedBody.code, "RUN_ACCESS_DENIED");
  assert.deepEqual(Object.keys(deniedBody).sort(), ["code", "message", "request_id"]);
  const first = await fixture.call(path, { cookie: alice.cookie });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get("cache-control"), "no-store");
  const firstBody = await first.json();
  assert.equal(firstBody.result.content, "合成の確定結果");
  assert.equal(firstBody.run_id, runId);
  assert.equal(firstBody.organization_id, "garden-a");
  assert.equal(firstBody.feature_id, "mail");
  assert.equal(firstBody.settlement_status, "settled");
  assert.equal(firstBody.runId, undefined);
  assert.equal(firstBody.user_id, alice.userId);
  const stream = await fixture.call(`${path}/events`, { cookie: alice.cookie });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  assert.match(new TextDecoder().decode((await reader.read()).value), /id: 1/u);
  await reader.cancel();
  const reconnected = await fixture.call(`${path}/events?cursor=1`, { cookie: alice.cookie });
  assert.equal(reconnected.status, 200);
  assert.match(await reconnected.text(), /event: completed/u);
  const recovered = await fixture.call(path, { cookie: alice.cookie });
  assert.equal(recovered.status, 200);
  assert.equal((await recovered.json()).result.content, "合成の確定結果");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_attempts").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM usage_event_receipts").first()).count, before);
  const guardedStream = await fixture.call(`${path}/events`, { cookie: alice.cookie });
  const guardedReader = guardedStream.body.getReader();
  assert.match(new TextDecoder().decode((await guardedReader.read()).value), /id: 1/u);
  await fixture.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(alice.userId).run();
  assert.equal((await guardedReader.read()).done, true);
  assert.equal((await fixture.call(path, { cookie: alice.cookie })).status, 403);
  assert.equal((await fixture.call(`${path}/events`, { cookie: alice.cookie })).status, 403);
  await fixture.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(alice.userId).run();
  const resultRow = await fixture.database.prepare("SELECT created_at FROM ai_run_results WHERE run_id=?").bind(runId).first();
  await fixture.database.prepare("UPDATE ai_run_results SET retention_expires_at=? WHERE run_id=?")
    .bind(new Date(Date.parse(resultRow.created_at) + 1).toISOString(), runId).run();
  const expiredResult = await fixture.call(path, { cookie: alice.cookie });
  assert.equal(expiredResult.status, 200);
  assert.equal((await expiredResult.json()).result, null);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM usage_event_receipts").first()).count, before);
  await fixture.database.prepare("UPDATE session SET updated_at=? WHERE user_id=?").bind(Date.now() - 14 * 86_400_000, alice.userId).run();
  assert.equal((await fixture.call(path, { cookie: alice.cookie })).status, 401);
});

test("AI履歴の実Cookie一覧は本人と選択園に限定されページ送りでも実行しない", async (t) => {
  const fixture = await createFixture(t, { featureManifest: publishFeatures(["mail"]), aiAcceptance: { features: { mail: {
    providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
    reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
    userCreditLimit: 100, providerCostJpyMicrosLimit: 100,
    validateInput: (input) => typeof input.message === "string",
  } } } });
  const alice = await fixture.signIn("history-owner@example.test");
  const bob = await fixture.signIn("history-other-owner@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  await fixture.join(alice.userId, "garden-b", "member");
  await fixture.join(bob.userId, "garden-a", "owner");
  const expected = [];
  for (const [index, actor, garden] of [
    [1, alice, "garden-a"], [2, alice, "garden-a"], [3, alice, "garden-b"], [4, bob, "garden-a"],
  ]) {
    const accepted = await fixture.call(`/api/v1/organizations/${garden}/ai-runs`, {
      cookie: actor.cookie,
      body: { feature_id: "mail", input: { message: "履歴用の合成入力" } },
      headers: { "idempotency-key": `cookie-history-run-000${index}` },
    });
    assert.equal(accepted.status, 202);
    const run = await accepted.json();
    if (index <= 2) expected.push(run.run_id);
  }
  const path = "/api/v1/organizations/garden-a/ai-runs";
  const counts = async () => Promise.all(["ai_runs", "ai_attempts", "usage_event_receipts"].map(async (table) =>
    (await fixture.database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count));
  const before = await counts();
  assert.equal((await fixture.call(path)).status, 401);
  assert.equal((await fixture.call("/api/v1/organizations/garden-b/ai-runs", { cookie: bob.cookie })).status, 403);
  assert.equal((await fixture.call(`${path}?limit=21`, { cookie: alice.cookie })).status, 400);
  assert.equal((await fixture.call(path, { cookie: alice.cookie, requestOrigin: "https://untrusted.example" })).status, 403);
  const spoofed = await fixture.call(`${path}?userId=${bob.userId}`, { cookie: alice.cookie });
  assert.equal(spoofed.status, 200);
  const scoped = await spoofed.json();
  assert.equal(scoped.userId, alice.userId);
  assert.deepEqual(new Set(scoped.items.map((item) => item.runId)), new Set(expected));
  assert.ok(scoped.items.every((item) => item.userId === alice.userId && item.organizationId === "garden-a"));
  const observed = [];
  let cursor = null;
  for (let page = 0; page < 2; page += 1) {
    const response = await fixture.call(`${path}?limit=1${cursor === null ? "" : `&cursor=${encodeURIComponent(cursor)}`}`, {
      cookie: alice.cookie, requestOrigin: null,
    });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    const body = await response.json();
    assert.equal(body.userId, alice.userId);
    assert.equal(body.organizationId, "garden-a");
    assert.equal(body.items.length, 1);
    for (const item of body.items) {
      assert.equal(item.userId, alice.userId);
      assert.equal(item.organizationId, "garden-a");
      assert.equal("result" in item, false);
      assert.equal("input" in item, false);
      observed.push(item.runId);
    }
    cursor = body.nextCursor;
    if (page === 0) assert.equal(typeof cursor, "string");
  }
  assert.equal(cursor, null);
  assert.deepEqual(new Set(observed), new Set(expected));
  assert.deepEqual(await counts(), before);
  await fixture.database.prepare("UPDATE membership_states SET status='suspended',version=version+1 WHERE user_id=? AND organization_id='garden-a'").bind(alice.userId).run();
  assert.equal((await fixture.call(path, { cookie: alice.cookie })).status, 403);
  assert.deepEqual(await counts(), before);
});

test("実Cookieの添付初期化はD1記録から同じIDを復元し、現在所属を再検査する", async (t) => {
  const fixture = await createFixture(t, syntheticUploadServices());
  const alice = await fixture.signIn("durable-upload@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const body = { feature_id: "mail", filename: "synthetic.png", mime_type: "image/png", size_bytes: 128 };
  const headers = { "idempotency-key": "durable-upload-00000001" };
  const send = (overrides = {}) => fixture.call("/api/v1/organizations/garden-a/uploads", {
    body, headers, cookie: alice.cookie, ...overrides,
  });
  const first = await send();
  assert.equal(first.status, 201);
  const receipt = await first.json();
  const replay = await send();
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), receipt);
  assert.equal(replay.headers.get("cache-control"), "no-store");
  assert.equal((await send({ body: { ...body, size_bytes: 129 } })).status, 409);
  assert.equal((await send({ body: { ...body, feature_id: "unavailable" } })).status, 403);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT status FROM file_initialize_idempotency_records").first()).status, "committed");
  await fixture.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(alice.userId).run();
  assert.equal((await send()).status, 403);
});

test("実Cookieの添付commit応答喪失後も別requestのD1再照合で同じfileへ戻る", async (t) => {
  let dropResponse = true;
  const fixture = await createFixture(t, syntheticUploadServices({
    createInitializeIdempotency(bindings) {
      const port = createD1FileInitializeIdempotency(bindings.DB);
      return { async begin(input) {
        const claim = await port.begin(input);
        if (claim.kind !== "new") return claim;
        return { ...claim, async commit(response) {
          await claim.commit(response);
          if (dropResponse) { dropResponse = false; throw new Error("synthetic response loss"); }
        } };
      } };
    },
  }));
  const alice = await fixture.signIn("durable-upload-loss@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const options = {
    body: { feature_id: "mail", filename: "synthetic.png", mime_type: "image/png", size_bytes: 128 },
    headers: { "idempotency-key": "durable-upload-loss-0001" }, cookie: alice.cookie,
  };
  assert.equal((await fixture.call("/api/v1/organizations/garden-a/uploads", options)).status, 503);
  const stored = await fixture.database.prepare("SELECT file_id,status FROM file_initialize_idempotency_records").first();
  assert.equal(stored.status, "committed");
  const replay = await fixture.call("/api/v1/organizations/garden-a/uploads", options);
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).file_id, stored.file_id);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 1);
});

test("実Cookieで接続したAI受付と署名アップロードは未設定時に保存せず閉じる", async (t) => {
  const fixture = await createFixture(t);
  const alice = await fixture.signIn("service-unavailable@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const requests = [
    ["/api/v1/organizations/garden-a/ai-runs", { feature_id: "mail", input: { message: "合成テスト入力" } }],
    ["/api/v1/organizations/garden-a/uploads", { feature_id: "mail", filename: "synthetic.png", mime_type: "image/png", size_bytes: 128 }],
  ];
  for (const [path, body] of requests) {
    const headers = { "idempotency-key": `integration-${crypto.randomUUID()}` };
    assert.equal((await fixture.call(path, { body, headers })).status, 401);
    const unavailable = await fixture.call(path, { body, headers, cookie: alice.cookie });
    assert.equal(unavailable.status, 503);
    assert.equal(unavailable.headers.get("cache-control"), "no-store");
    const serialized = JSON.stringify(await unavailable.json());
    assert.doesNotMatch(serialized, /合成テスト入力|synthetic\.png|token|stack|sessionId/u);
    for (const requestOrigin of [null, "https://untrusted.example.test"]) {
      assert.equal((await fixture.call(path, { body, headers, cookie: alice.cookie, requestOrigin })).status, 403);
    }
  }
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 0);
  const features = await fixture.call("/api/v1/features", { cookie: alice.cookie });
  assert.equal(features.status, 200);
  assert.deepEqual(await features.json(), [
    { id: "mail", name: "メール返信", available: false, ui_type: "form" },
    { id: "seisaku", name: "製作レシピ", available: false, ui_type: "form" },
    { id: "nurie", name: "ぬりえ", available: false, ui_type: "form" },
    { id: "illust", name: "イラスト", available: false, ui_type: "form" },
    { id: "unlimited", name: "minori AI", available: false, ui_type: "chat" },
    { id: "youroku", name: "指導要録", available: false, ui_type: "form" },
    { id: "geki", name: "劇脚本メーカー", available: false, ui_type: "form" },
    { id: "otayori", name: "お便り", available: false, ui_type: "form" },
    { id: "denwa", name: "保護者電話対応", available: false, ui_type: "form" },
    { id: "hiyari", name: "ヒヤリハット報告", available: false, ui_type: "form" },
    { id: "asobi", name: "保育あそび提案", available: false, ui_type: "form" },
    { id: "hattatsu", name: "発達特性サポート", available: false, ui_type: "form" },
    { id: "ehon", name: "絵本ソムリエ", available: false, ui_type: "form" },
    { id: "kotoba", name: "モンテ流言葉変換", available: false, ui_type: "form" },
  ]);
  await fixture.database.prepare("DELETE FROM user_account_states WHERE user_id = ?").bind(alice.userId).run();
  for (const [path, body] of requests) {
    assert.equal((await fixture.call(path, {
      body, cookie: alice.cookie, headers: { "idempotency-key": "integration-missing-account" },
    })).status, 503);
  }
  assert.equal((await fixture.call(`/api/v1/organizations/garden-a/members/garden-a-${alice.userId}/role`, {
    method: "PATCH", cookie: alice.cookie, body: { role: "member", operationId: "integration-missing-account" },
  })).status, 503);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(alice.userId).first()).count, 1);
});

test("実Cookieの所属操作は園・Role・最後のowner・Origin・再送を検査する", async (t) => {
  const fixture = await createFixture(t);
  const alice = await fixture.signIn("service-owner@example.test");
  const bob = await fixture.signIn("service-member@example.test");
  const ownerId = await fixture.join(alice.userId, "garden-a", "owner");
  const memberId = await fixture.join(bob.userId, "garden-a");
  const foreignId = await fixture.join(bob.userId, "garden-b", "owner");
  const memberPath = `/api/v1/organizations/garden-a/members/${memberId}`;
  const ownerPath = `/api/v1/organizations/garden-a/members/${ownerId}`;
  const roleBody = { role: "admin", operationId: "integration-role-change-01" };
  const role = (overrides = {}) => fixture.call(`${memberPath}/role`, {
    method: "PATCH", body: roleBody, cookie: alice.cookie, ...overrides,
  });
  assert.equal((await role({ cookie: undefined })).status, 401);
  assert.equal((await role({ requestOrigin: null })).status, 403);
  assert.equal((await role({ requestOrigin: "https://untrusted.example.test" })).status, 403);
  assert.equal((await role({ body: { ...roleBody, actorUserId: alice.userId } })).status, 400);
  assert.equal((await role({ rawBody: JSON.stringify({ ...roleBody, extra: "x".repeat(4_096) }) })).status, 400);
  assert.equal((await role({ cookie: bob.cookie })).status, 403);
  assert.equal((await fixture.call(`/api/v1/organizations/garden-a/members/${foreignId}/role`, {
    method: "PATCH", cookie: alice.cookie, body: roleBody,
  })).status, 403);

  const changed = await role();
  assert.equal(changed.status, 200);
  assert.equal(changed.headers.get("cache-control"), "no-store");
  assert.deepEqual(await changed.json(), { ok: true });
  assert.deepEqual(await (await role()).json(), { ok: true, replayed: true });
  assert.equal((await role({ body: { ...roleBody, role: "member" } })).status, 409);
  assert.equal((await fixture.database.prepare("SELECT role FROM member WHERE id = ?").bind(memberId).first()).role, "admin");

  assert.equal((await fixture.call(`${ownerPath}/role`, {
    method: "PATCH", cookie: alice.cookie, body: { role: "member", operationId: "integration-last-owner-role" },
  })).status, 403);
  assert.equal((await fixture.call(ownerPath, {
    method: "DELETE", cookie: alice.cookie, body: { operationId: "integration-last-owner-exit" },
  })).status, 403);
  const exitOptions = { method: "DELETE", cookie: bob.cookie, body: { operationId: "integration-self-exit-01" } };
  assert.equal((await fixture.call(memberPath, exitOptions)).status, 200);
  assert.deepEqual(await (await fixture.call(memberPath, exitOptions)).json(), { ok: true, replayed: true });
  assert.equal(await fixture.database.prepare("SELECT id FROM member WHERE id = ?").bind(memberId).first(), null);

  await fixture.database.prepare("UPDATE session SET updated_at = ? WHERE user_id = ?").bind(Date.now() - 14 * 24 * 60 * 60 * 1_000, alice.userId).run();
  assert.equal((await role()).status, 401);
  assert.equal((await fixture.database.prepare("SELECT role FROM member WHERE id = ?").bind(ownerId).first()).role, "owner");
});

test("実Cookieのファイル確定・取得は本人だけに許可し、退園と保持期限で失効する", async (t) => {
  const fixture = await createFixture(t);
  const alice = await fixture.signIn("service-file-owner@example.test");
  const bob = await fixture.signIn("service-file-other-owner@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  await fixture.join(bob.userId, "garden-a", "owner");
  const session = await fixture.database.prepare("SELECT id FROM session WHERE user_id = ?").bind(alice.userId).first();
  const service = createFileStorageService({ database: fixture.database, bucket: fixture.bucket });
  const now = Date.now();
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPgUbL4DwACCgFmeGgpMwAAAABJRU5ErkJggg==", "base64");
  const initialized = await service.initialize({
    sessionId: session.id, actorUserId: alice.userId, organizationId: "garden-a",
    nowEpochMs: now, extension: "png", contentType: "image/png", maxBytes: png.length,
    uploadExpiresAtMs: now + 60_000,
  });
  await fixture.bucket.put(initialized.objectKey, png, { httpMetadata: { contentType: "image/png" } });
  const path = `/api/v1/files/${initialized.fileId}`;
  const completeOptions = { method: "POST", cookie: alice.cookie, headers: { "idempotency-key": "integration-file-complete-01" } };
  assert.equal((await fixture.call(`${path}/complete`, { ...completeOptions, cookie: undefined })).status, 401);
  assert.equal((await fixture.call(`${path}/complete`, { ...completeOptions, requestOrigin: null })).status, 403);
  assert.equal((await fixture.call(`${path}/complete`, { ...completeOptions, cookie: bob.cookie })).status, 403);
  assert.equal((await fixture.call(`${path}/complete`, completeOptions)).status, 200);
  assert.equal((await fixture.call(`${path}/complete`, completeOptions)).status, 200);
  assert.equal((await fixture.call(`${path}/content`)).status, 401);
  assert.equal((await fixture.call(`${path}/content`, { cookie: bob.cookie })).status, 403);
  const content = await fixture.call(`${path}/content`, { cookie: alice.cookie });
  assert.equal(content.status, 200);
  assert.equal(content.headers.get("cache-control"), "no-store");
  assert.equal(content.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), png);
  await fixture.database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = ?").bind(alice.userId).run();
  assert.equal((await fixture.call(`${path}/content`, { cookie: alice.cookie })).status, 403);
  await fixture.database.prepare("UPDATE membership_states SET status = 'active' WHERE user_id = ?").bind(alice.userId).run();
  await fixture.database.prepare("UPDATE private_files SET retention_expires_at_ms = ? WHERE id = ?").bind(Date.now() - 1, initialized.fileId).run();
  assert.equal((await fixture.call(`${path}/content`, { cookie: alice.cookie })).status, 409);
});

test("壊れた受付設定でもアプリは起動し、実行は保存せず503になる", async (t) => {
  const fixture = await createFixture(t, { aiAcceptance: { features: null } });
  const alice = await fixture.signIn("manifest-malformed@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const response = await fixture.call("/api/v1/organizations/garden-a/ai-runs", {
    cookie: alice.cookie,
    body: { feature_id: "mail", input: { message: "合成" } },
    headers: { "idempotency-key": "manifest-malformed-01" },
  });
  assert.equal(response.status, 503);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 0);
});

test("T-APP-02: Manifestで未公開の機能は受付設定があっても実行せず保存しない", async (t) => {
  const fixture = await createFixture(t, {
    aiAcceptance: {
      features: {
        mail: {
          providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
          reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
          userCreditLimit: 10, providerCostJpyMicrosLimit: 10,
          validateInput: () => true,
        },
      },
    },
  });
  const alice = await fixture.signIn("manifest-closed@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  const response = await fixture.call("/api/v1/organizations/garden-a/ai-runs", {
    cookie: alice.cookie,
    body: { feature_id: "mail", input: { message: "合成" } },
    headers: { "idempotency-key": "manifest-closed-0001" },
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 0);
  const features = await fixture.call("/api/v1/features", { cookie: alice.cookie });
  assert.equal(features.status, 200);
  assert.equal((await features.json()).every((feature) => feature.available === false), true);
});

test("実CookieのAI受付は本文と予約を永続化し、再送・上限・所属失効を検査する", async (t) => {
  const fixture = await createFixture(t, {
    featureManifest: publishFeatures(["mail"]),
    aiAcceptance: {
      features: {
        mail: {
          providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
          reservedUserCredits: 2, reservedProviderCostJpyMicros: 10,
          userCreditLimit: 2, providerCostJpyMicrosLimit: 10,
          validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
        },
      },
    },
  });
  const alice = await fixture.signIn("service-ai@example.test");
  await fixture.join(alice.userId, "garden-a");
  const path = "/api/v1/organizations/garden-a/ai-runs";
  const body = { feature_id: "mail", input: { message: "合成データのみ: 受付保存の確認" } };
  const headers = { "idempotency-key": "integration-ai-acceptance-01" };
  const send = (overrides = {}) => fixture.call(path, { body, headers, cookie: alice.cookie, ...overrides });
  assert.equal((await send({ body: { ...body, actorUserId: "forged-user" } })).status, 400);
  assert.equal((await send({ body: { ...body, input: { ...body.input, provider_id: "forged-provider" } } })).status, 400);
  assert.equal((await send({ rawBody: " ".repeat(128 * 1024) + JSON.stringify(body) })).status, 400);
  assert.equal((await fixture.call("/api/v1/organizations/garden-other/ai-runs", { body, headers, cookie: alice.cookie })).status, 403);
  const accepted = await send();
  assert.equal(accepted.status, 202);
  assert.equal(accepted.headers.get("cache-control"), "no-store");
  const receipt = await accepted.json();
  assert.equal(receipt.status, "queued");
  assert.ok(receipt.run_id);
  assert.doesNotMatch(JSON.stringify(receipt), /合成データ|provider|model|session|reservation/u);
  const replay = await send();
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).run_id, receipt.run_id);
  assert.equal((await send({ body: { ...body, input: { message: "別入力" } } })).status, 409);
  assert.equal((await send({ headers: { "idempotency-key": "integration-ai-acceptance-02" } })).status, 429);
  const stored = await fixture.database.prepare("SELECT input_json, retention_expires_at, created_at FROM ai_run_inputs WHERE run_id = ?").bind(receipt.run_id).first();
  assert.equal(JSON.parse(stored.input_json).input.message, body.input.message);
  assert.equal(Date.parse(stored.retention_expires_at) - Date.parse(stored.created_at), 365 * 24 * 60 * 60 * 1_000);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM quota_reservations").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT provider_id FROM ai_attempts WHERE run_id = ?").bind(receipt.run_id).first()).provider_id, "synthetic-provider");
  await fixture.database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = ?").bind(alice.userId).run();
  assert.equal((await send()).status, 403);
  await fixture.database.prepare("UPDATE membership_states SET status = 'active' WHERE user_id = ?").bind(alice.userId).run();
  await fixture.database.prepare("UPDATE session SET updated_at = ? WHERE user_id = ?").bind(Date.now() - 14 * 24 * 60 * 60 * 1_000, alice.userId).run();
  assert.equal((await send()).status, 401);
});
