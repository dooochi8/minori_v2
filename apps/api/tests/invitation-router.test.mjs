import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { readBoundedBody } from "../dist/transport/request-body.js";
import { createInvitationRouter } from "../dist/transport/tenancy/invitation-router.js";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const RESEND_INTERVAL_MS = 60_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t, options = {}) {
  const name = `invitation-router-${crypto.randomUUID()}`;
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
  await applyMigrations(database);
  await database.batch([
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES ('owner-a','Owner','owner@example.test',1,?,?), ('recipient-a','Recipient','recipient@example.test',1,?,?), ('other-a','Other','other@example.test',1,?,?), ('wrong-a','Wrong','wrong@example.test',1,?,?)").bind(NOW, NOW, NOW, NOW, NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','Garden A','garden-a',?)").bind(NOW),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?)").bind(NOW, NOW),
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('member-owner-a','garden-a','owner-a','owner',?)").bind(NOW),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('member-owner-a','garden-a','owner-a','active',1,?,?)").bind(NOW, NOW),
    database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES ('session-owner-a',?,'token-owner',?,?, 'owner-a'), ('session-recipient-a',?,'token-recipient',?,?, 'recipient-a'), ('session-other-a',?,'token-other',?,?, 'other-a'), ('session-wrong-a',?,'token-wrong',?,?, 'wrong-a')").bind(NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW),
  ]);

  let nowEpochMs = NOW;
  let session = { sessionId: "session-owner-a", userId: "owner-a" };
  const deliveries = [];
  const deliveryOption = options.withoutDelivery
    ? {}
    : { deliverInvitation: options.deliverInvitation ?? (async (delivery) => { deliveries.push(delivery); }) };
  const router = createInvitationRouter({
    getVerifiedSession: async () => options.session === undefined ? session : options.session,
    isTrustedOrigin: options.isTrustedOrigin ?? ((request) => request.headers.get("origin") === ORIGIN),
    readJson: options.readJson ?? (async (request) => JSON.parse(await request.text())),
    readBody: options.readBody ?? ((request) => readBoundedBody(request, 65536)),
    ...deliveryOption,
    now: () => nowEpochMs,
  });
  return {
    database,
    router,
    deliveries,
    set now(value) { nowEpochMs = value; },
    get now() { return nowEpochMs; },
    set session(value) { session = value; },
  };
}

function request(path, { method = "POST", body, bodyText, operationId = "operation-invitation-0001", origin = ORIGIN, contentLength, emptyBody = false } = {}) {
  const headers = new Headers({ origin, "idempotency-key": operationId });
  if (body !== undefined || bodyText !== undefined) headers.set("content-type", "application/json");
  if (contentLength !== undefined) headers.set("content-length", String(contentLength));
  const rawBody = emptyBody ? "" : bodyText !== undefined ? bodyText : body === undefined ? undefined : JSON.stringify(body);
  return new Request(`${ORIGIN}${path}`, {
    method,
    headers,
    ...(rawBody === undefined ? {} : { body: rawBody }),
  });
}

async function call(fixture, path, options = {}) {
  return fixture.router.request(request(path, options), undefined, { DB: fixture.database });
}

async function tokenHash(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

test("招待作成はmanager認可・7日期限・token非露出・配送receiptを確定する", async (t) => {
  const fixture = await createFixture(t);
  const response = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "Recipient@Example.Test", role: "member" },
    operationId: "operation-create-invitation-01",
  });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.organization_id, "garden-a");
  assert.equal(body.status, "pending");
  assert.equal(body.delivery_status, "sent");
  assert.equal("email" in body, false);
  assert.equal("token" in body, false);
  assert.equal(fixture.deliveries.length, 1);
  assert.equal(fixture.deliveries[0].email, "recipient@example.test");
  assert.ok(fixture.deliveries[0].token);
  const stored = await fixture.database.prepare("SELECT token_hash,token_version,status,recipient_email FROM tenant_invitations").first();
  assert.notEqual(stored.token_hash, fixture.deliveries[0].token);
  assert.equal(stored.token_hash.length, 64);
  assert.equal(stored.token_version, 1);
  assert.equal(stored.recipient_email, "recipient@example.test");
  assert.equal(stored.status, "pending");
  assert.equal((await fixture.database.prepare("SELECT status FROM tenant_invitation_deliveries").first()).status, "sent");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("pragma"), "no-cache");
});

