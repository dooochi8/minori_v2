import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  changeMembershipRole,
  exitMembership,
} from "../dist/domain/tenancy/membership-service.js";

const NOW = 1_800_000_000_000;
const SESSION_IDLE_MS = 14 * 24 * 60 * 60 * 1_000;
const SESSION_ABSOLUTE_MS = 30 * 24 * 60 * 60 * 1_000;
const migrationNames = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0025_two-factor.sql",
];

async function applyMigrations(database) {
  for (const name of migrationNames) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t) {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: `tenant-db-${crypto.randomUUID()}`,
          type: "worker",
          compatibilityDate: "2026-09-22",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", name: `tenant-db-${crypto.randomUUID()}` } },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  await database.batch([
    database.prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('owner-a', 'Owner A', 'owner-a@example.test', 1, ?, ?), ('member-b', 'Member B', 'member-b@example.test', 1, ?, ?)",
    ).bind(NOW, NOW, NOW, NOW),
    database.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'Garden A', 'garden-a', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'owner', ?), ('membership-member-b', 'garden-a', 'member-b', 'member', ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-owner-a', ?, 'session-token-a', ?, ?, 'owner-a')",
    ).bind(NOW + 60_000, NOW, NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'active', 1, ?, ?), ('membership-member-b', 'garden-a', 'member-b', 'active', 1, ?, ?)",
    ).bind(NOW, NOW, NOW, NOW),
  ]);
  return database;
}

function roleRequest(overrides = {}) {
  return {
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    targetMembershipId: "membership-member-b",
    nextRole: "admin",
    operationId: "operation-role-change-0001",
    nowEpochMs: NOW,
    ...overrides,
  };
}

function exitRequest(overrides = {}) {
  return {
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    targetMembershipId: "membership-member-b",
    operationId: "operation-member-exit-0001",
    nowEpochMs: NOW,
    ...overrides,
  };
}

async function makeSecondOwner(database) {
  await database.batch([
    database.prepare("UPDATE member SET role = 'owner' WHERE id = 'membership-member-b'"),
    database
      .prepare(
        "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-member-b', ?, 'session-token-b', ?, ?, 'member-b')",
      )
      .bind(NOW + 60_000, NOW, NOW),
  ]);
}

async function mutationCounts(database) {
  return database
    .prepare(
      `SELECT (SELECT COUNT(*) FROM membership_events) AS events,
              (SELECT COUNT(*) FROM audit_logs) AS audits,
              (SELECT COUNT(*) FROM tenant_transaction_guards) AS guards`,
    )
    .first();
}

test("live owner changes a member role and writes a body-free audit in one operation", async (t) => {
  const database = await createFixture(t);

  const result = await changeMembershipRole(database, roleRequest());

  assert.deepEqual(result, { ok: true });
  assert.deepEqual(
    await database
      .prepare("SELECT role FROM member WHERE id = 'membership-member-b'")
      .first(),
    { role: "admin" },
  );
  assert.deepEqual(
    await database
      .prepare(
        "SELECT organization_id, actor_user_id, action, target_type, target_id, result FROM audit_logs",
      )
      .first(),
    {
      organization_id: "garden-a",
      actor_user_id: "owner-a",
      action: "membership.role_changed",
      target_type: "membership",
      target_id: "membership-member-b",
      result: "success",
    },
  );
});

test("missing or inactive lifecycle state fails closed without side effects", async (t) => {
  const database = await createFixture(t);
  const cases = [
    {
      sql: "UPDATE user_account_states SET status = 'suspended' WHERE user_id = 'owner-a'",
      expected: "identity_inactive",
    },
    {
      reset: "UPDATE user_account_states SET status = 'active' WHERE user_id = 'owner-a'",
      sql: "UPDATE organization_states SET status = 'suspended' WHERE organization_id = 'garden-a'",
      expected: "organization_inactive",
    },
    {
      reset: "UPDATE organization_states SET status = 'active' WHERE organization_id = 'garden-a'",
      sql: "UPDATE membership_states SET status = 'suspended' WHERE member_id = 'membership-member-b'",
      expected: "membership_inactive",
    },
  ];
  for (const [index, scenario] of cases.entries()) {
    if (scenario.reset) await database.prepare(scenario.reset).run();
    await database.prepare(scenario.sql).run();
    assert.deepEqual(
      await changeMembershipRole(
        database,
        roleRequest({ operationId: `operation-inactive-state-000${index}` }),
      ),
      { ok: false, reason: scenario.expected },
    );
  }
  assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  assert.deepEqual(
    await database.prepare("SELECT role FROM member WHERE id = 'membership-member-b'").first(),
    { role: "member" },
  );
});

