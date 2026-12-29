import assert from "node:assert/strict";
import test from "node:test";

import { Miniflare } from "miniflare";
import { isOpsOverview } from "@minori/contracts";

import { readOrganizationUsage } from "../dist/domain/usage/read-service.js";
import { readUsageReconciliation } from "../dist/domain/usage/reconciliation.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { createAiAcceptanceRouter } from "../dist/transport/ai-runs/acceptance-router.js";
import { createOpsRouter } from "../dist/transport/ops/router.js";
import { createQuotaGrant, revokeQuotaGrant } from "../dist/domain/ops/quota-grants.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { applyAllMigrations } from "./helpers/migrations.mjs";

const ORIGIN = "http://minori.test";
const NOW = Date.UTC(2026, 11, 15, 3, 0, 0);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const REASON = "行事の準備で利用が増えるため";
const LAST_DAY = "2026-12-20";
const LAST_DAY_END = Date.UTC(2026, 11, 20, 15, 0, 0);

const USERS = [
  ["operator-a", null, null],
  ["user-a", "garden-a", "owner"],
  ["user-a2", "garden-a", "member"],
  ["user-a3", "garden-a", "member"],
  ["user-b", "garden-b", "owner"],
];

async function seed(database) {
  const statements = [
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','ひかり園','hikari',?), ('garden-b','こもれび園','komorebi',?)").bind(NOW, NOW),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?), ('garden-b','active',1,?,?)").bind(NOW, NOW, NOW, NOW),
    database.prepare("INSERT INTO platform_operators (user_id, created_at_ms) VALUES ('operator-a', ?)").bind(NOW),
  ];
  for (const [id, organizationId, role] of USERS) {
    statements.unshift(
      database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)").bind(id, `名前-${id}`, `${id}@example.test`, NOW, NOW),
      database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)").bind(`session-${id}`, NOW + 60 * DAY, `token-${id}`, NOW - HOUR, NOW - HOUR, id),
    );
    if (organizationId !== null) {
      statements.push(
        database.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)").bind(`membership-${id}`, organizationId, id, role, NOW),
        database.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(`membership-${id}`, organizationId, id, NOW, NOW),
        externalAiConsentStatement(database, id, NOW),
      );
    }
  }
  await database.batch(statements);
}

function featureConfig() {
  return {
    providerId: "provider-test",
    modelId: "model-test",
    userCreditUnit: "generation_credit",
    reservedUserCredits: 1,
    reservedProviderCostJpyMicros: 100,
    userCreditLimit: 2,
    providerCostJpyMicrosLimit: 200,
    validateInput: () => true,
  };
}

async function createFixture(t) {
  const name = `ops-quota-grants-${crypto.randomUUID()}`;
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
  await applyAllMigrations(database);
  await seed(database);
  const bindings = { DB: database };
  let clock = NOW;
  let opsSession = { sessionId: "session-operator-a", userId: "operator-a" };
  const shared = {
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    readJson: async (incoming) => incoming.json(),
    now: () => clock,
  };
  const ops = createOpsRouter({ ...shared, getVerifiedSession: async () => opsSession });
  const acceptance = createAiAcceptanceRouter({
    ...shared,
    getVerifiedSession: async (incoming) => {
      const userId = incoming.headers.get("x-test-user");
      return { sessionId: `session-${userId}`, userId };
    },
    serverConfig: { features: { mail: featureConfig(), youroku: featureConfig() } },
  });
  let keySequence = 0;
  const post = (path, body) => ops.request(new Request(`${ORIGIN}${path}`, {
    method: "POST", headers: { origin: ORIGIN, "content-type": "application/json" }, body: JSON.stringify(body),
  }), undefined, bindings);
  return {
    database,
    set clock(value) { clock = value; },
    set opsSession(value) { opsSession = value; },
    grant({ organizationId = "garden-a", featureId = "mail", body = { user_credits: 2, expires_on: LAST_DAY, reason: REASON } } = {}) {
      return post(`/ops/organizations/${organizationId}/features/${featureId}/quota-grants`, body);
    },
    revoke(grantId, { organizationId = "garden-a", body = { reason: "予定が取りやめになった" } } = {}) {
      return post(`/ops/organizations/${organizationId}/quota-grants/${grantId}/revoke`, body);
    },
    async overview() {
      const response = await ops.request(new Request(`${ORIGIN}/ops/overview`, { headers: { origin: ORIGIN } }), undefined, bindings);
      assert.equal(response.status, 200);
      const overview = await response.json();
      assert.ok(isOpsOverview(overview));
      return overview;
    },
    async accept({ userId = "user-a", organizationId = "garden-a", featureId = "mail" } = {}) {
      keySequence += 1;
      return acceptance.request(new Request(`${ORIGIN}/organizations/${organizationId}/ai-runs`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "idempotency-key": `request-key-${String(keySequence).padStart(6, "0")}`,
          "x-test-user": userId,
        },
        body: JSON.stringify({ feature_id: featureId, input: { subject: "お知らせ" } }),
      }), undefined, bindings);
    },
    async acceptedCount(options) {
      let accepted = 0;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        const response = await this.accept(options);
        if (response.status === 202) accepted += 1;
        else assert.equal(response.status, 429);
      }
      return accepted;
    },
    async advanceSessions(epochMs) {
      clock = epochMs;
      await database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2").bind(epochMs - HOUR, epochMs + 60 * DAY).run();
    },
    async operatorAudits() {
      return (await database.prepare(
        `SELECT action, target_type, target_id, feature_id, reason, quota_grant_id, quota_user_credits, quota_expires_at_ms
           FROM operator_audit_logs WHERE action LIKE 'ops.organization_quota_grant.%' ORDER BY created_at_ms, rowid`,
      ).all()).results;
    },
  };
}

