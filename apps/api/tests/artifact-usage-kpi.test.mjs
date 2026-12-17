import assert from "node:assert/strict";
import test from "node:test";

import { artifactGeneratedStatement, artifactReuseStatement } from "../dist/domain/kpi/artifact-usage.js";
import { TEST_ORGANIZATION_AUDIT_ACTIONS, setTestOrganization } from "../dist/domain/ops/test-organizations.js";
import { ARTIFACT_REUSE_WINDOW_MS, jstWeekContaining, jstWeekStartingOn, previousJstWeek, readWeeklyKpi } from "../dist/domain/kpi/weekly-kpi.js";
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

const IMAGE_FEATURES = new Set(["nurie", "illust"]);

async function seedSucceededRun(database, { runId, organizationId, userId, featureId = "mail", generatedAtMs }) {
  const at = new Date(generatedAtMs).toISOString();
  const artifactId = `result-${runId}`;
  await database.prepare(`INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'generate', ?, 'fingerprint', 'succeeded', 'settled', ?, ?, ?)`)
    .bind(runId, organizationId, userId, featureId, `key-${runId}`, artifactId, at, at).run();
  if (!IMAGE_FEATURES.has(featureId)) {
    await database.prepare("INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .bind(runId, organizationId, userId, artifactId, resultText(runId), new Date(NOW + 365 * DAY_MS).toISOString(), at).run();
  }
  await artifactGeneratedStatement(database, runId, at).run();
  return { artifactId, organizationId, userId };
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

const reuse = (database, artifact, event, at) => artifactReuseStatement(database, artifact, event, at, new Date(at).toISOString()).run();
const eventsOf = async (f, artifactId) => (await f.events()).filter((row) => row.artifact_id === artifactId);

test("JST の週は月曜 0 時（UTC の日曜 15 時）で切り替わり、月曜以外の日付は週の始まりにしない", () => {
  assert.equal(jstWeekContaining(MONDAY_JST - 1).startDate, "2026-12-07");
  assert.equal(jstWeekContaining(MONDAY_JST).startDate, "2026-12-14");
  assert.equal(jstWeekContaining(MONDAY_JST + 7 * DAY_MS - 1).startDate, "2026-12-14");
  assert.equal(jstWeekContaining(MONDAY_JST + 7 * DAY_MS).startDate, "2026-12-21");
  assert.deepEqual(jstWeekStartingOn("2026-12-14"), { startDate: "2026-12-14", endDate: "2026-12-20", startsAtMs: MONDAY_JST, endsAtMs: MONDAY_JST + 7 * DAY_MS });
  assert.equal(previousJstWeek(jstWeekStartingOn("2026-12-14")).startDate, "2026-12-07");
  assert.deepEqual(jstWeekStartingOn("2026-12-28"), { startDate: "2026-12-28", endDate: "2027-01-03", startsAtMs: Date.parse("2026-12-27T15:00:00.000Z"), endsAtMs: Date.parse("2027-01-03T15:00:00.000Z") }, "年をまたぐ週も月曜始まり");
  for (const invalid of ["2026-12-15", "2026-12-13", "2026-02-30", "2026-1-5", "", "2026-12-14T00:00"]) {
    assert.equal(jstWeekStartingOn(invalid), null, invalid);
  }
});

test("コピーの記録は本文・ファイル名・他人や他園・画像の成果物を受け付けない", async (t) => {
  const f = await fixture(t);
  const { artifactId } = await seedSucceededRun(f.database, { runId: "run-a", organizationId: "garden-a", userId: "author", generatedAtMs: NOW - 3_600_000 });
  await seedSucceededRun(f.database, { runId: "run-other", organizationId: "garden-a", userId: "colleague", generatedAtMs: NOW - 3_600_000 });
  const image = await seedSucceededRun(f.database, { runId: "run-image", organizationId: "garden-a", userId: "author", featureId: "nurie", generatedAtMs: NOW - 3_600_000 });

  const rejected = [
    [{ event: "copy", artifact_id: artifactId, text: BODY_MARKER }, 400, "本文を付けた記録"],
    [{ event: "copy", artifact_id: artifactId, filename: "名簿.png" }, 400, "ファイル名を付けた記録"],
    [{ event: "save", artifact_id: artifactId }, 400, "保存はコピーの記録から送れない"],
    [{ event: "share", artifact_id: artifactId }, 400, "共有はコピーの記録から送れない"],
    [{ event: "generated", artifact_id: artifactId }, 400, "生成は送れない"],
    [{ event: "copy" }, 400, "成果物 ID なし"],
    [{ event: "copy", artifact_id: "" }, 400, "空の成果物 ID"],
    [{ event: "copy", artifact_id: "result-run-other" }, 404, "他人の成果物"],
    [{ event: "copy", artifact_id: "result-missing" }, 404, "ない成果物"],
    [{ event: "copy", artifact_id: image.artifactId }, 404, "画像は文章のコピーに数えない"],
  ];
  for (const [body, status, label] of rejected) {
    assert.equal((await f.call("/usage-events", { body })).status, status, label);
  }
  assert.equal((await f.call("/usage-events?event=copy", { body: { event: "copy", artifact_id: artifactId } })).status, 400, "クエリ文字列");
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifactId }, organizationId: "garden-b" })).status, 404, "選択中の園と違う成果物");

  const reuses = (await f.events()).filter((row) => row.event !== "generated");
  assert.deepEqual(reuses, []);
});

