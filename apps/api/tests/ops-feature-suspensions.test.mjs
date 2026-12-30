import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";
import { CORE6_FEATURE_IDS, isAiRunFeatureId, isOpsOverview } from "@minori/contracts";

import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { listUserOrganizations } from "../dist/domain/tenancy/organization-service.js";
import { createAiAcceptanceRouter } from "../dist/transport/ai-runs/acceptance-router.js";
import { createOpsRouter } from "../dist/transport/ops/router.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";

const ORIGIN = "http://minori.test";
const NOW = Date.UTC(2026, 11, 15, 3, 0, 0);
const HOUR = 3_600_000;
const MIGRATION_DIRECTORY = new URL("../../../packages/db/drizzle/", import.meta.url);
const REASON = "AI App の障害のため一時停止";
const CONFIGURED_FEATURE_IDS = ["mail", "youroku"];

async function applyMigrations(database) {
  for (const name of (await readdir(MIGRATION_DIRECTORY)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATION_DIRECTORY), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

const USERS = [
  ["operator-a", null, null],
  ["user-a", "garden-a", "owner"],
  ["user-b", "garden-b", "member"],
];

async function seed(database) {
  const statements = [
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','ひかり園','hikari',?), ('garden-b','こもれび園','komorebi',?)").bind(NOW, NOW),
    database.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?), ('garden-b','active',1,?,?)").bind(NOW, NOW, NOW, NOW),
    grantOperatorStatement(database, "operator-a", NOW),
  ];
  for (const [id, organizationId, role] of USERS) {
    statements.unshift(
      database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)").bind(id, `名前-${id}`, `${id}@example.test`, NOW, NOW),
      database.prepare("INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)").bind(`session-${id}`, NOW + HOUR, `token-${id}`, NOW - HOUR, NOW - HOUR, id),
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
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
    validateInput: () => true,
  };
}

async function createFixture(t) {
  const name = `ops-feature-suspensions-${crypto.randomUUID()}`;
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
  let bindings = { DB: database };
  let opsSession = { sessionId: "session-operator-a", userId: "operator-a" };
  const shared = {
    isTrustedOrigin: (incoming) => incoming.headers.get("origin") === ORIGIN,
    readJson: async (incoming) => incoming.json(),
    now: () => NOW,
  };
  const ops = createOpsRouter({ ...shared, getVerifiedSession: async () => opsSession });
  const acceptance = createAiAcceptanceRouter({
    ...shared,
    getVerifiedSession: async (incoming) => {
      const userId = incoming.headers.get("x-test-user");
      return { sessionId: `session-${userId}`, userId };
    },
    serverConfig: { features: Object.fromEntries(CONFIGURED_FEATURE_IDS.map((id) => [id, featureConfig()])) },
  });
  let keySequence = 0;
  return {
    database,
    set opsSession(value) { opsSession = value; },
    set bindingDatabase(value) { bindings = { DB: value }; },
    async change(change, { organizationId = "garden-a", featureId = "mail", body = { reason: REASON }, origin = ORIGIN } = {}) {
      const headers = new Headers({ "content-type": "application/json" });
      if (origin !== null) headers.set("origin", origin);
      return ops.request(new Request(`${ORIGIN}/ops/organizations/${organizationId}/features/${featureId}/${change}`, {
        method: "POST", headers, body: JSON.stringify(body),
      }), undefined, bindings);
    },
    async overview() {
      const response = await ops.request(new Request(`${ORIGIN}/ops/overview`, { headers: { origin: ORIGIN } }), undefined, bindings);
      assert.equal(response.status, 200);
      const overview = await response.json();
      assert.ok(isOpsOverview(overview));
      return overview;
    },
    async accept({ userId = "user-a", organizationId = "garden-a", featureId = "mail", key } = {}) {
      keySequence += 1;
      return acceptance.request(new Request(`${ORIGIN}/organizations/${organizationId}/ai-runs`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "idempotency-key": key ?? `request-key-${String(keySequence).padStart(6, "0")}`,
          "x-test-user": userId,
        },
        body: JSON.stringify({ feature_id: featureId, input: { subject: "お知らせ" } }),
      }), undefined, bindings);
    },
    async regenerate(runId, userId = "user-a") {
      keySequence += 1;
      return acceptance.request(new Request(`${ORIGIN}/ai-runs/${runId}/regenerations`, {
        method: "POST",
        headers: {
          origin: ORIGIN,
          "content-type": "application/json",
          "idempotency-key": `request-key-${String(keySequence).padStart(6, "0")}`,
          "x-test-user": userId,
        },
        body: JSON.stringify({}),
      }), undefined, bindings);
    },
    async operatorAudits() {
      return (await database.prepare(
        "SELECT operator_user_id, action, target_type, target_id, feature_id, reason FROM operator_audit_logs ORDER BY created_at_ms, rowid",
      ).all()).results;
    },
    async suspensionCount() {
      return (await database.prepare("SELECT COUNT(*) AS count FROM organization_feature_suspensions").first()).count;
    },
  };
}

