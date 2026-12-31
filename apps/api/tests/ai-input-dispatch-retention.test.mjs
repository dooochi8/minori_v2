import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";
import { EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION, MAIL_REPLY_FIXTURES, mailInputToWire, parseMailInput } from "@minori/contracts";

import { createAiAcceptanceRouter } from "../dist/transport/ai-runs/acceptance-router.js";
import { createAiInputRetentionService } from "../dist/domain/ai/input-retention.js";
import {
  createDurableAiRepository,
  runLocalAiDispatchWorker,
} from "../dist/domain/ai/index.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { closeExpiredWaitingRuns } from "../dist/domain/ai/waiting-runs.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { changeAfterFirstBatch } from "./helpers/failing-bindings.mjs";
import { fixedTextProvider } from "./helpers/fixed-text-provider.mjs";
import { withdrawExternalAiConsent } from "./helpers/waiting-runs.mjs";
import { countingProvider, STILL_PENDING } from "./helpers/pending-dispatch.mjs";

const NOW = "2026-09-28T00:10:00.000Z";
const T1 = "2026-09-28T00:10:01.000Z";
const FUTURE = "2027-09-28T00:10:00.000Z";
const RESULT_FUTURE = "2027-09-29T00:10:00.000Z";
const USER_ID = "user-dispatch-retention";
const ORGANIZATION_ID = "org-dispatch-retention";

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
  const name = `ai-input-dispatch-retention-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-21",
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
  return { database, repository: createDurableAiRepository(database) };
}

async function createPrincipal(database, {
  userStatus = "active",
  organizationStatus = "active",
  membershipStatus = "active",
} = {}) {
  await database.batch([
    database
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'Dispatch Retention User', ?2, 1, 1, 1)",
      )
      .bind(USER_ID, `${USER_ID}@example.test`),
    database
      .prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'Dispatch Retention Org', ?2, 1)",
      )
      .bind(ORGANIZATION_ID, ORGANIZATION_ID),
    database
      .prepare(
        "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?1, ?2, 1, 1, 1)",
      )
      .bind(ORGANIZATION_ID, organizationStatus),
    database
      .prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-dispatch-retention', ?1, ?2, 'member', 1)",
      )
      .bind(ORGANIZATION_ID, USER_ID),
    database
      .prepare(
        "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-dispatch-retention', ?1, ?2, ?3, 1, 1, 1)",
      )
      .bind(ORGANIZATION_ID, USER_ID, membershipStatus),
    externalAiConsentStatement(database, USER_ID, 1),
  ]);
  if (userStatus !== "active") {
    await database
      .prepare("UPDATE user_account_states SET status = ?1, version = 2, updated_at_ms = 2 WHERE user_id = ?2")
      .bind(userStatus, USER_ID)
      .run();
  }
  return { userId: USER_ID, organizationId: ORGANIZATION_ID };
}

function acceptance({
  userId = USER_ID,
  organizationId = ORGANIZATION_ID,
  key = crypto.randomUUID(),
  retention = FUTURE,
} = {}) {
  return {
    organizationId,
    userId,
    featureId: "mail-reply",
    operation: "dispatch-retention-test",
    idempotencyKey: `dispatch-retention-${key}`,
    payloadFingerprint: `payload-${key}`,
    acceptedAt: NOW,
    providerId: "provider-pending",
    modelId: "model-pending",
    inputJson: '{"feature_id":"mail-reply","input":{"body":"hello"}}',
    inputRetention: { expiresAt: retention, days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
    usage: {
      userCreditLimit: 10,
      providerCostJpyMicrosLimit: 1_000,
      reservation: {
        period: createJstMonthlyPeriod(2026, 9),
        userCreditUnit: "generation_credit",
        reservedUserCredits: 2,
        reservedProviderCostJpyMicros: 100,
      },
    },
  };
}

function providerCost(providerId = "provider-pending", modelId = "model-pending") {
  return {
    providerId,
    modelId,
    currency: "JPY",
    pricingVersion: "dispatch-retention-test-v1",
    fxVersion: "dispatch-retention-test-fx",
    fxNumeratorJpyMicros: 1,
    fxDenominatorNativeMicros: 1,
    usageLines: [{
      unitType: "output_token",
      quantity: 1,
      rateNumeratorNativeMicros: 100,
      rateDenominatorUnits: 1,
    }],
    nativeCostMicros: 100,
    jpyCostMicros: 100,
  };
}

function workerOptions(database, overrides = {}) {
  return {
    database,
    provider: fixedTextProvider,
    now: () => NOW,
    maxCandidates: 10,
    leaseDurationMs: 60_000,
    maxOutputTokens: 256,
    consumedUserCredits: 1,
    resultRetentionExpiresAt: () => RESULT_FUTURE,
    providerCost: providerCost(),
    ...overrides,
  };
}

async function state(database) {
  return database
    .prepare(
      "SELECT (SELECT status FROM ai_dispatch_outbox) AS dispatch_status, (SELECT status FROM ai_attempts) AS attempt_status, (SELECT status FROM ai_runs) AS run_status, (SELECT settlement_status FROM ai_runs) AS settlement_status, (SELECT status FROM quota_reservations) AS reservation_status, (SELECT COUNT(*) FROM ai_run_results) AS results",
    )
    .first();
}

async function inputRow(database) {
  return database
    .prepare("SELECT run_id, input_json, retention_expires_at FROM ai_run_inputs")
    .first();
}

async function expireAndPurge(database, now = T1) {
  await database
    .prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1")
    .bind(now)
    .run();
  return createAiInputRetentionService({ database }).run({
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    now,
  });
}

async function usageRows(database, sourceSuffix) {
  return database
    .prepare("SELECT source_event_key, reservation_id, fingerprint FROM usage_event_receipts WHERE source_event_key LIKE ?1")
    .bind(`%:${sourceSuffix}:%`)
    .all();
}

async function delayedUsageReservationReadDatabase(database, stateValue, mutate) {
  function wrapStatement(statement, sql) {
    return new Proxy(statement, {
      get(target, property, receiver) {
        if (property === "bind") {
          return (...values) => wrapStatement(target.bind(...values), sql);
        }
        if (
          property === "first" &&
          sql.includes("quota_reservations") &&
          stateValue.ready &&
          !stateValue.triggered
        ) {
          return async (...args) => {
            stateValue.triggered = true;
            stateValue.current = T1;
            await mutate(database);
            return target.first(...args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  }
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === "prepare") {
        return (sql) => wrapStatement(target.prepare(sql), sql);
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function allRows(database, sql, ...values) {
  const result = await database.prepare(sql).bind(...values).all();
  assert.equal(result.success, true);
  return result.results;
}

async function durableSnapshot(database) {
  const queries = {
    runs: "SELECT * FROM ai_runs",
    attempts: "SELECT * FROM ai_attempts",
    events: "SELECT * FROM ai_run_events",
    outbox: "SELECT * FROM ai_dispatch_outbox",
    idempotency: "SELECT * FROM ai_idempotency_records",
    reservations: "SELECT * FROM quota_reservations",
    usageReceipts: "SELECT * FROM usage_event_receipts",
    usageLedger: "SELECT * FROM usage_ledger",
    results: "SELECT * FROM ai_run_results",
  };
  const snapshot = {};
  for (const [name, sql] of Object.entries(queries)) {
    snapshot[name] = await allRows(database, sql);
  }
  return snapshot;
}

async function addSession(database) {
  const now = Date.parse(NOW);
  await database
    .prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?1, ?2, ?3, ?4, ?4, ?5)",
    )
    .bind("session-dispatch-retention", now + 60_000, "session-dispatch-retention-token", now, USER_ID)
    .run();
}

function acceptanceRouter(database) {
  return createAiAcceptanceRouter({
    getVerifiedSession: async () => ({
      sessionId: "session-dispatch-retention",
      userId: USER_ID,
    }),
    isTrustedOrigin: () => true,
    readJson: async (request) => request.json(),
    serverConfig: {
      features: {
        mail: {
          providerId: "provider-mail",
          modelId: "model-mail",
          userCreditUnit: "generation_credit",
          reservedUserCredits: 1,
          reservedProviderCostJpyMicros: 100,
          userCreditLimit: 5,
          providerCostJpyMicrosLimit: 1_000,
          validateInput: (input) => parseMailInput(input).kind === "accepted",
        },
      },
    },
    now: () => Date.parse(NOW),
    database,
  });
}

function acceptanceRequest(key) {
  return new Request(
    `https://minori.test/organizations/${ORGANIZATION_ID}/ai-runs`,
    {
      method: "POST",
      headers: {
        origin: "http://minori.test",
        "content-type": "application/json",
        "idempotency-key": key,
      },
      body: JSON.stringify({
        feature_id: "mail",
        input: mailInputToWire(MAIL_REPLY_FIXTURES[0].input),
      }),
    },
  );
}