test("コピー・明示保存・共有を記録し、自動保存は数えず、同じ成果物の操作は種類ごとに最初の1件だけ残す", async (t) => {
  const f = await fixture(t);
  const { artifactId } = await seedSucceededRun(f.database, { runId: "run-a", organizationId: "garden-a", userId: "author", generatedAtMs: NOW - 3_600_000 });

  assert.deepEqual(await f.call("/usage-events", { body: { event: "copy", artifact_id: artifactId } }), { status: 204, body: null });
  f.setNow(NOW + 60_000);
  assert.equal((await f.call("/usage-events", { body: { event: "copy", artifact_id: artifactId } })).status, 204);

  const draft = await f.call(`/artifacts/${artifactId}/drafts`, { key: "kpi-create-draft-0001" });
  assert.equal(draft.status, 201);
  const autoSaved = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-auto-save-00001", body: { expected_revision: 1, text: resultText("auto") } });
  assert.equal(autoSaved.status, 200);
  assert.deepEqual((await eventsOf(f, artifactId)).map((row) => row.event), ["copy", "generated"], "自動保存（create_version なし）は保存に数えない");
  const explicit = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-explicit-save-01", body: { expected_revision: 2, text: resultText("explicit"), create_version: true } });
  assert.equal(explicit.status, 200);
  f.setNow(NOW + 120_000);
  const again = await f.call(`/drafts/${draft.body.id}`, { method: "PUT", key: "kpi-explicit-save-02", body: { expected_revision: 3, text: resultText("again"), create_version: true } });
  assert.equal(again.status, 200);
  const shared = await f.call(`/artifacts/${artifactId}/shares`, { key: "kpi-share-key-00001", body: { visibility: "organization", draft_revision: 4 } });
  assert.equal(shared.status, 201);

  assert.deepEqual(await eventsOf(f, artifactId), [
    { organization_id: "garden-a", artifact_id: artifactId, event: "copy", feature_id: "mail", occurred_at_ms: NOW },
    { organization_id: "garden-a", artifact_id: artifactId, event: "generated", feature_id: "mail", occurred_at_ms: NOW - 3_600_000 },
    { organization_id: "garden-a", artifact_id: artifactId, event: "save", feature_id: "mail", occurred_at_ms: NOW + 60_000 },
    { organization_id: "garden-a", artifact_id: artifactId, event: "share", feature_id: "mail", occurred_at_ms: NOW + 120_000 },
  ]);

  const kpi = await readWeeklyKpi(f.database, jstWeekContaining(NOW), NOW);
  assert.deepEqual([kpi.artifactsGenerated, kpi.artifactsReused, kpi.reuseRate], [1, 1, 1], "コピー2回・保存2回・共有1回の成果物も1件に数える");
});

