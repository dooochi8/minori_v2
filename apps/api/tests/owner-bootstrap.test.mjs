import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { listUserOrganizations } from "../dist/domain/tenancy/organization-service.js";
import {
  OWNER_BOOTSTRAP_AUDIT_ACTION,
  bootstrapOrganizationOwner,
} from "../dist/domain/tenancy/owner-bootstrap-service.js";

const NOW = 1_800_000_000_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);
const WRITTEN_TABLES = [
  "organization",
  "organization_states",
  "member",
  "membership_states",
  "membership_events",
  "audit_logs",
  "tenant_transaction_guards",
];

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createDatabase(t) {
  const name = `owner-bootstrap-${crypto.randomUUID()}`;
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
    database.prepare(
      `INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES
       ('user-verified', 'Verified', 'owner@example.test', 1, ?, ?),
       ('user-unverified', 'Unverified', 'unverified@example.test', 0, ?, ?),
       ('user-suspended', 'Suspended', 'suspended@example.test', 1, ?, ?)`,
    ).bind(NOW, NOW, NOW, NOW, NOW, NOW),
    database.prepare("UPDATE user_account_states SET status = 'suspended', version = 2 WHERE user_id = 'user-suspended'"),
    database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-verified', ?, 'session-token', ?, ?, 'user-verified')").bind(NOW + 60_000, NOW, NOW),
  ]);
  return database;
}

async function counts(database) {
  const entries = await Promise.all(WRITTEN_TABLES.map(async (table) => {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first();
    return [table, row.count];
  }));
  return Object.fromEntries(entries);
}

function request(overrides = {}) {
  return {
    organizationName: "ひまわり園",
    ownerEmail: "owner@example.test",
    operationId: "bootstrap-operation-0001",
    nowEpochMs: NOW,
    ...overrides,
  };
}

test("園と owner の所属を、membership_events と本文なしの監査行と一緒に作る", async (t) => {
  const database = await createDatabase(t);

  const result = await bootstrapOrganizationOwner(database, request({ ownerEmail: "Owner@Example.test" }));

  assert.equal(result.ok, true);
  assert.equal(result.replayed, false);
  assert.equal(result.organizationName, "ひまわり園");
  assert.equal(result.userId, "user-verified");
  assert.match(result.organizationSlug, /^garden-[0-9a-f]{20}$/u);
  assert.deepEqual(await counts(database), {
    organization: 1,
    organization_states: 1,
    member: 1,
    membership_states: 1,
    membership_events: 1,
    audit_logs: 1,
    tenant_transaction_guards: 0,
  });

  const member = await database.prepare("SELECT id, organization_id, user_id, role FROM member").first();
  assert.deepEqual(member, { id: result.memberId, organization_id: result.organizationId, user_id: "user-verified", role: "owner" });
  const event = await database.prepare("SELECT operation_id, organization_id, subject_user_id, actor_user_id, member_id_snapshot, event_type, previous_status, next_status, previous_role, next_role FROM membership_events").first();
  assert.deepEqual(event, {
    operation_id: "bootstrap:bootstrap-operation-0001",
    organization_id: result.organizationId,
    subject_user_id: "user-verified",
    actor_user_id: null,
    member_id_snapshot: result.memberId,
    event_type: "joined",
    previous_status: null,
    next_status: "active",
    previous_role: null,
    next_role: "owner",
  });
  const audit = await database.prepare("SELECT * FROM audit_logs").first();
  assert.deepEqual(
    { ...audit, id: typeof audit.id },
    {
      id: "string",
      organization_id: result.organizationId,
      actor_user_id: null,
      action: OWNER_BOOTSTRAP_AUDIT_ACTION,
      target_type: "membership",
      target_id: result.memberId,
      result: "success",
      created_at_ms: NOW,
    },
  );

  const listed = await listUserOrganizations(database, { sessionId: "session-verified", userId: "user-verified" }, { keyProviders: {}, costStoppedReservations: {} }, NOW);
  assert.deepEqual(listed, {
    ok: true,
    userId: "user-verified",
    organizations: [{ id: result.organizationId, name: "ひまわり園", slug: result.organizationSlug, role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }],
  });
});

test("同じ操作IDの再実行は作成済みの園を返し、二重に作らない", async (t) => {
  const database = await createDatabase(t);
  const first = await bootstrapOrganizationOwner(database, request());
  const before = await counts(database);

  const second = await bootstrapOrganizationOwner(database, request({ nowEpochMs: NOW + 1_000 }));

  assert.deepEqual(second, { ...first, replayed: true });
  assert.deepEqual(await counts(database), before);
});

test("同じ操作IDの同時実行でも園と所属は1つだけ", async (t) => {
  const database = await createDatabase(t);

  const results = await Promise.all([
    bootstrapOrganizationOwner(database, request()),
    bootstrapOrganizationOwner(database, request()),
  ]);

  assert.ok(results.every((result) => result.ok));
  assert.equal(new Set(results.map((result) => result.organizationId)).size, 1);
  assert.deepEqual(results.map((result) => result.replayed).sort(), [false, true]);
  const after = await counts(database);
  assert.equal(after.organization, 1);
  assert.equal(after.member, 1);
  assert.equal(after.membership_events, 1);
  assert.equal(after.audit_logs, 1);
});

test("同じ操作IDを別の内容で使うと operation_conflict で何も書かない", async (t) => {
  const database = await createDatabase(t);
  await bootstrapOrganizationOwner(database, request());
  const before = await counts(database);

  const result = await bootstrapOrganizationOwner(database, request({ organizationName: "さくら園" }));

  assert.deepEqual(result, { ok: false, reason: "operation_conflict" });
  assert.deepEqual(await counts(database), before);
});

