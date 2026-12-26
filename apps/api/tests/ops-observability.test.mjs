import assert from "node:assert/strict";
import test from "node:test";

import { HEALTH_CONTRACT_VERSION, createHealthResponse, isHealthResponse } from "@minori/contracts";

import worker from "../dist/index.js";
import { HEALTH_FILES_PROBE_KEY } from "../dist/transport/health/check.js";
import { SCHEDULED_RUN_EVENT, runScheduledTasks } from "../dist/transport/scheduled-run.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const origin = "http://minori.test";
const executionContext = () => {
  const pending = [];
  return { pending, context: { waitUntil: (promise) => pending.push(promise), passThroughOnException: () => {}, props: {} } };
};

function captureLogs(t) {
  const lines = [];
  for (const level of ["log", "info", "warn", "error"]) {
    t.mock.method(console, level, (line) => lines.push({ level, entry: JSON.parse(line) }));
  }
  return lines;
}

function unreachableDatabase(database) {
  return new Proxy(database, {
    get(target, property) {
      if (property === "prepare") return () => { throw new Error("D1_ERROR: Network connection lost."); };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function unreachableBucket(bucket) {
  return new Proxy(bucket, {
    get(target, property) {
      if (property === "head") return async () => { throw new Error("R2 head: We encountered an internal error."); };
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function health(env) {
  const { context } = executionContext();
  const response = await worker.fetch(new Request(`${origin}/api/health`), { APP_ENV: "development", ...env }, context);
  return { status: response.status, cacheControl: response.headers.get("cache-control"), body: await response.json() };
}

test("/api/health：D1 と R2 の両方に届くときは 200 で、両方 ok を返し、キャッシュさせない", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "health-ok");
  const logs = captureLogs(t);
  const observed = await health({ DB: database, FILES: bucket });
  assert.equal(observed.status, 200);
  assert.equal(observed.cacheControl, "no-store");
  assert.deepEqual(observed.body, { service: "api", status: "ok", version: HEALTH_CONTRACT_VERSION, checks: { database: "ok", files: "ok" } });
  assert.equal(isHealthResponse(observed.body), true);
  assert.deepEqual(logs, []);
  assert.equal(await bucket.head(HEALTH_FILES_PROBE_KEY), null, "到達確認は R2 に物を書かない");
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
    const observed = await health({
      DB: broken.includes("database") ? unreachableDatabase(database) : database,
      FILES: broken.includes("files") ? unreachableBucket(bucket) : bucket,
    });
    assert.equal(observed.status, 503);
    assert.equal(observed.cacheControl, "no-store");
    assert.deepEqual(observed.body, {
      service: "api",
      status: "unavailable",
      version: HEALTH_CONTRACT_VERSION,
      checks: { database: broken.includes("database") ? "unreachable" : "ok", files: broken.includes("files") ? "unreachable" : "ok" },
    });
    assert.equal(isHealthResponse(observed.body), true);
    assert.deepEqual(logs.map(({ level, entry }) => [level, entry.event, entry.dependency]), broken.map((dependency) => ["error", "health_check_failed", dependency]));
    assert.ok(logs.every(({ entry }) => typeof entry.error === "string" && entry.error.length > 0));
  });
}

test("/api/health：D1・R2 の binding がない Worker でも例外で 500 にせず、503 で届かない先を返す", async (t) => {
  captureLogs(t);
  const observed = await health({});
  assert.equal(observed.status, 503);
  assert.deepEqual(observed.body.checks, { database: "unreachable", files: "unreachable" });
});

test("/api/health：メンテナンス中も止めずに D1・R2 への到達を返す", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "health-maintenance");
  const observed = await health({ DB: database, FILES: bucket, MAINTENANCE_MODE: "on" });
  assert.equal(observed.status, 200);
  assert.equal(observed.body.status, "ok");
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
  return logs.filter(({ entry }) => entry.event === SCHEDULED_RUN_EVENT);
}

const RETENTION_TASKS = ["retention.scheduled", "retention.history_titles", "retention.feedback_snapshots", "account_deletion.purge", "retention.usage_audit_logs"];

test("定期処理：すべて成功したときは、成功を示す scheduled_run を info で1行だけ出す", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-ok");
  const logs = captureLogs(t);
  const { pending, context } = executionContext();
  worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 26, 3), cron: "0 * * * *", noRetry: () => {} }, { DB: database, FILES: bucket, APP_ENV: "development" }, context);
  assert.equal(pending.length, 1, "定期処理は1つの waitUntil にまとめる");
  await Promise.all(pending);
  const lines = scheduledRunLines(logs);
  assert.equal(lines.length, 1);
  const [{ level, entry }] = lines;
  assert.equal(level, "info");
  assert.equal(typeof entry.duration_ms, "number");
  assert.deepEqual({ ...entry, duration_ms: 0 }, {
    event: SCHEDULED_RUN_EVENT,
    outcome: "succeeded",
    cron: "0 * * * *",
    scheduled_time: Date.UTC(2026, 11, 26, 3),
    duration_ms: 0,
    tasks: RETENTION_TASKS,
    failed_tasks: [],
  });
});