test("受け入れ待ちの宛先への再招待は already_invited の409になり、招待も配送も増やさない", async (t) => {
  const fixture = await createFixture(t);
  const first = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-create-pending-01",
  });
  assert.equal(first.status, 201);
  const again = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "Recipient@Example.Test", role: "admin" },
    operationId: "operation-create-pending-02",
  });
  assert.equal(again.status, 409);
  assert.deepEqual(await again.json(), {
    code: "INVITATION_CONFLICT",
    message: "この宛先にはすでに受け入れ待ちの招待があります。",
    state: "already_invited",
  });
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitations").first()).count, 1);
  assert.equal(fixture.deliveries.length, 1);
});

test("期限切れのまま pending に残った招待は、同じ宛先への新しい招待を止めない", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database.prepare(`INSERT INTO tenant_invitations
    (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id)
    VALUES ('stale-pending-invitation','garden-a','recipient@example.test','member','pending',?,1,?,?,?,'owner-a')`).bind("c".repeat(64), fixture.now - 1, fixture.now - 604_800_001, fixture.now - 604_800_001).run();
  const created = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-create-after-stale-01",
  });
  assert.equal(created.status, 201);
  assert.deepEqual(
    (await fixture.database.prepare("SELECT id,status FROM tenant_invitations ORDER BY created_at_ms").all()).results.map((row) => row.status),
    ["expired", "pending"],
  );
  assert.equal(fixture.deliveries.length, 1);
});

test("同じ宛先への同時招待は1件だけ作り、もう一方は already_invited になる", async (t) => {
  const fixture = await createFixture(t);
  const responses = await Promise.all(["operation-create-race-01", "operation-create-race-02"].map((operationId) => call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId,
  })));
  assert.deepEqual(responses.map((response) => response.status).sort(), [201, 409]);
  const conflict = responses.find((response) => response.status === 409);
  assert.equal((await conflict.json()).state, "already_invited");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitations").first()).count, 1);
});

function hidingFirstPendingCheck(database) {
  let hidden = false;
  return new Proxy(database, {
    get(target, property) {
      if (property !== "prepare") return Reflect.get(target, property, target);
      return (sql) => {
        const statement = target.prepare(sql);
        if (hidden || !sql.includes("SELECT id FROM tenant_invitations")) return statement;
        hidden = true;
        return { bind: () => ({ first: async () => null }) };
      };
    },
  });
}

test("事前の確認をすり抜けて一意索引で止まった再招待も already_invited になる", async (t) => {
  const fixture = await createFixture(t);
  const first = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-create-unique-01",
  });
  assert.equal(first.status, 201);
  const again = await fixture.router.request(request("/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-create-unique-02",
  }), undefined, { DB: hidingFirstPendingCheck(fixture.database) });
  assert.equal(again.status, 409);
  assert.equal((await again.json()).state, "already_invited");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitations").first()).count, 1);
});