for (const [title, overrides, reason] of [
  ["存在しない利用者", { ownerEmail: "missing@example.test" }, "user_not_found"],
  ["メール未確認の利用者", { ownerEmail: "unverified@example.test" }, "email_not_verified"],
  ["停止中の利用者", { ownerEmail: "suspended@example.test" }, "user_inactive"],
  ["空の園名", { organizationName: "" }, "invalid_input"],
  ["前後に空白がある園名", { organizationName: " ひまわり園" }, "invalid_input"],
  ["制御文字を含む園名", { organizationName: "ひまわり\n園" }, "invalid_input"],
  ["長すぎる園名", { organizationName: "園".repeat(257) }, "invalid_input"],
  ["メールの形でない", { ownerEmail: "owner" }, "invalid_input"],
  ["見えない文字を含む園名", { organizationName: "ひまわり\u200b園" }, "invalid_input"],
  ["向きを変える制御文字を含む園名", { organizationName: "ひまわり\u202e園" }, "invalid_input"],
  ["長すぎるメール", { ownerEmail: `${"a".repeat(243)}@example.test` }, "invalid_input"],
  ["空白を含む操作ID", { operationId: "bootstrap operation 0001" }, "invalid_input"],
  ["記号で始まる操作ID", { operationId: "-bootstrap-operation-0001" }, "invalid_input"],
  ["短すぎる操作ID", { operationId: "short" }, "invalid_input"],
  ["長すぎる操作ID", { operationId: "x".repeat(129) }, "invalid_input"],
]) {
  test(`${title}は ${reason} で拒否し、何も書かない`, async (t) => {
    const database = await createDatabase(t);
    const before = await counts(database);

    const result = await bootstrapOrganizationOwner(database, request(overrides));

    assert.deepEqual(result, { ok: false, reason });
    assert.deepEqual(await counts(database), before);
  });
}

test("すでに同じ名前の園の owner なら already_owner で何も書かない", async (t) => {
  const database = await createDatabase(t);
  await bootstrapOrganizationOwner(database, request());
  const before = await counts(database);

  const result = await bootstrapOrganizationOwner(database, request({ operationId: "bootstrap-operation-0002" }));

  assert.deepEqual(result, { ok: false, reason: "already_owner" });
  assert.deepEqual(await counts(database), before);
});

test("別の名前の園なら同じ利用者を owner にして2つ目の園を作れる", async (t) => {
  const database = await createDatabase(t);
  const first = await bootstrapOrganizationOwner(database, request());

  const second = await bootstrapOrganizationOwner(database, request({ organizationName: "さくら園", operationId: "bootstrap-operation-0002" }));

  assert.equal(second.ok, true);
  assert.notEqual(second.organizationId, first.organizationId);
  assert.notEqual(second.organizationSlug, first.organizationSlug);
  assert.equal((await counts(database)).member, 2);
});

test("確認後から書込みまでに利用者が未確認へ戻ったら、batch の guard で全体を取り消す", async (t) => {
  const database = await createDatabase(t);
  const before = await counts(database);
  const racingDatabase = {
    prepare: (sql) => database.prepare(sql),
    batch: async (statements) => {
      await database.prepare("UPDATE user SET email_verified = 0 WHERE id = 'user-verified'").run();
      return database.batch(statements);
    },
  };

  const result = await bootstrapOrganizationOwner(racingDatabase, request());

  assert.deepEqual(result, { ok: false, reason: "email_not_verified" });
  assert.deepEqual(await counts(database), before);
});

test("BMP 外の文字を含む園名でも、作った園がアプリの園一覧に出る", async (t) => {
  const database = await createDatabase(t);

  const result = await bootstrapOrganizationOwner(database, request({ organizationName: "𠮷野🌻園" }));

  assert.equal(result.ok, true);
  const listed = await listUserOrganizations(database, { sessionId: "session-verified", userId: "user-verified" }, { keyProviders: {}, costStoppedReservations: {} }, NOW);
  assert.deepEqual(listed, {
    ok: true,
    userId: "user-verified",
    organizations: [{ id: result.organizationId, name: "𠮷野🌻園", slug: result.organizationSlug, role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } }],
  });
});

test("同じ名前の園が削除済みなら、新しい園を作れる", async (t) => {
  const database = await createDatabase(t);
  const first = await bootstrapOrganizationOwner(database, request());
  await database.prepare("UPDATE organization_states SET status = 'deleted', version = 2 WHERE organization_id = ?").bind(first.organizationId).run();

  const second = await bootstrapOrganizationOwner(database, request({ operationId: "bootstrap-operation-0002" }));

  assert.equal(second.ok, true);
  assert.notEqual(second.organizationId, first.organizationId);
});

test("作った園が消えた後の同じ操作IDは organization_missing で何も書かない", async (t) => {
  const database = await createDatabase(t);
  const first = await bootstrapOrganizationOwner(database, request());
  await database.prepare("DELETE FROM organization WHERE id = ?").bind(first.organizationId).run();
  const before = await counts(database);

  const result = await bootstrapOrganizationOwner(database, request());

  assert.deepEqual(result, { ok: false, reason: "organization_missing" });
  assert.deepEqual(await counts(database), before);
});

test("batch の失敗後に読み戻しも失敗したら、元のエラーをそのまま投げる", async (t) => {
  const database = await createDatabase(t);
  const batchError = new Error("batch failed");
  let batchAttempted = false;
  const failingDatabase = {
    prepare: (sql) => {
      if (batchAttempted) throw new Error("read failed");
      return database.prepare(sql);
    },
    batch: async () => {
      batchAttempted = true;
      throw batchError;
    },
  };

  await assert.rejects(bootstrapOrganizationOwner(failingDatabase, request()), (error) => error === batchError);
});
