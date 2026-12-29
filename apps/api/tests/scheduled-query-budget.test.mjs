import assert from "node:assert/strict";
import test from "node:test";

import { EXPIRED_BODY_PURGE_LIMIT, EXPIRED_BODY_PURGE_ROUNDS } from "../dist/domain/retention/expired-bodies.js";
import { HISTORY_TITLE_PURGE_LIMIT, HISTORY_TITLE_PURGE_ROUNDS } from "../dist/domain/retention/history-titles.js";
import { USAGE_AND_AUDIT_PURGE_LIMIT, USAGE_AND_AUDIT_PURGE_ROUNDS } from "../dist/domain/retention/usage-audit-logs.js";
import { startScheduledRun } from "../dist/transport/scheduled-worker.js";
import { randomEncryptionKey } from "./helpers/ai-keys-fixture.mjs";
import { featureConfig } from "./helpers/ai-worker-fixture.mjs";
import { DAY_MS, insertPolicy, iso } from "./helpers/conversation-bodies.mjs";
import { withOverrides } from "./helpers/failing-bindings.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { insertOrganizationAiKey } from "./helpers/organization-ai-key.mjs";

const FREE_PLAN_QUERIES_PER_INVOCATION = 50;
const NOW = Date.parse("2027-12-31T15:00:00.000Z");
const EXPIRED_AT = iso(NOW - DAY_MS);
const CREATED_AT = iso(NOW - 366 * DAY_MS);
const DUE_POLICIES = 12;
const DUE_ACCOUNTS = 12;
const OUTDATED_KEYS = 12;
const ENCRYPTION_KEYS = { AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(), AI_KEY_ENCRYPTION_KEY_V2: randomEncryptionKey() };

function countQueries(database) {
  const counter = { queries: 0 };
  const executed = new Set(["first", "all", "run", "raw"]);
  const originals = new WeakMap();
  const wrapStatement = (statement) => {
    const wrapped = new Proxy(statement, {
      get(target, property) {
        if (property === "bind") return (...values) => wrapStatement(target.bind(...values));
        const value = Reflect.get(target, property);
        if (typeof value !== "function") return value;
        return (...args) => {
          if (executed.has(property)) counter.queries += 1;
          return value.apply(target, args);
        };
      },
    });
    originals.set(wrapped, statement);
    return wrapped;
  };
  const counted = withOverrides(database, {
    prepare: (original) => (query) => wrapStatement(original.prepare(query)),
    batch: (original) => (statements) => {
      counter.queries += 1;
      return original.batch(statements.map((statement) => originals.get(statement)));
    },
    exec: () => () => assert.fail("定時処理は exec を使わない"),
    withSession: () => () => assert.fail("定時処理は withSession を使わない"),
  });
  return { counter, database: counted };
}

const numbered = (count, select) => `WITH RECURSIVE number(n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM number WHERE n < ${count}) ${select}`;