test("Idempotency-Key、再送CAS、旧token失効、email一致、二重acceptを検査する", async (t) => {
  const fixture = await createFixture(t);
  const createOptions = {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-create-invitation-02",
  };
  const created = await call(fixture, "/organizations/garden-a/invitations", createOptions);
  assert.equal(created.status, 201);
  const invitationId = (await created.json()).id;
  const firstToken = fixture.deliveries[0].token;
  const replay = await call(fixture, "/organizations/garden-a/invitations", createOptions);
  assert.equal(replay.status, 201);
  assert.equal((await replay.json()).replayed, true);
  assert.equal(fixture.deliveries.length, 1);

  const tooSoon = await call(fixture, `/invitations/${invitationId}/resend`, { operationId: "operation-resend-invitation-02" });
  assert.equal(tooSoon.status, 429);
  fixture.now += RESEND_INTERVAL_MS + 1;
  const resent = await call(fixture, `/invitations/${invitationId}/resend`, { operationId: "operation-resend-invitation-02" });
  assert.equal(resent.status, 202);
  assert.equal((await resent.json()).status, "pending");
  assert.equal(fixture.deliveries.length, 2);
  const secondToken = fixture.deliveries[1].token;
  assert.notEqual(firstToken, secondToken);
  assert.equal((await fixture.database.prepare("SELECT token_version FROM tenant_invitations WHERE id=?").bind(invitationId).first()).token_version, 2);

  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  const oldAccept = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: firstToken },
    operationId: "operation-accept-old-token-02",
  });
  assert.equal(oldAccept.status, 403);
  assert.deepEqual(await oldAccept.json(), {
    code: "INVITATION_FORBIDDEN",
    message: "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。",
    state: "invalid_or_wrong_account",
  });
  fixture.session = { sessionId: "session-wrong-a", userId: "wrong-a" };
  const wrongAccount = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: secondToken },
    operationId: "operation-accept-wrong-account-02",
  });
  assert.equal(wrongAccount.status, 403);
  assert.deepEqual(await wrongAccount.json(), {
    code: "INVITATION_FORBIDDEN",
    message: "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。",
    state: "invalid_or_wrong_account",
  });
  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  const accepted = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: secondToken },
    operationId: "operation-accept-new-token-02",
  });
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).status, "accepted");
  const duplicate = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: secondToken },
    operationId: "operation-accept-race-02",
  });
  assert.equal(duplicate.status, 409);
  assert.deepEqual(await duplicate.json(), {
    code: "INVITATION_CONFLICT",
    message: "招待の状態が変わったため処理できません。",
    state: "already_member",
  });
  fixture.session = { sessionId: "session-wrong-a", userId: "wrong-a" };
  const wrongAfterAccept = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: secondToken },
    operationId: "operation-accept-wrong-after-02",
  });
  assert.equal(wrongAfterAccept.status, 403);
  assert.deepEqual(await wrongAfterAccept.json(), {
    code: "INVITATION_FORBIDDEN",
    message: "招待リンクが無効か、招待先と異なるアカウントです。最新の招待メールと宛先を確認してください。",
    state: "invalid_or_wrong_account",
  });
  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  const badTokenAfterAccept = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token: "not-the-accepted-token" },
    operationId: "operation-accept-bad-token-after-02",
  });
  assert.equal(badTokenAfterAccept.status, 403);
  assert.equal((await badTokenAfterAccept.json()).state, "invalid_or_wrong_account");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM member WHERE organization_id='garden-a' AND user_id='recipient-a'").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT event_type FROM membership_events WHERE subject_user_id='recipient-a'").first()).event_type, "joined");
});

test("取消、配送失敗、別人のaccept、body/Origin/Session境界をfail closedする", async (t) => {
  const fixture = await createFixture(t);
  const failedFixture = await createFixture(t, { deliverInvitation: async () => { throw new Error("fake delivery failed"); } });
  const failed = await call(failedFixture, "/organizations/garden-a/invitations", {
    body: { email: "other@example.test", role: "admin" },
    operationId: "operation-delivery-failure-01",
  });
  assert.equal(failed.status, 503);
  assert.equal((await failedFixture.database.prepare("SELECT status FROM tenant_invitations").first()).status, "pending");
  assert.equal((await failedFixture.database.prepare("SELECT status FROM tenant_invitation_deliveries").first()).status, "failed");

  const created = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "other@example.test", role: "member" },
    operationId: "operation-create-invitation-03",
  });
  const invitationId = (await created.json()).id;
  const token = fixture.deliveries[0].token;
  const revoked = await call(fixture, `/invitations/${invitationId}`, {
    method: "DELETE",
    operationId: "operation-revoke-invitation-03",
  });
  assert.equal(revoked.status, 200);
  assert.equal((await revoked.json()).status, "revoked");
  fixture.session = { sessionId: "session-other-a", userId: "other-a" };
  const revokedAccept = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token },
    operationId: "operation-accept-revoked-03",
  });
  assert.equal(revokedAccept.status, 409);

  fixture.session = { sessionId: "session-wrong-a", userId: "wrong-a" };
  const wrongEmail = await call(fixture, `/invitations/${invitationId}/accept`, {
    body: { token },
    operationId: "operation-accept-wrong-email-03",
  });
  assert.equal(wrongEmail.status, 409);
  const badOrigin = await call(fixture, `/invitations/${invitationId}`, {
    method: "DELETE",
    operationId: "operation-origin-03",
    origin: "https://attacker.example",
  });
  assert.equal(badOrigin.status, 403);
  const noSession = await (async () => {
    fixture.session = null;
    return call(fixture, `/invitations/${invitationId}`, { method: "DELETE", operationId: "operation-no-session-03" });
  })();
  assert.equal(noSession.status, 401);
});

