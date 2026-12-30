import assert from "node:assert/strict";
import test from "node:test";

import { purgeExpiredBodies } from "../dist/domain/retention/expired-bodies.js";
import { TextDocumentsError, TextDocumentsRepository } from "../dist/domain/content/text-documents.js";
import { createDurableAiRunReadRepository } from "../dist/transport/ai-runs/durable-repository.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { DAY_MS, REVOKED_SHARE_RETENTION_MS, allBodiesOf, insertConversation, insertPolicy, insertShare, iso, shareBodyOf, storedBodies } from "./helpers/conversation-bodies.mjs";
import { failingQueries, withOverrides } from "./helpers/failing-bindings.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { readTables } from "./helpers/table-rows.mjs";

const NOW = Date.parse("2027-12-31T15:00:00.000Z");
const READ = { afterSequence: 0, eventLimit: 0 };
const NONE_PURGED = { inputs: 0, results: 0, versions: 0, drafts: 0, shares: 0, rounds: 1 };

async function seed(t, conversations) {
  const storage = await createMigratedLocalStorage(t, "expired-bodies");
  for (const conversation of conversations) await storage.database.batch(insertConversation(storage.database, conversation));
  return storage;
}

const expired = (id, overrides = {}) => ({ id, createdAt: NOW - 366 * DAY_MS, expiresAt: NOW - DAY_MS, ...overrides });
const live = (id, overrides = {}) => ({ id, createdAt: NOW - 364 * DAY_MS, expiresAt: NOW + DAY_MS, ...overrides });
const sorted = (...ids) => ids.flatMap(allBodiesOf).sort();

function silenceLogs(t) {
  const logs = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(console, level, (line) => logs.push(JSON.parse(line)));
  return logs;
}

const inputTombstones = async (database) => (await database.prepare("SELECT * FROM deletion_tombstones ORDER BY id").all()).results;

test("毎時の定時処理のあと、期限を過ぎた入力・結果・下書き・保存した版の本文はどの表にも残らず、期限の前の本文はすべて残る", async (t) => {
  const { database, bucket } = await seed(t, [expired("old"), expired("old-b", { organizationId: "garden-b", userId: "user-b" }), live("new"), live("new-b", { organizationId: "garden-b", userId: "user-b" })]);
  assert.deepEqual(await storedBodies(database), sorted("old", "old-b", "new", "new-b"), "消す前は全部ある");
  const logs = silenceLogs(t);

  const outcomes = await runScheduledRetention({ DB: database, FILES: bucket }, NOW);

  assert.deepEqual(await storedBodies(database), sorted("new", "new-b"));
  assert.deepEqual(outcomes.find(({ task }) => task === "retention.expired_bodies"), { task: "retention.expired_bodies", ok: true });
  assert.deepEqual(logs.find(({ event }) => event === "retention.expired_bodies"), { event: "retention.expired_bodies", inputs: 2, results: 2, versions: 4, drafts: 2, shares: 0, rounds: 1 }, "ログは件数だけ");
  assert.deepEqual(await purgeExpiredBodies(database, NOW), NONE_PURGED, "もう一度動かしても、何も変わらない");
});

