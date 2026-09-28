import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createMembershipRouter } from "../dist/transport/tenancy/membership-router.js";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000;
const MIGRATIONS = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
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

async function createFixture(t, options = {}) {
  const name = `membership-router-${crypto.randomUUID()}`;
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
    database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('owner-a', 'Owner A', 'owner-a@example.test', 1, ?, ?), ('member-b', 'Member B', 'member-b@example.test', 1, ?, ?)").bind(NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'Garden A', 'garden-a', ?)").bind(NOW),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'owner', ?), ('membership-member-b', 'garden-a', 'member-b', 'member', ?)").bind(NOW, NOW),
    database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-owner-a', ?, 'session-token-a', ?, ?, 'owner-a')").bind(NOW + 60_000, NOW, NOW),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)").bind(NOW, NOW),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'active', 1, ?, ?), ('membership-member-b', 'garden-a', 'member-b', 'active', 1, ?, ?)").bind(NOW, NOW, NOW, NOW),
  ]);

  let session = { sessionId: "session-owner-a", userId: "owner-a" };
  let readJsonCalls = 0;
  const router = createMembershipRouter({
    getVerifiedSession: async () => options.session === undefined ? session : options.session,
    isTrustedOrigin: options.isTrustedOrigin ?? ((request) => request.headers.get("origin") === ORIGIN),
    readJson: options.readJson ?? (async (request) => {
      readJsonCalls += 1;
      return JSON.parse(await request.text());
    }),
    now: options.now ?? (() => NOW),
  });
  return {
    database,
    router,
    get session() {
      return session;
    },
    set session(next) {
      session = next;
    },
    get readJsonCalls() {
      return readJsonCalls;
    },
    miniflare,
  };
}

function request(path, {
  method = "PATCH",
  body = {},
  origin = ORIGIN,
} = {}) {
  const headers = new Headers({
    origin,
    "content-type": "application/json",
  });
  const init = { method, headers };
  if (method === "PATCH" || method === "DELETE") init.body = JSON.stringify(body);
  return new Request(`${ORIGIN}${path}`, {
    ...init,
  });
}

async function call(fixture, path, options = {}) {
  return fixture.router.request(
    request(path, options),
    undefined,
    { DB: fixture.database },
  );
}

test("Role変更はserver Session主体で原子的serviceへ接続し、replayを最小応答する", async (t) => {
  const fixture = await createFixture(t);
  const path = "/organizations/garden-a/members/membership-member-b/role";
  const first = await call(fixture, path, {
    body: { role: "admin", operationId: "operation-role-change-0001" },
  });
  assert.equal(first.status, 200);
  assert.deepEqual(await first.json(), { ok: true });
  assert.equal(first.headers.get("cache-control"), "no-store");
  assert.equal(first.headers.get("pragma"), "no-cache");
  assert.deepEqual(
    await fixture.database.prepare("SELECT role FROM member WHERE id = 'membership-member-b'").first(),
    { role: "admin" },
  );

  const replay = await call(fixture, path, {
    body: { role: "admin", operationId: "operation-role-change-0001" },
  });
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { ok: true, replayed: true });
  assert.deepEqual(await fixture.database.prepare("SELECT COUNT(*) AS count FROM membership_events").first(), { count: 1 });
});

test("退園はtarget Membershipをpathから解決し、履歴だけを残す", async (t) => {
  const fixture = await createFixture(t);
  const response = await call(fixture, "/organizations/garden-a/members/membership-member-b", {
    method: "DELETE",
    body: { operationId: "operation-member-exit-0001" },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.equal(await fixture.database.prepare("SELECT COUNT(*) AS count FROM member WHERE id = 'membership-member-b'").first().then((row) => row.count), 0);
  assert.deepEqual(
    await fixture.database.prepare("SELECT event_type, subject_user_id, member_id_snapshot FROM membership_events").first(),
    { event_type: "left", subject_user_id: "member-b", member_id_snapshot: "membership-member-b" },
  );
});

test("Origin、Session、JSON境界はfail closedし、body偽装を受け入れない", async (t) => {
  await t.test("Origin不一致ではbodyを読まない", async (t) => {
    const fixture = await createFixture(t);
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      origin: "https://attacker.example",
      body: { role: "admin", operationId: "operation-origin-000001" },
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
      code: "UNTRUSTED_ORIGIN",
      message: "この送信元からは所属を変更できません。",
    });
    assert.equal(fixture.readJsonCalls, 0);
  });

  await t.test("Origin判定はtruthyではなくtrueだけを許可する", async (t) => {
    const fixture = await createFixture(t, {
      isTrustedOrigin: () => "trusted",
    });
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "operation-origin-000002" },
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "UNTRUSTED_ORIGIN");
  });

  await t.test("Session未認証", async (t) => {
    const fixture = await createFixture(t, { session: null });
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "operation-session-000001" },
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, "VERIFIED_SESSION_REQUIRED");
  });

  await t.test("body偽装とunknown field", async (t) => {
    const fixture = await createFixture(t);
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: {
        role: "admin",
        operationId: "operation-spoof-000001",
        actorUserId: "member-b",
      },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "INVALID_REQUEST");
    assert.deepEqual(await fixture.database.prepare("SELECT role FROM member WHERE id = 'membership-member-b'").first(), { role: "member" });
  });

  await t.test("bounded operationId and path IDs", async (t) => {
    const fixture = await createFixture(t);
    const shortOperation = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "short" },
    });
    assert.equal(shortOperation.status, 400);
    const longOrganization = await call(fixture, `/organizations/${"x".repeat(129)}/members/membership-member-b/role`, {
      body: { role: "admin", operationId: "operation-path-000001" },
    });
    assert.equal(longOrganization.status, 400);
  });

  await t.test("bounded reader failure", async (t) => {
    const fixture = await createFixture(t, {
      readJson: async () => {
        throw new Error("AUTH_BODY_TOO_LARGE");
      },
    });
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "operation-body-000001" },
    });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "INVALID_REQUEST");
  });
});