test("退園後の再受諾は新memberとrejoined履歴を作り、旧招待を復活させない", async (t) => {
  const fixture = await createFixture(t);
  let response = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "member" },
    operationId: "operation-rejoin-create-04",
  });
  const firstId = (await response.json()).id;
  const firstToken = fixture.deliveries[0].token;
  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  response = await call(fixture, `/invitations/${firstId}/accept`, { body: { token: firstToken }, operationId: "operation-rejoin-accept-04" });
  assert.equal(response.status, 200);
  await fixture.database.batch([
    fixture.database.prepare("DELETE FROM member WHERE organization_id='garden-a' AND user_id='recipient-a'"),
    fixture.database.prepare("INSERT INTO membership_events (id,operation_id,payload_hash,organization_id,subject_user_id,actor_user_id,member_id_snapshot,event_type,previous_status,next_status,previous_role,next_role,occurred_at_ms,recorded_at_ms) VALUES ('left-rejoin-event','left-rejoin-operation',?,'garden-a','recipient-a','recipient-a','old-member','left','active','left','member','member',?,?)").bind("a".repeat(64), fixture.now, fixture.now),
  ]);
  fixture.session = { sessionId: "session-owner-a", userId: "owner-a" };
  fixture.now += RESEND_INTERVAL_MS + 1;
  response = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "recipient@example.test", role: "admin" },
    operationId: "operation-rejoin-create-05",
  });
  const secondId = (await response.json()).id;
  const secondToken = fixture.deliveries.at(-1).token;
  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  response = await call(fixture, `/invitations/${secondId}/accept`, { body: { token: secondToken }, operationId: "operation-rejoin-accept-05" });
  assert.equal(response.status, 200);
  assert.equal((await fixture.database.prepare("SELECT role FROM member WHERE organization_id='garden-a' AND user_id='recipient-a'").first()).role, "admin");
  assert.equal((await fixture.database.prepare("SELECT event_type FROM membership_events WHERE operation_id='invitation:operation-rejoin-accept-05'").first()).event_type, "rejoined");
});

test("配送adapter未設定ではcreate/resendをDB操作前に503で停止し、accept/revokeは動作する", async (t) => {
  const fixture = await createFixture(t, { withoutDelivery: true });
  const create = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "other@example.test", role: "member" },
    operationId: "operation-no-delivery-create-01",
  });
  assert.equal(create.status, 503);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitations").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count, 0);

  const resendToken = "manual-resend-token";
  const acceptToken = "manual-accept-token";
  const resendHash = await tokenHash(resendToken);
  const acceptHash = await tokenHash(acceptToken);
  await fixture.database.batch([
    fixture.database.prepare(`INSERT INTO tenant_invitations
      (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id)
      VALUES ('manual-resend-invitation','garden-a','other@example.test','member','pending',?,1,?,?,?,'owner-a')`).bind(resendHash, fixture.now + 604_800_000, fixture.now, fixture.now),
    fixture.database.prepare(`INSERT INTO tenant_invitations
      (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id)
      VALUES ('manual-accept-invitation','garden-a','recipient@example.test','member','pending',?,1,?,?,?,'owner-a')`).bind(acceptHash, fixture.now + 604_800_000, fixture.now, fixture.now),
  ]);
  const resend = await call(fixture, "/invitations/manual-resend-invitation/resend", {
    operationId: "operation-no-delivery-resend-01",
  });
  assert.equal(resend.status, 503);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count, 0);
  assert.equal((await fixture.database.prepare("SELECT token_hash FROM tenant_invitations WHERE id='manual-resend-invitation'").first()).token_hash, resendHash);

  const revoke = await call(fixture, "/invitations/manual-resend-invitation", {
    method: "DELETE",
    operationId: "operation-no-delivery-revoke-01",
  });
  assert.equal(revoke.status, 200);
  assert.equal((await revoke.json()).status, "revoked");

  fixture.session = { sessionId: "session-recipient-a", userId: "recipient-a" };
  const accept = await call(fixture, "/invitations/manual-accept-invitation/accept", {
    body: { token: acceptToken },
    operationId: "operation-no-delivery-accept-01",
  });
  assert.equal(accept.status, 200);
  assert.equal((await accept.json()).status, "accepted");
});

