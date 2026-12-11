import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";
import { isOpsOverview, OPS_ORGANIZATIONS_MAX_ITEMS } from "@minori/contracts";

import { createOpsRouter } from "../dist/transport/ops/router.js";

const ORIGIN = "http://minori.test";
const NOW = Date.UTC(2026, 11, 15, 3, 0, 0);
const HOUR = 3_600_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

const USERS = [
  ["operator-a", "operator@example.test", "garden-ops", "member"],
  ["owner-a", "owner@example.test", "garden-a", "owner"],
  ["admin-a", "admin@example.test", "garden-a", "admin"],
  ["member-a", "member@example.test", "garden-a", "member"],
  ["outsider-a", "outsider@example.test", null, null],
];

async function seed(database) {
  const users = USERS.flatMap(([id, email], index) => [
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)").bind(id, `名前-${id}`, email, NOW + index, NOW + index),
    database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)").bind(`session-${id}`, NOW + HOUR, `token-${id}`, NOW - HOUR, NOW - HOUR, id),
  ]);
  const memberships = USERS.filter(([, , organizationId]) => organizationId !== null).flatMap(([id, , organizationId, role]) => [
    database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)").bind(`membership-${id}`, organizationId, id, role, NOW),
    database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(`membership-${id}`, organizationId, id, NOW, NOW),
  ]);
  const timestamp = new Date(NOW).toISOString();
  await database.batch([
    ...users,
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','ひかり園','hikari',?), ('garden-b','こもれび園','komorebi',?), ('garden-ops','運営の検証園','ops',?)").bind(NOW - 3, NOW - 2, NOW - 1),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?), ('garden-b','suspended',1,?,?)").bind(NOW, NOW, NOW, NOW),
    ...memberships,
    database.prepare("INSERT INTO platform_operators (user_id, created_at_ms) VALUES ('operator-a', ?)").bind(NOW),
    database.prepare("INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES ('balance-a','garden-a',NULL,'null','mail','2026-12','provider_cost_jpy_micros',1000000,2500,120000,?,?), ('balance-old','garden-a',NULL,'null','mail','2026-11','provider_cost_jpy_micros',1000000,0,999,?,?)").bind(timestamp, timestamp, timestamp, timestamp),
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES ('audit-role','garden-a','owner-a','membership.role_changed','membership','membership-admin-a','success',?)").bind(NOW - HOUR),
  ]);
}

async function insertRun(database, { id, featureId, createdAt, outcomeKind, outcomeCode, status }) {
  await database.prepare(`INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, outcome_kind, outcome_code, created_at, updated_at, version)
    VALUES (?, 'garden-a', 'member-a', ?, 'generate', ?, ?, ?, 'settled', ?, ?, ?, ?, 1)`)
    .bind(id, featureId, `key-${id}`, "f".repeat(64), status, outcomeKind, outcomeCode, createdAt, createdAt).run();
}

async function createFixture(t) {
  const name = `ops-overview-${crypto.randomUUID()}`;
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
  await seed(database);
  let session = { sessionId: "session-operator-a", userId: "operator-a" };
  const router = createOpsRouter({
    getVerifiedSession: async () => session,
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    now: () => NOW,
  });
  return {
    database,
    set session(value) { session = value; },
    async call(path = "/ops/overview", { origin = ORIGIN } = {}) {
      const headers = new Headers();
      if (origin !== null) headers.set("origin", origin);
      return router.request(new Request(`${ORIGIN}${path}`, { headers }), undefined, { DB: database });
    },
    async operatorAuditCount() {
      return (await database.prepare("SELECT COUNT(*) AS count FROM operator_audit_logs").first()).count;
    },
  };
}

async function expectNotFound(fixture, options) {
  const response = await fixture.call(undefined, options);
  assert.equal(response.status, 404);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { code: "NOT_FOUND", message: "ページが見つかりません。" });
}

