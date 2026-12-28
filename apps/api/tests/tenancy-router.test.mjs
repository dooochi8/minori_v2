import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createTenancyRouter } from "../dist/transport/tenancy/router.js";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000;
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
const MIGRATIONS = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0009_magenta_adam_destine.sql",
  "0025_two-factor.sql",
  "0026_platform-operators.sql",
  "0029_organization-applications.sql",
  "0030_organization-feature-suspensions.sql",
  "0036_organization-quota-grants.sql",
  "0039_organization-ai-credentials.sql",
  "0040_ai-key-permission-check.sql",
  "0041_organization-cost-lines.sql",
];

async function applyMigrations(database) {
  for (const name of MIGRATIONS) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

function request(path, { cookie, requestOrigin = ORIGIN } = {}) {
  const headers = new Headers({ origin: requestOrigin });
  if (cookie) headers.set("cookie", cookie);
  return new Request(`${ORIGIN}${path}`, { method: "GET", headers });
}

async function createFixture(t, { withMemberships = true } = {}) {
  const name = `tenancy-router-${crypto.randomUUID()}`;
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
    database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-a', 'A先生', 'a@example.test', 1, ?, ?)").bind(NOW, NOW),
    database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-a', ?, 'secret-session-token', ?, ?, 'user-a')").bind(NOW + 60_000, NOW, NOW),
  ]);
  if (withMemberships) {
    await database.batch([
      database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'ひかり園', 'hikari', ?), ('garden-b', 'こもれび園', 'komorebi', ?), ('garden-c', '休止園', 'paused', ?)").bind(NOW, NOW, NOW),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-a', 'garden-a', 'user-a', 'owner', ?), ('membership-b', 'garden-b', 'user-a', 'member', ?), ('membership-c', 'garden-c', 'user-a', 'admin', ?)").bind(NOW, NOW, NOW),
      database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?), ('garden-b', 'active', 1, ?, ?), ('garden-c', 'suspended', 1, ?, ?)").bind(NOW, NOW, NOW, NOW, NOW, NOW),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-a', 'garden-a', 'user-a', 'active', 1, ?, ?), ('membership-b', 'garden-b', 'user-a', 'active', 1, ?, ?), ('membership-c', 'garden-c', 'user-a', 'active', 1, ?, ?)").bind(NOW, NOW, NOW, NOW, NOW, NOW),
    ]);
  }
  const bindings = { DB: database };
  const session = { sessionId: "session-a", userId: "user-a" };
  const router = createTenancyRouter({
    acceptedFeatures: { keyProviders: {}, costStoppedReservations: {} },
    getVerifiedSession: async () => session,
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    now: () => NOW,
  });
  return { database, bindings, router, session, miniflare };
}

async function addExtraMemberships(database, count) {
  const sequence = "WITH RECURSIVE sequence(sequence_number) AS (SELECT 1 UNION ALL SELECT sequence_number + 1 FROM sequence WHERE sequence_number < ? )";
  await database.batch([
    database.prepare(`${sequence} INSERT INTO organization (id, name, slug, created_at) SELECT printf('garden-extra-%03d', sequence_number), printf('追加園%03d', sequence_number), printf('extra-%03d', sequence_number), ? FROM sequence`).bind(count, NOW),
    database.prepare(`${sequence} INSERT INTO member (id, organization_id, user_id, role, created_at) SELECT printf('membership-extra-%03d', sequence_number), printf('garden-extra-%03d', sequence_number), 'user-a', 'member', ? FROM sequence`).bind(count, NOW),
    database.prepare(`${sequence} INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) SELECT printf('garden-extra-%03d', sequence_number), 'active', 1, ?, ? FROM sequence`).bind(count, NOW, NOW),
    database.prepare(`${sequence} INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) SELECT printf('membership-extra-%03d', sequence_number), printf('garden-extra-%03d', sequence_number), 'user-a', 'active', 1, ?, ? FROM sequence`).bind(count, NOW, NOW),
  ]);
}

async function call(fixture, path = "/organizations", options = {}) {
  return fixture.router.request(
    request(path, options),
    undefined,
    fixture.bindings,
  );
}

test("本人の有効所属だけを最小projectionで返し、停止園は除外する", async (t) => {
  const fixture = await createFixture(t);
  const response = await call(fixture);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    userId: "user-a",
    organizations: [
      { id: "garden-a", name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
      { id: "garden-b", name: "こもれび園", slug: "komorebi", role: "member", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } },
    ],
  });
  assert.equal(response.headers.get("cache-control"), "no-store");
});

const KEY_FIELDS = "id, organization_id, provider, ciphertext, iv, key_version, status, state_version, registered_at_ms, confirmed_at_ms, paid_key_confirmed_at_ms, last_failure_kind, last_failure_at_ms";

async function insertKey(database, { organizationId, provider, status = "usable", failure = null }) {
  await database.prepare(`INSERT INTO organization_ai_credentials (${KEY_FIELDS}) VALUES (?, ?, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?)`)
    .bind(crypto.randomUUID(), organizationId, provider, "A".repeat(32), "B".repeat(16), status, NOW, NOW, provider === "google" ? NOW : null, failure, failure === null ? null : NOW).run();
}