test("期限内本文はpurgeせず、worker成功とUsage精算を一度だけ確定する", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  const accepted = await repository.acceptRun(acceptance({ retention: FUTURE }));
  let providerCalls = 0;
  const beforeWorker = await createAiInputRetentionService({ database }).run({
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    now: NOW,
  });
  assert.deepEqual(beforeWorker, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });

  const report = await runLocalAiDispatchWorker(workerOptions(database, {
    provider: {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      async execute() {
        providerCalls += 1;
        return { kind: "succeeded", delivery: "complete", output: "生成結果", providerRequestId: "provider-retention-1" };
      },
    },
  }));

  assert.equal(providerCalls, 1);
  assert.equal(report.records[0].outcome, "completed");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "succeeded",
    run_status: "succeeded",
    settlement_status: "settled",
    reservation_status: "settled",
    results: 1,
  });
  assert.equal((await usageRows(database, "settle")).results.length, 1);
  assert.equal((await inputRow(database)).run_id, accepted.run.id);
});

test("実行前に入力の期限が来たRunは候補に入れず、定時処理が失敗にして予約を返す", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: T1 }));
  const purge = await createAiInputRetentionService({ database }).run({
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    now: T1,
  });
  assert.deepEqual(purge, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  const provider = countingProvider();

  const report = await runLocalAiDispatchWorker(workerOptions(database, { now: () => T1, provider }));

  assert.equal(provider.calls, 0);
  assert.equal(report.candidates, 0);
  assert.deepEqual(await state(database), { ...STILL_PENDING, run_status: "queued" });
  assert.notEqual(await inputRow(database), null);

  assert.deepEqual(await closeExpiredWaitingRuns(database, Date.parse(T1)), { closed: 1, unclosable: [] });
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "failed",
    run_status: "failed",
    settlement_status: "settled",
    reservation_status: "released",
    results: 0,
  });
  assert.equal((await usageRows(database, "release")).results.length, 1);
});