test("missing lifecycle rows fail closed", async (t) => {
  const database = await createFixture(t);
  await database
    .prepare("DELETE FROM membership_states WHERE member_id = 'membership-member-b'")
    .run();
  assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
    ok: false,
    reason: "state_invalid",
  });
  assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
});

test("idle and absolute session boundaries fail closed even while expires_at is future", async (t) => {
  await t.test("idle role change", async (t) => {
    const database = await createFixture(t);
    await database
      .prepare("UPDATE session SET updated_at = ? WHERE id = 'session-owner-a'")
      .bind(NOW - SESSION_IDLE_MS)
      .run();
    assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
      ok: false,
      reason: "session_expired",
    });
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });

  await t.test("absolute exit", async (t) => {
    const database = await createFixture(t);
    await database
      .prepare("UPDATE session SET created_at = ? WHERE id = 'session-owner-a'")
      .bind(NOW - SESSION_ABSOLUTE_MS)
      .run();
    assert.deepEqual(await exitMembership(database, exitRequest()), {
      ok: false,
      reason: "session_expired",
    });
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });
});

test("admin self-promotion and cross-tenant target are rejected", async (t) => {
  const database = await createFixture(t);
  await makeSecondOwner(database);
  await database.prepare("UPDATE member SET role = 'admin' WHERE id = 'membership-owner-a'").run();
  assert.deepEqual(
    await changeMembershipRole(database, roleRequest({
      targetMembershipId: "membership-owner-a",
      nextRole: "owner",
      operationId: "operation-self-promote-0001",
    })),
    { ok: false, reason: "self_owner_promotion" },
  );

  await database.batch([
    database.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-b', 'Garden B', 'garden-b', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-b', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('member-c', 'Member C', 'member-c@example.test', 1, ?, ?)"
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-member-c', 'garden-b', 'member-c', 'member', ?)"
    ).bind(NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-member-c', 'garden-b', 'member-c', 'active', 1, ?, ?)"
    ).bind(NOW, NOW),
  ]);
  assert.deepEqual(
    await changeMembershipRole(database, roleRequest({
      targetMembershipId: "membership-member-c",
      operationId: "operation-cross-tenant-0001",
    })),
    { ok: false, reason: "tenant_mismatch" },
  );
  assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
});

test("ambiguous actor or target membership fails closed", async (t) => {
  const targetDatabase = await createFixture(t);
  await targetDatabase
    .prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('duplicate-target', 'garden-a', 'member-b', 'member', ?)",
    )
    .bind(NOW)
    .run();
  assert.deepEqual(await changeMembershipRole(targetDatabase, roleRequest()), {
    ok: false,
    reason: "membership_ambiguous",
  });

  const actorDatabase = await createFixture(t);
  await actorDatabase
    .prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('duplicate-actor', 'garden-a', 'owner-a', 'owner', ?)",
    )
    .bind(NOW)
    .run();
  assert.deepEqual(await changeMembershipRole(actorDatabase, roleRequest()), {
    ok: false,
    reason: "membership_ambiguous",
  });
});