test("園ごとのAIキーの状態から使えない機能を返し、失敗の知らせは園長だけに返す", async (t) => {
  const fixture = await createFixture(t);
  const router = createTenancyRouter({
    acceptedFeatures: { keyProviders: { mail: "anthropic", geki: "anthropic", nurie: "google" }, costStoppedReservations: {} },
    getVerifiedSession: async () => fixture.session,
    now: () => NOW,
  });
  const aiKeys = async () => {
    const response = await router.request(request("/organizations"), undefined, fixture.bindings);
    assert.equal(response.status, 200);
    return Object.fromEntries((await response.json()).organizations.map((organization) => [organization.id, organization.aiKeys]));
  };
  const allBlocked = { blockedFeatureIds: ["geki", "mail", "nurie"], failingProviders: [] };
  assert.deepEqual(await aiKeys(), { "garden-a": allBlocked, "garden-b": allBlocked });

  await insertKey(fixture.database, { organizationId: "garden-a", provider: "anthropic", failure: "billing_blocked" });
  await insertKey(fixture.database, { organizationId: "garden-a", provider: "google", status: "needs_check", failure: "key_rejected" });
  await insertKey(fixture.database, { organizationId: "garden-b", provider: "google", failure: "permission_denied" });
  assert.deepEqual(await aiKeys(), {
    "garden-a": { blockedFeatureIds: ["nurie"], failingProviders: ["anthropic"] },
    "garden-b": { blockedFeatureIds: ["geki", "mail"], failingProviders: [] },
  });
});

test("callback未認証、Origin不一致、セッション再検査失敗を拒否する", async (t) => {
  const fixture = await createFixture(t);
  const unauthenticated = createTenancyRouter({
    acceptedFeatures: { keyProviders: {}, costStoppedReservations: {} },
    getVerifiedSession: async () => null,
    now: () => NOW,
  });
  const response = await unauthenticated.request(
    request("/organizations"),
    undefined,
    fixture.bindings,
  );
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), {
    code: "VERIFIED_SESSION_REQUIRED",
    message: "メール確認済みのログインが必要です。",
  });

  const untrusted = await call(fixture, "/organizations", { requestOrigin: "https://attacker.example" });
  assert.equal(untrusted.status, 403);
  assert.equal((await untrusted.json()).code, "UNTRUSTED_ORIGIN");

  const wrongSession = createTenancyRouter({
    acceptedFeatures: { keyProviders: {}, costStoppedReservations: {} },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "other-user" }),
    now: () => NOW,
  });
  const rejected = await wrongSession.request(request("/organizations"), undefined, fixture.bindings);
  assert.equal(rejected.status, 401);
});

test("session期限、所属状態欠損、所属重複はデータを返さずfail closedする", async (t) => {
  await t.test("idle boundary", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("UPDATE session SET updated_at = ? WHERE id = 'session-a'").bind(NOW - SESSION_IDLE_MS).run();
    const response = await call(fixture);
    assert.equal(response.status, 401);
  });

  await t.test("absolute boundary", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("UPDATE session SET created_at = ? WHERE id = 'session-a'").bind(NOW - SESSION_ABSOLUTE_MS).run();
    const response = await call(fixture);
    assert.equal(response.status, 401);
  });

  await t.test("missing membership state", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("DELETE FROM membership_states WHERE member_id = 'membership-a'").run();
    const response = await call(fixture);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "TENANCY_UNAVAILABLE");
  });

  await t.test("duplicate current member", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-a-duplicate', 'garden-a', 'user-a', 'owner', ?)").bind(NOW).run();
    const response = await call(fixture);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "TENANCY_UNAVAILABLE");
  });
});

test("所属がない本人は空配列を受け取る", async (t) => {
  const fixture = await createFixture(t, { withMemberships: false });
  const response = await call(fixture);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { userId: "user-a", organizations: [] });
});

test("一覧の技術上限は境界値を許可し、超過時は部分成功せず拒否する", async (t) => {
  await t.test("上限件数", async (t) => {
    const fixture = await createFixture(t);
    await addExtraMemberships(fixture.database, 125);
    const response = await call(fixture);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.userId, "user-a");
    assert.equal(body.organizations.length, 127);
  });

  await t.test("上限超過", async (t) => {
    const fixture = await createFixture(t);
    await addExtraMemberships(fixture.database, 126);
    const response = await call(fixture);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      code: "TENANCY_UNAVAILABLE",
      message: "園情報を現在利用できません。",
    });
  });
});

test("投影フィールドの技術上限を超えるD1値は拒否する", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database
    .prepare("UPDATE organization SET name = ? WHERE id = 'garden-a'")
    .bind("x".repeat(257))
    .run();
  const response = await call(fixture);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    code: "TENANCY_UNAVAILABLE",
    message: "園情報を現在利用できません。",
  });
});