test("運営者は園・ユーザーと所属・当月の原価・エラー分類・監査を読め、その閲覧が監査に残る", async (t) => {
  const fixture = await createFixture(t);
  await insertRun(fixture.database, { id: "run-failed-1", featureId: "mail", createdAt: "2026-12-10T00:00:00.000Z", status: "failed", outcomeKind: "failed", outcomeCode: "temporary_failure" });
  await insertRun(fixture.database, { id: "run-failed-2", featureId: "mail", createdAt: "2026-12-11T00:00:00.000Z", status: "failed", outcomeKind: "failed", outcomeCode: "temporary_failure" });
  await insertRun(fixture.database, { id: "run-refused", featureId: "youroku", createdAt: "2026-12-11T00:00:00.000Z", status: "succeeded", outcomeKind: "refused", outcomeCode: "unsafe_input" });
  await insertRun(fixture.database, { id: "run-completed", featureId: "mail", createdAt: "2026-12-11T00:00:00.000Z", status: "succeeded", outcomeKind: "completed", outcomeCode: null });
  await insertRun(fixture.database, { id: "run-last-month", featureId: "mail", createdAt: "2026-11-30T14:59:59.999Z", status: "failed", outcomeKind: "failed", outcomeCode: "temporary_failure" });

  const response = await fixture.call();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const overview = await response.json();
  assert.ok(isOpsOverview(overview));
  assert.equal(overview.operator_user_id, "operator-a");
  assert.equal(overview.period, "2026-12");
  assert.deepEqual(overview.organizations, [
    { id: "garden-a", name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: 120000, unsettled_reservation_jpy_micros: 2500 },
    { id: "garden-b", name: "こもれび園", status: "suspended", active_member_count: 0, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null },
    { id: "garden-ops", name: "運営の検証園", status: "unrecorded", active_member_count: 1, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null },
  ]);
  assert.equal(overview.organizations_truncated, false);
  assert.deepEqual(overview.users.map((user) => [user.id, user.email, user.account_status, user.memberships]), [
    ["operator-a", "operator@example.test", "active", [{ organization_id: "garden-ops", role: "member", status: "active" }]],
    ["owner-a", "owner@example.test", "active", [{ organization_id: "garden-a", role: "owner", status: "active" }]],
    ["admin-a", "admin@example.test", "active", [{ organization_id: "garden-a", role: "admin", status: "active" }]],
    ["member-a", "member@example.test", "active", [{ organization_id: "garden-a", role: "member", status: "active" }]],
    ["outsider-a", "outsider@example.test", "active", []],
  ]);
  assert.ok(overview.users.every((user) => !("name" in user)));
  assert.deepEqual(overview.errors, [
    { feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 },
    { feature_id: "youroku", outcome_kind: "refused", outcome_code: "unsafe_input", count: 1 },
  ]);
  assert.equal(overview.audit_logs.length, 2);
  assert.deepEqual({ ...overview.audit_logs[0], id: ":id" }, {
    id: ":id", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.overview.view",
    target_type: null, target_id: null, result: null, created_at: new Date(NOW).toISOString(),
  });
  assert.deepEqual(overview.audit_logs[1], {
    id: "audit-role", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "membership.role_changed",
    target_type: "membership", target_id: "membership-admin-a", result: "success", created_at: new Date(NOW - HOUR).toISOString(),
  });
  assert.equal(await fixture.operatorAuditCount(), 1);

  assert.equal((await fixture.call()).status, 200);
  assert.equal(await fixture.operatorAuditCount(), 2);
});

test("未ログイン・一般・owner・admin・園に入っていない人は運営画面の API に届かず 404 で、監査も増えない", async (t) => {
  const fixture = await createFixture(t);
  for (const session of [
    null,
    { sessionId: "session-member-a", userId: "member-a" },
    { sessionId: "session-owner-a", userId: "owner-a" },
    { sessionId: "session-admin-a", userId: "admin-a" },
    { sessionId: "session-outsider-a", userId: "outsider-a" },
    { sessionId: "session-owner-a", userId: "operator-a" },
    { sessionId: "session-missing", userId: "operator-a" },
  ]) {
    fixture.session = session;
    await expectNotFound(fixture);
  }
  assert.equal(await fixture.operatorAuditCount(), 0);
});

test("運営者でも、期限切れ・停止中・未確認のログインや運営者表から外れた後は 404", async (t) => {
  const cases = [
    ["session の期限切れ", "UPDATE session SET expires_at = ? WHERE id = 'session-operator-a'", [NOW]],
    ["14日操作がない", "UPDATE session SET updated_at = ? WHERE id = 'session-operator-a'", [NOW - 14 * 24 * HOUR]],
    ["30日の絶対期限", "UPDATE session SET created_at = ? WHERE id = 'session-operator-a'", [NOW - 30 * 24 * HOUR]],
    ["アカウント停止", "UPDATE user_account_states SET status = 'suspended' WHERE user_id = 'operator-a'", []],
    ["アカウント状態の記録なし", "DELETE FROM user_account_states WHERE user_id = 'operator-a'", []],
    ["メール未確認", "UPDATE user SET email_verified = 0 WHERE id = 'operator-a'", []],
    ["運営者表から外す", "DELETE FROM platform_operators WHERE user_id = 'operator-a'", []],
  ];
  for (const [label, statement, bindings] of cases) {
    await t.test(label, async (subtest) => {
      const fixture = await createFixture(subtest);
      await fixture.database.prepare(statement).bind(...bindings).run();
      await expectNotFound(fixture);
      assert.equal(await fixture.operatorAuditCount(), 0);
    });
  }
});

test("別の送信元・検索条件つきの要求は 404 にし、監査も増えない", async (t) => {
  const fixture = await createFixture(t);
  await expectNotFound(fixture, { origin: "http://evil.test" });
  const withQuery = await fixture.call("/ops/overview?organization_id=garden-a");
  assert.equal(withQuery.status, 404);
  assert.equal(await fixture.operatorAuditCount(), 0);
  assert.equal((await fixture.call(undefined, { origin: null })).status, 200);
});

test("園が上限を超えたら上限件数だけ返して truncated を立てる", async (t) => {
  const fixture = await createFixture(t);
  const extra = Array.from({ length: OPS_ORGANIZATIONS_MAX_ITEMS }, (_, index) =>
    fixture.database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES (?,?,?,?)").bind(`garden-extra-${index}`, `追加の園${index}`, `extra-${index}`, NOW + index));
  await fixture.database.batch(extra);
  const overview = await (await fixture.call()).json();
  assert.equal(overview.organizations.length, OPS_ORGANIZATIONS_MAX_ITEMS);
  assert.equal(overview.organizations_truncated, true);
  assert.equal(overview.organizations[0].id, "garden-a");
});