test("消すのは本文だけで、Run・帳簿・期限の前の共有物・ほかの表の行は1行も変わらない", async (t) => {
  const { database } = await seed(t, [expired("old", { dispatch: "completed" }), live("new")]);
  const created = iso(NOW - 366 * DAY_MS);
  await database.batch([
    database.prepare(`INSERT INTO quota_reservations (id, source_event_key, source_event_fingerprint, organization_id, user_id, user_scope_key, feature_id, run_id, period_key, period_starts_at_utc, period_ends_at_utc, user_credit_unit,
        reserved_user_credits, reserved_provider_cost_jpy_micros, held_user_credits, held_provider_cost_jpy_micros, consumed_user_credits, status, provider_usage_state, intended_disposition, reserved_at, state_json, version, updated_at)
      VALUES ('reservation-old', 'old:reserve', 'fingerprint', 'garden-a', 'user-a', 'user:user-a', 'mail', 'old', '2026-12', '2026-11-30T15:00:00.000Z', '2026-12-31T15:00:00.000Z', 'generation_credit', 1, 100, 0, 0, 1, 'settled', 'confirmed', 'settled', ?1, '{}', 1, ?1)`).bind(created),
    database.prepare("INSERT INTO usage_event_receipts (source_event_key, reservation_id, fingerprint, recorded_at) VALUES ('old:settle', 'reservation-old', 'fingerprint', ?1)").bind(created),
    database.prepare(`INSERT INTO usage_ledger (entry_id, source_event_key, source_event_receipt_key, reservation_id, organization_id, user_id, feature_id, run_id, kind, unit, quantity, occurred_at, reserved_period_key, recorded_at)
      VALUES ('ledger-old', 'old:settle:credit', 'old:settle', 'reservation-old', 'garden-a', 'user-a', 'mail', 'old', 'user_credit', 'generation_credit', 1, ?1, '2026-12', ?1)`).bind(created),
    insertShare(database, { id: "live-share", createdAt: NOW - 10 * DAY_MS, expiresAt: NOW + 355 * DAY_MS }),
  ]);
  const before = await readTables(database);

  assert.deepEqual(await purgeExpiredBodies(database, NOW), { inputs: 1, results: 1, versions: 2, drafts: 1, shares: 0, rounds: 1 });

  const after = await readTables(database);
  const changed = Object.keys(before).filter((table) => JSON.stringify(before[table]) !== JSON.stringify(after[table]));
  assert.deepEqual(changed, ["ai_run_inputs", "ai_run_results", "artifact_versions", "deletion_tombstones", "drafts"]);
  assert.deepEqual(after.ai_run_results.find((row) => row.run_id === "old"), { ...before.ai_run_results.find((row) => row.run_id === "old"), content: "" }, "結果の行は本文だけを空にする");
  assert.equal(after.usage_ledger.length, 1);
  assert.equal(after.shared_artifacts[0].text, shareBodyOf("live-share"));
});

test("期限ちょうどの本文は消し、期限の1ミリ秒前の本文は残す", async (t) => {
  const { database } = await seed(t, [live("boundary", { expiresAt: NOW }), live("next", { expiresAt: NOW + 1 })]);
  assert.deepEqual(await purgeExpiredBodies(database, NOW), { inputs: 1, results: 1, versions: 2, drafts: 1, shares: 0, rounds: 1 });
  assert.deepEqual(await storedBodies(database), sorted("next"));
});

test("AI が処理している最中の Run の入力は期限を過ぎても残し、終わった次の回で消す。実行待ちに戻り続ける Run と、処理の持ち時間が切れた Run の入力は待たずに消す", async (t) => {
  const unfinished = { settlement: "not_started" };
  const { database } = await seed(t, [
    expired("running", { ...unfinished, run: "running", dispatch: "leased" }),
    expired("streaming", { ...unfinished, run: "streaming", dispatch: "leased" }),
    expired("cancelling", { ...unfinished, run: "cancelled", dispatch: "leased" }),
    expired("abandoned", { ...unfinished, run: "running", dispatch: "leased", leaseExpiresAt: NOW }),
    expired("queued", { ...unfinished, run: "queued", dispatch: "pending" }),
    expired("released", { ...unfinished, run: "running", dispatch: "pending" }),
    expired("failed", { run: "failed", dispatch: "completed" }),
    expired("unknown", { run: "running", settlement: "reconciliation_pending", dispatch: "unknown" }),
    live("waiting", { ...unfinished, run: "queued", dispatch: "pending" }),
  ]);
  assert.equal((await purgeExpiredBodies(database, NOW)).inputs, 5);
  assert.deepEqual(await storedBodies(database), ["入力の本文-cancelling", "入力の本文-running", "入力の本文-streaming", "入力の本文-waiting"]);

  await database.prepare("UPDATE ai_dispatch_outbox SET status = 'completed', lease_token = NULL, lease_expires_at = NULL WHERE status = 'leased'").run();
  assert.equal((await purgeExpiredBodies(database, NOW)).inputs, 3);
  assert.deepEqual(await storedBodies(database), ["入力の本文-waiting"]);
});