test("role change retries are idempotent and conflicting payload reuse is rejected", async (t) => {
  const database = await createFixture(t);
  assert.deepEqual(await changeMembershipRole(database, roleRequest()), { ok: true });
  assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
    ok: true,
    replayed: true,
  });
  assert.deepEqual(
    await changeMembershipRole(database, roleRequest({ nextRole: "owner" })),
    { ok: false, reason: "operation_conflict" },
  );
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("an expired session cannot read an existing idempotency receipt", async (t) => {
  const database = await createFixture(t);
  assert.deepEqual(await changeMembershipRole(database, roleRequest()), { ok: true });
  await database
    .prepare("UPDATE session SET updated_at = ? WHERE id = 'session-owner-a'")
    .bind(NOW - SESSION_IDLE_MS)
    .run();

  assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
    ok: false,
    reason: "session_expired",
  });
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("concurrent identical operations commit once and return one replay", async (t) => {
  const database = await createFixture(t);
  const results = await Promise.all([
    changeMembershipRole(database, roleRequest()),
    changeMembershipRole(database, roleRequest()),
  ]);

  assert.equal(results.filter((result) => result.ok).length, 2);
  assert.equal(results.filter((result) => result.ok && result.replayed).length, 1);
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("the actor role and membership are re-read after concurrent changes", async (t) => {
  await t.test("actor demotion", async (t) => {
    const database = await createFixture(t);
    await makeSecondOwner(database);
    assert.deepEqual(
      await changeMembershipRole(database, roleRequest({
        sessionId: "session-member-b",
        actorUserId: "member-b",
        targetMembershipId: "membership-owner-a",
        nextRole: "member",
        operationId: "operation-demote-actor-0001",
      })),
      { ok: true },
    );
    assert.deepEqual(
      await changeMembershipRole(database, roleRequest({
        targetMembershipId: "membership-member-b",
        nextRole: "admin",
        operationId: "operation-demoted-actor-use-0001",
      })),
      { ok: false, reason: "role_insufficient" },
    );
  });

  await t.test("actor exit", async (t) => {
    const database = await createFixture(t);
    await makeSecondOwner(database);
    assert.deepEqual(
      await exitMembership(database, exitRequest({
        sessionId: "session-member-b",
        actorUserId: "member-b",
        targetMembershipId: "membership-owner-a",
        operationId: "operation-remove-actor-0001",
      })),
      { ok: true },
    );
    assert.deepEqual(
      await changeMembershipRole(database, roleRequest({
        operationId: "operation-exited-actor-use-0001",
      })),
      { ok: false, reason: "membership_inactive" },
    );
  });
});

test("a member leaves by deleting only current membership and retaining immutable history", async (t) => {
  const database = await createFixture(t);
  await database
    .prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-member-b', ?, 'session-token-b', ?, ?, 'member-b')",
    )
    .bind(NOW + 60_000, NOW, NOW)
    .run();

  const result = await exitMembership(database, {
    sessionId: "session-member-b",
    actorUserId: "member-b",
    organizationId: "garden-a",
    targetMembershipId: "membership-member-b",
    operationId: "operation-member-exit-0001",
    nowEpochMs: NOW,
  });

  assert.deepEqual(result, { ok: true });
  assert.equal(
    await database
      .prepare("SELECT id FROM member WHERE id = 'membership-member-b'")
      .first(),
    null,
  );
  assert.equal(
    await database
      .prepare("SELECT member_id FROM membership_states WHERE member_id = 'membership-member-b'")
      .first(),
    null,
  );
  assert.deepEqual(
    await database
      .prepare(
        "SELECT event_type, previous_status, next_status, previous_role, next_role FROM membership_events WHERE operation_id = 'operation-member-exit-0001'",
      )
      .first(),
    {
      event_type: "left",
      previous_status: "active",
      next_status: "left",
      previous_role: "member",
      next_role: "member",
    },
  );
});

test("exit retry returns only the receipt and never recreates membership", async (t) => {
  const database = await createFixture(t);
  await database
    .prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-member-b', ?, 'session-token-b', ?, ?, 'member-b')",
    )
    .bind(NOW + 60_000, NOW, NOW)
    .run();
  const request = exitRequest({
    sessionId: "session-member-b",
    actorUserId: "member-b",
    operationId: "operation-self-exit-retry-0001",
  });

  assert.deepEqual(await exitMembership(database, request), { ok: true });
  assert.deepEqual(await exitMembership(database, request), { ok: true, replayed: true });
  assert.deepEqual(
    await exitMembership(database, {
      ...request,
      operationId: "operation-self-exit-new-0002",
    }),
    { ok: false, reason: "membership_inactive" },
  );
  assert.equal(
    await database.prepare("SELECT id FROM member WHERE id = 'membership-member-b'").first(),
    null,
  );
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("the last owner cannot be demoted or leave", async (t) => {
  const database = await createFixture(t);
  assert.deepEqual(
    await changeMembershipRole(database, roleRequest({
      targetMembershipId: "membership-owner-a",
      nextRole: "admin",
      operationId: "operation-last-owner-role-0001",
    })),
    { ok: false, reason: "last_owner_protected" },
  );
  assert.deepEqual(
    await exitMembership(database, exitRequest({
      targetMembershipId: "membership-owner-a",
      operationId: "operation-last-owner-exit-0001",
    })),
    { ok: false, reason: "last_owner_protected" },
  );
  assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
});

test("simultaneous owner demotions preserve one active owner", async (t) => {
  const database = await createFixture(t);
  await makeSecondOwner(database);

  const results = await Promise.all([
    changeMembershipRole(database, roleRequest({
      targetMembershipId: "membership-owner-a",
      nextRole: "admin",
      operationId: "operation-concurrent-role-a-0001",
    })),
    changeMembershipRole(database, roleRequest({
      sessionId: "session-member-b",
      actorUserId: "member-b",
      targetMembershipId: "membership-member-b",
      nextRole: "admin",
      operationId: "operation-concurrent-role-b-0001",
    })),
  ]);

  assert.equal(results.filter(({ ok }) => ok).length, 1);
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM member WHERE role = 'owner'").first())
      .count,
    1,
  );
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("simultaneous owner exits preserve one active owner", async (t) => {
  const database = await createFixture(t);
  await makeSecondOwner(database);

  const results = await Promise.all([
    exitMembership(database, exitRequest({
      targetMembershipId: "membership-owner-a",
      operationId: "operation-concurrent-exit-a-0001",
    })),
    exitMembership(database, exitRequest({
      sessionId: "session-member-b",
      actorUserId: "member-b",
      targetMembershipId: "membership-member-b",
      operationId: "operation-concurrent-exit-b-0001",
    })),
  ]);

  assert.equal(results.filter(({ ok }) => ok).length, 1);
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM member WHERE role = 'owner'").first())
      .count,
    1,
  );
  assert.deepEqual(await mutationCounts(database), { events: 1, audits: 1, guards: 0 });
});

test("zero-row role and exit writes leave no partial side effects", async (t) => {
  await t.test("role update ignored", async (t) => {
    const database = await createFixture(t);
    await database.prepare(`CREATE TRIGGER ignore_role_update
      BEFORE UPDATE OF role ON member
      WHEN OLD.id = 'membership-member-b'
      BEGIN SELECT RAISE(IGNORE); END`).run();
    assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
      ok: false,
      reason: "stale_state",
    });
    assert.deepEqual(
      await database.prepare(
        "SELECT member.role, state.version FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
      ).first(),
      { role: "member", version: 1 },
    );
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });

  await t.test("exit delete ignored", async (t) => {
    const database = await createFixture(t);
    await database.prepare(`CREATE TRIGGER ignore_member_delete
      BEFORE DELETE ON member
      WHEN OLD.id = 'membership-member-b'
      BEGIN SELECT RAISE(IGNORE); END`).run();
    assert.deepEqual(await exitMembership(database, exitRequest()), {
      ok: false,
      reason: "stale_state",
    });
    assert.deepEqual(
      await database.prepare(
        "SELECT member.id, state.status FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
      ).first(),
      { id: "membership-member-b", status: "active" },
    );
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });
});