test("運営者が園の AI App を止めるとその園の新しい受付だけが拒まれ、戻すと再び受け付ける", async (t) => {
  const fixture = await createFixture(t);
  assert.equal((await fixture.accept()).status, 202);

  const suspended = await fixture.change("suspend");
  assert.equal(suspended.status, 200);
  assert.equal(suspended.headers.get("cache-control"), "no-store");
  assert.deepEqual(await suspended.json(), {
    organization_id: "garden-a",
    feature_suspensions: [{ feature_id: "mail", reason: REASON, suspended_at: new Date(NOW).toISOString() }],
  });

  const rejected = await fixture.accept();
  assert.equal(rejected.status, 403);
  assert.deepEqual(await rejected.json(), { code: "AI_FEATURE_SUSPENDED", message: "この園では、このAI Appを一時的に止めています。" });
  assert.equal((await fixture.accept({ featureId: "youroku" })).status, 202, "同じ園の別の App は使える");
  assert.equal((await fixture.accept({ userId: "user-b", organizationId: "garden-b" })).status, 202, "別の園の同じ App は使える");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs WHERE organization_id = 'garden-a' AND feature_id = 'mail'").first()).count, 1);
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM quota_reservations").first()).count, 3, "拒んだ受付は枠を予約しない");

  const resumed = await fixture.change("resume", { body: { reason: "復旧を確認した" } });
  assert.equal(resumed.status, 200);
  assert.deepEqual(await resumed.json(), { organization_id: "garden-a", feature_suspensions: [] });
  assert.equal((await fixture.accept()).status, 202);

  assert.deepEqual(await fixture.operatorAudits(), [
    { operator_user_id: "operator-a", action: "ops.organization_feature.suspend", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail", reason: REASON },
    { operator_user_id: "operator-a", action: "ops.organization_feature.resume", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail", reason: "復旧を確認した" },
  ]);
});

function providerCost() {
  return {
    providerId: "provider-test",
    modelId: "model-test",
    currency: "JPY",
    pricingVersion: "test-v1",
    fxVersion: "test-fx",
    fxNumeratorJpyMicros: 1,
    fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 100, rateDenominatorUnits: 1 }],
    nativeCostMicros: 100,
    jpyCostMicros: 100,
  };
}