test("定期処理：1つの処理が失敗したときは、失敗を示す scheduled_run を error で1行出し、どの処理かを failed_tasks に書き、run を失敗で終える", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-failed");
  const failing = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (query) => {
          if (query.includes("FROM deletion_jobs WHERE scope = 'account'")) throw new Error("D1_ERROR: deletion_jobs unavailable");
          return target.prepare(query);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const logs = captureLogs(t);
  const { pending, context } = executionContext();
  worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 26, 4), cron: "0 * * * *", noRetry: () => {} }, { DB: failing, FILES: bucket, APP_ENV: "development" }, context);
  const [settled] = await Promise.allSettled(pending);
  assert.equal(settled.status, "rejected", "Cloudflare の Cron Events でも失敗として数えられる");
  assert.match(String(settled.reason), /deletion_jobs unavailable/u);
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
  const { pending, context } = executionContext();
  const env = {
    DB: database, FILES: bucket, APP_ENV: "development",
    AI_PUBLISHED_FEATURES: "mail",
    AI_FEATURE_CONFIG: JSON.stringify({ mail: {
      providerId: "synthetic", modelId: "synthetic-text", userCreditUnit: "generation_credit",
      reservedUserCredits: 2, reservedProviderCostJpyMicros: 100, userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
    } }),
  };
  worker.scheduled({ scheduledTime: Date.UTC(2026, 11, 26, 5), cron: "0 * * * *", noRetry: () => {} }, env, context);
  await Promise.all(pending);
  assert.ok(!logs.some(({ entry }) => entry.event === "ai_worker_config_invalid"), "AI の設定は有効");
  const [{ level, entry }] = scheduledRunLines(logs);
  assert.equal(level, "info");
  assert.deepEqual(entry.failed_tasks, []);
  assert.deepEqual(entry.tasks, [...RETENTION_TASKS, "ai_dispatch"]);
});

test("定期処理の集計：処理のまとまりが予期せず投げても scheduled.unexpected として1行に数え、所要時間は時計から測る", async (t) => {
  const logs = captureLogs(t);
  const times = [1_000, 1_250];
  const clock = { epochMs: () => times.shift() };
  const unexpected = new Error("boom");
  await assert.rejects(runScheduledTasks({ scheduledTime: 7, cron: "0 * * * *" }, [
    async () => [{ task: "first", ok: true }],
    () => { throw unexpected; },
    async () => [{ task: "last", ok: false, error: new Error("last failed") }],
  ], clock), (error) => error === unexpected);
  assert.deepEqual(logs, [{
    level: "error",
    entry: { event: SCHEDULED_RUN_EVENT, outcome: "failed", cron: "0 * * * *", scheduled_time: 7, duration_ms: 250, tasks: ["first", "scheduled.unexpected", "last"], failed_tasks: ["scheduled.unexpected", "last"] },
  }]);
});