test("claimの直後に入力の期限が来ても、Providerを呼ばずに実行待ちへ戻し、結果も返却も書かない", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: FUTURE }));
  const provider = countingProvider();
  const expiredAfterClaim = changeAfterFirstBatch(database, () =>
    database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1").bind(NOW).run());

  const report = await runLocalAiDispatchWorker(workerOptions(expiredAfterClaim, { provider }));

  assert.equal(provider.calls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.equal(report.records[0].reason, "input_unavailable");
  assert.deepEqual(await state(database), STILL_PENDING);
  assert.equal((await usageRows(database, "release")).results.length, 0);
});

test("Provider実行中の期限満了purgeはunknownへ閉じ、原価reconcile待ちと結果0を維持する", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: T1 }));
  let providerCalls = 0;
  let providerStarted;
  let releaseProvider;
  const started = new Promise((resolve) => { providerStarted = resolve; });
  const released = new Promise((resolve) => { releaseProvider = resolve; });

  const workerPromise = runLocalAiDispatchWorker(workerOptions(database, {
    now: () => (providerCalls === 0 ? NOW : T1),
    provider: {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      async execute() {
        providerCalls += 1;
        providerStarted();
        await released;
        return { kind: "succeeded", delivery: "complete", output: "late-result", providerRequestId: "provider-retention-in-flight" };
      },
    },
  }));
  await started;
  const purge = await createAiInputRetentionService({ database }).run({
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    now: T1,
  });
  assert.deepEqual(purge, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  releaseProvider();
  const report = await workerPromise;

  assert.equal(providerCalls, 1);
  assert.equal(report.records[0].outcome, "unknown");
  assert.equal(report.records[0].reason, "input_retention_expired_after_provider");
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
  assert.equal((await usageRows(database, "unknown")).results.length, 1);
  assert.notEqual(await inputRow(database), null);
});

test("leased中のsweepは本文を消さず、成功結果を確定する", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: FUTURE }));
  let providerCalls = 0;
  let purge;

  const report = await runLocalAiDispatchWorker(workerOptions(database, {
    provider: {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      async execute() {
        providerCalls += 1;
        return { kind: "succeeded", delivery: "complete", output: "callback-race", providerRequestId: "provider-retention-callback" };
      },
    },
    resultRetentionExpiresAt: async () => {
      purge = await expireAndPurge(database, T1);
      return RESULT_FUTURE;
    },
  }));

  assert.equal(providerCalls, 1);
  assert.deepEqual(purge, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  assert.equal(report.records[0].outcome, "completed");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "succeeded",
    run_status: "succeeded",
    settlement_status: "settled",
    reservation_status: "settled",
    results: 1,
  });
  assert.notEqual(await inputRow(database), null);
});