test("保持期間の短縮を予約しただけでは消えず、発効した回の定時処理で新しい期限を過ぎた本文だけが消える", async (t) => {
  const effectiveAt = NOW + 7 * DAY_MS;
  const { database, bucket } = await seed(t, [
    { id: "day-40", createdAt: NOW - 40 * DAY_MS, expiresAt: NOW + 325 * DAY_MS },
    { id: "day-10", createdAt: NOW - 10 * DAY_MS, expiresAt: NOW + 355 * DAY_MS },
  ]);
  await database.batch(insertPolicy(database, { organizationId: "garden-a", days: 365, pendingDays: 30, effectiveAt }));
  silenceLogs(t);

  await runScheduledRetention({ DB: database, FILES: bucket }, effectiveAt - 1);
  assert.deepEqual(await storedBodies(database), sorted("day-40", "day-10"), "発効の1ミリ秒前は何も消えない");

  await runScheduledRetention({ DB: database, FILES: bucket }, effectiveAt);
  assert.deepEqual(await storedBodies(database), sorted("day-10"));
});

test("短縮の適用が終わっていない園でも、元の期限を過ぎた本文は待たずに消す", async (t) => {
  const { database } = await seed(t, [expired("old", { expiresAt: NOW - 1 }), live("new")]);
  await database.batch(insertPolicy(database, { organizationId: "garden-a", days: 365, pendingDays: 180, effectiveAt: NOW - DAY_MS }));
  assert.deepEqual(await purgeExpiredBodies(database, NOW), { inputs: 1, results: 1, versions: 2, drafts: 1, shares: 0, rounds: 1 });
  assert.deepEqual(await storedBodies(database), sorted("new"), "短縮で切れる本文は、適用が期限を書き換えたあとの回で消える");
});

test("延長が発効して既存データへ適用し終わるまでは、延びるはずの本文を消さず、発効より前に期限が来ていた本文だけを消す", async (t) => {
  const effectiveAt = NOW - DAY_MS;
  const { database } = await seed(t, [
    { id: "extended", createdAt: NOW - 30 * DAY_MS, expiresAt: NOW - 1 },
    { id: "too-late", createdAt: NOW - 31 * DAY_MS, expiresAt: effectiveAt },
  ]);
  await database.batch(insertConversation(database, { id: "other-garden", organizationId: "garden-b", createdAt: NOW - 30 * DAY_MS, expiresAt: NOW - 1 }));
  await database.batch(insertPolicy(database, { organizationId: "garden-a", days: 30, pendingDays: 90, effectiveAt }));
  assert.deepEqual(await purgeExpiredBodies(database, NOW), { inputs: 2, results: 2, versions: 4, drafts: 2, shares: 0, rounds: 1 }, "ほかの園の削除は待たせない");
  assert.deepEqual(await storedBodies(database), sorted("extended"));

  silenceLogs(t);
  await runScheduledRetention({ DB: database }, NOW);
  assert.deepEqual(await storedBodies(database), sorted("extended"));
  const run = await createDurableAiRunReadRepository({ database, now: () => iso(NOW) }).getRun("extended", READ);
  assert.equal(run.result.content, "結果の本文-extended", "適用のあとは、延びた期限でまた読める");
});

test("本文を消したあとも、結果は「期限切れ」のまま、下書きは「見つからない」のままで、見え方が変わらない", async (t) => {
  const { database } = await seed(t, [expired("old")]);
  const repository = createDurableAiRunReadRepository({ database, now: () => iso(NOW) });
  const documents = new TextDocumentsRepository(database, { sessionId: "session-a", userId: "user-a" }, NOW, "garden-a");
  const observe = async () => ({
    run: await repository.getRun("old", READ),
    draft: await documents.getDraft("draft-old").catch((error) => error),
    artifact: await documents.getArtifact("result-old").catch((error) => error),
  });
  const before = await observe();
  await purgeExpiredBodies(database, NOW);
  const after = await observe();
  assert.equal(before.run.resultExpired, true);
  assert.deepEqual(after.run, before.run);
  for (const { draft, artifact } of [before, after]) {
    for (const refusal of [draft, artifact]) {
      assert.ok(refusal instanceof TextDocumentsError);
      assert.deepEqual([refusal.status, refusal.code], [404, "CONTENT_NOT_FOUND"]);
    }
  }
});