async function seedBacklog(database) {
  const runs = Math.max(EXPIRED_BODY_PURGE_LIMIT * EXPIRED_BODY_PURGE_ROUNDS, HISTORY_TITLE_PURGE_LIMIT * HISTORY_TITLE_PURGE_ROUNDS) + 1;
  const logs = USAGE_AND_AUDIT_PURGE_LIMIT * USAGE_AND_AUDIT_PURGE_ROUNDS + 1;
  const range = (count, build) => Array.from({ length: count }, (_, index) => build(index + 1));
  await database.batch([
    database.prepare(numbered(runs, `INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
      SELECT 'run-' || n, 'garden-a', 'user-a', 'mail', 'run', 'key-' || n, 'fingerprint', 'succeeded', 'settled', 'result-' || n, ?1, ?1 FROM number`)).bind(CREATED_AT),
    database.prepare(numbered(runs, `INSERT INTO ai_run_inputs (run_id, organization_id, user_id, input_json, retention_expires_at, created_at)
      SELECT 'run-' || n, 'garden-a', 'user-a', '{}', ?1, ?2 FROM number`)).bind(EXPIRED_AT, CREATED_AT),
    database.prepare(numbered(runs, `INSERT INTO ai_run_history_preferences (run_id, organization_id, user_id, title, updated_at)
      SELECT 'run-' || n, 'garden-a', 'user-a', '題', ?1 FROM number`)).bind(CREATED_AT),
    database.prepare(numbered(logs, `INSERT INTO audit_logs (id, organization_id, actor_user_id, action, created_at_ms)
      SELECT 'audit-' || n, 'garden-a', 'user-a', 'membership.role_changed', ?1 FROM number`)).bind(NOW - 731 * DAY_MS),
    ...range(DUE_POLICIES, (index) => insertPolicy(database, { organizationId: `garden-due-${index}`, days: 365, pendingDays: 30, effectiveAt: NOW - DAY_MS })).flat(),
    ...range(DUE_ACCOUNTS, (index) => database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?1, ?1 || '@example.test', 1, 1, 1)").bind(`leaver-${index}`)),
    ...range(DUE_ACCOUNTS, (index) => database.prepare("INSERT INTO deletion_jobs (id, scope, user_id, idempotency_key, status, requested_at_ms, purge_at_ms) VALUES (?1, 'account', ?2, ?1, 'pending', ?3, ?4)")
      .bind(`account-deletion-job-${index}`, `leaver-${index}`, NOW - 31 * DAY_MS, NOW - DAY_MS)),
    database.prepare("CREATE TRIGGER refuse_account_purge BEFORE DELETE ON user BEGIN SELECT RAISE(ABORT, 'refused'); END"),
  ]);
  const addKey = async (organizationId, encryptionKeys) => {
    await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, 1)").bind(organizationId).run();
    await insertOrganizationAiKey(database, encryptionKeys, { organizationId, apiKey: "AIzaSyntheticKey", now: NOW });
  };
  const { AI_KEY_ENCRYPTION_KEY_V1 } = ENCRYPTION_KEYS;
  for (let index = 1; index <= OUTDATED_KEYS; index += 1) await addKey(`garden-key-${index}`, { AI_KEY_ENCRYPTION_KEY_V1 });
  await addKey("garden-key-current", ENCRYPTION_KEYS);
}

test("定時処理は、片付ける物がどの処理にも上限より多くたまっていても、1回の起動の D1 の問い合わせを無料プランの50回に収める", async (t) => {
  const { database, bucket } = await createMigratedLocalStorage(t, "scheduled-query-budget");
  await seedBacklog(database);
  const logs = [];
  for (const level of ["info", "warn", "error"]) t.mock.method(console, level, (line) => logs.push(JSON.parse(line)));
  const counted = countQueries(database);
  const pending = [];

  startScheduledRun({ scheduledTime: NOW, cron: "0 * * * *" }, {
    APP_ENV: "development", DB: counted.database, FILES: bucket, ...ENCRYPTION_KEYS,
    AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig() }),
  }, { waitUntil: (promise) => pending.push(promise) });
  await Promise.allSettled(pending);

  const report = (event) => logs.find((entry) => entry.event === event);
  assert.equal(report("retention.scheduled").steps, 6, "保持期間の変更は1回の上限まで進む");
  assert.deepEqual(report("retention.expired_bodies"), { event: "retention.expired_bodies", inputs: EXPIRED_BODY_PURGE_LIMIT * EXPIRED_BODY_PURGE_ROUNDS, results: 0, versions: 0, drafts: 0, rounds: EXPIRED_BODY_PURGE_ROUNDS });
  assert.equal(report("retention.history_titles").rounds, HISTORY_TITLE_PURGE_ROUNDS);
  assert.equal(report("retention.usage_audit_logs").rounds, USAGE_AND_AUDIT_PURGE_ROUNDS);
  assert.ok(logs.some(({ event }) => event === "account_deletion.purge_failed"), "アカウントの削除は、いちばん問い合わせが多い失敗の道を通る");
  assert.deepEqual(report("ai_keys.reencrypt"), { event: "ai_keys.reencrypt", reencrypted: 10, undecryptable: 0, remaining: OUTDATED_KEYS - 10 });
  assert.equal(report("ai_dispatch").candidates, 0);
  t.diagnostic(`D1 の問い合わせ ${counted.counter.queries} 回`);
  assert.ok(counted.counter.queries <= FREE_PLAN_QUERIES_PER_INVOCATION, `D1 の問い合わせが ${counted.counter.queries} 回`);
});