test("利用イベントの表は利用者・本文・ファイル名・Token を持たない", async (t) => {
  const f = await fixture(t);
  const { artifactId } = await seedSucceededRun(f.database, { runId: "run-a", organizationId: "garden-a", userId: "author", generatedAtMs: NOW - 3_600_000 });
  await f.call("/usage-events", { body: { event: "copy", artifact_id: artifactId } });
  await f.call("/usage-events", { body: { event: "copy", artifact_id: artifactId, text: BODY_MARKER, filename: "名簿.png" } });

  const serialized = JSON.stringify(await f.events());
  for (const secret of [BODY_MARKER, "件名", "名簿.png", "token-author", "session-author", "author"]) {
    assert.equal(serialized.includes(secret), false, `${secret} が記録に出る`);
  }
  const columns = (await f.database.prepare("SELECT name FROM pragma_table_info('artifact_usage_events') ORDER BY cid").all()).results.map((row) => row.name);
  assert.deepEqual(columns, ["organization_id", "artifact_id", "event", "feature_id", "occurred_at_ms"]);
});

test("週次利用園数は JST の週内に成功した園を重複なく数え、再利用率は文章の成果物の生成から7日以内の操作だけを数える", async (t) => {
  const f = await fixture(t);
  await seedGarden(f.database, "garden-c", ["author"]);
  await seedGarden(f.database, "garden-image", ["author"]);
  await seedSucceededRun(f.database, { runId: "run-sunday", organizationId: "garden-c", userId: "author", generatedAtMs: MONDAY_JST - 1 });
  const monday = await seedSucceededRun(f.database, { runId: "run-monday", organizationId: "garden-a", userId: "author", generatedAtMs: MONDAY_JST });
  const sameGarden = await seedSucceededRun(f.database, { runId: "run-monday-2", organizationId: "garden-a", userId: "colleague", featureId: "seisaku", generatedAtMs: MONDAY_JST + DAY_MS });
  const late = await seedSucceededRun(f.database, { runId: "run-late", organizationId: "garden-b", userId: "author", generatedAtMs: MONDAY_JST + 7 * DAY_MS - 1 });
  await seedSucceededRun(f.database, { runId: "run-image", organizationId: "garden-image", userId: "author", featureId: "nurie", generatedAtMs: MONDAY_JST + DAY_MS });
  await reuse(f.database, monday, "copy", MONDAY_JST + ARTIFACT_REUSE_WINDOW_MS);
  await reuse(f.database, sameGarden, "share", MONDAY_JST + DAY_MS + ARTIFACT_REUSE_WINDOW_MS + 1);
  await reuse(f.database, late, "save", MONDAY_JST + 14 * DAY_MS - 1);

  const previous = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-12-07"), NOW);
  assert.deepEqual([previous.activeOrganizations, previous.artifactsGenerated], [1, 1], "日曜 23:59:59.999 JST の成功は前の週");

  const current = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-12-14"), MONDAY_JST + 14 * DAY_MS);
  assert.deepEqual(current, {
    week: jstWeekStartingOn("2026-12-14"),
    activeOrganizations: 3,
    artifactsGenerated: 3,
    artifactsReused: 2,
    reuseRate: 2 / 3,
    reuseWindowClosed: true,
    byFeature: [
      { featureId: "mail", generated: 2, reused: 2 },
      { featureId: "seisaku", generated: 1, reused: 0 },
    ],
    measuredSinceMs: MONDAY_JST - 1,
    completeWeek: true,
  }, "画像は利用園数に入るが再利用率には入らず、生成からちょうど7日の操作は数え、7日と1ミリ秒後は数えない");

  const empty = await readWeeklyKpi(f.database, jstWeekStartingOn("2026-11-30"), NOW);
  assert.deepEqual([empty.activeOrganizations, empty.reuseRate, empty.byFeature], [0, null, []], "成果物が0件の週は割合を出さない");
  assert.equal(empty.completeWeek, false, "記録を始める前の週は完全な週にしない");
});

test("再利用率は週末から7日たった時点で確定する", async (t) => {
  const f = await fixture(t);
  const week = jstWeekStartingOn("2026-12-14");
  const closesAt = week.endsAtMs + ARTIFACT_REUSE_WINDOW_MS;
  assert.equal((await readWeeklyKpi(f.database, week, closesAt - 1)).reuseWindowClosed, false);
  assert.equal((await readWeeklyKpi(f.database, week, closesAt)).reuseWindowClosed, true);
});

