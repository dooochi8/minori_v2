import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { deploymentContracts } from "../../../scripts/cloudflare-dev.mjs";
import worker from "../dist/index.js";
import { TEXT_FEATURES, createWorkerFixture, featureConfig, runsPath } from "./helpers/ai-worker-fixture.mjs";
import { captureLogs } from "./helpers/captured-logs.mjs";
import { failingQueries, unreachableBucket, unreachableDatabase } from "./helpers/failing-bindings.mjs";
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
const SYNTHETIC_MAIL = { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig() }) };

function row(id, heading) {
  const section = guide.slice(guide.indexOf(`\n## ${heading}`));
  const line = section.split("\n").find((candidate) => candidate.startsWith(`| ${id} |`));
  assert.ok(line, `${heading}に ${id} の行がない`);
  return line;
}

function readFrom(id, heading, pattern, name) {
  const found = pattern.exec(row(id, heading));
  assert.ok(found, `「${heading}」の ${id} の行から${name}を読めない（この試験の読み取り ${pattern} に合う形で書く）`);
  return found.slice(1);
}

function monitor(id) {
  const [minutes, hours] = readFrom(id, "知らせる条件", /\| (?:(\d+)分|(\d+)時間) \|/u, "範囲");
  const rangeMs = minutes === undefined ? Number(hours) * HOUR : Number(minutes) * MINUTE;
  const [comparison, limit] = readFrom(id, "知らせる条件", /`(>=|<) (\d+)` \|$/u, "知らせる値");
  const [, sql] = new RegExp(`\\n### ${id} [^\\n]*\\n\\n\`\`\`sql\\n([^\`]+)\\n\`\`\``, "u").exec(guide) ?? [];
  assert.ok(sql, `「### ${id} …」の見出しの下に SQL が無い`);
  assert.ok(!sql.trimEnd().endsWith(";"), "Cloudflare の custom SQL は末尾の ; を受け付けない");
  const [, amount, unit] = /INTERVAL '(\d+)' (MINUTE|HOUR)/u.exec(sql) ?? [];
  assert.equal(Number(amount) * (unit === "HOUR" ? HOUR : MINUTE), rangeMs, `${id} の表の範囲と SQL の範囲が違う`);
  return { sql, rangeMs, alerts: (logs, now) => COMPARISONS[comparison](logs.value(sql, WORKER, now), Number(limit)) };
}

const monitors = { failed: monitor("MON-2"), stopped: monitor("MON-3"), serverErrors: monitor("MON-4"), ai: monitor("MON-5"), aiStart: monitor("MON-7") };

async function scheduledLines(t, env, scheduledTime = START) {
  const lines = captureLogs(t);
  const pending = [];
  worker.scheduled({ scheduledTime, cron: "0 * * * *", noRetry: () => {} }, { APP_ENV: "development", ...env }, { waitUntil: (promise) => pending.push(promise) });
  await Promise.allSettled(pending);
  return lines.map(({ entry }) => entry);
}

function request(t, path, env) {
  captureLogs(t);
  return withSetTimeoutHeld(t, () => worker.fetch(new Request(`${ORIGIN}${path}`), { APP_ENV: "development", ...env }, { waitUntil: () => {}, passThroughOnException: () => {}, props: {} }));
}

function writeAll(logs, timestamp, lines, scriptName = WORKER) {
  for (const line of lines) logs.write(scriptName, timestamp, line);
}

function invocation(response) {
  return { $workers: { eventType: "fetch", outcome: "ok", event: { response: { status: response.status } } } };
}

function killedInvocation(eventType, outcome) {
  return { $workers: { eventType, outcome, event: {} } };
}

test("監視の手順にメールアドレスと account の値を書いていない", () => {
  assert.doesNotMatch(guide, /[\w.+-]+@[\w-]+\.[\w.]+/u);
  assert.doesNotMatch(guide, /\b[a-f0-9]{32}\b/u);
});