test("最終atomic guardの期限切れは本文を残したままunknownへ閉じる", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: FUTURE }));
  const clock = { current: NOW, ready: false, triggered: false };
  let purge;
  const delayedDatabase = await delayedUsageReservationReadDatabase(
    database,
    clock,
    async (rawDatabase) => {
      await rawDatabase
        .prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1")
        .bind(T1)
        .run();
      purge = await createAiInputRetentionService({ database: rawDatabase }).run({
        organizationId: ORGANIZATION_ID,
        userId: USER_ID,
        now: T1,
      });
    },
  );
  let providerCalls = 0;

  const report = await runLocalAiDispatchWorker(workerOptions(delayedDatabase, {
    database: delayedDatabase,
    now: () => clock.current,
    provider: {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      async execute() {
        providerCalls += 1;
        return { kind: "succeeded", delivery: "complete", output: "guard-race", providerRequestId: "provider-retention-guard" };
      },
    },
    resultRetentionExpiresAt: async () => {
      clock.ready = true;
      return RESULT_FUTURE;
    },
  }));

  assert.equal(providerCalls, 1);
  assert.equal(clock.triggered, true);
  assert.deepEqual(purge, { scanned: 0, purged: 0, skipped: 0, nextCursor: null });
  assert.equal(report.records[0].outcome, "unknown");
  assert.equal(report.records[0].reason, "result_finalize_state_unknown");
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
  assert.notEqual(await inputRow(database), null);
});

test("完了後purgeはRun等の正本を変えず、結果保持・getRunInput null・再送503を保つ", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await addSession(database);
  const router = acceptanceRouter(database);
  const idempotencyKey = "dispatch-retention-http-key";
  const first = await router.request(
    acceptanceRequest(idempotencyKey),
    undefined,
    { DB: database },
  );
  assert.equal(first.status, 202);
  const receipt = await first.json();
  const rawOutput = JSON.stringify({ subject: "保持される件名", body: "保持される結果" });
  let providerCalls = 0;
  const provider = {
    id: "provider-mail",
    modelId: "model-mail",
    capabilities: new Set(["text"]),
    async execute() {
      providerCalls += 1;
      return { kind: "succeeded", delivery: "complete", output: rawOutput, providerRequestId: "provider-retention-complete" };
    },
  };
  const report = await runLocalAiDispatchWorker(workerOptions(database, {
    provider,
    providerCost: providerCost("provider-mail", "model-mail"),
  }));
  assert.equal(report.records[0].outcome, "completed");
  const before = await durableSnapshot(database);

  const purge = await expireAndPurge(database, T1);
  assert.deepEqual(purge, { scanned: 1, purged: 1, skipped: 0, nextCursor: null });
  const after = await durableSnapshot(database);
  assert.deepEqual(after, before);
  assert.equal(
    (await repository.getRunInput(receipt.run_id, {
      organizationId: ORGANIZATION_ID,
      userId: USER_ID,
      now: T1,
    })),
    null,
  );
  assert.equal(after.results.length, 1);
  assert.equal(after.results[0].content, rawOutput);
  assert.equal(providerCalls, 1);
  assert.equal((await repository.getRun(receipt.run_id)).status, "succeeded");

  const retry = await router.request(
    acceptanceRequest(idempotencyKey),
    undefined,
    { DB: database },
  );
  assert.equal(retry.status, 503);
  assert.equal((await retry.json()).code, "AI_UNAVAILABLE");
  assert.deepEqual(await durableSnapshot(database), before);
});

test("受付後に外部AI送信の許可を取り消すと、Providerへは送らずRunを待たせ、許可し直すと送る", async (t) => {
  const { database, repository } = await createFixture(t);
  await createPrincipal(database);
  await repository.acceptRun(acceptance({ retention: FUTURE }));
  const withdraw = () => withdrawExternalAiConsent(database, { userId: USER_ID });
  const provider = countingProvider();

  const racing = await runLocalAiDispatchWorker(workerOptions(changeAfterFirstBatch(database, withdraw), { provider }));
  assert.equal(racing.records[0].outcome, "released", "claim の直後に取り消した");
  assert.equal(racing.records[0].reason, "external_ai_consent_missing");

  const withdrawn = await runLocalAiDispatchWorker(workerOptions(database, { provider }));
  assert.equal(withdrawn.candidates, 0, "取り消した後は候補に入れない");
  assert.equal(provider.calls, 0);
  assert.deepEqual(await state(database), STILL_PENDING);

  await database
    .prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('external-again', ?1, 'external_ai', ?2, ?3, 3)")
    .bind(USER_ID, EXTERNAL_AI_CONSENT_SCOPE, EXTERNAL_AI_CONSENT_VERSION)
    .run();
  const granted = await runLocalAiDispatchWorker(workerOptions(database, { provider }));
  assert.equal(provider.calls, 1);
  assert.equal(granted.records[0].outcome, "completed");
});
