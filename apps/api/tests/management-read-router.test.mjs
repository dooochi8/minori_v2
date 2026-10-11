import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createManagementReadRouter } from "../dist/transport/tenancy/management-router.js";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

function request(path, { origin = ORIGIN } = {}) {
  const headers = new Headers();
  if (origin !== null) headers.set("origin", origin);
  return new Request(`${ORIGIN}${path}`, { method: "GET", headers });
}

async function createFixture(t) {
  const name = `management-read-router-${crypto.randomUUID()}`;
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
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES ('owner-a','園長','owner@example.test',1,?,?), ('admin-a','主任🌱','admin@example.test',1,?,?), ('member-a','職員','member@example.test',1,?,?), ('other-a','他園','other@example.test',1,?,?)").bind(NOW, NOW, NOW, NOW, NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES ('session-owner-a',?,'token-owner',?,?, 'owner-a'), ('session-admin-a',?,'token-admin',?,?, 'admin-a'), ('session-member-a',?,'token-member',?,?, 'member-a'), ('session-other-a',?,'token-other',?,?, 'other-a')").bind(NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW, NOW + 3_600_000, NOW, NOW),
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','ひかり園','hikari',?), ('garden-b','こもれび園','komorebi',?)").bind(NOW, NOW),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?), ('garden-b','active',1,?,?)").bind(NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('membership-owner-a','garden-a','owner-a','owner',?), ('membership-admin-a','garden-a','admin-a','admin',?), ('membership-member-a','garden-a','member-a','member',?), ('membership-other-a','garden-b','other-a','owner',?)").bind(NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('membership-owner-a','garden-a','owner-a','active',1,?,?), ('membership-admin-a','garden-a','admin-a','active',1,?,?), ('membership-member-a','garden-a','member-a','active',1,?,?), ('membership-other-a','garden-b','other-a','active',1,?,?)").bind(NOW, NOW, NOW, NOW, NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO tenant_invitations (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id) VALUES ('invitation-pending-a','garden-a','pending@example.test','member','pending',?,1,?,?,?,'owner-a'), ('invitation-expired-a','garden-a','expired@example.test','admin','pending',?,1,?,?,?,'owner-a')").bind("a".repeat(64), NOW + 7 * 24 * 60 * 60 * 1_000, NOW, NOW, "b".repeat(64), NOW - 1, NOW - 7 * 24 * 60 * 60 * 1_000, NOW - 7 * 24 * 60 * 60 * 1_000),
    database.prepare("INSERT INTO tenant_invitation_deliveries (id,invitation_id,organization_id,actor_user_id,operation_id,operation_kind,token_version,status,provider_id,payload_hash,created_at_ms,updated_at_ms) VALUES ('delivery-pending-a','invitation-pending-a','garden-a','owner-a','operation-invite-read-01','create',1,'sent','provider-a',?, ?, ?)").bind("c".repeat(64), NOW, NOW),
  ]);

  let session = { sessionId: "session-owner-a", userId: "owner-a" };
  const router = createManagementReadRouter({
    getVerifiedSession: async () => session,
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    now: () => NOW,
  });
  return {
    database,
    router,
    set session(value) { session = value; },
  };
}

async function call(fixture, path, options) {
  return fixture.router.request(request(path, options), undefined, { DB: fixture.database });
}

