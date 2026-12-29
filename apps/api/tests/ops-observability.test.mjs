import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import { HEALTH_CONTRACT_VERSION, createHealthResponse, isHealthResponse } from "@minori/contracts";

import worker from "../dist/index.js";
import { createHealthChecker } from "../dist/transport/health/check.js";
import { runScheduledTasks } from "../dist/transport/scheduled-run.js";
import { failingQueries, withOverrides } from "./helpers/failing-bindings.mjs";
import { withSetTimeoutHeld } from "./helpers/held-set-timeout.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const origin = "http://minori.test";
const HOURLY = "0 * * * *";
const RETENTION_TASKS = ["retention.scheduled", "retention.expired_bodies", "retention.history_titles", "retention.feedback_snapshots", "account_deletion.purge", "retention.usage_audit_logs", "retention.client_error_counts", "retention.client_error_report_limits", "retention.ai_key_attempts", "ai_keys.reencrypt"];
const SYNTHETIC_MAIL_CONFIG = JSON.stringify({ mail: {
  providerId: "synthetic", modelId: "synthetic-text", userCreditUnit: "generation_credit",
  reservedUserCredits: 2, reservedProviderCostJpyMicros: 100, userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
} });

function executionContext() {
  const pending = [];
  return { pending, context: { waitUntil: (promise) => pending.push(promise), passThroughOnException: () => {}, props: {} } };
}

function captureLogs(t) {
  const lines = [];
  for (const level of ["log", "info", "warn", "error"]) {
    t.mock.method(console, level, (line) => lines.push({ level, entry: JSON.parse(line) }));
  }
  return lines;
}

const unreachableDatabase = (database) => withOverrides(database, {
  prepare: () => () => { throw new Error("D1_ERROR: Network connection lost."); },
});
const unreachableBucket = (bucket) => withOverrides(bucket, {
  head: () => async () => { throw new Error("R2 head: We encountered an internal error."); },
});

async function health(env) {
  const { context } = executionContext();
  const response = await worker.fetch(new Request(`${origin}/api/health`), { APP_ENV: "development", ...env }, context);
  return { status: response.status, headers: response.headers, body: await response.json() };
}

function assertUnavailable({ status, headers, body }, broken) {
  assert.equal(status, 503);
  assert.equal(headers.get("cache-control"), "no-store");
  assert.equal(headers.get("retry-after"), "10");
  assert.deepEqual(body, {
    service: "api",
    status: "unavailable",
    version: HEALTH_CONTRACT_VERSION,
    checks: { database: broken.includes("database") ? "unreachable" : "ok", files: broken.includes("files") ? "unreachable" : "ok" },
  });
  assert.equal(isHealthResponse(body), true);
}

function assertFailureLogs(logs, broken) {
  assert.deepEqual(logs.map(({ level, entry }) => [level, entry.event, entry.dependency]), broken.map((dependency) => ["error", "health_check_failed", dependency]));
}

async function bucketKeys(bucket) {
  return (await bucket.list()).objects.map((object) => object.key);
}

test("/api/health：D1 と R2 の両方に届くときは 200 で、両方 ok を返し、キャッシュさせず、R2 に物を書かない", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "health-ok");
  const logs = captureLogs(t);
  const before = await bucketKeys(bucket);
  const observed = await withSetTimeoutHeld(t, () => health({ DB: database, FILES: bucket }));
  assert.equal(observed.status, 200);
  assert.equal(observed.headers.get("cache-control"), "no-store");
  assert.deepEqual(observed.body, { service: "api", status: "ok", version: HEALTH_CONTRACT_VERSION, checks: { database: "ok", files: "ok" } });
  assert.equal(isHealthResponse(observed.body), true);
  assert.deepEqual(logs, []);
  assert.deepEqual(await bucketKeys(bucket), before);
});

const UNREACHABLE_CASES = [
  { name: "D1 に届かない", broken: ["database"] },
  { name: "R2 に届かない", broken: ["files"] },
  { name: "D1 と R2 の両方に届かない", broken: ["database", "files"] },
];

for (const { name, broken } of UNREACHABLE_CASES) {
  test(`/api/health：${name}ときは 503 で、届かない先を unreachable と返し、失敗のログを先ごとに1行出す`, async (t) => {
    const { database, bucket } = await createMigratedLocalStorage(t, "health-unreachable");
    const logs = captureLogs(t);
    const observed = await withSetTimeoutHeld(t, () => health({
      DB: broken.includes("database") ? unreachableDatabase(database) : database,
      FILES: broken.includes("files") ? unreachableBucket(bucket) : bucket,
    }));
    assertUnavailable(observed, broken);
    assertFailureLogs(logs, broken);
    assert.ok(logs.every(({ entry }) => typeof entry.error === "string" && entry.error.length > 0));
  });
}