async function grantId(response) {
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.quota_grants.length, 1);
  return body.quota_grants[0].id;
}

test("一時追加枠を付けると職員ごとの月の枠がその App だけ増え、ほかの園・App・期限後は元の枠に戻る", async (t) => {
  const fixture = await createFixture(t);
  const created = await fixture.grant();
  assert.equal(created.status, 201);
  assert.equal(created.headers.get("cache-control"), "no-store");
  const body = await created.json();
  assert.deepEqual(body.quota_grants.map(({ feature_id, user_credits, reason, granted_at, expires_at }) => ({ feature_id, user_credits, reason, granted_at, expires_at })), [{
    feature_id: "mail", user_credits: 2, reason: REASON,
    granted_at: new Date(NOW).toISOString(), expires_at: new Date(LAST_DAY_END).toISOString(),
  }]);

  assert.equal(await fixture.acceptedCount(), 4, "元の2回に2回を足した4回まで受け付ける");
  assert.equal(await fixture.acceptedCount({ userId: "user-a2" }), 4, "同じ園のほかの職員にも同じ量を足す");
  assert.equal(await fixture.acceptedCount({ featureId: "youroku" }), 2, "ほかの App は元の枠のまま");
  assert.equal(await fixture.acceptedCount({ userId: "user-b", organizationId: "garden-b" }), 2, "ほかの園は元の枠のまま");

  const usage = await readOrganizationUsage(fixture.database, { sessionId: "session-user-a", userId: "user-a" }, "garden-a", {}, NOW);
  assert.equal(usage.ok, true);
  const mailBalances = usage.usage.balances.filter((balance) => balance.feature_id === "mail" && balance.user_id === "user-a");
  assert.deepEqual(mailBalances.map(({ unit, limit_amount, remaining_amount }) => ({ unit, limit_amount, remaining_amount })), [
    { unit: "generation_credit", limit_amount: 4, remaining_amount: 0 },
    { unit: "provider_cost_jpy_micros", limit_amount: 400, remaining_amount: 0 },
  ], "利用状況の上限にも追加分を足し、原価の上限は同じ割合で広げる");

  const period = createJstMonthlyPeriod(2026, 12);
  const reconciliation = await readUsageReconciliation(fixture.database, { organizationId: "garden-a", userId: "user-a", featureId: "mail", period });
  assert.equal(reconciliation.ok, true);
  assert.equal(reconciliation.report.findings.some((finding) => finding.code === "BALANCE_OVER_LIMIT"), false, "追加分の範囲の利用は照合で上限超えにしない");

  fixture.clock = LAST_DAY_END;
  const afterExpiry = await fixture.overview();
  assert.deepEqual(afterExpiry.organizations.find((organization) => organization.id === "garden-a").quota_grants, [], "期限の日が終わると一覧から消える");
  assert.equal(await fixture.revoke(body.quota_grants[0].id).then((response) => response.status), 409, "期限後は取り消せない");
});

