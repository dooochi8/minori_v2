import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { deploymentContracts } from "../../../scripts/cloudflare-dev.mjs";
import worker from "../dist/index.js";
import { failingQueries, withOverrides } from "./helpers/failing-bindings.mjs";
import { withSetTimeoutHeld } from "./helpers/held-set-timeout.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { createWorkersLogs } from "./helpers/workers-logs.mjs";

const guide = await readFile(new URL("../../../docs/monitoring.md", import.meta.url), "utf8");
const ORIGIN = "http://minori.test";
const WORKER = deploymentContracts.production.workerName;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 11, 30, 3);
const MISSING_PATH = "/api/health-missing";
const COMPARISONS = { ">=": (value, limit) => value >= limit, "<": (value, limit) => value < limit };
const SYNTHETIC_MAIL = {
  AI_PUBLISHED_FEATURES: "mail",
  AI_FEATURE_CONFIG: JSON.stringify({ mail: {
    providerId: "synthetic", modelId: "synthetic-text", userCreditUnit: "generation_credit",
    reservedUserCredits: 2, reservedProviderCostJpyMicros: 100, userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
  } }),
};

function row(id, heading) {
  const section = guide.slice(guide.indexOf(`\n## ${heading}`));
  const line = section.split("\n").find((candidate) => candidate.startsWith(`| ${id} |`));
  assert.ok(line, `${heading}に ${id} の行がない`);
  return line;
}

function monitor(id) {
  const [, comparison, limit] = /`(>=|<) (\d+)` \|$/u.exec(row(id, "知らせる条件")) ?? [];
  const [, sql] = new RegExp(`\\n### ${id} [^\\n]*\\n\\n\`\`\`sql\\n([^\`]+)\\n\`\`\``, "u").exec(guide) ?? [];
  assert.ok(comparison && sql, `${id} の値か SQL を読めない`);
  assert.ok(!sql.trimEnd().endsWith(";"), "Cloudflare の custom SQL は末尾の ; を受け付けない");
  return { sql, alerts: (logs, now) => COMPARISONS[comparison](logs.value(sql, WORKER, now), Number(limit)) };
}

const monitors = { failed: monitor("MON-2"), stopped: monitor("MON-3"), serverErrors: monitor("MON-4"), ai: monitor("MON-5") };

async function linesDuring(t, run) {
  const lines = [];
  const restore = ["info", "warn", "error"].map((level) => t.mock.method(console, level, (line) => lines.push(JSON.parse(line))));
  await run();
  for (const mocked of restore) mocked.mock.restore();
  return lines;
}

async function scheduledLines(t, env, scheduledTime = START) {
  const pending = [];
  return linesDuring(t, async () => {
    worker.scheduled({ scheduledTime, cron: "0 * * * *", noRetry: () => {} }, { APP_ENV: "development", ...env }, { waitUntil: (promise) => pending.push(promise) });
    await Promise.allSettled(pending);
  });
}

async function request(t, path, env) {
  let response;
  await linesDuring(t, async () => {
    response = await withSetTimeoutHeld(t, () => worker.fetch(new Request(`${ORIGIN}${path}`), { APP_ENV: "development", ...env }, { waitUntil: () => {}, passThroughOnException: () => {}, props: {} }));
  });
  return response;
}

function writeAll(logs, timestamp, lines, scriptName = WORKER) {
  for (const line of lines) logs.write(scriptName, timestamp, line);
}

function invocation(response) {
  return { $workers: { event: { response: { status: response.status } } } };
}

test("監視の手順にメールアドレスと account の値を書いていない", () => {
  assert.doesNotMatch(guide, /[\w.+-]+@[\w-]+\.[\w.]+/u);
  assert.doesNotMatch(guide, /\b[a-f0-9]{32}\b/u);
});

test("MON-1：探す語は、D1 と R2 に届くときの /api/health にだけあり、失敗したときと試しの URL には無い", async (t) => {
  const [, keyword] = /応答に `([^`]+)` が無い/u.exec(row("MON-1", "知らせる条件")) ?? [];
  const [, trialPath] = /監視の URL を `([^`]+)`/u.exec(row("MON-1", "試す（開発環境）")) ?? [];
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-health");
  const unreachable = { DB: withOverrides(database, { prepare: () => () => { throw new Error("D1_ERROR"); } }), FILES: withOverrides(bucket, { head: () => async () => { throw new Error("R2"); } }) };
  const text = async (path, env) => (await request(t, path, env)).text();
  assert.ok((await text("/api/health", { DB: database, FILES: bucket })).includes(keyword));
  assert.ok((await text("/api/health", { DB: database, FILES: bucket, MAINTENANCE_MODE: "on" })).includes(keyword), "メンテナンス中は鳴らさない");
  assert.ok(!(await text("/api/health", { DB: unreachable.DB, FILES: bucket })).includes(keyword));
  assert.ok(!(await text("/api/health", { DB: database, FILES: unreachable.FILES })).includes(keyword));
  assert.ok(!(await text(trialPath, { DB: database, FILES: bucket })).includes(keyword));
});