test("/api/health：D1・R2 の binding がない Worker でも例外で 500 にせず、503 で届かない先を返す", async (t) => {
  captureLogs(t);
  const observed = await health({});
  assert.equal(observed.status, 503);
  assert.deepEqual(observed.body.checks, { database: "unreachable", files: "unreachable" });
});

const HANGING_CASES = [
  { name: "D1 が", hanging: ["database"] },
  { name: "R2 が", hanging: ["files"] },
  { name: "D1 と R2 の両方が", hanging: ["database", "files"] },
];

for (const { name, hanging } of HANGING_CASES) {
  test(`/api/health：${name}応答しないまま止まったときは、3秒たつまで待ち、3秒ちょうどで 503 と届かない先を返す`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const logs = captureLogs(t);
    const asked = { database: Promise.withResolvers(), files: Promise.withResolvers() };
    const answer = (dependency) => () => {
      asked[dependency].resolve();
      return hanging.includes(dependency) ? new Promise(() => {}) : Promise.resolve(null);
    };
    const pending = health({ DB: { prepare: () => ({ first: answer("database") }) }, FILES: { head: answer("files") } });
    await Promise.all([asked.database.promise, asked.files.promise]);
    t.mock.timers.tick(2_999);
    await nextTurn();
    assert.deepEqual(logs, [], "2.999秒ではまだ届かないと決めない");
    t.mock.timers.tick(1);
    await nextTurn();
    assertFailureLogs(logs, hanging);
    assert.ok(logs.every(({ entry }) => /HealthProbeDeadlineError/u.test(entry.error)));
    assertUnavailable(await pending, hanging);
  });
}

test("死活確認：同じ Worker では確かめ終えた結果を10秒使い回し、続けて呼んでも D1・R2 へは1回しか問い合わせない", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "health-reuse");
  captureLogs(t);
  const calls = { database: 0, files: 0 };
  const bindings = {
    DB: withOverrides(database, { prepare: (original) => (query) => { calls.database += 1; return original.prepare(query); } }),
    FILES: withOverrides(bucket, { head: (original) => (key) => { calls.files += 1; return original.head(key); } }),
  };
  let now = 1_000_000;
  const check = createHealthChecker({ clock: { epochMs: () => now } });
  await check(bindings);
  for (let index = 0; index < 20; index += 1) await check(bindings);
  now += 9_999;
  await check(bindings);
  assert.deepEqual(calls, { database: 1, files: 1 });
  now += 1;
  await check(bindings);
  assert.deepEqual(calls, { database: 2, files: 2 }, "10秒たったら確かめ直す");
});

test("健全性の契約：status は checks から決まり、食い違う形や古い版を受け付けない", () => {
  const states = ["ok", "unreachable"];
  for (const database of states) {
    for (const files of states) {
      const response = createHealthResponse({ database, files });
      assert.equal(response.status, database === "ok" && files === "ok" ? "ok" : "unavailable");
      assert.equal(isHealthResponse(response), true);
    }
  }
  const ok = createHealthResponse({ database: "ok", files: "ok" });
  assert.equal(isHealthResponse({ ...ok, status: "unavailable" }), false);
  assert.equal(isHealthResponse({ ...createHealthResponse({ database: "unreachable", files: "ok" }), status: "ok" }), false);
  assert.equal(isHealthResponse({ service: "api", status: "ok", version: 1 }), false);
  assert.equal(isHealthResponse({ ...ok, checks: { database: "ok" } }), false);
  assert.equal(isHealthResponse({ ...ok, checks: { database: "ok", files: "ok", mail: "ok" } }), false);
  assert.equal(isHealthResponse({ ...ok, checks: { database: "ok", files: "down" } }), false);
  assert.equal(isHealthResponse({ ...ok, extra: true }), false);
  assert.equal(isHealthResponse(null), false);
});

function scheduledRunLines(logs) {
  return logs.filter(({ entry }) => entry.event === "scheduled_run");
}

async function runScheduled(env, scheduledTime) {
  const { pending, context } = executionContext();
  worker.scheduled({ scheduledTime, cron: HOURLY, noRetry: () => {} }, { APP_ENV: "development", ...env }, context);
  assert.equal(pending.length, 1, "定期処理は1つの waitUntil にまとめる");
  return (await Promise.allSettled(pending))[0];
}

test("定期処理：すべて成功したときは、成功を示す scheduled_run を info で1行だけ出す", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-ok");
  const logs = captureLogs(t);
  const settled = await runScheduled({ DB: database, FILES: bucket }, Date.UTC(2026, 11, 26, 3));
  assert.equal(settled.status, "fulfilled");
  const lines = scheduledRunLines(logs);
  assert.equal(lines.length, 1);
  const [{ level, entry }] = lines;
  assert.equal(level, "info");
  assert.equal(typeof entry.duration_ms, "number");
  assert.deepEqual({ ...entry, duration_ms: 0 }, {
    event: "scheduled_run",
    cron: HOURLY,
    scheduled_time: Date.UTC(2026, 11, 26, 3),
    outcome: "succeeded",
    duration_ms: 0,
    tasks: RETENTION_TASKS,
    failed_tasks: [],
  });
});