test("登録したどの App も止めて戻せて監査に残り、実行できる設定のない App の受付は枠を使わず拒む", async (t) => {
  const fixture = await createFixture(t);
  const apps = [...CORE6_FEATURE_IDS];
  for (const featureId of apps) assert.equal((await fixture.change("suspend", { featureId })).status, 200, featureId);
  assert.equal(await fixture.suspensionCount(), apps.length);
  const garden = (await fixture.overview()).organizations.find((organization) => organization.id === "garden-a");
  assert.deepEqual(garden.feature_suspensions.map((entry) => entry.feature_id).sort(), [...apps].sort());
  for (const featureId of apps) assert.equal((await fixture.change("resume", { featureId })).status, 200, featureId);
  assert.equal(await fixture.suspensionCount(), 0);
  assert.deepEqual((await fixture.operatorAudits()).filter((row) => row.feature_id !== null).map((row) => [row.action, row.feature_id]), ["suspend", "resume"].flatMap((change) => apps.map((id) => [`ops.organization_feature.${change}`, id])));
  for (const featureId of apps.filter((id) => isAiRunFeatureId(id) && !CONFIGURED_FEATURE_IDS.includes(id))) {
    const response = await fixture.accept({ featureId });
    assert.equal(response.status, 503, featureId);
    assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  }
  for (const table of ["ai_runs", "quota_reservations"]) {
    assert.equal((await fixture.database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count, 0, table);
  }
});

test("止める前に受け付けた Run は、止めた後も同じキーの再送・配信・完了と精算まで進み、その再生成は 403 で枠を予約しない", async (t) => {
  const fixture = await createFixture(t);
  const accepted = await fixture.accept({ key: "request-key-before-stop" });
  assert.equal(accepted.status, 202);
  const { run_id: runId } = await accepted.json();
  assert.equal((await fixture.change("suspend")).status, 200);

  const replay = await fixture.accept({ key: "request-key-before-stop" });
  assert.equal(replay.status, 202);
  assert.equal((await replay.json()).run_id, runId);

  const repository = createDurableAiRepository(fixture.database, { now: () => new Date(NOW).toISOString() });
  const dispatchKey = `${runId}:attempt:1`;
  const claim = await repository.claimDispatch({ dispatchKey, now: new Date(NOW).toISOString(), leaseDurationMs: 60_000 });
  assert.notEqual(claim, null, "止めた後も受付済みの Run は配信できる");
  const attempt = await fixture.database.prepare("SELECT id FROM ai_attempts WHERE run_id = ?").bind(runId).first();
  const finishedAt = new Date(NOW + 1_000).toISOString();
  assert.equal(await repository.finalizeDispatch({
    dispatchKey,
    claimToken: claim.claimToken,
    now: finishedAt,
    outcome: { kind: "completed", code: null },
    providerRequestId: "provider-request-1",
    result: { reference: `result-${runId}`, content: "生成結果", retentionExpiresAt: new Date(NOW + 30 * 24 * HOUR).toISOString() },
    usageEvent: {
      type: "settle",
      organizationId: "garden-a",
      userId: "user-a",
      featureId: "mail",
      runId,
      attemptId: attempt.id,
      providerRequestId: "provider-request-1",
      sourceEventKey: `reservation:${runId}:settle:${attempt.id}`,
      occurredAt: finishedAt,
      consumedUserCredits: 1,
      providerUsage: { status: "known", cost: providerCost() },
    },
  }), true);
  const finished = await repository.getRun(runId);
  assert.deepEqual([finished.status, finished.settlementStatus], ["succeeded", "settled"]);

  const reservations = async () => (await fixture.database.prepare("SELECT COUNT(*) AS count FROM quota_reservations").first()).count;
  const before = await reservations();
  const regeneration = await fixture.regenerate(runId);
  assert.equal(regeneration.status, 403);
  assert.deepEqual(await regeneration.json(), { code: "AI_FEATURE_SUSPENDED", message: "この園では、このAI Appを一時的に止めています。" });
  assert.equal(await reservations(), before, "拒んだ再生成は枠を予約しない");
  assert.equal((await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first()).count, 1);
});

test("職員の園一覧と運営の概要に、止めている App と理由が出る", async (t) => {
  const fixture = await createFixture(t);
  assert.equal((await fixture.change("suspend", { featureId: "youroku" })).status, 200);
  assert.equal((await fixture.change("suspend")).status, 200);

  const listed = await listUserOrganizations(fixture.database, { sessionId: "session-user-a", userId: "user-a" }, { keyProviders: {}, costStoppedReservations: {} }, NOW);
  assert.equal(listed.ok, true);
  assert.deepEqual(listed.organizations.map((organization) => [organization.id, organization.suspendedFeatureIds]), [["garden-a", ["mail", "youroku"]]]);
  const other = await listUserOrganizations(fixture.database, { sessionId: "session-user-b", userId: "user-b" }, { keyProviders: {}, costStoppedReservations: {} }, NOW);
  assert.deepEqual(other.organizations.map((organization) => organization.suspendedFeatureIds), [[]]);

  const overview = await fixture.overview();
  const byId = new Map(overview.organizations.map((organization) => [organization.id, organization.feature_suspensions]));
  assert.deepEqual(byId.get("garden-a").map((suspension) => [suspension.feature_id, suspension.reason]), [["mail", REASON], ["youroku", REASON]]);
  assert.deepEqual(byId.get("garden-b"), []);
});

test("理由が空・長すぎる・形が違う変更は 400 で、状態も監査も変えない", async (t) => {
  const fixture = await createFixture(t);
  for (const body of [{}, { reason: "" }, { reason: "   " }, { reason: "あ".repeat(501) }, { reason: "止める​" }, { reason: REASON, extra: true }, { reason: 1 }]) {
    const response = await fixture.change("suspend", { body });
    assert.equal(response.status, 400, JSON.stringify(body));
    assert.deepEqual(await response.json(), { code: "INVALID_OPS_CHANGE_REASON", message: "理由を入力してください（500文字以内）。" });
  }
  assert.equal((await fixture.change("suspend", { body: { reason: "あ".repeat(500) } })).status, 200, "500文字ちょうどは受け付ける");
  assert.equal(await fixture.suspensionCount(), 1);
  assert.equal((await fixture.operatorAudits()).length, 1);
});

test("同じ状態への変更は 409、知らない園・App は 404 で、どれも監査に残さない", async (t) => {
  const fixture = await createFixture(t);
  const resumeFirst = await fixture.change("resume");
  assert.equal(resumeFirst.status, 409);
  assert.deepEqual(await resumeFirst.json(), { code: "FEATURE_SUSPENSION_UNCHANGED", message: "この AI App はすでに使える状態です。" });
  assert.equal((await fixture.change("suspend")).status, 200);
  const twice = await fixture.change("suspend");
  assert.equal(twice.status, 409);
  assert.deepEqual(await twice.json(), { code: "FEATURE_SUSPENSION_UNCHANGED", message: "この AI App はすでに止まっています。" });

  const unknownFeature = await fixture.change("suspend", { featureId: "chat" });
  assert.equal(unknownFeature.status, 404);
  assert.deepEqual(await unknownFeature.json(), { code: "FEATURE_NOT_FOUND", message: "AI App が見つかりません。" });
  const unknownOrganization = await fixture.change("suspend", { organizationId: "garden-missing" });
  assert.equal(unknownOrganization.status, 404);
  assert.deepEqual(await unknownOrganization.json(), { code: "ORGANIZATION_NOT_FOUND", message: "園が見つかりません。" });

  assert.equal(await fixture.suspensionCount(), 1);
  assert.deepEqual((await fixture.operatorAudits()).map((row) => row.action), ["ops.organization_feature.suspend"]);
});

test("運営者以外・送信元のない要求は 404 で、運営画面があることを見せず状態も変えない", async (t) => {
  const fixture = await createFixture(t);
  for (const session of [{ sessionId: "session-user-a", userId: "user-a" }, null]) {
    fixture.opsSession = session;
    const response = await fixture.change("suspend");
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { code: "NOT_FOUND", message: "ページが見つかりません。" });
  }
  fixture.opsSession = { sessionId: "session-operator-a", userId: "operator-a" };
  for (const origin of [null, "http://evil.test"]) {
    assert.equal((await fixture.change("suspend", { origin })).status, 404);
  }
  assert.equal(await fixture.suspensionCount(), 0);
  assert.deepEqual(await fixture.operatorAudits(), []);
  assert.equal((await fixture.accept()).status, 202);
});

test("運営者から外れた後の変更は、確認の直後に外れても書き込まず、運営者以外と同じ 404 にする", async (t) => {
  const fixture = await createFixture(t);
  const database = fixture.database;
  fixture.bindingDatabase = {
    prepare: (query) => database.prepare(query),
    batch: async (statements) => {
      await database.prepare("DELETE FROM platform_operators WHERE user_id = 'operator-a'").run();
      return database.batch(statements);
    },
  };
  const response = await fixture.change("suspend");
  assert.equal(response.status, 404);
  assert.equal(await fixture.suspensionCount(), 0);
  assert.deepEqual(await fixture.operatorAudits(), []);
});
