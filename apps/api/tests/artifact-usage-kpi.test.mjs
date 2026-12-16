import assert from "node:assert/strict";
import test from "node:test";

import { artifactGeneratedStatement, artifactReuseStatement } from "../dist/domain/kpi/artifact-usage.js";
import { TEST_ORGANIZATION_AUDIT_ACTION, setTestOrganization } from "../dist/domain/kpi/test-organizations.js";
import { jstWeekContaining, jstWeekStartingOn, previousJstWeek, readWeeklyKpi } from "../dist/domain/kpi/weekly-kpi.js";
import { createTextDocumentsRouter } from "../dist/transport/content/router.js";
import { readBoundedBody } from "../dist/transport/request-body.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const ORIGIN = "http://minori.test";
const DAY_MS = 86_400_000;
const MONDAY_JST = Date.parse("2026-12-13T15:00:00.000Z");
const NOW = MONDAY_JST + 2 * DAY_MS + 3 * 3_600_000;
const BODY_MARKER = "KPI本文目印-園児の名前";
const resultText = (marker) => JSON.stringify({ subject: `件名 ${marker}`, body: `${BODY_MARKER} ${marker}` });

async function seedGarden(database, organizationId, users) {
  await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, NOW).run();
  await database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, NOW, NOW).run();
  for (const userId of users) {
    await database.prepare("INSERT OR IGNORE INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").bind(userId, userId, `${userId}@example.test`, NOW, NOW).run();
    await database.prepare("INSERT OR IGNORE INTO user_account_states (user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(userId, NOW, NOW).run();
    await database.prepare("INSERT OR IGNORE INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)").bind(`session-${userId}`, NOW + 3_600_000, `token-${userId}`, NOW, NOW, userId).run();
    const memberId = `member-${organizationId}-${userId}`;
    await database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'member', ?)").bind(memberId, organizationId, userId, NOW).run();
    await database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, userId, NOW, NOW).run();
  }
}