test("入力の削除は本文を含まない記録を1件残し、前の記録がある入力も消す", async (t) => {
  const { database } = await seed(t, [expired("old")]);
  await purgeExpiredBodies(database, NOW);
  const recorded = [{
    id: "ai-run-input:old:retention_expired", organization_id: "garden-a", user_id: "user-a", resource_type: "ai_run_input", resource_id: "old", cause: "retention_expired",
    requested_at: iso(NOW), cancellation_deadline: null, purge_due_at: iso(NOW - DAY_MS), d1_completed_at: iso(NOW), backup_expires_at: null, job_id: null,
  }];
  assert.deepEqual(await inputTombstones(database), recorded);

  await database.prepare("INSERT INTO ai_run_inputs (run_id, organization_id, user_id, input_json, retention_expires_at, created_at) VALUES ('old', 'garden-a', 'user-a', '入力の本文-restored', ?, ?)")
    .bind(iso(NOW - DAY_MS), iso(NOW - 366 * DAY_MS)).run();
  assert.equal((await purgeExpiredBodies(database, NOW + 3_600_000)).inputs, 1);
  assert.deepEqual(await inputTombstones(database), recorded, "最初に消した記録を書き換えない");
  assert.deepEqual(await storedBodies(database), []);
});

test("削除の記録を書けなかった入力は消さない", async (t) => {
  const { database } = await seed(t, [expired("unrecorded"), expired("recorded")]);
  await database.prepare("CREATE TRIGGER skip_tombstone BEFORE INSERT ON deletion_tombstones WHEN NEW.resource_id = 'unrecorded' BEGIN SELECT RAISE(IGNORE); END").run();
  assert.equal((await purgeExpiredBodies(database, NOW)).inputs, 1);
  assert.deepEqual(await storedBodies(database), ["入力の本文-unrecorded"]);
});

for (const { only, cleared, emptied } of [
  { only: "入力", cleared: "inputs", emptied: ["UPDATE ai_run_results SET content = ''", "DELETE FROM drafts"] },
  { only: "結果", cleared: "results", emptied: ["DELETE FROM ai_run_inputs", "DELETE FROM drafts"] },
  { only: "下書き", cleared: "drafts", emptied: ["DELETE FROM ai_run_inputs", "UPDATE ai_run_results SET content = ''"] },
]) {
  test(`${only}だけがたまっていても、1回の件数の上限で止まらずに続きを消す`, async (t) => {
    const { database } = await seed(t, ["a", "b", "c"].map((id) => expired(id)));
    await database.batch(emptied.map((statement) => database.prepare(statement)));
    const report = await purgeExpiredBodies(database, NOW, { rows: 1, rounds: 4 });
    assert.deepEqual([report[cleared], report.rounds], [3, 4]);
    assert.deepEqual(await storedBodies(database), []);
  });
}

test("1回で消す件数と回数に上限があり、残りは次の回で続きから消える", async (t) => {
  const ids = ["a", "b", "c", "d", "e"];
  const { database } = await seed(t, ids.map((id) => expired(id)));
  const limits = { rows: 2, rounds: 2 };
  assert.deepEqual(await purgeExpiredBodies(database, NOW, limits), { inputs: 4, results: 4, versions: 8, drafts: 4, shares: 0, rounds: 2 });
  assert.equal((await inputTombstones(database)).length, 4, "消した入力の数だけ記録する");
  assert.equal((await storedBodies(database)).length, 5);
  assert.deepEqual(await purgeExpiredBodies(database, NOW, limits), { inputs: 1, results: 1, versions: 2, drafts: 1, shares: 0, rounds: 1 });
  assert.deepEqual(await storedBodies(database), []);
});