test("bodyのない再送POSTと取消DELETEは空ストリームでも成功し、不正JSONは400のまま", async (t) => {
  const fixture = await createFixture(t);
  const created = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "empty-body@example.test", role: "member" },
    operationId: "operation-empty-body-create-01",
  });
  assert.equal(created.status, 201);
  const invitationId = (await created.json()).id;
  fixture.now += RESEND_INTERVAL_MS + 1;

  const malformed = await call(fixture, `/invitations/${invitationId}/resend`, {
    bodyText: "{",
    operationId: "operation-empty-body-malformed-01",
  });
  assert.equal(malformed.status, 400);

  const resent = await call(fixture, `/invitations/${invitationId}/resend`, {
    emptyBody: true,
    operationId: "operation-empty-body-resend-01",
  });
  assert.equal(resent.status, 202);
  assert.equal((await resent.json()).status, "pending");

  const revoked = await call(fixture, `/invitations/${invitationId}`, {
    method: "DELETE",
    emptyBody: true,
    operationId: "operation-empty-body-revoke-01",
  });
  assert.equal(revoked.status, 200);
  assert.equal((await revoked.json()).status, "revoked");
});

test("resend/revokeはbody実体をbounded readerへ通し、偽装Content-Lengthやreader失敗を無視しない", async (t) => {
  const fixture = await createFixture(t);
  const created = await call(fixture, "/organizations/garden-a/invitations", {
    body: { email: "other@example.test", role: "member" },
    operationId: "operation-body-boundary-create-01",
  });
  assert.equal(created.status, 201);
  const invitationId = (await created.json()).id;
  const before = await fixture.database.prepare("SELECT token_version,status FROM tenant_invitations WHERE id=?").bind(invitationId).first();
  const beforeReceipts = (await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count;

  const noContentLength = await call(fixture, `/invitations/${invitationId}/resend`, {
    body: { unexpected: true },
    operationId: "operation-body-boundary-unknown-01",
  });
  assert.equal(noContentLength.status, 400);
  const falseZero = await call(fixture, `/invitations/${invitationId}/resend`, {
    body: { unexpected: true },
    contentLength: 0,
    operationId: "operation-body-boundary-false-zero-01",
  });
  assert.equal(falseZero.status, 400);
  const noBody = await call(fixture, `/invitations/${invitationId}/resend`, {
    operationId: "operation-body-boundary-empty-01",
  });
  assert.equal(noBody.status, 429);
  assert.deepEqual(await fixture.database.prepare("SELECT token_version,status FROM tenant_invitations WHERE id=?").bind(invitationId).first(), before);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count, beforeReceipts);

  const readerFailure = await createFixture(t, { readBody: async () => { throw new Error("AUTH_BODY_TOO_LARGE"); } });
  await readerFailure.database.prepare(`INSERT INTO tenant_invitations
    (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id)
    VALUES ('reader-failure-invitation','garden-a','other@example.test','member','pending',?,1,?,?,?,'owner-a')`).bind("b".repeat(64), readerFailure.now + 604_800_000, readerFailure.now, readerFailure.now).run();
  const failedReader = await call(readerFailure, "/invitations/reader-failure-invitation/resend", {
    body: {},
    operationId: "operation-body-boundary-reader-failure-01",
  });
  assert.equal(failedReader.status, 400);
  assert.equal((await readerFailure.database.prepare("SELECT COUNT(*) AS count FROM tenant_invitation_deliveries").first()).count, 0);
  assert.deepEqual(await readerFailure.database.prepare("SELECT token_version,status FROM tenant_invitations WHERE id='reader-failure-invitation'").first(), { token_version: 1, status: "pending" });
});
