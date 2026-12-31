import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";
import { isOpsOverview, OPS_MEMBERSHIPS_MAX_ITEMS, OPS_ORGANIZATIONS_MAX_ITEMS, OPS_USERS_MAX_ITEMS } from "@minori/contracts";

import { groupUserRows } from "../dist/domain/ops/overview-service.js";
import { createOpsRouter } from "../dist/transport/ops/router.js";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";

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

const NO_AI_KEYS = { anthropic: "unregistered", google: "unregistered" };
const SHARE_REVOKE_REASON = "共有解除の理由-本文の目印";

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
    grantOperatorStatement(database, "operator-a", NOW),
    database.prepare("INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES ('balance-a','garden-a',NULL,'null','mail','2026-12','provider_cost_jpy_micros',1000000,2500,120000,?,?), ('balance-old','garden-a',NULL,'null','mail','2026-11','provider_cost_jpy_micros',1000000,0,999,?,?)").bind(timestamp, timestamp, timestamp, timestamp),
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES ('audit-role','garden-a','owner-a','membership.role_changed','membership','membership-admin-a','success',?)").bind(NOW - HOUR),
    database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES ('audit-revoke','garden-a','admin-a','shared_artifact.revoked','shared_artifact','share-a',?,?), ('audit-export','garden-a','owner-a','export.created','export_job','export-a',?,?)")
      .bind(JSON.stringify({ status: "success", reason: SHARE_REVOKE_REASON, management: true }), NOW - 2 * HOUR, JSON.stringify({ status: "success", scope: "organization_management", format: "json" }), NOW - 3 * HOUR),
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
  let bindings = { DB: database };
  const router = createOpsRouter({
    getVerifiedSession: async () => {
      if (session instanceof Error) throw session;
      return session;
    },
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    readJson: async (incoming) => incoming.json(),
    now: () => NOW,
  });
  return {
    database,
    set session(value) { session = value; },
    set bindingDatabase(value) { bindings = { DB: value }; },
    async call(path = "/ops/overview", { origin = ORIGIN } = {}) {
      const headers = new Headers();
      if (origin !== null) headers.set("origin", origin);
      return router.request(new Request(`${ORIGIN}${path}`, { headers }), undefined, bindings);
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
  await insertRun(fixture.database, { id: "run-month-start", featureId: "youroku", createdAt: "2026-11-30T15:00:00.000Z", status: "succeeded", outcomeKind: "refused", outcomeCode: "unsafe_input" });
  await insertRun(fixture.database, { id: "run-next-month", featureId: "mail", createdAt: "2026-12-31T15:00:00.000Z", status: "failed", outcomeKind: "failed", outcomeCode: "temporary_failure" });

  const response = await fixture.call();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const overview = await response.json();
  assert.ok(isOpsOverview(overview));
  assert.equal(overview.operator_user_id, "operator-a");
  assert.equal(overview.period, "2026-12");
  assert.deepEqual(overview.organizations, [
    { id: "garden-ops", name: "運営の検証園", status: "unrecorded", active_member_count: 1, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null, feature_suspensions: [], quota_grants: [], ai_keys: NO_AI_KEYS },
    { id: "garden-b", name: "こもれび園", status: "suspended", active_member_count: 0, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null, feature_suspensions: [], quota_grants: [], ai_keys: NO_AI_KEYS },
    { id: "garden-a", name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: 120000, unsettled_reservation_jpy_micros: 2500, feature_suspensions: [], quota_grants: [], ai_keys: NO_AI_KEYS },
  ]);
  assert.equal(overview.organizations_truncated, false);
  assert.deepEqual(overview.users.map((user) => [user.id, user.email, user.account_status, user.memberships]), [
    ["outsider-a", "outsider@example.test", "active", []],
    ["member-a", "member@example.test", "active", [{ organization_id: "garden-a", role: "member", status: "active" }]],
    ["admin-a", "admin@example.test", "active", [{ organization_id: "garden-a", role: "admin", status: "active" }]],
    ["owner-a", "owner@example.test", "active", [{ organization_id: "garden-a", role: "owner", status: "active" }]],
    ["operator-a", "operator@example.test", "active", [{ organization_id: "garden-ops", role: "member", status: "active" }]],
  ]);
  assert.ok(overview.users.every((user) => !("name" in user)));
  assert.deepEqual(overview.errors, [
    { feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 },
    { feature_id: "youroku", outcome_kind: "refused", outcome_code: "unsafe_input", count: 2 },
  ]);
  assert.equal(overview.errors_truncated, false);
  assert.equal(overview.skipped_rows, 0);
  assert.deepEqual(overview.audit_logs, [
    {
      id: "audit-role", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "membership.role_changed",
      target_type: "membership", target_id: "membership-admin-a", feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: "success", created_at: new Date(NOW - HOUR).toISOString(),
    },
    {
      id: "audit-revoke", scope: "organization", organization_id: "garden-a", actor_user_id: "admin-a", action: "shared_artifact.revoked",
      target_type: "shared_artifact", target_id: "share-a", feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: "success", created_at: new Date(NOW - 2 * HOUR).toISOString(),
    },
    {
      id: "audit-export", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "export.created",
      target_type: "export_job", target_id: "export-a", feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: "success", created_at: new Date(NOW - 3 * HOUR).toISOString(),
    },
  ]);
  assert.ok(!JSON.stringify(overview).includes(SHARE_REVOKE_REASON));
  assert.equal(await fixture.operatorAuditCount(), 1);

  const second = await (await fixture.call()).json();
  assert.equal(await fixture.operatorAuditCount(), 2);
  assert.deepEqual({ ...second.audit_logs[0], id: ":id" }, {
    id: ":id", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.overview.view",
    target_type: null, target_id: null, feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: null, created_at: new Date(NOW).toISOString(),
  });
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
  assert.equal(overview.organizations[0].id, `garden-extra-${OPS_ORGANIZATIONS_MAX_ITEMS - 1}`);
  assert.ok(!overview.organizations.some((organization) => organization.id === "garden-a"));
});