test("途中の回が失敗しても、その回は記録も本文も元のままで、済んだ回は残り、次の定時処理が続きを消す", async (t) => {
  const ids = ["a", "b", "c", "d"];
  const { database } = await seed(t, ids.map((id) => expired(id)));
  let batches = 0;
  const interrupted = withOverrides(database, {
    batch: (original) => (statements) => {
      batches += 1;
      return original.batch(batches === 2 ? [...statements, original.prepare("INSERT INTO no_such_table VALUES (1)")] : statements);
    },
  });
  await assert.rejects(purgeExpiredBodies(interrupted, NOW, { rows: 2, rounds: 3 }));
  assert.equal((await storedBodies(database)).length, 10, "1回目の2件分だけ消えている");
  assert.equal((await inputTombstones(database)).length, 2);

  silenceLogs(t);
  await runScheduledRetention({ DB: database }, NOW);
  assert.deepEqual(await storedBodies(database), []);
  assert.equal((await inputTombstones(database)).length, 4);
});

test("本文の削除が失敗したら、定時処理はその処理だけを失敗と記録し、ほかの処理は続ける", async (t) => {
  const { database } = await seed(t, [expired("old")]);
  const logs = silenceLogs(t);
  const failing = failingQueries(database, (query) => query.includes("UPDATE ai_run_results SET content"), () => new Error("D1_ERROR: unavailable"));
  const outcomes = await runScheduledRetention({ DB: failing }, NOW);
  assert.deepEqual(outcomes.filter(({ ok }) => !ok), [{ task: "retention.expired_bodies", ok: false }]);
  assert.match(logs.find(({ event }) => event === "retention.expired_bodies").error, /unavailable/u);
  assert.deepEqual(await storedBodies(database), sorted("old"));
});

test("入力と結果の候補は園と期限の索引で引き、期限の前の行を読まない", async (t) => {
  const { database } = await seed(t, [live("new"), live("new-b", { organizationId: "garden-b" })]);
  const statements = [];
  const recording = withOverrides(database, { prepare: (original) => (query) => { statements.push(query); return original.prepare(query); } });
  await purgeExpiredBodies(recording, NOW);
  for (const table of ["ai_run_inputs", "ai_run_results"]) {
    const plans = await Promise.all(statements.filter((query) => query.includes(`CROSS JOIN ${table}`))
      .map(async (query) => (await database.prepare(`EXPLAIN QUERY PLAN ${query}`).bind(iso(NOW), 1).all()).results.map(({ detail }) => detail).join("\n")));
    assert.ok(plans.length > 0);
    for (const plan of plans) {
      assert.match(plan, new RegExp(`${table}_organization_retention_idx \\(organization_id=\\? AND retention_expires_at<\\?\\)`, "u"));
      assert.doesNotMatch(plan, new RegExp(`SCAN (?:${table}|input|result)\\b`, "u"));
    }
  }
});

const expiredShare = (id, overrides = {}) => ({ id, createdAt: NOW - 366 * DAY_MS, expiresAt: NOW - DAY_MS, ...overrides });
const liveShare = (id, overrides = {}) => ({ id, createdAt: NOW - 100 * DAY_MS, expiresAt: NOW + 265 * DAY_MS, ...overrides });
const seedShares = (database, shares) => database.batch(shares.map((share) => insertShare(database, share)));
const storedShares = (...ids) => ids.map(shareBodyOf).sort();

test("毎時の定時処理のあと、期限を過ぎた共有の写しはどの園にも残らず、期限の前の共有と、ほかの表の行は変わらない", async (t) => {
  const { database, bucket } = await seed(t, [live("new")]);
  await seedShares(database, [
    expiredShare("old"), expiredShare("old-b", { organizationId: "garden-b" }), expiredShare("boundary", { expiresAt: NOW }),
    liveShare("next", { expiresAt: NOW + 1 }), liveShare("new"), liveShare("new-b", { organizationId: "garden-b" }),
  ]);
  const logs = silenceLogs(t);
  const before = await readTables(database);

  await runScheduledRetention({ DB: database, FILES: bucket }, NOW);

  const after = await readTables(database);
  assert.deepEqual(after.shared_artifacts, before.shared_artifacts.filter(({ id }) => ["next", "new", "new-b"].includes(id)));
  assert.deepEqual(Object.keys(before).filter((table) => JSON.stringify(before[table]) !== JSON.stringify(after[table])), ["shared_artifacts"]);
  assert.deepEqual(logs.find(({ event }) => event === "retention.expired_bodies"), { event: "retention.expired_bodies", ...NONE_PURGED, shares: 3 }, "ログは件数だけ");
  assert.deepEqual(await purgeExpiredBodies(database, NOW), NONE_PURGED, "もう一度動かしても、何も変わらない");
});