test("準備中の App にも一時追加枠を付けて取り消せ、監査に残る", async (t) => {
  const fixture = await createFixture(t);
  for (const featureId of ["otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "kotoba"]) {
    const id = await grantId(await fixture.grant({ featureId }));
    assert.equal((await fixture.revoke(id)).status, 200, featureId);
    assert.deepEqual((await fixture.operatorAudits()).slice(-2).map((row) => [row.action, row.feature_id, row.quota_grant_id]), [
      ["ops.organization_quota_grant.create", featureId, id],
      ["ops.organization_quota_grant.revoke", featureId, id],
    ]);
  }
});

test("期限の前の日に付けた枠は、期限の日が終わった瞬間から元の枠で判定する", async (t) => {
  const fixture = await createFixture(t);
  await grantId(await fixture.grant({ body: { user_credits: 5, expires_on: "2026-12-16", reason: REASON } }));
  assert.equal(await fixture.acceptedCount(), 6);
  fixture.clock = Date.UTC(2026, 11, 16, 15, 0, 0) - 1;
  assert.equal(await fixture.acceptedCount({ userId: "user-a2" }), 6, "期限の日の最後の瞬間までは追加分を含む");
  fixture.clock = Date.UTC(2026, 11, 16, 15, 0, 0);
  assert.equal(await fixture.acceptedCount({ userId: "user-a3" }), 2, "期限後は元の2回");
  assert.equal(await fixture.acceptedCount(), 0, "期限前に使った分は残り、元の枠を超えた職員は新しく使えない");
});

test("取り消すとその時点から元の枠に戻り、付けたときと取り消したときの理由が監査に残る", async (t) => {
  const fixture = await createFixture(t);
  const id = await grantId(await fixture.grant());
  assert.equal(await fixture.acceptedCount({ userId: "user-a2" }), 4);

  fixture.clock = NOW + HOUR;
  const revoked = await fixture.revoke(id);
  assert.equal(revoked.status, 200);
  assert.deepEqual(await revoked.json(), { organization_id: "garden-a", quota_grants: [] });
  assert.equal(await fixture.acceptedCount(), 2);
  assert.equal((await fixture.revoke(id)).status, 409, "取り消し済みは 409");
  assert.equal((await fixture.revoke("grant-missing")).status, 404);
  assert.equal((await fixture.revoke(id, { organizationId: "garden-b" })).status, 404, "ほかの園の ID では取り消せない");

  const grantDetails = { quota_grant_id: id, quota_user_credits: 2, quota_expires_at_ms: LAST_DAY_END };
  assert.deepEqual(await fixture.operatorAudits(), [
    { action: "ops.organization_quota_grant.create", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail", reason: REASON, ...grantDetails },
    { action: "ops.organization_quota_grant.revoke", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail", reason: "予定が取りやめになった", ...grantDetails },
  ], "どの枠を、何回・いつまで付け、取り消したかが監査だけで分かる");
  const overview = await fixture.overview();
  const audits = overview.audit_logs.filter((log) => log.action.startsWith("ops.organization_quota_grant."))
    .map(({ reason, quota_grant }) => ({ reason, quota_grant }))
    .sort((left, right) => left.reason.localeCompare(right.reason));
  const shownGrant = { id, user_credits: 2, expires_at: new Date(LAST_DAY_END).toISOString() };
  assert.deepEqual(audits, [
    { reason: "予定が取りやめになった", quota_grant: shownGrant },
    { reason: REASON, quota_grant: shownGrant },
  ].sort((left, right) => left.reason.localeCompare(right.reason)), "運営画面の監査ログに理由と枠を出す");
});

test("同時に受付が来ても、追加分を含めた上限を超えて予約しない", async (t) => {
  const fixture = await createFixture(t);
  await grantId(await fixture.grant({ body: { user_credits: 3, expires_on: LAST_DAY, reason: REASON } }));
  const responses = await Promise.all(Array.from({ length: 12 }, () => fixture.accept()));
  assert.equal(responses.filter((response) => response.status === 202).length, 5);
  assert.ok(responses.every((response) => response.status === 202 || response.status === 429));
  const balance = await fixture.database.prepare(
    "SELECT held_amount + consumed_amount AS used FROM quota_balances WHERE user_id = 'user-a' AND unit = 'generation_credit'",
  ).first();
  assert.equal(balance.used, 5, "使った量は追加分を含む上限まで");
});

test("運営者以外は付けられず、形の違う入力は 400 で何も残さない", async (t) => {
  const fixture = await createFixture(t);
  fixture.opsSession = { sessionId: "session-user-a", userId: "user-a" };
  assert.equal((await fixture.grant()).status, 404);
  fixture.opsSession = { sessionId: "session-operator-a", userId: "operator-a" };

  const invalidBodies = [
    { user_credits: 0, expires_on: LAST_DAY, reason: REASON },
    { user_credits: 1001, expires_on: LAST_DAY, reason: REASON },
    { user_credits: 1.5, expires_on: LAST_DAY, reason: REASON },
    { user_credits: 1, expires_on: "2026-12-15", reason: REASON },
    { user_credits: 1, expires_on: "2027-03-18", reason: REASON },
    { user_credits: 1, expires_on: "2026-02-30", reason: REASON },
    { user_credits: 1, expires_on: LAST_DAY, reason: " " },
    { user_credits: 1, expires_on: LAST_DAY },
    { user_credits: 1, expires_on: LAST_DAY, reason: REASON, extra: true },
  ];
  for (const body of invalidBodies) {
    const response = await fixture.grant({ body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.equal((await response.json()).code, "INVALID_QUOTA_GRANT");
  }
  assert.equal((await fixture.grant({ body: { user_credits: 1, expires_on: "2027-03-17", reason: REASON } })).status, 201, "92日後の日付までは付けられる");
  assert.equal((await fixture.grant({ featureId: "chat" })).status, 404);
  assert.equal((await fixture.grant({ organizationId: "garden-missing" })).status, 404);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM organization_quota_grants").first()).count, 1);
  assert.equal((await fixture.operatorAudits()).length, 1);

  const [{ id }] = (await fixture.overview()).organizations.find((organization) => organization.id === "garden-a").quota_grants;
  fixture.opsSession = { sessionId: "session-user-a", userId: "user-a" };
  assert.equal((await fixture.revoke(id)).status, 404, "運営者以外は取り消せない");
  fixture.opsSession = { sessionId: "session-operator-a", userId: "operator-a" };
  assert.equal((await fixture.overview()).organizations.find((organization) => organization.id === "garden-a").quota_grants.length, 1);
  assert.equal((await fixture.operatorAudits()).length, 1);
});

test("書き込みの直前に運営者でなくなっていたら、枠も監査も残さず運営者以外と同じ扱いにする", async (t) => {
  const fixture = await createFixture(t);
  const id = await grantId(await fixture.grant());
  const write = { operatorUserId: "user-a", organizationId: "garden-a", reason: REASON, nowEpochMs: NOW };
  assert.deepEqual(
    await createQuotaGrant(fixture.database, {
      ...write, grantId: "grant-by-member", featureId: "mail", userCredits: 1, expiresAtMs: LAST_DAY_END,
    }),
    { kind: "not_operator" },
  );
  assert.deepEqual(await revokeQuotaGrant(fixture.database, { ...write, grantId: id }), { kind: "not_operator" });
  const grants = await fixture.database.prepare("SELECT id, revoked_at_ms FROM organization_quota_grants").all();
  assert.deepEqual(grants.results, [{ id, revoked_at_ms: null }]);
  assert.equal((await fixture.operatorAudits()).length, 1);
});

test("停止中の園には一時追加枠を付けない", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database.prepare("UPDATE organization_states SET status = 'suspended' WHERE organization_id = 'garden-b'").run();
  const refused = await fixture.grant({ organizationId: "garden-b" });
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, "ORGANIZATION_INACTIVE");
  assert.equal((await fixture.operatorAudits()).length, 0);
});

test("月をまたぐ枠は、各月に同じ量を足す", async (t) => {
  const fixture = await createFixture(t);
  await grantId(await fixture.grant({ body: { user_credits: 2, expires_on: "2027-01-10", reason: REASON } }));
  assert.equal(await fixture.acceptedCount(), 4, "12月は元の2回に2回を足す");
  await fixture.advanceSessions(Date.UTC(2027, 0, 5, 3, 0, 0));
  assert.equal(await fixture.acceptedCount(), 4, "1月も同じ量を足す");
  await fixture.advanceSessions(Date.UTC(2027, 0, 10, 15, 0, 0));
  assert.equal(await fixture.acceptedCount({ userId: "user-a2" }), 2, "期限の日が終わると元の枠");
});

test("1つの園で有効な一時追加枠は20件までにする", async (t) => {
  const fixture = await createFixture(t);
  for (let index = 0; index < 20; index += 1) assert.equal((await fixture.grant()).status, 201);
  const refused = await fixture.grant();
  assert.equal(refused.status, 409);
  assert.equal((await refused.json()).code, "QUOTA_GRANT_LIMIT_REACHED");
  assert.equal((await fixture.overview()).organizations.find((organization) => organization.id === "garden-a").quota_grants.length, 20);
});