test("テスト用の園は監査つきの印で分母からも分子からも外れ、印を外すと戻る", async (t) => {
  const f = await fixture(t);
  await seedGarden(f.database, "garden-test", ["author"]);
  const real = await seedSucceededRun(f.database, { runId: "run-real", organizationId: "garden-a", userId: "author", generatedAtMs: MONDAY_JST + DAY_MS });
  const synthetic = await seedSucceededRun(f.database, { runId: "run-synthetic", organizationId: "garden-test", userId: "author", generatedAtMs: MONDAY_JST + DAY_MS });
  await seedSucceededRun(f.database, { runId: "run-synthetic-2", organizationId: "garden-test", userId: "author", generatedAtMs: MONDAY_JST + 2 * DAY_MS });
  for (const artifact of [real, synthetic]) await reuse(f.database, artifact, "copy", MONDAY_JST + 2 * DAY_MS);
  const week = jstWeekStartingOn("2026-12-14");
  const counts = async () => {
    const kpi = await readWeeklyKpi(f.database, week, NOW);
    return [kpi.activeOrganizations, kpi.artifactsGenerated, kpi.artifactsReused];
  };
  assert.deepEqual(await counts(), [2, 3, 2]);

  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: true, nowEpochMs: NOW }),
    { ok: true, organizationId: "garden-test", isTest: true, changed: true });
  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: true, nowEpochMs: NOW + 1 }),
    { ok: true, organizationId: "garden-test", isTest: true, changed: false }, "同じ値への再実行は書き込まない");
  assert.deepEqual(await counts(), [1, 1, 1]);
  await seedSucceededRun(f.database, { runId: "run-synthetic-early", organizationId: "garden-test", userId: "author", generatedAtMs: MONDAY_JST - 30 * DAY_MS });
  assert.equal((await readWeeklyKpi(f.database, week, NOW)).measuredSinceMs, MONDAY_JST + DAY_MS, "テスト園の生成は記録の開始時刻にも入れない");

  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-test", isTest: false, nowEpochMs: NOW + 2 }),
    { ok: true, organizationId: "garden-test", isTest: false, changed: true });
  assert.deepEqual(await counts(), [2, 3, 2]);

  const audits = (await f.database.prepare("SELECT organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms FROM audit_logs ORDER BY created_at_ms").all()).results;
  const audit = (action, at) => ({ organization_id: "garden-test", actor_user_id: null, action, target_type: "organization", target_id: "garden-test", result: "success", created_at_ms: at });
  assert.deepEqual(audits, [audit(TEST_ORGANIZATION_AUDIT_ACTIONS.marked, NOW), audit(TEST_ORGANIZATION_AUDIT_ACTIONS.cleared, NOW + 2)]);
  const state = await f.database.prepare("SELECT is_test, version FROM organization_states WHERE organization_id = 'garden-test'").first();
  assert.deepEqual(state, { is_test: 0, version: 1 }, "印は園の状態の版を進めない");
});

test("テスト園の印は不正な入力と存在しない園を拒む", async (t) => {
  const f = await fixture(t);
  assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-missing", isTest: true, nowEpochMs: NOW }), { ok: false, reason: "organization_not_found" });
  for (const organizationId of ["", " garden-a", "g".repeat(129)]) {
    assert.deepEqual(await setTestOrganization(f.database, { organizationId, isTest: true, nowEpochMs: NOW }), { ok: false, reason: "invalid_input" }, organizationId);
  }
  for (const nowEpochMs of [-1, 1.5, Number.NaN]) {
    assert.deepEqual(await setTestOrganization(f.database, { organizationId: "garden-a", isTest: true, nowEpochMs }), { ok: false, reason: "invalid_input" }, String(nowEpochMs));
  }
  assert.equal((await f.database.prepare("SELECT COUNT(*) AS count FROM audit_logs").first()).count, 0);
});

test("印を読んだ後に別の実行が先に印を変えたら書き込まず監査も残さない", async (t) => {
  const f = await fixture(t);
  const racing = {
    prepare: (sql) => f.database.prepare(sql),
    async batch(statements) {
      await f.database.prepare("UPDATE organization_states SET is_test = 1 WHERE organization_id = 'garden-a'").run();
      return f.database.batch(statements);
    },
  };
  assert.deepEqual(await setTestOrganization(racing, { organizationId: "garden-a", isTest: true, nowEpochMs: NOW }), { ok: false, reason: "concurrent_change" });
  assert.equal((await f.database.prepare("SELECT COUNT(*) AS count FROM audit_logs").first()).count, 0);
});
