import assert from "node:assert/strict";
import test from "node:test";

import {
  USAGE_AND_AUDIT_RETENTION_DAYS,
  purgeExpiredUsageAndAuditLogs,
  usageAndAuditRetentionCutoffMs,
} from "../dist/domain/retention/usage-audit-logs.js";
import { ARTIFACT_USAGE_EVENTS } from "../dist/domain/kpi/artifact-usage.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-12-17T03:00:00.000Z");
const AGE_730_DAYS = NOW - 730 * DAY_MS;
const AGE_JUST_OVER_730_DAYS = AGE_730_DAYS - 1;
const AGE_731_DAYS = NOW - 731 * DAY_MS;
const AGE_729_DAYS = NOW - 729 * DAY_MS;

async function insertArtifactUsage(database, artifactId, event, occurredAtMs) {
  await database.prepare("INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES ('garden-a', ?, ?, 'mail', ?)")
    .bind(artifactId, event, occurredAtMs).run();
}

async function insertAuditLog(database, id, createdAtMs) {
  await database.prepare("INSERT INTO audit_logs (id, organization_id, actor_user_id, action, created_at_ms) VALUES (?, 'garden-a', 'user-a', 'membership.role_changed', ?)")
    .bind(id, createdAtMs).run();
}

async function insertOperatorAuditLog(database, id, createdAtMs) {
  await database.prepare("INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES (?, 'operator-a', 'ops.overview.view', ?)")
    .bind(id, createdAtMs).run();
}

async function ids(database, table, column) {
  const { results } = await database.prepare(`SELECT ${column} AS id FROM ${table} ORDER BY ${column}`).all();
  return results.map((row) => row.id);
}

async function seedBoundaryRows(database) {
  const ages = { "d729": AGE_729_DAYS, "d730": AGE_730_DAYS, "d730-plus-1ms": AGE_JUST_OVER_730_DAYS, "d731": AGE_731_DAYS };
  for (const [label, at] of Object.entries(ages)) {
    for (const event of ARTIFACT_USAGE_EVENTS) await insertArtifactUsage(database, `artifact-${label}`, event, at);
    await insertAuditLog(database, `audit-${label}`, at);
    await insertOperatorAuditLog(database, `operator-${label}`, at);
  }
}

test("保存期間は730日で、境目はちょうど730日前の時刻", () => {
  assert.equal(USAGE_AND_AUDIT_RETENTION_DAYS, 730);
  assert.equal(usageAndAuditRetentionCutoffMs(NOW), AGE_730_DAYS);
});

test("730日目の行は残し、730日を過ぎた行と731日目の行は利用記録・園の監査・運営の監査のどれからも消す", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "usage-audit-retention");
  await seedBoundaryRows(database);

  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW), { artifactUsageEvents: 8, auditLogs: 2, operatorAuditLogs: 2, rounds: 1 });

  assert.deepEqual(await ids(database, "artifact_usage_events", "artifact_id || ':' || event"), [
    "artifact-d729:copy",
    "artifact-d729:generated",
    "artifact-d729:save",
    "artifact-d729:share",
    "artifact-d730:copy",
    "artifact-d730:generated",
    "artifact-d730:save",
    "artifact-d730:share",
  ]);
  assert.deepEqual(await ids(database, "audit_logs", "id"), ["audit-d729", "audit-d730"]);
  assert.deepEqual(await ids(database, "operator_audit_logs", "id"), ["operator-d729", "operator-d730"]);

  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW), { artifactUsageEvents: 0, auditLogs: 0, operatorAuditLogs: 0, rounds: 1 }, "再実行しても同じ状態");
  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW + 1), { artifactUsageEvents: 4, auditLogs: 1, operatorAuditLogs: 1, rounds: 1 }, "1ミリ秒後には730日目の行も期限を過ぎる");
});

test("上限の件数ずつ消し、残りがあれば次の回で続ける", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "usage-audit-retention-rounds");
  for (const index of [1, 2, 3]) {
    await insertArtifactUsage(database, `artifact-${index}`, "share", AGE_731_DAYS);
    await insertAuditLog(database, `audit-${index}`, AGE_731_DAYS);
  }
  await insertOperatorAuditLog(database, "operator-1", AGE_731_DAYS);

  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 2, rounds: 1 }), { artifactUsageEvents: 2, auditLogs: 2, operatorAuditLogs: 1, rounds: 1 });
  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 2, rounds: 5 }), { artifactUsageEvents: 1, auditLogs: 1, operatorAuditLogs: 0, rounds: 1 });
  assert.deepEqual(await ids(database, "artifact_usage_events", "artifact_id"), []);
  assert.deepEqual(await ids(database, "audit_logs", "id"), []);
});

test("1回の呼び出しで上限の件数ずつ繰り返し、回数の上限で止まったら残りは次の定時処理に回す", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "usage-audit-retention-loop");
  for (const index of [1, 2, 3]) await insertAuditLog(database, `audit-${index}`, AGE_731_DAYS);

  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 1, rounds: 2 }), { artifactUsageEvents: 0, auditLogs: 2, operatorAuditLogs: 0, rounds: 2 });
  assert.deepEqual(await ids(database, "audit_logs", "id"), ["audit-3"]);
  assert.deepEqual(await purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 1, rounds: 5 }), { artifactUsageEvents: 0, auditLogs: 1, operatorAuditLogs: 0, rounds: 2 });
  assert.deepEqual(await ids(database, "audit_logs", "id"), []);
});

test("消す種類の一覧は、データベースが受け付ける種類の一覧と同じ", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "usage-audit-retention-events");
  const { sql } = await database.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'artifact_usage_events'").first();
  const accepted = /"event" IN \(([^)]*)\)/u.exec(sql)?.[1].split(",").map((value) => value.trim().replaceAll("'", ""));
  assert.deepEqual([...ARTIFACT_USAGE_EVENTS].sort(), accepted?.sort());
});

test("上限と時刻が不正なら何も消さずに失敗する", async (t) => {
  const { database } = await createMigratedLocalStorage(t, "usage-audit-retention-invalid");
  await insertAuditLog(database, "audit-old", AGE_731_DAYS);
  await assert.rejects(purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 0, rounds: 1 }), RangeError);
  await assert.rejects(purgeExpiredUsageAndAuditLogs(database, NOW, { rows: 1, rounds: 0 }), RangeError);
  await assert.rejects(purgeExpiredUsageAndAuditLogs(database, Number.NaN), RangeError);
  assert.deepEqual(await ids(database, "audit_logs", "id"), ["audit-old"]);
});

test("定時処理で期限切れの利用記録と監査ログを消し、件数だけを記録する", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "usage-audit-retention-scheduled");
  await seedBoundaryRows(database);
  const logs = [];
  t.mock.method(console, "info", (line) => logs.push(JSON.parse(line)));
  t.mock.method(console, "error", (line) => logs.push(JSON.parse(line)));

  await runScheduledRetention({ DB: database, FILES: bucket }, NOW);

  assert.deepEqual(logs.find((entry) => entry.event === "retention.usage_audit_logs"), {
    event: "retention.usage_audit_logs",
    artifactUsageEvents: 8,
    auditLogs: 2,
    operatorAuditLogs: 2,
    rounds: 1,
  });
  assert.deepEqual(await ids(database, "audit_logs", "id"), ["audit-d729", "audit-d730"]);
  assert.deepEqual(await ids(database, "operator_audit_logs", "id"), ["operator-d729", "operator-d730"]);
  assert.deepEqual([...new Set(await ids(database, "artifact_usage_events", "artifact_id"))], ["artifact-d729", "artifact-d730"]);
});
