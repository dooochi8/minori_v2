import assert from "node:assert/strict";
import { CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createApp } from "../dist/index.js";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const password = "local-only-garden-integration-password";

async function createFixture(t) {
  const name = `garden-auth-${crypto.randomUUID()}`;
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
  for (const file of [
    "0000_audit-logs-base.sql",
    "0001_audit-log-targets.sql",
    "0002_audit-log-constraints.sql",
    "0003_better-auth-organization.sql",
    "0004_email-verification-challenges.sql",
    "0005_quick_wallflower.sql",
    "0006_rich_nehzno.sql",
    "0008_auth-email-rate-limits.sql",
    "0009_magenta_adam_destine.sql",
    "0022_consent-records.sql",
    "0025_two-factor.sql",
    "0026_platform-operators.sql",
    "0029_organization-applications.sql",
    "0030_organization-feature-suspensions.sql",
    "0033_account-deletion.sql",
    "0036_organization-quota-grants.sql",
    "0039_organization-ai-credentials.sql",
    "0040_ai-key-permission-check.sql",
    "0041_organization-cost-lines.sql",
  ]) {
    const migration = await readFile(new URL(`../../../packages/db/drizzle/${file}`, import.meta.url), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-garden-auth-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: {},
  };
  async function call(path, { body, cookie } = {}) {
    const headers = new Headers({ origin, "cf-connecting-ip": nextSourceAddress() });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    return app.request(new Request(`${origin}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), undefined, bindings);
  }
  async function signIn(email) {
    const registration = await call("/api/auth/sign-up/email", { body: { name: "園接続テスト", email, password, consents } });
    assert.equal(registration.status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    const verified = await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } });
    assert.equal(verified.status, 200);
    const response = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(response.status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    const cookie = response.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    return { userId: user.id, cookie };
  }
  async function join(userId, gardenId, role = "member") {
    const now = Date.now();
    const memberId = `${gardenId}-${userId}`;
    await database.batch([
      database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(gardenId, `${gardenId}テスト園`, gardenId, now),
      database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(gardenId, now, now),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(memberId, gardenId, userId, role, now),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, gardenId, userId, now, now),
    ]);
    return memberId;
  }
  return { database, call, signIn, join };
}

test("実Session cookieから本人の園だけを返し、queryによる主体差替えを無視する", async (t) => {
  const fixture = await createFixture(t);
  const alice = await fixture.signIn("garden-alice@example.test");
  const bob = await fixture.signIn("garden-bob@example.test");
  await fixture.join(alice.userId, "garden-a", "owner");
  await fixture.join(alice.userId, "garden-b");
  await fixture.join(bob.userId, "garden-other");

  const anonymous = await fixture.call("/api/v1/organizations");
  assert.equal(anonymous.status, 401);
  const response = await fixture.call(`/api/v1/organizations?userId=${bob.userId}&organizationId=garden-other`, { cookie: alice.cookie });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.userId, alice.userId);
  assert.deepEqual(body.organizations.map((garden) => garden.id), ["garden-a", "garden-b"]);
  assert.doesNotMatch(JSON.stringify(body), /garden-other|token|sessionId/u);

  const bobResponse = await fixture.call("/api/v1/organizations", { cookie: bob.cookie });
  const bobBody = await bobResponse.json();
  assert.equal(bobResponse.status, 200);
  assert.equal(bobBody.userId, bob.userId);
  assert.deepEqual(bobBody.organizations.map((garden) => garden.id), ["garden-other"]);

  await fixture.database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = ? AND organization_id = 'garden-a'").bind(alice.userId).run();
  const removed = await fixture.call("/api/v1/organizations", { cookie: alice.cookie });
  assert.equal(removed.status, 200);
  assert.deepEqual((await removed.json()).organizations.map((garden) => garden.id), ["garden-b"]);

  await fixture.call("/api/auth/sign-out", { body: {}, cookie: alice.cookie });
  assert.equal((await fixture.call("/api/v1/organizations", { cookie: alice.cookie })).status, 401);
});

test("実Sessionの期限切れと本人停止を園APIでも拒否し、所属なしは空配列と区別する", async (t) => {
  const fixture = await createFixture(t);
  const user = await fixture.signIn("garden-empty@example.test");
  const empty = await fixture.call("/api/v1/organizations", { cookie: user.cookie });
  assert.equal(empty.status, 200);
  assert.deepEqual(await empty.json(), { userId: user.userId, organizations: [] });
  await fixture.database.prepare("UPDATE session SET updated_at = ? WHERE user_id = ?").bind(Date.now() - 14 * 24 * 60 * 60 * 1_000, user.userId).run();
  assert.equal((await fixture.call("/api/v1/organizations", { cookie: user.cookie })).status, 401);

  const stopped = await fixture.signIn("garden-stopped@example.test");
  await fixture.join(stopped.userId, "garden-stopped");
  await fixture.database.prepare("UPDATE user_account_states SET status = 'suspended' WHERE user_id = ?").bind(stopped.userId).run();
  assert.equal((await fixture.call("/api/v1/organizations", { cookie: stopped.cookie })).status, 401);
});
