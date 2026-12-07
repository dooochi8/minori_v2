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
  const cookie = response.ok ? response.headers.get("set-cookie")?.split(";")[0] : undefined;
  return { status: response.status, cookie };
}

async function verifyThroughLink(fixture, email, returnTo) {
  const link = verificationLinkFor(fixture, email);
  return fixture.call("/api/auth/verify-email", {
    body: { token: link.searchParams.get("token"), returnTo },
  });
}

async function createVerifiedOwner(fixture) {
  const email = "link-owner@example.test";
  const source = "198.51.100.200";
  await register(fixture, email, source);
  assert.equal((await verifyThroughLink(fixture, email, "/")).status, 200);
  const session = await signIn(fixture, email, source);
  assert.ok(session.cookie, "owner signed in");
  const user = await fixture.database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
  const now = Date.now();
  const memberId = `${gardenId}-${user.id}`;
  await fixture.database.batch([
    fixture.database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(gardenId, "リンク復帰園", gardenId, now),
    fixture.database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(gardenId, now, now),
    fixture.database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(memberId, gardenId, user.id, "owner", now),
    fixture.database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, gardenId, user.id, now, now),
  ]);
  return session.cookie;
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
  if (response.status !== 200) return [];
  return (await response.json()).organizations.map((garden) => garden.id);
}

async function runLinkReturnFlow(fixture, ownerCookie, index) {
  const email = `link-flow-${index}@example.test`;
  const source = `198.51.100.${index}`;
  const invitationId = await invite(fixture, ownerCookie, email, `link-flow-invite-${index}-0603`);
  const invitation = invitationMailFor(fixture, invitationId);
  const invitationPath = `/invitation/${invitationId}`;

  await register(fixture, email, source);
  const unverified = await signIn(fixture, email, source);
  const verified = await verifyThroughLink(fixture, email, invitationPath);
  if (verified.status !== 200) return false;
  const { continueTo } = await verified.json();
  if (continueTo !== invitationPath) return false;

  const session = await signIn(fixture, email, source);
  if (!session.cookie) return false;
  const accepted = await accept(fixture, invitationId, invitation.token, session.cookie, `link-flow-accept-${index}-0603`);
  if (accepted.status !== 200) return false;
  return { joined: (await gardensOf(fixture, session.cookie)).includes(gardenId), unverified };
}