test("a failed state version update rolls the role change back", async (t) => {
  const database = await createFixture(t);
  await database.prepare(`CREATE TRIGGER ignore_state_version_update
    BEFORE UPDATE OF version ON membership_states
    WHEN OLD.member_id = 'membership-member-b'
    BEGIN SELECT RAISE(IGNORE); END`).run();

  assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
    ok: false,
    reason: "stale_state",
  });
  assert.deepEqual(
    await database.prepare(
      "SELECT member.role, state.version FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
    ).first(),
    { role: "member", version: 1 },
  );
  assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
});

test("session timing changes after the initial read roll the entire mutation back", async (t) => {
  await t.test("role change", async (t) => {
    const database = await createFixture(t);
    await database.prepare(`CREATE TRIGGER expire_session_during_role_change
      BEFORE UPDATE OF role ON member
      WHEN OLD.id = 'membership-member-b'
      BEGIN
        UPDATE session SET updated_at = ${NOW - SESSION_IDLE_MS}
        WHERE id = 'session-owner-a';
      END`).run();

    assert.deepEqual(await changeMembershipRole(database, roleRequest()), {
      ok: false,
      reason: "stale_state",
    });
    assert.deepEqual(
      await database.prepare(
        "SELECT member.role, state.version, session.updated_at FROM member JOIN membership_states AS state ON state.member_id = member.id JOIN session ON session.id = 'session-owner-a' WHERE member.id = 'membership-member-b'",
      ).first(),
      { role: "member", version: 1, updated_at: NOW },
    );
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });

  await t.test("exit", async (t) => {
    const database = await createFixture(t);
    await database.prepare(`CREATE TRIGGER expire_session_during_exit
      BEFORE DELETE ON member
      WHEN OLD.id = 'membership-member-b'
      BEGIN
        UPDATE session SET created_at = ${NOW - SESSION_ABSOLUTE_MS}
        WHERE id = 'session-owner-a';
      END`).run();

    assert.deepEqual(await exitMembership(database, exitRequest()), {
      ok: false,
      reason: "stale_state",
    });
    assert.deepEqual(
      await database.prepare(
        "SELECT member.id, state.status, session.created_at FROM member JOIN membership_states AS state ON state.member_id = member.id JOIN session ON session.id = 'session-owner-a' WHERE member.id = 'membership-member-b'",
      ).first(),
      { id: "membership-member-b", status: "active", created_at: NOW },
    );
    assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
  });
});