test("解除した共有は、30日の取消期間が過ぎる1ミリ秒前まで残り、過ぎた回で消える。取消期間の途中でも保持期限が来たら消える", async (t) => {
  const { database } = await seed(t, []);
  await seedShares(database, [
    liveShare("cancellable", { revokedAt: NOW - REVOKED_SHARE_RETENTION_MS + 1 }),
    liveShare("settled", { revokedAt: NOW - REVOKED_SHARE_RETENTION_MS }),
    expiredShare("expired-while-cancellable", { revokedAt: NOW - 2 * DAY_MS }),
    liveShare("active"),
  ]);
  assert.deepEqual(await purgeExpiredBodies(database, NOW), { ...NONE_PURGED, shares: 2 });
  assert.deepEqual(await storedBodies(database), storedShares("cancellable", "active"));
  assert.deepEqual(await purgeExpiredBodies(database, NOW + 1), { ...NONE_PURGED, shares: 1 });
  assert.deepEqual(await storedBodies(database), storedShares("active"));
});

test("延長が発効して適用待ちの共有は消さず、延びない共有（解除したもの・発効より前に期限が来たもの）だけを消す", async (t) => {
  const effectiveAt = NOW - DAY_MS;
  const { database } = await seed(t, []);
  const waiting = { createdAt: NOW - 30 * DAY_MS, expiresAt: NOW - 1 };
  await seedShares(database, [
    { id: "extended", ...waiting },
    { id: "revoked", ...waiting, revokedAt: NOW - 2 * DAY_MS },
    { id: "too-late", createdAt: NOW - 31 * DAY_MS, expiresAt: effectiveAt },
    { id: "other-garden", organizationId: "garden-b", ...waiting },
  ]);
  await database.batch(insertPolicy(database, { organizationId: "garden-a", days: 30, pendingDays: 90, effectiveAt }));
  assert.deepEqual(await purgeExpiredBodies(database, NOW), { ...NONE_PURGED, shares: 3 });
  assert.deepEqual(await storedBodies(database), storedShares("extended"));

  silenceLogs(t);
  await runScheduledRetention({ DB: database }, NOW);
  const { retention_expires_at: extendedTo } = await database.prepare("SELECT retention_expires_at FROM shared_artifacts WHERE id = 'extended'").first();
  assert.equal(extendedTo, iso(NOW + 60 * DAY_MS), "適用のあとは、延びた期限まで残る");
});

test("期限を過ぎた共有だけがたまっていても、1回の件数の上限で止まらずに続きを消し、残りは次の回で消える", async (t) => {
  const { database } = await seed(t, []);
  await seedShares(database, ["a", "b", "c", "d", "e"].map((id) => expiredShare(id)));
  const limits = { rows: 2, rounds: 2 };
  assert.deepEqual(await purgeExpiredBodies(database, NOW, limits), { ...NONE_PURGED, shares: 4, rounds: 2 });
  assert.deepEqual(await purgeExpiredBodies(database, NOW, limits), { ...NONE_PURGED, shares: 1 });
  assert.deepEqual(await storedBodies(database), []);
});

test("上限と時刻が不正なら何も消さずに失敗する", async (t) => {
  const { database } = await seed(t, [expired("old")]);
  for (const limits of [{ rows: 0, rounds: 1 }, { rows: 1, rounds: 0 }, { rows: 1.5, rounds: 1 }, { rows: 1, rounds: 1.5 }]) {
    await assert.rejects(purgeExpiredBodies(database, NOW, limits), RangeError);
  }
  await assert.rejects(purgeExpiredBodies(database, Number.NaN), RangeError);
  assert.deepEqual(await storedBodies(database), sorted("old"));
});