test("MON-2：成功した回では鳴らず、手順のとおり形の違う鍵を入れた回で鳴る。失敗が毎時続く間は鳴り止まず、直って2時間で止む", async (t) => {
  const [, value, secret] = /`printf (\S+) \\\| W secret put (\S+)`/u.exec(row("MON-2", "試す（開発環境）")) ?? [];
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-scheduled");
  const logs = createWorkersLogs(t);
  const env = { DB: database, FILES: bucket };
  writeAll(logs, START, await scheduledLines(t, env));
  assert.equal(monitors.failed.alerts(logs, START + MINUTE), false);
  const failing = await scheduledLines(t, { ...env, [secret]: value });
  assert.deepEqual(failing.find((line) => line.event === "scheduled_run").failed_tasks, ["ai_keys.reencrypt"]);
  writeAll(logs, START, failing, deploymentContracts.development.workerName);
  assert.equal(monitors.failed.alerts(logs, START + MINUTE), false, "ほかの Worker の失敗は数えない");
  const failedAt = [START + HOUR + 40_000, START + 2 * HOUR + 5_000, START + 3 * HOUR + 50_000];
  const unwritten = [...failedAt];
  const hourly = monitors.failed.sql.replace("'2' HOUR", "'1' HOUR");
  let gapsWithHourlyRange = 0;
  for (let now = failedAt[0]; now <= failedAt[2] + 2 * HOUR; now += 5_000) {
    while (unwritten[0] <= now) writeAll(logs, unwritten.shift(), failing);
    assert.equal(monitors.failed.alerts(logs, now), true, `${(now - failedAt[0]) / 1_000}秒`);
    if (now <= failedAt[2] && logs.value(hourly, WORKER, now) === 0) gapsWithHourlyRange += 1;
  }
  assert.ok(gapsWithHourlyRange > 0, "範囲が1時間だと、毎時の失敗の間で鳴り止む");
  assert.equal(monitors.failed.alerts(logs, failedAt[2] + 2 * HOUR + MINUTE), false);
});

test("MON-2：D1 の失敗で処理が1つ落ちた回でも鳴る", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-scheduled-d1");
  const failing = failingQueries(database, (query) => query.includes("FROM deletion_jobs WHERE scope = 'account'"), () => new Error("D1_ERROR"));
  const logs = createWorkersLogs(t);
  writeAll(logs, START, await scheduledLines(t, { DB: failing, FILES: bucket }));
  assert.equal(monitors.failed.alerts(logs, START + MINUTE), true);
});

test("MON-3：1回抜けただけでは鳴らず、3時間起動しなければ鳴る。メンテナンス中の回も動いた回に数え、手順の試しの SQL は必ず鳴る", async (t) => {
  const [, from, to] = /`(\w+)` を `(\w+)` に変える/u.exec(row("MON-3", "試す（開発環境）")) ?? [];
  const logs = createWorkersLogs(t);
  const [skipped] = await scheduledLines(t, { MAINTENANCE_MODE: "on" });
  assert.equal(skipped.outcome, "skipped");
  assert.equal(monitors.stopped.alerts(logs, START), true, "行が1つも無くても 0 として比べる");
  writeAll(logs, START, [skipped]);
  assert.equal(monitors.stopped.alerts(logs, START + 2 * HOUR), false);
  assert.equal(monitors.stopped.alerts(logs, START + 3 * HOUR + MINUTE), true);
  assert.ok(monitors.stopped.sql.includes(from));
  assert.ok(logs.value(monitors.stopped.sql.replace(from, to), WORKER, START) < 1);
});

test("MON-4：手順のとおりアプリを止めて呼ぶと鳴り、4xx と、死活確認だけの失敗では鳴らない", async (t) => {
  const trial = row("MON-4", "試す（開発環境）");
  const calls = /for i in ([\d ]+);/u.exec(trial)?.[1].trim().split(" ") ?? [];
  const [, path] = /"\$URL([^"]+)"/u.exec(trial) ?? [];
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-server-errors");
  const env = { DB: database, FILES: bucket };
  const quiet = createWorkersLogs(t);
  for (let index = 0; index < 20; index += 1) quiet.write(WORKER, START, invocation(await request(t, MISSING_PATH, env)));
  for (const minute of [0, 5, 10]) quiet.write(WORKER, START + minute * MINUTE, invocation(await request(t, "/api/health", {})));
  assert.equal(quiet.value(monitors.serverErrors.sql, WORKER, START + 14 * MINUTE), 3);
  assert.equal(monitors.serverErrors.alerts(quiet, START + 14 * MINUTE), false);
  const logs = createWorkersLogs(t);
  for (const _ of calls) logs.write(WORKER, START, invocation(await request(t, path, { ...env, MAINTENANCE_MODE: "on" })));
  assert.equal(monitors.serverErrors.alerts(logs, START + MINUTE), true);
  assert.equal(monitors.serverErrors.alerts(logs, START + 16 * MINUTE), false);
});

test("MON-5：実際の ai_dispatch の行を数え、失敗・結果不明・内部の失敗の合計が5件で鳴る", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-ai");
  const line = (await scheduledLines(t, { DB: database, FILES: bucket, ...SYNTHETIC_MAIL })).find((entry) => entry.event === "ai_dispatch");
  for (const [, key] of monitors.ai.sql.matchAll(/'counts\.(\w+)'/gu)) assert.equal(line.counts[key], 0, `ai_dispatch の行に counts.${key} が無い`);
  const withCounts = (counts) => ({ ...line, counts: { ...line.counts, ...counts } });
  const logs = createWorkersLogs(t);
  assert.equal(monitors.ai.alerts(logs, START), false);
  writeAll(logs, START, [withCounts({ completed: 50, contended: 9 }), withCounts({ failed: 2, unknown: 1, error: 1 })]);
  assert.equal(monitors.ai.alerts(logs, START + MINUTE), false);
  writeAll(logs, START + MINUTE, [withCounts({ unknown: 1 })]);
  assert.equal(monitors.ai.alerts(logs, START + 2 * MINUTE), true);
});