test("a Session that is rewritten while the mutation runs rolls the entire mutation back", async (t) => {
  const mutations = {
    "role change": ["BEFORE UPDATE OF role ON member", (database) => changeMembershipRole(database, roleRequest())],
    exit: ["BEFORE DELETE ON member", (database) => exitMembership(database, exitRequest())],
  };
  for (const [name, [event, mutate]] of Object.entries(mutations)) {
    for (const rewritten of ["expires_at", "created_at"]) {
      await t.test(`${name}: ${rewritten}`, async (t) => {
        const database = await createFixture(t);
        await database.prepare(`CREATE TRIGGER rewrite_session ${event} WHEN OLD.id = 'membership-member-b'
          BEGIN UPDATE session SET ${rewritten} = ${rewritten} + 1 WHERE id = 'session-owner-a'; END`).run();

        assert.deepEqual(await mutate(database), { ok: false, reason: "stale_state" });
        assert.deepEqual(
          await database.prepare(
            "SELECT member.role, state.status, state.version FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
          ).first(),
          { role: "member", status: "active", version: 1 },
        );
        assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
      });
    }
  }
});

test("role changes roll back completely when event or audit insertion fails", async (t) => {
  for (const target of ["membership_events", "audit_logs"]) {
    await t.test(target, async (t) => {
      const database = await createFixture(t);
      await database.prepare(`CREATE TRIGGER fail_insert
        BEFORE INSERT ON ${target}
        BEGIN SELECT RAISE(ABORT, 'INJECTED_${target.toUpperCase()}_FAILURE'); END`).run();

      await assert.rejects(changeMembershipRole(database, roleRequest()), /INJECTED_/u);
      assert.deepEqual(
        await database.prepare(
          "SELECT member.role, state.version FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
        ).first(),
        { role: "member", version: 1 },
      );
      assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
    });
  }
});

test("exits roll back completely when event or audit insertion fails", async (t) => {
  for (const target of ["membership_events", "audit_logs"]) {
    await t.test(target, async (t) => {
      const database = await createFixture(t);
      await database.prepare(`CREATE TRIGGER fail_insert
        BEFORE INSERT ON ${target}
        BEGIN SELECT RAISE(ABORT, 'INJECTED_${target.toUpperCase()}_FAILURE'); END`).run();

      await assert.rejects(exitMembership(database, exitRequest()), /INJECTED_/u);
      assert.deepEqual(
        await database.prepare(
          "SELECT member.id, state.status FROM member JOIN membership_states AS state ON state.member_id = member.id WHERE member.id = 'membership-member-b'",
        ).first(),
        { id: "membership-member-b", status: "active" },
      );
      assert.deepEqual(await mutationCounts(database), { events: 0, audits: 0, guards: 0 });
    });
  }
});
