import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  AiInputRetentionError,
  createAiInputRetentionService,
} from "../dist/domain/ai/input-retention.js";

const NOW = "2026-09-28T00:10:00.000Z";
const EXPIRED = "2026-09-28T00:09:59.999Z";
const FUTURE = "2026-09-28T00:10:00.001Z";

async function applyMigrations(database) {
  const directory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const name of (await readdir(directory))
    .filter((entry) => entry.endsWith(".sql"))
    .sort()) {
    const migration = await readFile(new URL(name, directory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t) {
  const name = `ai-input-retention-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-25",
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
        env: { DB: { type: "d1", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  await ensureDeletionTombstones(database);
  return { database, retention: createAiInputRetentionService({ database }) };
}

async function ensureDeletionTombstones(database) {
  await database.prepare(
    `CREATE TABLE IF NOT EXISTS deletion_tombstones (
      id TEXT PRIMARY KEY NOT NULL,
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      cause TEXT NOT NULL,
      requested_at TEXT NOT NULL,
      cancellation_deadline TEXT,
      purge_due_at TEXT NOT NULL,
      d1_completed_at TEXT,
      backup_expires_at TEXT,
      CHECK (cause = 'retention_expired'),
      CHECK (resource_type = 'ai_run_input'),
      CHECK (cancellation_deadline IS NULL)
    )`,
  ).run();
}

async function insertRunAndInput(database, {
  runId,
  organizationId = "garden-a",
  userId = "user-a",
  retentionExpiresAt = EXPIRED,
  createdAt = "2026-09-27T00:00:00.000Z",
  status = "succeeded",
} = {}) {
  await database.batch([
    database.prepare(
      "INSERT INTO ai_runs (id, organization_id, user_id, feature_id, parent_run_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at, version) VALUES (?, ?, ?, 'mail', NULL, 'retention-test', ?, ?, ?, 'not_started', NULL, ?, ?, 1)",
    ).bind(runId, organizationId, userId, `${runId}-key`, `${runId}-fingerprint`, status, createdAt, createdAt),
    database.prepare(
      "INSERT INTO ai_run_inputs (run_id, organization_id, user_id, input_json, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(runId, organizationId, userId, JSON.stringify({ secret: `本文-${runId}` }), retentionExpiresAt, createdAt),
  ]);
}

async function inputRow(database, runId) {
  return database.prepare(
    "SELECT run_id, organization_id, user_id, input_json, retention_expires_at, created_at FROM ai_run_inputs WHERE run_id = ?",
  ).bind(runId).first();
}

async function rowCount(database, table) {
  return (await database.prepare(`SELECT COUNT(*) AS count FROM ${table}`).first()).count;
}

function isRetentionError(error, code = "storage_unavailable") {
  return error instanceof AiInputRetentionError && error.code === code;
}

async function insertDurableRows(database, runId) {
  const createdAt = "2026-09-27T00:00:00.000Z";
  const attemptId = `${runId}-attempt`;
  await database.batch([
    database.prepare(
      "INSERT INTO ai_attempts (id, run_id, attempt_number, provider_id, model_id, status, provider_request_id, created_at, updated_at) VALUES (?, ?, 1, 'provider-test', 'model-test', 'succeeded', 'provider-request', ?, ?)",
    ).bind(attemptId, runId, createdAt, createdAt),
    database.prepare(
      "INSERT INTO ai_run_events (id, run_id, sequence, type, status, payload_json, created_at) VALUES (?, ?, 1, 'accepted', 'queued', '{}', ?), (?, ?, 2, 'completed', 'succeeded', '{}', ?)",
    ).bind(`${runId}-event-1`, runId, createdAt, `${runId}-event-2`, runId, createdAt),
    database.prepare(
      "INSERT INTO ai_dispatch_outbox (id, run_id, attempt_id, dispatch_key, status, attempt_count, lease_token, lease_expires_at, last_error_code, created_at, updated_at) VALUES (?, ?, ?, ?, 'completed', 1, NULL, NULL, NULL, ?, ?)",
    ).bind(`${runId}-dispatch`, runId, attemptId, `${runId}:dispatch`, createdAt, createdAt),
    database.prepare(
      "INSERT INTO ai_idempotency_records (organization_id, user_id, operation, idempotency_key, payload_fingerprint, run_id, created_at) VALUES ('garden-a', 'user-a', 'retention-test', ?, ?, ?, ?)",
    ).bind(`${runId}-key`, `${runId}-fingerprint`, runId, createdAt),
    database.prepare(
      "INSERT INTO quota_reservations (id, source_event_key, source_event_fingerprint, organization_id, user_id, user_scope_key, feature_id, run_id, period_key, period_starts_at_utc, period_ends_at_utc, user_credit_unit, reserved_user_credits, reserved_provider_cost_jpy_micros, held_user_credits, held_provider_cost_jpy_micros, consumed_user_credits, status, provider_usage_state, intended_disposition, pending_reconciliation_attempt_id, pending_provider_request_id, reserved_at, state_json, version, updated_at) VALUES (?, ?, ?, 'garden-a', 'user-a', 'user:user-a', 'mail', ?, '2026-09', '2026-09-01T00:00:00.000Z', '2026-10-01T00:00:00.000Z', 'generation_credit', 1, 100, 0, 0, 0, 'settled', 'confirmed', 'settled', NULL, NULL, ?, '{}', 1, ?)",
    ).bind(`${runId}-reservation`, `${runId}:reserve`, `${runId}-reservation-fingerprint`, runId, createdAt, createdAt),
    database.prepare(
      "INSERT INTO usage_event_receipts (source_event_key, reservation_id, fingerprint, recorded_at) VALUES (?, ?, ?, ?)",
    ).bind(`${runId}:settle`, `${runId}-reservation`, `${runId}-usage-fingerprint`, createdAt),
    database.prepare(
      "INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at) VALUES (?, 'garden-a', 'user-a', ?, '生成結果', '2027-09-27T00:00:00.000Z', ?)",
    ).bind(runId, `${runId}-result`, createdAt),
  ]);
}

test("期限切れ本文を物理削除し、Runと本文以外の正本を残す", async (t) => {
  const fixture = await createFixture(t);
  await insertRunAndInput(fixture.database, {
    runId: "run-expired",
    status: "succeeded",
  });
  await insertDurableRows(fixture.database, "run-expired");

  const before = Object.fromEntries(
    ["ai_runs", "ai_attempts", "ai_run_events", "ai_dispatch_outbox", "ai_idempotency_records", "quota_reservations", "usage_event_receipts", "ai_run_results"]
      .map((table) => [table, undefined]),
  );
  for (const table of Object.keys(before)) before[table] = await rowCount(fixture.database, table);

  const sql = [];
  const database = new Proxy(fixture.database, {
    get(target, property, receiver) {
      if (property === "batch") {
        const batch = Reflect.get(target, property, target);
        return (statements) => batch.call(target, statements);
      }
      if (property !== "prepare") return Reflect.get(target, property, receiver);
      return (statement) => {
        sql.push(statement);
        return target.prepare(statement);
      };
    },
  });
  const result = await createAiInputRetentionService({ database }).run({
    organizationId: "garden-a",
    now: NOW,
  });
  const candidateQuery = sql.find((statement) => statement.includes("FROM ai_run_inputs"));
  assert.ok(candidateQuery);
  assert.doesNotMatch(candidateQuery, /input_json/u);

  assert.deepEqual(result, {
    scanned: 1,
    purged: 1,
    skipped: 0,
    nextCursor: null,
  });
  assert.equal(await rowCount(fixture.database, "ai_run_inputs"), 0);
  for (const [table, count] of Object.entries(before)) {
    assert.equal(await rowCount(fixture.database, table), count, `${table} must remain`);
  }
  const tombstone = await fixture.database.prepare(
    "SELECT id, organization_id, user_id, resource_type, resource_id, cause, requested_at, cancellation_deadline, purge_due_at, d1_completed_at, backup_expires_at FROM deletion_tombstones",
  ).all();
  assert.equal(tombstone.results.length, 1);
  assert.deepEqual(tombstone.results[0], {
    id: "ai-run-input:run-expired:retention_expired",
    organization_id: "garden-a",
    user_id: "user-a",
    resource_type: "ai_run_input",
    resource_id: "run-expired",
    cause: "retention_expired",
    requested_at: NOW,
    cancellation_deadline: null,
    purge_due_at: EXPIRED,
    d1_completed_at: NOW,
    backup_expires_at: null,
  });
  assert.equal(sql.some((statement) => statement.includes("input_json")), false);
});

test("期限ちょうどでも未終端Runは残し、終端Runだけを消す", async (t) => {
  const fixture = await createFixture(t);
  await insertRunAndInput(fixture.database, {
    runId: "run-at-boundary",
    retentionExpiresAt: NOW,
    status: "running",
  });
  await insertRunAndInput(fixture.database, {
    runId: "run-terminal-boundary",
    retentionExpiresAt: NOW,
    status: "succeeded",
  });
  await insertRunAndInput(fixture.database, {
    runId: "run-future",
    retentionExpiresAt: FUTURE,
    status: "running",
  });
  const first = await fixture.retention.run({ organizationId: "garden-a", now: NOW });
  assert.deepEqual(first, { scanned: 1, purged: 1, skipped: 0, nextCursor: null });
  assert.notEqual(await inputRow(fixture.database, "run-at-boundary"), null);
  assert.equal(await inputRow(fixture.database, "run-terminal-boundary"), null);
  assert.notEqual(await inputRow(fixture.database, "run-future"), null);
  assert.equal((await fixture.retention.run({ organizationId: "garden-a", now: NOW })).scanned, 0);
  assert.equal(await inputRow(fixture.database, "run-future").then((row) => row.retention_expires_at), FUTURE);
});

test("壊れたcreated_atでも期限切れの入力本文を削除する", async (t) => {
  const fixture = await createFixture(t);
  await insertRunAndInput(fixture.database, { runId: "run-corrupt-created-at" });
  await fixture.database.prepare(
    "UPDATE ai_run_inputs SET created_at = 'not-a-timestamp' WHERE run_id = ?",
  ).bind("run-corrupt-created-at").run();
  await insertRunAndInput(fixture.database, {
    runId: "run-inverted-created-at",
    createdAt: NOW,
  });
  await insertRunAndInput(fixture.database, {
    runId: "run-corrupt-future",
    retentionExpiresAt: FUTURE,
  });
  await fixture.database.prepare(
    "UPDATE ai_run_inputs SET created_at = 'not-a-timestamp' WHERE run_id = ?",
  ).bind("run-corrupt-future").run();
  await insertRunAndInput(fixture.database, { runId: "run-corrupt-scope" });
  await fixture.database.prepare(
    "UPDATE ai_run_inputs SET created_at = 'not-a-timestamp', user_id = 'user-b' WHERE run_id = ?",
  ).bind("run-corrupt-scope").run();

  const result = await fixture.retention.run({ organizationId: "garden-a", now: NOW });
  assert.deepEqual(result, { scanned: 3, purged: 2, skipped: 1, nextCursor: null });
  assert.equal(await inputRow(fixture.database, "run-corrupt-created-at"), null);
  assert.equal(await inputRow(fixture.database, "run-inverted-created-at"), null);
  const future = await inputRow(fixture.database, "run-corrupt-future");
  assert.equal(future.created_at, "not-a-timestamp");
  assert.equal(future.retention_expires_at, FUTURE);
  const mismatched = await inputRow(fixture.database, "run-corrupt-scope");
  assert.equal(mismatched.user_id, "user-b");
  assert.equal(mismatched.created_at, "not-a-timestamp");
  const tombstone = await fixture.database.prepare(
    "SELECT id, resource_id, cause FROM deletion_tombstones WHERE resource_id = ?",
  ).bind("run-corrupt-created-at").first();
  assert.deepEqual(tombstone, {
    id: "ai-run-input:run-corrupt-created-at:retention_expired",
    resource_id: "run-corrupt-created-at",
    cause: "retention_expired",
  });
});

test("園・本人scopeを限定し、scope不整合のRunは削除しない", async (t) => {
  const fixture = await createFixture(t);
  await insertRunAndInput(fixture.database, {
    runId: "run-other-garden",
    organizationId: "garden-b",
  });
  await insertRunAndInput(fixture.database, {
    runId: "run-other-user",
    userId: "user-b",
  });
  await insertRunAndInput(fixture.database, { runId: "run-mismatch" });
  await fixture.database.prepare("UPDATE ai_run_inputs SET user_id = 'user-b' WHERE run_id = 'run-mismatch'").run();

  const tenantOnly = await fixture.retention.run({ organizationId: "garden-a", now: NOW });
  assert.deepEqual(tenantOnly, { scanned: 2, purged: 1, skipped: 1, nextCursor: null });
  assert.notEqual(await inputRow(fixture.database, "run-other-garden"), null);
  assert.equal(await inputRow(fixture.database, "run-other-user"), null);
  assert.equal(await inputRow(fixture.database, "run-mismatch").then((row) => row.user_id), "user-b");

  await insertRunAndInput(fixture.database, { runId: "run-user-scope", userId: "user-b" });
  const ownerOnly = await fixture.retention.run({ organizationId: "garden-a", userId: "user-a", now: NOW });
  assert.deepEqual(ownerOnly, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  assert.notEqual(await inputRow(fixture.database, "run-user-scope"), null);
});

test("run_idページは園×run_id索引を使い、ORDER BYの一時ソートをしない", async (t) => {
  const fixture = await createFixture(t);
  const sql = [];
  const database = new Proxy(fixture.database, {
    get(target, property, receiver) {
      if (property !== "prepare") return Reflect.get(target, property, receiver);
      return (statement) => {
        sql.push(statement);
        return target.prepare(statement);
      };
    },
  });
  await createAiInputRetentionService({ database }).run({
    organizationId: "garden-a",
    now: NOW,
    limit: 1,
  });
  const candidateQuery = sql.find((statement) => statement.includes("ORDER BY input.run_id"));
  assert.ok(candidateQuery);
  const plan = await fixture.database.prepare(`EXPLAIN QUERY PLAN ${candidateQuery}`).bind("garden-a", NOW, 1).all();
  const details = plan.results.map((row) => row.detail).join("\n");
  assert.match(details, /ai_run_inputs_organization_run_idx/u);
  assert.doesNotMatch(details, /USE TEMP B-TREE FOR ORDER BY/u);
});

test("100件上限とrun_id keyset cursorで後続を処理する", async (t) => {
  const fixture = await createFixture(t);
  for (let index = 0; index < 3; index += 1) {
    await insertRunAndInput(fixture.database, {
      runId: `run-page-${index}`,
      retentionExpiresAt: `2026-09-28T00:09:59.${String(997 + index).padStart(3, "0")}Z`,
    });
  }
  const first = await fixture.retention.run({ organizationId: "garden-a", now: NOW, limit: 2 });
  assert.equal(first.scanned, 2);
  assert.equal(first.purged, 2);
  assert.deepEqual(first.nextCursor, {
    retentionExpiresAt: "2026-09-28T00:09:59.998Z",
    runId: "run-page-1",
  });
  const second = await fixture.retention.run({ organizationId: "garden-a", now: NOW, limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second, { scanned: 1, purged: 1, skipped: 0, nextCursor: null });
  assert.equal(await rowCount(fixture.database, "ai_run_inputs"), 0);
});

test("満杯page末尾の破損候補でも先行件数と再開境界を失わない", async (t) => {
  await t.test("scope/created_at破損はordering keyでcursor継続", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, {
      runId: "run-a-valid-before-malformed",
      retentionExpiresAt: "2026-09-28T00:09:59.998Z",
    });
    await insertRunAndInput(fixture.database, {
      runId: "run-z-malformed-tail",
      retentionExpiresAt: EXPIRED,
    });
    await fixture.database.prepare(
      "UPDATE ai_run_inputs SET created_at = 'not-a-timestamp' WHERE run_id = ?",
    ).bind("run-z-malformed-tail").run();
    const first = await fixture.retention.run({ organizationId: "garden-a", now: NOW, limit: 2 });
    assert.deepEqual(first, {
      scanned: 2,
      purged: 2,
      skipped: 0,
      nextCursor: { retentionExpiresAt: EXPIRED, runId: "run-z-malformed-tail" },
    });
    const second = await fixture.retention.run({
      organizationId: "garden-a",
      now: NOW,
      limit: 2,
      cursor: first.nextCursor,
    });
    assert.deepEqual(second, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
    assert.equal(await inputRow(fixture.database, "run-z-malformed-tail"), null);
  });

  await t.test("ordering key破損は先行purgeをprogress付きで通知", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, {
      runId: "run-a-valid-before-invalid-key",
      retentionExpiresAt: "2026-09-28T00:09:58.999Z",
    });
    await insertRunAndInput(fixture.database, {
      runId: "run-z-invalid-key",
      retentionExpiresAt: EXPIRED,
    });
    await fixture.database.prepare(
      "UPDATE ai_run_inputs SET retention_expires_at = '2026-09-28T00:09:59' WHERE run_id = ?",
    ).bind("run-z-invalid-key").run();
    await assert.rejects(
      fixture.retention.run({ organizationId: "garden-a", now: NOW, limit: 2 }),
      (error) => (
        isRetentionError(error) &&
        error.outcome === "known" &&
        error.progress?.scanned === 2 &&
        error.progress?.purged === 1 &&
        error.progress?.skipped === 1 &&
        error.progress?.resumeCursor === null
      ),
    );
    assert.equal(await inputRow(fixture.database, "run-a-valid-before-invalid-key"), null);
    assert.notEqual(await inputRow(fixture.database, "run-z-invalid-key"), null);
  });
});

test("保持期限・owner競合のDELETE CASは本文を保護する", async (t) => {
  await t.test("期限延長", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, { runId: "run-retention-race" });
    let reached;
    const reachedPromise = new Promise((resolve) => { reached = resolve; });
    let release;
    const releasePromise = new Promise((resolve) => { release = resolve; });
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property === "batch") {
          const batch = Reflect.get(target, property, target);
          return async (statements) => {
            reached();
            await releasePromise;
            return batch.call(target, statements);
          };
        }
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => target.prepare(sql);
      },
    });
    const pending = createAiInputRetentionService({ database }).run({ organizationId: "garden-a", now: NOW });
    await reachedPromise;
    await fixture.database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ? WHERE run_id = ?").bind(FUTURE, "run-retention-race").run();
    release();
    const result = await pending;
    assert.deepEqual(result, { scanned: 1, purged: 0, skipped: 1, nextCursor: null });
    assert.notEqual(await inputRow(fixture.database, "run-retention-race"), null);
  });

  await t.test("Run owner変更", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, { runId: "run-owner-race" });
    let reached;
    const reachedPromise = new Promise((resolve) => { reached = resolve; });
    let release;
    const releasePromise = new Promise((resolve) => { release = resolve; });
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property === "batch") {
          const batch = Reflect.get(target, property, target);
          return async (statements) => {
            reached();
            await releasePromise;
            return batch.call(target, statements);
          };
        }
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => target.prepare(sql);
      },
    });
    const pending = createAiInputRetentionService({ database }).run({ organizationId: "garden-a", now: NOW });
    await reachedPromise;
    await fixture.database.prepare("UPDATE ai_runs SET user_id = 'user-b' WHERE id = ?").bind("run-owner-race").run();
    release();
    const result = await pending;
    assert.deepEqual(result, { scanned: 1, purged: 0, skipped: 1, nextCursor: null });
    assert.notEqual(await inputRow(fixture.database, "run-owner-race"), null);
  });
});

test("保持期限の短縮がページ途中でも同一sweepで本文を消す", async (t) => {
  const fixture = await createFixture(t);
  const earlier = "2026-09-27T00:00:00.001Z";
  for (const [runId, retentionExpiresAt] of [
    ["run-page-a", "2026-09-28T00:09:59.997Z"],
    ["run-page-b", "2026-09-28T00:09:59.998Z"],
    ["run-page-c", "2026-09-28T00:09:59.999Z"],
  ]) {
    await insertRunAndInput(fixture.database, { runId, retentionExpiresAt });
  }

  let deleteBatches = 0;
  let shortened = false;
  const database = new Proxy(fixture.database, {
    get(target, property, receiver) {
      if (property === "batch") {
        const batch = Reflect.get(target, property, target);
        return async (statements) => {
          deleteBatches += 1;
          if (deleteBatches === 2) {
            const update = await target.prepare(
              "UPDATE ai_run_inputs SET retention_expires_at = ? WHERE run_id = ?",
            ).bind(earlier, "run-page-b").run();
            shortened = update.meta?.changes === 1;
          }
          return batch.call(target, statements);
        };
      }
      if (property !== "prepare") return Reflect.get(target, property, receiver);
      return (sql) => target.prepare(sql);
    },
  });

  const service = createAiInputRetentionService({ database });
  let cursor = null;
  let pages = 0;
  do {
    const page = await service.run({
      organizationId: "garden-a",
      now: NOW,
      limit: 2,
      cursor,
    });
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 6);

  assert.equal(shortened, true);
  assert.equal(cursor, null);
  assert.equal(await inputRow(fixture.database, "run-page-a"), null);
  assert.equal(await inputRow(fixture.database, "run-page-b"), null);
  assert.equal(await inputRow(fixture.database, "run-page-c"), null);
});

test("未選択行の保持期限が成功cursorより前へ動いても同じsweepで消す", async (t) => {
  const fixture = await createFixture(t);
  for (const [runId, retentionExpiresAt] of [
    ["run-order-a", "2026-09-28T00:09:59.997Z"],
    ["run-order-b", "2026-09-28T00:09:59.998Z"],
    ["run-order-c", "2026-09-28T00:09:59.999Z"],
  ]) {
    await insertRunAndInput(fixture.database, { runId, retentionExpiresAt });
  }

  const first = await fixture.retention.run({
    organizationId: "garden-a",
    now: NOW,
    limit: 1,
  });
  assert.equal(await inputRow(fixture.database, "run-order-a"), null);
  assert.equal(first.nextCursor?.runId, "run-order-a");
  await fixture.database.prepare(
    "UPDATE ai_run_inputs SET retention_expires_at = ? WHERE run_id = ?",
  ).bind("2026-09-27T00:00:00.001Z", "run-order-b").run();

  let cursor = first.nextCursor;
  let pages = 0;
  do {
    const page = await fixture.retention.run({
      organizationId: "garden-a",
      now: NOW,
      limit: 1,
      cursor,
    });
    cursor = page.nextCursor;
    pages += 1;
  } while (cursor !== null && pages < 6);

  assert.equal(cursor, null);
  assert.equal(await inputRow(fixture.database, "run-order-b"), null);
  assert.equal(await inputRow(fixture.database, "run-order-c"), null);
});

test("D1失敗と応答喪失を成功完了にせず、安全に再試行できる", async (t) => {
  await t.test("DELETE前のD1失敗", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, { runId: "run-d1-failure" });
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => {
          if (sql.includes("DELETE FROM ai_run_inputs")) throw new Error("D1 unavailable");
          return target.prepare(sql);
        };
      },
    });
    const service = createAiInputRetentionService({ database });
    await assert.rejects(
      service.run({ organizationId: "garden-a", now: NOW }),
      (error) => isRetentionError(error) && error.outcome === "known" && error.progress?.purged === 0,
    );
    assert.notEqual(await inputRow(fixture.database, "run-d1-failure"), null);
  });

  await t.test("DELETE適用後の応答喪失", async (t) => {
    const fixture = await createFixture(t);
    await insertRunAndInput(fixture.database, { runId: "run-response-loss" });
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property === "batch") {
          const batch = Reflect.get(target, property, target);
          return async (statements) => {
            await batch.call(target, statements);
            throw new Error("D1 response lost");
          };
        }
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => target.prepare(sql);
      },
    });
    const service = createAiInputRetentionService({ database });
    await assert.rejects(
      service.run({ organizationId: "garden-a", now: NOW }),
      (error) => isRetentionError(error) && error.outcome === "unknown" && error.progress?.purged === 0,
    );
    assert.equal(await inputRow(fixture.database, "run-response-loss"), null);
    const retried = await fixture.retention.run({ organizationId: "garden-a", now: NOW });
    assert.deepEqual(retried, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  });

  await t.test("候補queryのD1 result形状不正", async (t) => {
    const malformedResults = [
      undefined,
      null,
      { success: false, results: [], meta: {} },
      { success: true, results: [{} , {}], meta: {} },
    ];
    for (const malformed of malformedResults) {
      const fixture = await createFixture(t);
      await insertRunAndInput(fixture.database, { runId: `run-query-malformed-${malformedResults.indexOf(malformed)}` });
      const database = new Proxy(fixture.database, {
        get(target, property, receiver) {
          if (property !== "prepare") return Reflect.get(target, property, receiver);
          return (sql) => {
            const statement = target.prepare(sql);
            if (!sql.includes("FROM ai_run_inputs")) return statement;
            return {
              bind(..._values) {
                return { all: async () => malformed };
              },
            };
          };
        },
      });
      await assert.rejects(
        createAiInputRetentionService({ database }).run({ organizationId: "garden-a", now: NOW, limit: 1 }),
        (error) => isRetentionError(error) && error.outcome === "known",
      );
      assert.equal(await rowCount(fixture.database, "ai_run_inputs"), 1);
    }
  });

  await t.test("DELETE resultのsuccess false／形状不正", async (t) => {
    const malformedResults = [
      { success: false, results: [], meta: { changes: 1 } },
      { success: true, results: [], meta: null },
      { success: true, results: [], meta: { changes: "1" } },
    ];
    for (const [index, malformed] of malformedResults.entries()) {
      const fixture = await createFixture(t);
      const runId = `run-delete-malformed-${index}`;
      await insertRunAndInput(fixture.database, { runId });
      const database = new Proxy(fixture.database, {
        get(target, property, receiver) {
          if (property === "batch") {
            return async () => [
              { success: true, results: [], meta: { changes: 1 } },
              malformed,
            ];
          }
          if (property !== "prepare") return Reflect.get(target, property, receiver);
          return (sql) => target.prepare(sql);
        },
      });
      await assert.rejects(
        createAiInputRetentionService({ database }).run({ organizationId: "garden-a", now: NOW }),
        (error) => (
          isRetentionError(error) &&
          error.outcome === "unknown" &&
          error.progress?.scanned === 1 &&
          error.progress?.purged === 0 &&
          error.progress?.skipped === 0
        ),
      );
      assert.notEqual(await inputRow(fixture.database, runId), null);
    }
  });
});

test("台帳が無いD1ではpurgeを始めず本文を残す", async (t) => {
  const fixture = await createFixture(t);
  await fixture.database.prepare("DROP TABLE deletion_tombstones").run();
  await insertRunAndInput(fixture.database, { runId: "run-without-ledger" });
  await assert.rejects(
    fixture.retention.run({ organizationId: "garden-a", now: NOW }),
    (error) => isRetentionError(error) && error.outcome === "known" && error.progress === undefined,
  );
  assert.notEqual(await inputRow(fixture.database, "run-without-ledger"), null);
});

test("requestのUTC時刻・scope・limit・cursorをruntime validateする", async (t) => {
  const fixture = await createFixture(t);
  const invalid = [
    {},
    { organizationId: "garden-a", now: "2026-09-28T00:10:00Z" },
    { organizationId: "garden-a", now: NOW, limit: 101 },
    { organizationId: "garden-a", now: NOW, cursor: { retentionExpiresAt: NOW, runId: "" } },
    { organizationId: "garden-a", now: NOW, cursor: { retentionExpiresAt: NOW, runId: "run-a", inclusive: false } },
  ];
  for (const request of invalid) {
    await assert.rejects(fixture.retention.run(request), (error) => isRetentionError(error, "invalid_input"));
  }
});