test("定期処理：1つの処理が失敗したときは、失敗を示す scheduled_run を error で1行出し、どの処理かを failed_tasks に書き、run を失敗で終える", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-failed");
  const failing = failingQueries(database, (query) => query.includes("FROM deletion_jobs WHERE scope = 'account'"), () => new Error("D1_ERROR: deletion_jobs unavailable"));
  const logs = captureLogs(t);
  const settled = await runScheduled({ DB: failing, FILES: bucket }, Date.UTC(2026, 11, 26, 4));
  assert.equal(settled.status, "rejected");
  assert.equal(settled.reason.name, "ScheduledRunFailedError");
  assert.equal(settled.reason.message, "SCHEDULED_RUN_FAILED: account_deletion.purge", "reject の理由に D1 の文面を載せない");
  const lines = scheduledRunLines(logs);
  assert.equal(lines.length, 1);
  const [{ level, entry }] = lines;
  assert.equal(level, "error");
  assert.equal(entry.outcome, "failed");
  assert.deepEqual(entry.failed_tasks, ["account_deletion.purge"]);
  assert.deepEqual(entry.tasks, RETENTION_TASKS);
  assert.ok(logs.some(({ level: taskLevel, entry: task }) => taskLevel === "error" && task.event === "account_deletion.purge" && /deletion_jobs unavailable/u.test(task.error)));
});

test("定期処理：AI の実行を設定した Worker では ai_dispatch も同じ1行に含める", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-ai");
  const logs = captureLogs(t);
  const settled = await runScheduled({ DB: database, FILES: bucket, AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: SYNTHETIC_MAIL_CONFIG }, Date.UTC(2026, 11, 26, 5));
  assert.equal(settled.status, "fulfilled");
  assert.ok(!logs.some(({ entry }) => entry.event === "ai_worker_config_invalid"), "AI の設定は有効");
  const [{ level, entry }] = scheduledRunLines(logs);
  assert.equal(level, "info");
  assert.deepEqual(entry.failed_tasks, []);
  assert.deepEqual(entry.tasks, [...RETENTION_TASKS, "ai_dispatch"]);
});

test("定期処理：AI の実行だけが失敗しても run を失敗にし、ai_dispatch の行には例外の名前だけを出す", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-ai-failed");
  const failing = failingQueries(database, (query) => query.includes("FROM ai_dispatch_outbox AS o INNER JOIN ai_runs"), () => new Error("D1_ERROR: secret detail of outbox"));
  const logs = captureLogs(t);
  const settled = await runScheduled({ DB: failing, FILES: bucket, AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: SYNTHETIC_MAIL_CONFIG }, Date.UTC(2026, 11, 26, 6));
  assert.equal(settled.status, "rejected");
  assert.equal(settled.reason.message, "SCHEDULED_RUN_FAILED: ai_dispatch");
  const [{ level, entry }] = scheduledRunLines(logs);
  assert.equal(level, "error");
  assert.deepEqual(entry.failed_tasks, ["ai_dispatch"]);
  assert.deepEqual(entry.tasks, [...RETENTION_TASKS, "ai_dispatch"]);
  assert.deepEqual(logs.filter(({ entry: line }) => line.event === "ai_dispatch"), [{ level: "error", entry: { event: "ai_dispatch", error: "Error" } }]);
  assert.ok(!JSON.stringify(logs).includes("secret detail"));
});

test("定期処理の集計：処理のまとまりが予期せず投げても、まとまりの名前で数え、理由はまとまりの書き方で出し、所要時間は時計から測る", async (t) => {
  const logs = captureLogs(t);
  const times = [1_000, 1_250];
  const clock = { epochMs: () => times.shift() };
  const settled = await Promise.allSettled([runScheduledTasks({ scheduledTime: 7, cron: HOURLY }, [
    { name: "retention", run: async () => [{ task: "retention.scheduled", ok: true }], describe: () => "unused" },
    { name: "ai_dispatch", run: () => { throw new TypeError("runtime build failed"); }, describe: (error) => error.name },
  ], clock)]);
  assert.equal(settled[0].status, "rejected");
  assert.deepEqual(settled[0].reason.failedTasks, ["ai_dispatch.unexpected"]);
  assert.deepEqual(logs, [
    { level: "error", entry: { event: "ai_dispatch.unexpected", error: "TypeError" } },
    {
      level: "error",
      entry: { event: "scheduled_run", cron: HOURLY, scheduled_time: 7, outcome: "failed", duration_ms: 250, tasks: ["retention.scheduled", "ai_dispatch.unexpected"], failed_tasks: ["ai_dispatch.unexpected"] },
    },
  ]);
});