test("どの Monitor も、本番の Worker の行だけを、範囲の間だけ数える", (t) => {
  const counted = {
    failed: { event: "scheduled_run", outcome: "failed" },
    stopped: { event: "scheduled_run", outcome: "succeeded" },
    serverErrors: invocation({ status: 503 }),
    ai: { event: "ai_dispatch", counts: { failed: 1, unknown: 0, error: 0 } },
    aiStart: { event: "ai_dispatch_failed", error: "Error" },
  };
  for (const [name, entry] of Object.entries(counted)) {
    const { sql, rangeMs } = monitors[name];
    const logs = createWorkersLogs(t);
    logs.write(deploymentContracts.development.workerName, START, entry);
    logs.write(WORKER, START, entry, "f".repeat(32));
    logs.write(WORKER, START, { event: "unrelated", outcome: "failed" });
    assert.equal(logs.value(sql, WORKER, START), 0, `${name}: ほかの Worker・account・event`);
    logs.write(WORKER, START, entry);
    assert.equal(logs.value(sql, WORKER, START + rangeMs), 1, name);
    assert.equal(logs.value(sql, WORKER, START + rangeMs + 1), 0, `${name}: 範囲の外`);
  }
});

test("MON-1：探す語は、D1 と R2 に届くときの /api/health にだけあり、失敗したときと試しの URL には無い", async (t) => {
  const [keyword] = readFrom("MON-1", "知らせる条件", /応答に `([^`]+)` が無い/u, "探す語");
  const [trialPath] = readFrom("MON-1", "試す（開発環境）", /監視の URL を `([^`]+)`/u, "試しの URL");
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-health");
  const text = async (path, env) => (await request(t, path, env)).text();
  assert.ok((await text("/api/health", { DB: database, FILES: bucket })).includes(keyword));
  assert.ok((await text("/api/health", { DB: database, FILES: bucket, MAINTENANCE_MODE: "on" })).includes(keyword), "メンテナンス中は鳴らさない");
  assert.ok(!(await text("/api/health", { DB: unreachableDatabase(database), FILES: bucket })).includes(keyword));
  assert.ok(!(await text("/api/health", { DB: database, FILES: unreachableBucket(bucket) })).includes(keyword));
  assert.ok(!(await text(trialPath, { DB: database, FILES: bucket })).includes(keyword));
});

