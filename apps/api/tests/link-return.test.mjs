import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { INVITATION_RESEND_INTERVAL_MS } from "../dist/domain/tenancy/invitation-service.js";

const origin = "http://minori.test";
const password = "local-only-link-return-password";
const gardenId = "garden-link";
const flowCount = 20;
const requiredSuccesses = 19;
const sessionCookieName = "better-auth.session_token";

async function createFixture(t) {
  const name = `link-return-${crypto.randomUUID()}`;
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
  for (const file of (await readdir(migrationDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, migrationDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const verificationMails = [];
  const invitationMails = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationMails.push(delivery) },
    { invitations: { deliverInvitation: async (delivery) => invitationMails.push(delivery) } },
  );
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-link-return-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
  };
  async function call(path, { method, body, cookie, source, operationId } = {}) {
    const headers = new Headers({ origin });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (source) headers.set("cf-connecting-ip", source);
    if (operationId) headers.set("idempotency-key", operationId);
    return app.request(new Request(`${origin}${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), undefined, bindings);
  }
  return { database, call, verificationMails, invitationMails };
}

function verificationLinkFor(fixture, email) {
  const mail = fixture.verificationMails.findLast((delivery) => delivery.to === email);
  assert.ok(mail, `${email} received a verification mail`);
  return new URL(mail.verificationUrl);
}

function invitationMailFor(fixture, invitationId) {
  const mail = fixture.invitationMails.findLast((delivery) => delivery.invitationId === invitationId);
  assert.ok(mail, `${invitationId} was delivered`);
  return mail;
}

async function register(fixture, email, source) {
  const response = await fixture.call("/api/auth/sign-up/email", {
    body: { name: "リンク復帰テスト", email, password, consents },
    source,
  });
  assert.equal(response.status, 202, `${email} registration accepted`);
}

async function signIn(fixture, email, source) {
  const response = await fixture.call("/api/auth/sign-in/email", { body: { email, password }, source });
  const cookie = response.headers.getSetCookie()
    .map((header) => header.split(";")[0])
    .find((pair) => pair.startsWith(`${sessionCookieName}=`));
  return { status: response.status, cookie };
}

async function verifyThroughLink(fixture, email, returnTo) {
  const link = verificationLinkFor(fixture, email);
  return fixture.call("/api/auth/verify-email", {
    body: { token: link.searchParams.get("token"), returnTo },
  });
}

async function createVerifiedUser(fixture, email, source) {
  await register(fixture, email, source);
  assert.equal((await verifyThroughLink(fixture, email, "/")).status, 200, `${email} verified`);
  const session = await signIn(fixture, email, source);
  assert.ok(session.cookie, `${email} signed in`);
  return session.cookie;
}

async function createVerifiedOwner(fixture) {
  const email = "link-owner@example.test";
  const cookie = await createVerifiedUser(fixture, email, "198.51.100.200");
  const user = await fixture.database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
  const now = Date.now();
  const memberId = `${gardenId}-${user.id}`;
  await fixture.database.batch([
    fixture.database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(gardenId, "リンク復帰園", gardenId, now),
    fixture.database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(gardenId, now, now),
    fixture.database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(memberId, gardenId, user.id, "owner", now),
    fixture.database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, gardenId, user.id, now, now),
  ]);
  return cookie;
}

async function invite(fixture, ownerCookie, email, operationId) {
  const response = await fixture.call(`/api/v1/organizations/${gardenId}/invitations`, {
    cookie: ownerCookie,
    body: { email, role: "member" },
    operationId,
  });
  assert.equal(response.status, 201, `${email} invited`);
  return (await response.json()).id;
}

async function accept(fixture, invitationId, token, cookie, operationId) {
  return fixture.call(`/api/v1/invitations/${invitationId}/accept`, { cookie, body: { token }, operationId });
}

async function gardensOf(fixture, cookie) {
  const response = await fixture.call("/api/v1/organizations", { cookie });
  assert.equal(response.status, 200, "園の一覧を取得できる");
  return (await response.json()).organizations.map((garden) => garden.id);
}

function invitationIdFromReturnPath(continueTo) {
  const match = /^\/invitation\/([^/?#]+)$/.exec(continueTo);
  return match === null ? null : decodeURIComponent(match[1]);
}

async function runLinkReturnFlow(fixture, ownerCookie, index, recordAttempt) {
  const email = `link-flow-${index}@example.test`;
  const source = `198.51.100.${index}`;
  const invitationId = await invite(fixture, ownerCookie, email, `link-flow-invite-${index}-0603`);
  const invitation = invitationMailFor(fixture, invitationId);

  await register(fixture, email, source);
  const unverified = await signIn(fixture, email, source);
  recordAttempt(`flow ${index}: 確認前のログイン`, unverified.cookie === undefined);

  const verified = await verifyThroughLink(fixture, email, `/invitation/${invitationId}`);
  if (verified.status !== 200) return { ok: false, step: "verify", status: verified.status };
  const returnedInvitationId = invitationIdFromReturnPath((await verified.json()).continueTo);
  if (returnedInvitationId !== invitationId) return { ok: false, step: "return", status: verified.status };

  const session = await signIn(fixture, email, source);
  if (!session.cookie) return { ok: false, step: "sign-in", status: session.status };
  const accepted = await accept(fixture, returnedInvitationId, invitation.token, session.cookie, `link-flow-accept-${index}-0603`);
  if (accepted.status !== 200) return { ok: false, step: "accept", status: accepted.status };
  if (!(await gardensOf(fixture, session.cookie)).includes(gardenId)) return { ok: false, step: "garden-list", status: 200 };
  return { ok: true };
}

async function assertForbiddenForAccount(response, message) {
  assert.equal(response.status, 403, message);
  assert.equal((await response.json()).state, "invalid_or_wrong_account", message);
}

test("T-LINK-01 招待→登録→メール確認→元の招待の受け入れが20回中19回以上成功し、迂回は0件", async (t) => {
  const fixture = await createFixture(t);
  const ownerCookie = await createVerifiedOwner(fixture);
  const attempts = [];
  const recordAttempt = (name, rejected) => attempts.push({ name, rejected });

  const failures = [];
  for (let index = 1; index <= flowCount; index += 1) {
    const outcome = await runLinkReturnFlow(fixture, ownerCookie, index, recordAttempt);
    if (!outcome.ok) failures.push({ flow: index, step: outcome.step, status: outcome.status });
  }

  const stranger = await createVerifiedUser(fixture, "link-stranger@example.test", "198.51.100.101");
  const otherRecipientId = await invite(fixture, ownerCookie, "link-other-recipient@example.test", "link-bypass-other-0603");
  const strangerAccept = await accept(fixture, otherRecipientId, invitationMailFor(fixture, otherRecipientId).token, stranger, "link-bypass-stranger-0603");
  recordAttempt("別のメールの利用者による受け入れ", strangerAccept.status !== 200);
  await assertForbiddenForAccount(strangerAccept, "別のメールの利用者は受け入れられない");
  assert.equal((await gardensOf(fixture, stranger)).includes(gardenId), false);

  const pendingEmail = "link-pending@example.test";
  const pendingSource = "198.51.100.102";
  const pendingId = await invite(fixture, ownerCookie, pendingEmail, "link-bypass-pending-0603");
  const pendingToken = invitationMailFor(fixture, pendingId).token;
  await register(fixture, pendingEmail, pendingSource);
  const pendingSignIn = await signIn(fixture, pendingEmail, pendingSource);
  recordAttempt("確認前のログイン（招待あり）", pendingSignIn.cookie === undefined);
  assert.equal(pendingSignIn.cookie, undefined, "未確認のままではログインできない");
  assert.ok([401, 403].includes(pendingSignIn.status), `未確認のログインは ${pendingSignIn.status}`);
  assert.equal((await verifyThroughLink(fixture, pendingEmail, `/invitation/${pendingId}`)).status, 200);
  const pendingSession = await signIn(fixture, pendingEmail, pendingSource);
  assert.ok(pendingSession.cookie);
  await fixture.database.prepare("UPDATE user SET email_verified = 0 WHERE email = ?").bind(pendingEmail).run();
  const unverifiedAccept = await accept(fixture, pendingId, pendingToken, pendingSession.cookie, "link-bypass-unverified-0603");
  recordAttempt("未確認のセッションによる受け入れ", unverifiedAccept.status !== 200);
  assert.equal(unverifiedAccept.status, 401, "未確認のセッションでは受け入れられない");
  assert.equal((await unverifiedAccept.json()).code, "VERIFIED_SESSION_REQUIRED");
  await fixture.database.prepare("UPDATE user SET email_verified = 1 WHERE email = ?").bind(pendingEmail).run();
  assert.equal((await gardensOf(fixture, pendingSession.cookie)).includes(gardenId), false);

  const revokedEmail = "link-revoked@example.test";
  const revokedId = await invite(fixture, ownerCookie, revokedEmail, "link-bypass-revoked-0603");
  const revokedToken = invitationMailFor(fixture, revokedId).token;
  const revoke = await fixture.call(`/api/v1/invitations/${revokedId}`, { method: "DELETE", cookie: ownerCookie, operationId: "link-bypass-revoke-0603" });
  assert.equal(revoke.status, 200);
  const revokedRecipient = await createVerifiedUser(fixture, revokedEmail, "198.51.100.103");
  const revokedAccept = await accept(fixture, revokedId, revokedToken, revokedRecipient, "link-bypass-revoked-accept-0603");
  recordAttempt("取り消し済みの招待の受け入れ", revokedAccept.status !== 200);
  assert.equal(revokedAccept.status, 409, "取り消し済みの招待は受け入れられない");
  assert.equal((await revokedAccept.json()).state, "revoked");
  assert.equal((await gardensOf(fixture, revokedRecipient)).includes(gardenId), false);

  const resentEmail = "link-resent@example.test";
  const resentId = await invite(fixture, ownerCookie, resentEmail, "link-bypass-resent-0603");
  const staleToken = invitationMailFor(fixture, resentId).token;
  await fixture.database.prepare("UPDATE tenant_invitation_deliveries SET created_at_ms = created_at_ms - ? WHERE invitation_id = ?")
    .bind(INVITATION_RESEND_INTERVAL_MS + 1, resentId).run();
  const resend = await fixture.call(`/api/v1/invitations/${resentId}/resend`, { method: "POST", cookie: ownerCookie, operationId: "link-bypass-resend-0603" });
  assert.equal(resend.status, 202);
  const freshToken = invitationMailFor(fixture, resentId).token;
  assert.notEqual(freshToken, staleToken);
  const resentRecipient = await createVerifiedUser(fixture, resentEmail, "198.51.100.104");
  const staleAccept = await accept(fixture, resentId, staleToken, resentRecipient, "link-bypass-stale-accept-0603");
  recordAttempt("再送前の古い招待の受け入れ", staleAccept.status !== 200);
  await assertForbiddenForAccount(staleAccept, "再送前の古い招待は受け入れられない");
  assert.equal((await gardensOf(fixture, resentRecipient)).includes(gardenId), false);
  assert.equal((await accept(fixture, resentId, freshToken, resentRecipient, "link-bypass-fresh-accept-0603")).status, 200);

  const successes = flowCount - failures.length;
  const members = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM membership_states WHERE organization_id = ? AND status = 'active'")
    .bind(gardenId)
    .first();
  assert.equal(members.count, 1 + successes + 1, "owner・成功した回・再送後の招待の分だけ所属する");
  assert.deepEqual(attempts.filter((attempt) => !attempt.rejected).map((attempt) => attempt.name), [], "認可の迂回は0件");
  assert.ok(successes >= requiredSuccesses, `${successes}/${flowCount} 回成功（下限 ${requiredSuccesses}）: ${JSON.stringify(failures)}`);
  assert.deepEqual(failures, [], "ローカルでは20回すべて成功する");
});