function userRow(userId, organizationId = null, role = null) {
  return {
    user_id: userId, email: `${userId}@example.test`, email_verified: 1, account_status: "active",
    organization_id: organizationId, role, membership_status: organizationId === null ? null : "active",
  };
}

test("ユーザーと所属は上限で打ち切り、上限をまたぐ人は所属の途中で切らずに丸ごと外す", () => {
  const manyUsers = Array.from({ length: OPS_USERS_MAX_ITEMS + 1 }, (_, index) => userRow(`user-${index}`));
  const byUsers = groupUserRows(manyUsers);
  assert.equal(byUsers.items.length, OPS_USERS_MAX_ITEMS);
  assert.equal(byUsers.truncated, true);

  const firstHalf = Array.from({ length: OPS_MEMBERSHIPS_MAX_ITEMS - 1 }, (_, index) => userRow("user-heavy", `garden-${index}`, "member"));
  const crossing = [userRow("user-crossing", "garden-x", "owner"), userRow("user-crossing", "garden-y", "admin")];
  const byMemberships = groupUserRows([...firstHalf, ...crossing, userRow("user-after")]);
  assert.deepEqual(byMemberships.items.map((user) => [user.id, user.memberships.length]), [["user-heavy", OPS_MEMBERSHIPS_MAX_ITEMS - 1]]);
  assert.equal(byMemberships.truncated, true);

  const fits = groupUserRows([userRow("user-a", "garden-a", "owner"), userRow("user-a", "garden-b", "member"), userRow("user-b")]);
  assert.deepEqual(fits.items.map((user) => [user.id, user.memberships.map((membership) => membership.organization_id)]), [["user-a", ["garden-a", "garden-b"]], ["user-b", []]]);
  assert.equal(fits.truncated, false);
});

test("形が想定と違う行はその行だけ外して件数を返し、画面全体は表示できる", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database.batch([
    fixture.database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-blank','','blank',?)").bind(NOW),
    fixture.database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES ('user with space','名前','space@example.test',1,?,?)").bind(NOW + 100, NOW + 100),
    fixture.database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms) VALUES ('audit-odd','garden-a',NULL,'odd action','x','y','success',?)").bind(NOW - 1),
  ]);
  const response = await fixture.call();
  assert.equal(response.status, 200);
  const overview = await response.json();
  assert.equal(overview.skipped_rows, 3);
  assert.ok(!overview.organizations.some((organization) => organization.id === "garden-blank"));
  assert.ok(!overview.users.some((user) => user.id === "user with space"));
  assert.ok(overview.organizations.some((organization) => organization.id === "garden-a"));
});

function databaseThatRunsBefore(database, marker, action) {
  let triggered = false;
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sqlText) => {
          const statement = target.prepare(sqlText);
          if (!sqlText.includes(marker)) return statement;
          return new Proxy(statement, {
            get(inner, innerProperty) {
              if (innerProperty === "bind") {
                return (...values) => {
                  const bound = inner.bind(...values);
                  return new Proxy(bound, {
                    get(boundTarget, boundProperty) {
                      if (boundProperty === "all") {
                        return async () => {
                          const result = await boundTarget.all();
                          if (!triggered) {
                            triggered = true;
                            await action();
                          }
                          return result;
                        };
                      }
                      const value = Reflect.get(boundTarget, boundProperty, boundTarget);
                      return typeof value === "function" ? value.bind(boundTarget) : value;
                    },
                  });
                };
              }
              const value = Reflect.get(inner, innerProperty, inner);
              return typeof value === "function" ? value.bind(inner) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

test("読み込みの途中で運営者表から外れたら返さず、閲覧の監査も残さない", async (t) => {
  const fixture = await createFixture(t);
  fixture.bindingDatabase = databaseThatRunsBefore(fixture.database, "FROM organization\n", () =>
    fixture.database.prepare("DELETE FROM platform_operators WHERE user_id = 'operator-a'").run());
  await expectNotFound(fixture);
  assert.equal(await fixture.operatorAuditCount(), 0);
});

test("閲覧の監査を記録できなければ情報を返さず 503 にする", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database.prepare("DROP TABLE operator_audit_logs").run();
  const response = await fixture.call();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { code: "OPS_UNAVAILABLE", message: "運営画面の情報を現在取得できません。" });
});

test("運営者と確かめる前の障害は、存在を見せないため 404 にする", async (t) => {
  const fixture = await createFixture(t);
  fixture.session = new Error("session store unavailable");
  await expectNotFound(fixture);
});