test("MON-2：成功した回では鳴らず、手順のとおり形の違う鍵を入れた回で鳴る。失敗が毎時続く間は鳴り止まず、直って2時間で止む", async (t) => {
  const [value, secret] = readFrom("MON-2", "試す（開発環境）", /`printf (\S+) \\\| W secret put (\S+)`/u, "入れる鍵");
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-scheduled");
  const logs = createWorkersLogs(t);
  const env = { DB: database, FILES: bucket };
  writeAll(logs, START, await scheduledLines(t, env));
  assert.equal(monitors.failed.alerts(logs, START + MINUTE), false);
  const failing = await scheduledLines(t, { ...env, [secret]: value });
  assert.deepEqual(failing.find((line) => line.event === "scheduled_run").failed_tasks, ["ai_keys.reencrypt"]);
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

test("MON-2：scheduled_run の行を出す前に打ち切られた回でも鳴る", (t) => {
  for (const outcome of ["exception", "exceededCpu", "exceededMemory", "canceled"]) {
    const logs = createWorkersLogs(t);
    logs.write(WORKER, START, killedInvocation("scheduled", "ok"));
    logs.write(WORKER, START, killedInvocation("fetch", outcome));
    assert.equal(monitors.failed.alerts(logs, START), false);
    logs.write(WORKER, START, killedInvocation("scheduled", outcome));
    assert.equal(monitors.failed.alerts(logs, START), true, outcome);
  }
});

test("MON-3：1回抜けただけでは鳴らず、3時間起動しなければ鳴る。メンテナンス中の回も動いた回に数え、手順の試しの SQL は必ず鳴る", async (t) => {
  const [from, to] = readFrom("MON-3", "試す（開発環境）", /`(\w+)` を `(\w+)` に変える/u, "SQL の変え方");
  const logs = createWorkersLogs(t);
  const [skipped] = await scheduledLines(t, { MAINTENANCE_MODE: "on" });
  assert.equal(skipped.outcome, "skipped");
  assert.equal(monitors.stopped.alerts(logs, START), true, "行が1つも無くても 0 として比べる");
  writeAll(logs, START, [skipped]);
  assert.equal(monitors.stopped.alerts(logs, START + 2 * HOUR + MINUTE), false);
  assert.equal(monitors.stopped.alerts(logs, START + 3 * HOUR + MINUTE), true);
  assert.ok(monitors.stopped.sql.includes(from));
  assert.ok(logs.value(monitors.stopped.sql.replace(from, to), WORKER, START) < 1);
});

test("MON-4：手順のとおりアプリを止めて呼ぶと鳴り、4xx と、死活確認だけの失敗では鳴らない", async (t) => {
  const [times] = readFrom("MON-4", "試す（開発環境）", /for i in ([\d ]+);/u, "呼ぶ回数");
  const [path] = readFrom("MON-4", "試す（開発環境）", /"\$URL([^"]+)"/u, "呼ぶ URL");
  const { database, bucket } = await createMigratedLocalStorage(t, "monitoring-server-errors");
  const env = { DB: database, FILES: bucket };
  const quiet = createWorkersLogs(t);
  for (let index = 0; index < 20; index += 1) quiet.write(WORKER, START, invocation(await request(t, MISSING_PATH, env)));
  const [checkMinutes] = readFrom("MON-1", "知らせる条件", /\| (\d+)分ごと \|/u, "間隔");
  const { rangeMs } = monitors.serverErrors;
  const checks = rangeMs / (Number(checkMinutes) * MINUTE) + 1;
  for (let index = 0; index < checks; index += 1) quiet.write(WORKER, START + index * Number(checkMinutes) * MINUTE, invocation(await request(t, "/api/health", {})));
  assert.equal(quiet.value(monitors.serverErrors.sql, WORKER, START + rangeMs), 4);
  assert.equal(monitors.serverErrors.alerts(quiet, START + rangeMs), false);
  const logs = createWorkersLogs(t);
  for (const _ of times.split(" ")) logs.write(WORKER, START, invocation(await request(t, path, { ...env, MAINTENANCE_MODE: "on" })));
  assert.equal(monitors.serverErrors.alerts(logs, START + MINUTE), true);
  assert.equal(monitors.serverErrors.alerts(logs, START + 16 * MINUTE), false);
});

test("MON-4：応答の status が残らずに打ち切られた要求も数え、利用者が閉じただけの要求と定期処理の失敗は数えない", (t) => {
  const logs = createWorkersLogs(t);
  logs.write(WORKER, START, killedInvocation("scheduled", "exception"));
  for (let index = 0; index < 20; index += 1) logs.write(WORKER, START, killedInvocation("fetch", "canceled"));
  assert.equal(logs.value(monitors.serverErrors.sql, WORKER, START), 0);
  for (const outcome of ["exception", "exceededCpu", "exceededMemory"]) logs.write(WORKER, START, killedInvocation("fetch", outcome));
  assert.equal(logs.value(monitors.serverErrors.sql, WORKER, START), 3);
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

test("MON-7：受付の直後の実行が D1 の失敗で落ちたときの行を数え、5件で鳴る", async (t) => {
  const fixture = await createWorkerFixture(t, SYNTHETIC_MAIL);
  const cookie = await fixture.addOwner("monitoring@example.test");
  const failing = failingQueries(fixture.database, (query) => query.includes("FROM ai_dispatch_outbox AS o INNER JOIN ai_runs"), () => new Error("D1_ERROR"));
  const captured = captureLogs(t);
  const accepted = await fixture.call(runsPath, { cookie, key: "monitoring-ai-start-0001", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } }, { ...fixture.env, DB: failing });
  assert.equal(accepted.status, 202, "受付は成功し、応答の status では気付けない");
  await fixture.settle();
  const lines = captured.map(({ entry }) => entry);
  const logs = createWorkersLogs(t);
  for (let index = 0; index < 4; index += 1) writeAll(logs, START, lines);
  assert.equal(logs.value(monitors.aiStart.sql, WORKER, START), 4);
  assert.equal(monitors.aiStart.alerts(logs, START), false);
  writeAll(logs, START, lines);
  assert.equal(monitors.aiStart.alerts(logs, START), true);
});