test("T-LINK-01 招待→登録→メール確認→元の招待の受け入れが20回中19回以上成功し、迂回は0件", async (t) => {
  const fixture = await createFixture(t);
  const ownerCookie = await createVerifiedOwner(fixture);

  let successes = 0;
  let bypasses = 0;
  for (let index = 1; index <= flowCount; index += 1) {
    const outcome = await runLinkReturnFlow(fixture, ownerCookie, index);
    if (outcome === false) continue;
    if (outcome.unverified.cookie !== undefined) bypasses += 1;
    if (outcome.joined) successes += 1;
  }

  const strangerEmail = "link-stranger@example.test";
  await register(fixture, strangerEmail, "198.51.100.101");
  assert.equal((await verifyThroughLink(fixture, strangerEmail, "/")).status, 200);
  const stranger = await signIn(fixture, strangerEmail, "198.51.100.101");
  assert.ok(stranger.cookie);
  const otherRecipientId = await invite(fixture, ownerCookie, "link-other-recipient@example.test", "link-bypass-other-0603");
  const otherRecipient = invitationMailFor(fixture, otherRecipientId);
  const strangerAccept = await accept(fixture, otherRecipientId, otherRecipient.token, stranger.cookie, "link-bypass-stranger-0603");
  if (strangerAccept.status === 200) bypasses += 1;
  assert.equal(strangerAccept.status, 403, "別のメールの利用者は受け入れられない");

  const pendingEmail = "link-pending@example.test";
  const pendingId = await invite(fixture, ownerCookie, pendingEmail, "link-bypass-pending-0603");
  const pendingInvitation = invitationMailFor(fixture, pendingId);
  await register(fixture, pendingEmail, "198.51.100.102");
  const pendingSignIn = await signIn(fixture, pendingEmail, "198.51.100.102");
  if (pendingSignIn.cookie !== undefined) bypasses += 1;
  assert.equal(pendingSignIn.cookie, undefined, "未確認のままではログインできない");
  const pendingAccept = await accept(fixture, pendingId, pendingInvitation.token, undefined, "link-bypass-unverified-0603");
  if (pendingAccept.status === 200) bypasses += 1;
  assert.equal(pendingAccept.status, 401, "未確認のままでは受け入れられない");

  const revokedEmail = "link-revoked@example.test";
  const revokedId = await invite(fixture, ownerCookie, revokedEmail, "link-bypass-revoked-0603");
  const revokedInvitation = invitationMailFor(fixture, revokedId);
  const revoke = await fixture.call(`/api/v1/invitations/${revokedId}`, { method: "DELETE", cookie: ownerCookie, operationId: "link-bypass-revoke-0603" });
  assert.equal(revoke.status, 200);
  await register(fixture, revokedEmail, "198.51.100.103");
  assert.equal((await verifyThroughLink(fixture, revokedEmail, `/invitation/${revokedId}`)).status, 200);
  const revokedRecipient = await signIn(fixture, revokedEmail, "198.51.100.103");
  assert.ok(revokedRecipient.cookie);
  const revokedAccept = await accept(fixture, revokedId, revokedInvitation.token, revokedRecipient.cookie, "link-bypass-revoked-accept-0603");
  if (revokedAccept.status === 200) bypasses += 1;
  assert.notEqual(revokedAccept.status, 200, "取り消し済みの招待は受け入れられない");
  assert.equal((await gardensOf(fixture, revokedRecipient.cookie)).includes(gardenId), false);

  const resentEmail = "link-resent@example.test";
  const resentId = await invite(fixture, ownerCookie, resentEmail, "link-bypass-resent-0603");
  const staleToken = invitationMailFor(fixture, resentId).token;
  await fixture.database.prepare("UPDATE tenant_invitation_deliveries SET created_at_ms = created_at_ms - ? WHERE invitation_id = ?")
    .bind(INVITATION_RESEND_INTERVAL_MS + 1, resentId).run();
  const resend = await fixture.call(`/api/v1/invitations/${resentId}/resend`, { method: "POST", cookie: ownerCookie, operationId: "link-bypass-resend-0603" });
  assert.equal(resend.status, 202);
  const freshToken = invitationMailFor(fixture, resentId).token;
  assert.notEqual(freshToken, staleToken);
  await register(fixture, resentEmail, "198.51.100.104");
  assert.equal((await verifyThroughLink(fixture, resentEmail, `/invitation/${resentId}`)).status, 200);
  const resentRecipient = await signIn(fixture, resentEmail, "198.51.100.104");
  assert.ok(resentRecipient.cookie);
  const staleAccept = await accept(fixture, resentId, staleToken, resentRecipient.cookie, "link-bypass-stale-accept-0603");
  if (staleAccept.status === 200) bypasses += 1;
  assert.equal(staleAccept.status, 403, "再送前の古い招待は受け入れられない");
  assert.equal((await gardensOf(fixture, resentRecipient.cookie)).includes(gardenId), false);
  assert.equal((await accept(fixture, resentId, freshToken, resentRecipient.cookie, "link-bypass-fresh-accept-0603")).status, 200);

  const members = await fixture.database
    .prepare("SELECT COUNT(*) AS count FROM membership_states WHERE organization_id = ? AND status = 'active'")
    .bind(gardenId)
    .first();
  assert.equal(members.count, 1 + successes + 1);
  assert.equal(bypasses, 0, "認可の迂回は0件");
  assert.ok(successes >= requiredSuccesses, `${successes}/${flowCount} 回成功（下限 ${requiredSuccesses}）`);
  assert.equal(successes, flowCount, "ローカルでは20回すべて成功する");
});