async function seedSucceededRun(database, { runId, organizationId, userId, featureId = "mail", generatedAtMs }) {
  const at = new Date(generatedAtMs).toISOString();
  await database.prepare(`INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'generate', ?, 'fingerprint', 'succeeded', 'settled', ?, ?, ?)`)
    .bind(runId, organizationId, userId, featureId, `key-${runId}`, `result-${runId}`, at, at).run();
  await database.prepare("INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(runId, organizationId, userId, `result-${runId}`, resultText(runId), new Date(NOW + 365 * DAY_MS).toISOString(), at).run();
  await artifactGeneratedStatement(database, runId, generatedAtMs).run();
  return `result-${runId}`;
}

async function fixture(t) {
  const { database } = await createMigratedLocalStorage(t, "artifact-usage-kpi");
  await seedGarden(database, "garden-a", ["author", "colleague"]);
  await seedGarden(database, "garden-b", ["author"]);
  let actor = "author";
  let now = NOW;
  const router = createTextDocumentsRouter({
    getVerifiedSession: async () => ({ sessionId: `session-${actor}`, userId: actor }),
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    readBody: (request) => readBoundedBody(request, 65_536),
    now: () => now,
  });
  async function call(path, { method = "POST", body, key, organizationId = "garden-a" } = {}) {
    const headers = { origin: ORIGIN, "content-type": "application/json", "x-minori-organization-id": organizationId };
    if (key) headers["idempotency-key"] = key;
    const response = await router.request(new Request(`${ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, { DB: database });
    const text = await response.text();
    return { status: response.status, body: text === "" ? null : JSON.parse(text) };
  }
  const events = async () => (await database.prepare("SELECT organization_id, artifact_id, event, feature_id, occurred_at_ms FROM artifact_usage_events ORDER BY artifact_id, event").all()).results;
  return { database, call, events, setActor: (id) => { actor = id; }, setNow: (value) => { now = value; } };
}

test("JST の週は月曜 0 時（UTC の日曜 15 時）で切り替わり、月曜以外の日付は週の始まりにしない", () => {
  assert.equal(jstWeekContaining(MONDAY_JST - 1).startDate, "2026-12-07");
  assert.equal(jstWeekContaining(MONDAY_JST).startDate, "2026-12-14");
  assert.equal(jstWeekContaining(MONDAY_JST + 7 * DAY_MS - 1).startDate, "2026-12-14");
  assert.equal(jstWeekContaining(MONDAY_JST + 7 * DAY_MS).startDate, "2026-12-21");
  assert.deepEqual(jstWeekStartingOn("2026-12-14"), { startDate: "2026-12-14", startsAtMs: MONDAY_JST, endsAtMs: MONDAY_JST + 7 * DAY_MS });
  assert.equal(previousJstWeek(jstWeekStartingOn("2026-12-14")).startDate, "2026-12-07");
  assert.equal(jstWeekStartingOn("2027-01-04").startsAtMs, Date.parse("2027-01-03T15:00:00.000Z"), "年をまたぐ週も月曜始まり");
  for (const invalid of ["2026-12-15", "2026-12-13", "2026-02-30", "2026-1-5", "", "2026-12-14T00:00"]) {
    assert.equal(jstWeekStartingOn(invalid), null, invalid);
  }
});

test("コピー・明示保存・共有を本文なしで記録し、自動保存は数えず、同じ成果物の操作は種類ごとに最初の1件だけ残す", async (t) => {
  const f = await fixture(t);
  const artifact = await seedSucceededRun(f.database, { runId: "run-a", organizationId: "garden-a", userId: "author", generatedAtMs: NOW - 3_600_000 });
  await seedSucceededRun(f.database, { runId: "run-other", organizationId: "garden-a", userId: "colleague", generatedAtMs: NOW - 3_600_000 });

  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifact, text: BODY_MARKER } })).status, 400, "本文を付けた記録は受け付けない");
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifact, filename: "名簿.png" } })).status, 400, "ファイル名を付けた記録は受け付けない");
  for (const event of ["save", "share", "generated", "download"]) {
    assert.equal((await f.call("/usage-events", { body: { event, artifact_id: artifact } })).status, 400, event);
  }
  assert.equal((await f.call("/usage-events", { body: { event: "copy" } })).status, 400);
  assert.equal((await f.call("/usage-events?event=copy", { body: { event: "copy", artifact_id: artifact } })).status, 400);
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: "result-run-other" } })).status, 404, "他人の成果物は記録しない");
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: "result-missing" } })).status, 404);
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifact }, organizationId: "garden-b" })).status, 404, "選択中の園と違う成果物は記録しない");

  assert.deepEqual(await f.call("/usage-events", { body: { event: "copy", artifact_id: artifact } }), { status: 204, body: null });
  f.setNow(NOW + 60_000);
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifact } })).status, 204);

  const draft = await f.call(`/artifacts/${artifact}/drafts`, { key: "kpi-create-draft-0001" });
  assert.equal(draft.status, 201);
  const autoSaved = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-auto-save-00001", body: { expected_revision: 1, text: resultText("auto") } });
  assert.equal(autoSaved.status, 200);
  assert.deepEqual((await f.events()).filter((row) => row.artifact_id === artifact).map((row) => row.event), ["copy", "generated"], "自動保存（create_version なし）は保存に数えない");
  const explicit = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-explicit-save-01", body: { expected_revision: 2, text: resultText("explicit"), create_version: true } });
  assert.equal(explicit.status, 200);
  f.setNow(NOW + 120_000);
  const again = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-explicit-save-02", body: { expected_revision: 3, text: resultText("again"), create_version: true } });
  assert.equal(again.status, 200);
  const shared = await f.call(`/artifacts/${artifact}/shares`, { key: "kpi-share-key-00001", body: { visibility: "organization", draft_revision: 4 } });
  assert.equal(shared.status, 201);

  const rows = await f.events();
  assert.deepEqual(rows, [
    { organization_id: "garden-a", artifact_id: artifact, event: "copy", feature_id: "mail", occurred_at_ms: NOW },
    { organization_id: "garden-a", artifact_id: artifact, event: "generated", feature_id: "mail", occurred_at_ms: NOW - 3_600_000 },
    { organization_id: "garden-a", artifact_id: artifact, event: "save", feature_id: "mail", occurred_at_ms: NOW + 60_000 },
    { organization_id: "garden-a", artifact_id: artifact, event: "share", feature_id: "mail", occurred_at_ms: NOW + 120_000 },
    { organization_id: "garden-a", artifact_id: "result-run-other", event: "generated", feature_id: "mail", occurred_at_ms: NOW - 3_600_000 },
  ]);
  const serialized = JSON.stringify(rows);
  for (const secret of [BODY_MARKER, "件名", "名簿.png", "token-author", "session-author", "author"]) {
    assert.equal(serialized.includes(secret), false, `${secret} が記録に出る`);
  }
  const columns = (await f.database.prepare("SELECT name FROM pragma_table_info('artifact_usage_events') ORDER BY cid").all()).results.map((row) => row.name);
  assert.deepEqual(columns, ["organization_id", "artifact_id", "event", "feature_id", "occurred_at_ms"], "利用者・本文・ファイル名の列を持たない");

  const kpi = await readWeeklyKpi(f.database, jstWeekContaining(NOW), NOW);
  assert.equal(kpi.artifacts_generated, 2);
  assert.equal(kpi.artifacts_reused, 1, "コピー2回・保存2回・共有1回の成果物も1件に数える");
  assert.equal(kpi.reuse_rate, 0.5);
});

test("週次利用園数は JST の週内に成功した園を重複なく数え、再利用率は生成から7日以内の操作だけを数える", async (t) => {
  const f = await fixture(t);
  await seedGarden(f.database, "garden-c", ["author"]);
  const lastSunday = MONDAY_JST - 1;
  await seedSucceededRun(f.database, { runId: "run-sunday", organizationId: "garden-c", userId: "author", generatedAtMs: lastSunday });
  const monday = await seedSucceededRun(f.database, { runId: "run-monday", organizationId: "garden-a", userId: "author", generatedAtMs: MONDAY_JST });
  const sameGarden = await seedSucceededRun(f.database, { runId: "run-monday-2", organizationId: "garden-a", userId: "colleague", featureId: "seisaku", generatedAtMs: MONDAY_JST + DAY_MS });
  const late = await seedSucceededRun(f.database, { runId: "run-late", organizationId: "garden-b", userId: "author", generatedAtMs: MONDAY_JST + 7 * DAY_MS - 1 });
  const reuse = (organizationId, artifactId, event, at, featureId = "mail") =>
    artifactReuseStatement(f.database, { organizationId, artifactId, featureId, event, nowEpochMs: at }).run();
  await reuse("garden-a", monday, "copy", MONDAY_JST + 7 * DAY_MS);
  await reuse("garden-a", sameGarden, "share", MONDAY_JST + DAY_MS + 7 * DAY_MS + 1, "seisaku");
  await reuse("garden-b", late, "save", MONDAY_JST + 14 * DAY_MS - 1);

  const previous = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-12-07"), NOW);
  assert.equal(previous.active_organizations, 1, "日曜 23:59:59.999 JST の成功は前の週");
  assert.equal(previous.artifacts_generated, 1);
  assert.equal(previous.reuse_window_closed, false, "週末から7日たつまでは再利用率が確定しない");

  const current = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-12-14"), MONDAY_JST + 14 * DAY_MS + 1);
  assert.deepEqual(current, {
    week_start: "2026-12-14",
    week_end: "2026-12-20",
    active_organizations: 2,
    artifacts_generated: 3,
    artifacts_reused: 2,
    reuse_rate: 2 / 3,
    reuse_window_closed: true,
    by_feature: [
      { feature_id: "mail", generated: 2, reused: 2 },
      { feature_id: "seisaku", generated: 1, reused: 0 },
    ],
  }, "月曜 0:00 JST から日曜 23:59:59.999 JST までを1週とし、生成からちょうど7日の操作は数え、7日と1ミリ秒後は数えない");

  const empty = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-11-30"), NOW);
  assert.equal(empty.active_organizations, 0);
  assert.equal(empty.reuse_rate, null, "成果物が0件の週は割合を出さない");
});

test("テスト用の園は監査つきの印で分母からも分子からも外れ、印を外すと戻る", async (t) => {
  const f = await fixture(t);
  await seedGarden(f.database, "garden-test", ["author"]);
  const real = await seedSucceededRun(f.database, { runId: "run-real", organizationId: "garden-a", userId: "author", generatedAtMs: MONDAY_JST + DAY_MS });
  const synthetic = await seedSucceededRun(f.database, { runId: "run-synthetic", organizationId: "garden-test", userId: "author", generatedAtMs: MONDAY_JST + DAY_MS });
  await seedSucceededRun(f.database, { runId: "run-synthetic-2", organizationId: "garden-test", userId: "author", generatedAtMs: MONDAY_JST + 2 * DAY_MS });
  for (const [organizationId, artifactId] of [["garden-a", real], ["garden-test", synthetic]]) {
    await artifactReuseStatement(f.database, { organizationId, artifactId, featureId: "mail", event: "copy", nowEpochMs: MONDAY_JST + 2 * DAY_MS }).run();
  }
  const week = jstWeekStartingOn("2026-12-14");
  const before = await readWeeklyKpi(f.database, week, NOW);
  assert.deepEqual([before.active_organizations, before.artifacts_generated, before.artifacts_reused], [2, 3, 2]);

  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: true, nowEpochMs: NOW }),
    { ok: true, organizationId: "garden-test", isTest: true, changed: true });
  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: true, nowEpochMs: NOW + 1 }),
    { ok: true, organizationId: "garden-test", isTest: true, changed: false }, "同じ値への再実行は書き込まない");
  const excluded = await readWeeklyKpi(f.database, week, NOW);
  assert.deepEqual([excluded.active_organizations, excluded.artifacts_generated, excluded.artifacts_reused, excluded.reuse_rate], [1, 1, 1, 1]);

  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: false, nowEpochMs: NOW + 2 }),
    { ok: true, organizationId: "garden-test", isTest: false, changed: true });
  const restored = await readWeeklyKpi(f.database, week, NOW);
  assert.deepEqual([restored.active_organizations, restored.artifacts_generated, restored.artifacts_reused], [2, 3, 2]);

  const audits = (await f.database.prepare("SELECT organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms FROM audit_logs ORDER BY created_at_ms").all()).results;
  assert.deepEqual(audits, [
    { organization_id: "garden-test", actor_user_id: null, action: TEST_ORGANIZATION_AUDIT_ACTION, target_type: "organization", target_id: "garden-test", result: "test", created_at_ms: NOW },
    { organization_id: "garden-test", actor_user_id: null, action: TEST_ORGANIZATION_AUDIT_ACTION, target_type: "organization", target_id: "garden-test", result: "production", created_at_ms: NOW + 2 },
  ]);
  const state = await f.database.prepare("SELECT is_test, version FROM organization_states WHERE organization_id = 'garden-test'").first();
  assert.deepEqual(state, { is_test: 0, version: 3 });

  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-missing", isTest: true, nowEpochMs: NOW }), { ok: false, reason: "organization_not_found" });
  for (const organizationId of ["", " garden-a", "g".repeat(129)]) {
    assert.deepEqual(await setTestOrganization(f.database, { organizationId, isTest: true, nowEpochMs: NOW }), { ok: false, reason: "invalid_input" }, organizationId);
  }
  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-a", isTest: true, nowEpochMs: -1 }), { ok: false, reason: "invalid_input" });
});

test("印を読んだ後に園の状態が変わったら書き込まず監査も残さない", async (t) => {
  const f = await fixture(t);
  const racing = {
    prepare: (sql) => f.database.prepare(sql),
    async batch(statements) {
      await f.database.prepare("UPDATE organization_states SET version = version + 1 WHERE organization_id = 'garden-a'").run();
      return f.database.batch(statements);
    },
  };
  assert.deepEqual(await setTestOrganization(racing, { organizationId: "garden-a", isTest: true, nowEpochMs: NOW }), { ok: false, reason: "concurrent_change" });
  assert.deepEqual(await f.database.prepare("SELECT is_test FROM organization_states WHERE organization_id = 'garden-a'").first(), { is_test: 0 });
  assert.equal((await f.database.prepare("SELECT COUNT(*) AS count FROM audit_logs").first()).count, 0);
});