function databaseThatRevokesAfterProjection(database, projectionMarker, revoke) {
  let triggered = false;
  function wrapStatement(statement, shouldRevoke) {
    return new Proxy(statement, {
      get(target, property) {
        if (property === "bind") {
          return (...values) => wrapStatement(target.bind(...values), shouldRevoke);
        }
        if (property === "all" && shouldRevoke) {
          return async (...values) => {
            const result = await target.all(...values);
            if (!triggered) {
              triggered = true;
              await revoke();
            }
            return result;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => wrapStatement(target.prepare(sql), typeof sql === "string" && sql.includes(projectionMarker));
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("owner/adminの現在園だけがメンバー・招待のbounded projectionを読める", async (t) => {
  const fixture = await createFixture(t);
  const members = await call(fixture, "/organizations/garden-a/management/members");
  assert.equal(members.status, 200);
  assert.deepEqual(await members.json(), {
    userId: "owner-a",
    organizationId: "garden-a",
    members: [
      { membershipId: "membership-admin-a", userId: "admin-a", name: "主任🌱", email: "admin@example.test", role: "admin", status: "active" },
      { membershipId: "membership-member-a", userId: "member-a", name: "職員", email: "member@example.test", role: "member", status: "active" },
      { membershipId: "membership-owner-a", userId: "owner-a", name: "園長", email: "owner@example.test", role: "owner", status: "active" },
    ],
  });
  assert.equal(members.headers.get("cache-control"), "no-store");

  const invitations = await call(fixture, "/organizations/garden-a/invitations");
  assert.equal(invitations.status, 200);
  const invitationBody = await invitations.json();
  assert.deepEqual(invitationBody.userId, "owner-a");
  assert.deepEqual(invitationBody.organizationId, "garden-a");
  assert.deepEqual(invitationBody.invitations, [
    {
      id: "invitation-pending-a",
      email: "pending@example.test",
      role: "member",
      status: "pending",
      expiresAt: new Date(NOW + 7 * 24 * 60 * 60 * 1_000).toISOString(),
      deliveryStatus: "sent",
    },
    {
      id: "invitation-expired-a",
      email: "expired@example.test",
      role: "admin",
      status: "expired",
      expiresAt: new Date(NOW - 1).toISOString(),
    },
  ]);
  const serialized = JSON.stringify(invitationBody);
  assert.doesNotMatch(serialized, /token_hash|token|hash/u);
  assert.deepEqual(await fixture.database.prepare("SELECT status,token_hash FROM tenant_invitations WHERE id='invitation-pending-a'").first(), {
    status: "pending",
    token_hash: "a".repeat(64),
  });
});

test("member・他園・未認証・Origin不一致を拒否し、応答identityをserver側へ束縛する", async (t) => {
  const fixture = await createFixture(t);
  fixture.session = { sessionId: "session-member-a", userId: "member-a" };
  const member = await call(fixture, "/organizations/garden-a/management/members");
  assert.equal(member.status, 403);
  assert.equal((await member.json()).code, "MANAGEMENT_FORBIDDEN");

  fixture.session = { sessionId: "session-owner-a", userId: "owner-a" };
  const foreign = await call(fixture, "/organizations/garden-b/invitations");
  assert.equal(foreign.status, 403);

  fixture.session = null;
  const unauthenticated = await call(fixture, "/organizations/garden-a/management/members");
  assert.equal(unauthenticated.status, 401);

  fixture.session = { sessionId: "session-owner-a", userId: "owner-a" };
  const untrusted = await call(fixture, "/organizations/garden-a/management/members", { origin: "https://attacker.example" });
  assert.equal(untrusted.status, 403);

  const noOrigin = await call(fixture, "/organizations/garden-a/management/members", { origin: null });
  assert.equal(noOrigin.status, 200);
});

test("認可前提の欠損・期限切れ・一覧上限超過は503/401でデータを返さない", async (t) => {
  await t.test("actor membership state欠損", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("DELETE FROM membership_states WHERE member_id='membership-owner-a'").run();
    const response = await call(fixture, "/organizations/garden-a/management/members");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MANAGEMENT_UNAVAILABLE");
  });

  await t.test("idle boundary", async (t) => {
    const fixture = await createFixture(t);
    await fixture.database.prepare("UPDATE session SET updated_at=? WHERE id='session-owner-a'").bind(NOW - 14 * 24 * 60 * 60 * 1_000).run();
    const response = await call(fixture, "/organizations/garden-a/invitations");
    assert.equal(response.status, 401);
  });

  await t.test("member list MAX+1", async (t) => {
    const fixture = await createFixture(t);
    for (let index = 0; index < 129; index += 1) {
      const userId = `extra-user-${index}`;
      const membershipId = `extra-membership-${index}`;
      await fixture.database.batch([
        fixture.database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,?,?,?)").bind(userId, `追加${index}`, `${userId}@example.test`, 1, NOW, NOW),
        fixture.database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)").bind(membershipId, "garden-a", userId, "member", NOW),
        fixture.database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,?,?,?,?)").bind(membershipId, "garden-a", userId, "active", 1, NOW, NOW),
      ]);
    }
    const response = await call(fixture, "/organizations/garden-a/management/members");
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "MANAGEMENT_UNAVAILABLE");
  });
});

test("一覧projection後にRole／Membershipが失効した応答を返さない", async (t) => {
  await t.test("Role降格を再認可して403", async (t) => {
    const fixture = await createFixture(t);
    const database = fixture.database;
    fixture.database = databaseThatRevokesAfterProjection(
      database,
      "ORDER BY member.created_at ASC",
      () => database.prepare("UPDATE member SET role='member' WHERE id='membership-owner-a'").run(),
    );
    const response = await call(fixture, "/organizations/garden-a/management/members");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "MANAGEMENT_FORBIDDEN");
  });

  await t.test("Membership停止を再認可して403", async (t) => {
    const fixture = await createFixture(t);
    const database = fixture.database;
    fixture.database = databaseThatRevokesAfterProjection(
      database,
      "ORDER BY invitation.created_at_ms DESC",
      () => database.prepare("UPDATE membership_states SET status='suspended' WHERE member_id='membership-owner-a'").run(),
    );
    const response = await call(fixture, "/organizations/garden-a/invitations");
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "MANAGEMENT_FORBIDDEN");
  });
});