test("Session期限、認可拒否、operation conflictは固定errorで返す", async (t) => {
  await t.test("idle期限", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("UPDATE session SET updated_at = ? WHERE id = 'session-owner-a'").bind(NOW - SESSION_IDLE_MS).run();
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "operation-expired-00001" },
    });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).code, "VERIFIED_SESSION_REQUIRED");
  });

  await t.test("last owner保護", async (t) => {
    const fixture = await createFixture(t);
    const response = await call(fixture, "/organizations/garden-a/members/membership-owner-a", {
      method: "DELETE",
      body: { operationId: "operation-last-owner-0001" },
    });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "MEMBERSHIP_FORBIDDEN");
  });

  await t.test("operation conflict", async (t) => {
    const fixture = await createFixture(t);
    const path = "/organizations/garden-a/members/membership-member-b/role";
    assert.equal((await call(fixture, path, {
      body: { role: "admin", operationId: "operation-conflict-0001" },
    })).status, 200);
    const conflict = await call(fixture, path, {
      body: { role: "owner", operationId: "operation-conflict-0001" },
    });
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, "MEMBERSHIP_CONFLICT");
    assert.deepEqual(await fixture.database.prepare("SELECT role FROM member WHERE id = 'membership-member-b'").first(), { role: "admin" });
  });

  await t.test("ambiguous target is unavailable", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-member-b-duplicate', 'garden-a', 'member-b', 'member', ?)").bind(NOW).run();
    const response = await call(fixture, "/organizations/garden-a/members/membership-member-b/role", {
      body: { role: "admin", operationId: "operation-ambiguous-0001" },
    });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MEMBERSHIP_UNAVAILABLE");
  });
});

test("投影stateの欠損は再試行可能な503へ写像し、通常の拒否は403を維持する", async (t) => {
  const missingStateCases = [
    {
      name: "user_account_states欠損",
      sql: "DELETE FROM user_account_states WHERE user_id = 'owner-a'",
    },
    {
      name: "organization_states欠損",
      sql: "DELETE FROM organization_states WHERE organization_id = 'garden-a'",
    },
    {
      name: "actor membership_states欠損",
      sql: "DELETE FROM membership_states WHERE member_id = 'membership-owner-a'",
    },
    {
      name: "target membership_states欠損",
      sql: "DELETE FROM membership_states WHERE member_id = 'membership-member-b'",
    },
  ];

  for (const [index, scenario] of missingStateCases.entries()) {
    await t.test(scenario.name, async (t) => {
      const fixture = await createFixture(t);
      await fixture.database.prepare(scenario.sql).run();
      const response = await call(
        fixture,
        "/organizations/garden-a/members/membership-member-b/role",
        { body: { role: "admin", operationId: `operation-state-invalid-${index}-0001` } },
      );
      assert.equal(response.status, 503);
      assert.deepEqual(await response.json(), {
        code: "MEMBERSHIP_UNAVAILABLE",
        message: "所属情報を現在利用できません。",
      });
    });
  }

  await t.test("未知のmembership stateはstate_invalidとして503", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("PRAGMA ignore_check_constraints = ON").run();
    await fixture.database
      .prepare("UPDATE membership_states SET status = 'unknown' WHERE member_id = 'membership-member-b'")
      .run();
    const response = await call(
      fixture,
      "/organizations/garden-a/members/membership-member-b/role",
      { body: { role: "admin", operationId: "operation-state-unknown-001" } },
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MEMBERSHIP_UNAVAILABLE");
  });

  await t.test("不正なstate versionはstate_invalidとして503", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("PRAGMA ignore_check_constraints = ON").run();
    await fixture.database
      .prepare("UPDATE membership_states SET version = 0 WHERE member_id = 'membership-member-b'")
      .run();
    const response = await call(
      fixture,
      "/organizations/garden-a/members/membership-member-b/role",
      { body: { role: "admin", operationId: "operation-state-version-001" } },
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MEMBERSHIP_UNAVAILABLE");
  });

  await t.test("suspended membership stateは通常の403", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database
      .prepare("UPDATE membership_states SET status = 'suspended' WHERE member_id = 'membership-member-b'")
      .run();
    const response = await call(
      fixture,
      "/organizations/garden-a/members/membership-member-b/role",
      { body: { role: "admin", operationId: "operation-membership-suspended-001" } },
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "MEMBERSHIP_FORBIDDEN");
  });

  await t.test("退園済みtargetは通常の403", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database
      .prepare("DELETE FROM member WHERE id = 'membership-member-b'")
      .run();
    const response = await call(
      fixture,
      "/organizations/garden-a/members/membership-member-b/role",
      { body: { role: "admin", operationId: "operation-membership-left-001" } },
    );
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "MEMBERSHIP_FORBIDDEN");
  });

  await t.test("role不足は通常の403", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.batch([
      fixture.database
        .prepare("UPDATE member SET role = 'member' WHERE id = 'membership-owner-a'"),
      fixture.database
        .prepare("UPDATE member SET role = 'owner' WHERE id = 'membership-member-b'"),
    ]);
    const response = await call(
      fixture,
      "/organizations/garden-a/members/membership-member-b/role",
      { body: { role: "admin", operationId: "operation-role-insufficient-001" } },
    );
    const body = await response.json();
    assert.equal(response.status, 403, JSON.stringify(body));
    assert.equal(body.code, "MEMBERSHIP_FORBIDDEN");
  });
});
