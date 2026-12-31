import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createDurableAiRepository,
  runLocalAiDispatchWorker,
} from "../dist/domain/ai/index.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { changeAfterFirstBatch } from "./helpers/failing-bindings.mjs";
import { fixedTextProvider } from "./helpers/fixed-text-provider.mjs";
import { countingProvider, STILL_PENDING } from "./helpers/pending-dispatch.mjs";

const NOW = "2026-09-28T00:10:00.000Z";
const T1 = "2026-09-28T00:10:01.000Z";
const FUTURE = "2027-09-28T00:10:00.000Z";

async function createFixture(t) {
  const name = `ai-dispatch-worker-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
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
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const migrations = (await readdir(new URL("../../../packages/db/drizzle/", import.meta.url)))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${file}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
  return { database, repository: createDurableAiRepository(database) };
}

async function createPrincipal(database, {
  userStatus = "active",
  organizationStatus = "active",
  membershipStatus = "active",
} = {}) {
  const userId = "user-dispatch-worker";
  const organizationId = "org-dispatch-worker";
  await database
    .prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'Dispatch User', ?2, 1, 1, 1)",
    )
    .bind(userId, `${userId}@example.test`)
    .run();
  await externalAiConsentStatement(database, userId).run();
  await database
    .prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'Dispatch Org', ?2, 1)",
    )
    .bind(organizationId, organizationId)
    .run();
  await database
    .prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?1, ?2, 1, 1, 1)",
    )
    .bind(organizationId, organizationStatus)
    .run();
  await database
    .prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-dispatch-worker', ?1, ?2, 'member', 1)",
    )
    .bind(organizationId, userId)
    .run();
  await database
    .prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-dispatch-worker', ?1, ?2, ?3, 1, 1, 1)",
    )
    .bind(organizationId, userId, membershipStatus)
    .run();
  if (userStatus !== "active") {
    await database
      .prepare("UPDATE user_account_states SET status = ?1, version = 2, updated_at_ms = 2 WHERE user_id = ?2")
      .bind(userStatus, userId)
      .run();
  }
  return { userId, organizationId };
}

function acceptance({ userId, organizationId, key = crypto.randomUUID(), retention = FUTURE }) {
  return {
    organizationId,
    userId,
    featureId: "mail-reply",
    operation: "dispatch-worker-test",
    idempotencyKey: `dispatch-worker-${key}`,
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

function workerOptions(database, overrides = {}) {
  return {
    database,
    provider: fixedTextProvider,
    now: () => NOW,
    maxCandidates: 10,
    leaseDurationMs: 60_000,
    maxOutputTokens: 256,
    consumedUserCredits: 1,
    resultRetentionExpiresAt: ({ now }) =>
      new Date(Date.parse(now) + 86_400_000).toISOString(),
    providerCost: {
      providerId: "provider-pending",
      modelId: "model-pending",
      currency: "JPY",
      pricingVersion: "test-v1",
      fxVersion: "test-fx",
      fxNumeratorJpyMicros: 1,
      fxDenominatorNativeMicros: 1,
      usageLines: [
        {
          unitType: "output_token",
          quantity: 1,
          rateNumeratorNativeMicros: 100,
          rateDenominatorUnits: 1,
        },
      ],
      nativeCostMicros: 100,
      jpyCostMicros: 100,
    },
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

function delayedUsageReservationReadDatabase(database, state, mutate) {
  function wrapStatement(statement, sql) {
    return new Proxy(statement, {
      get(target, property, receiver) {
        if (property === "bind") {
          return (...args) => wrapStatement(target.bind(...args), sql);
        }
        if (
          property === "first" &&
          sql.includes("quota_reservations") &&
          state.ready &&
          !state.triggered
        ) {
          return async (...args) => {
            state.triggered = true;
            state.current = T1;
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

async function runCommitExpiryScenario(t, { outcome, expireInput, expireLease }) {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  const clock = { current: NOW, ready: false, triggered: false };
  const delayedDatabase = delayedUsageReservationReadDatabase(
    database,
    clock,
    async (rawDatabase) => {
      if (expireInput) {
        await rawDatabase
          .prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1")
          .bind(T1)
          .run();
      }
      if (expireLease) {
        await rawDatabase
          .prepare("UPDATE ai_dispatch_outbox SET lease_expires_at = ?1")
          .bind(T1)
          .run();
      }
    },
  );
  const overrides = {
    database: delayedDatabase,
    now: () => clock.current,
    resultRetentionExpiresAt: async () => {
      clock.ready = true;
      return FUTURE;
    },
  };
  if (outcome === "failed") {
    overrides.provider = {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      async execute() {
        clock.ready = true;
        return { kind: "repairable_failure", reason: "temporary_failure" };
      },
    };
  }
  const report = await runLocalAiDispatchWorker(workerOptions(delayedDatabase, overrides));
  return { database, clock, report };
}

test("local worker claims one candidate and atomically settles a synthetic result", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));

  const report = await runLocalAiDispatchWorker(workerOptions(database));

  assert.equal(report.candidates, 1);
  assert.deepEqual(report.counts, {
    completed: 1,
    escalated: 0,
    failed: 0,
    unknown: 0,
    released: 0,
    contended: 0,
    skipped: 0,
    error: 0,
  });
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "succeeded",
    run_status: "succeeded",
    settlement_status: "settled",
    reservation_status: "settled",
    results: 1,
  });
});

test("停止中の利用者の Run は候補に入れず、Provider を呼ばずに待たせる", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.acceptRun(acceptance(await createPrincipal(database, { userStatus: "suspended" })));
  const provider = countingProvider();

  const report = await runLocalAiDispatchWorker(workerOptions(database, { provider }));

  assert.equal(provider.calls, 0);
  assert.equal(report.candidates, 0);
  assert.deepEqual(await state(database), { ...STILL_PENDING, run_status: "queued" });
});

test("claim の直後に利用者が停止しても、Provider を呼ばずに実行待ちへ戻す", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.acceptRun(acceptance(await createPrincipal(database)));
  const provider = countingProvider();
  const suspendedAfterClaim = changeAfterFirstBatch(database, () =>
    database.prepare("UPDATE user_account_states SET status = 'suspended', version = version + 1, updated_at_ms = 2").run());

  const report = await runLocalAiDispatchWorker(workerOptions(suspendedAfterClaim, { provider }));

  assert.equal(provider.calls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.equal(report.records[0].reason, "principal_user_inactive");
  assert.deepEqual(await state(database), STILL_PENDING);
});

test("worker marks Provider result unknown when membership stops after Provider returns", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  let calls = 0;

  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      provider: {
        id: "provider-pending",
        modelId: "model-pending",
        capabilities: new Set(["text"]),
        async execute() {
          calls += 1;
          await database
            .prepare("UPDATE membership_states SET status = 'suspended', version = version + 1, updated_at_ms = 2 WHERE member_id = 'member-dispatch-worker'")
            .run();
          return {
            kind: "succeeded",
            delivery: "complete",
            output: "must-not-publish",
            providerRequestId: "provider-request-1",
          };
        },
      },
    }),
  );

  assert.equal(calls, 1);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /principal_membership_inactive_after_provider/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("worker treats input retention expiry after Provider as unknown", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(
    acceptance({
      ...principal,
      retention: "2026-09-28T00:10:02.000Z",
    }),
  );
  let calls = 0;
  const clocks = [
    "2026-09-28T00:10:00.000Z",
    "2026-09-28T00:10:00.000Z",
    "2026-09-28T00:10:00.000Z",
    "2026-09-28T00:10:03.000Z",
  ];
  let clockIndex = 0;

  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      now: () => clocks[Math.min(clockIndex++, clocks.length - 1)],
      provider: {
        id: "provider-pending",
        modelId: "model-pending",
        capabilities: new Set(["text"]),
        async execute() {
          calls += 1;
          return { kind: "succeeded", delivery: "complete", output: "expired" };
        },
      },
    }),
  );

  assert.equal(calls, 1);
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
});

test("finalization guard blocks a lifecycle change between post-Provider read and commit", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));

  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      resultRetentionExpiresAt: async ({ now }) => {
        await database
          .prepare("UPDATE organization_states SET status = 'suspended', version = version + 1, updated_at_ms = 2 WHERE organization_id = 'org-dispatch-worker'")
          .run();
        return new Date(Date.parse(now) + 86_400_000).toISOString();
      },
    }),
  );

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
});

test("worker finalizes a Run already in streaming state", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  const accepted = await repository.acceptRun(acceptance(principal));
  await database
    .prepare("UPDATE ai_runs SET status = 'streaming' WHERE id = ?1")
    .bind(accepted.run.id)
    .run();

  const report = await runLocalAiDispatchWorker(workerOptions(database));

  assert.equal(report.records[0].outcome, "completed");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "succeeded",
    run_status: "succeeded",
    settlement_status: "settled",
    reservation_status: "settled",
    results: 1,
  });
});

test("worker rejects unallowlisted Provider failure data without leaking it", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      provider: {
        id: "provider-pending",
        modelId: "model-pending",
        capabilities: new Set(["text"]),
        async execute() {
          return {
            kind: "repairable_failure",
            reason: "Bearer secret-token",
            providerRequestId: "Bearer secret-token",
          };
        },
      },
    }),
  );

  assert.equal(report.records[0].outcome, "unknown");
  assert.equal(report.records[0].reason, "provider_result_invalid");
  assert.doesNotMatch(JSON.stringify(report), /Bearer secret-token/u);
  assert.equal(
    (await database.prepare("SELECT provider_request_id FROM ai_attempts").first()).provider_request_id,
    null,
  );
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("worker normalizes whitespace success to the allowlisted empty_output failure", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      provider: {
        id: "provider-pending",
        modelId: "model-pending",
        capabilities: new Set(["text"]),
        async execute() {
          return { kind: "succeeded", delivery: "complete", output: " \t\n" };
        },
      },
    }),
  );

  assert.equal(report.records[0].outcome, "failed");
  assert.equal(report.records[0].reason, "empty_output");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "failed",
    run_status: "failed",
    settlement_status: "settled",
    reservation_status: "released",
    results: 0,
  });
});

test("worker rechecks input and lease after asynchronous result retention", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  let now = NOW;
  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      now: () => now,
      resultRetentionExpiresAt: async () => {
        now = "2026-09-28T00:10:01.000Z";
        await database.prepare("DELETE FROM ai_run_inputs").run();
        await database
          .prepare("UPDATE ai_dispatch_outbox SET lease_expires_at = ?1")
          .bind(NOW)
          .run();
        return FUTURE;
      },
    }),
  );

  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /expired_lease|input_retention_expired_at_finalize/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("success finalization records Usage and Run timestamps from the commit clock", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  const accepted = await repository.acceptRun(acceptance(principal));
  const clock = { current: NOW, ready: false, triggered: false };
  const delayedDatabase = delayedUsageReservationReadDatabase(database, clock, async () => {});

  const report = await runLocalAiDispatchWorker(
    workerOptions(delayedDatabase, {
      database: delayedDatabase,
      now: () => clock.current,
      resultRetentionExpiresAt: async () => {
        clock.ready = true;
        return FUTURE;
      },
    }),
  );

  assert.equal(report.records[0].outcome, "completed");
  assert.equal(clock.triggered, true);
  assert.equal(
    (
      await database
        .prepare("SELECT occurred_at FROM usage_ledger WHERE reservation_id = ?1 ORDER BY entry_id DESC LIMIT 1")
        .bind(`reservation:${accepted.run.id}`)
        .first()
    ).occurred_at,
    T1,
  );
  assert.equal(
    (await database.prepare("SELECT created_at FROM ai_run_results").first()).created_at,
    T1,
  );
  assert.equal(
    (await database.prepare("SELECT updated_at FROM ai_runs").first()).updated_at,
    T1,
  );
});

test("success finalization uses the commit clock for result retention", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  const clock = { current: NOW, ready: false, triggered: false };
  const delayedDatabase = delayedUsageReservationReadDatabase(database, clock, async () => {});

  const report = await runLocalAiDispatchWorker(
    workerOptions(delayedDatabase, {
      database: delayedDatabase,
      now: () => clock.current,
      resultRetentionExpiresAt: async () => {
        clock.ready = true;
        return T1;
      },
    }),
  );

  assert.equal(clock.triggered, true);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /result_finalize_state_unknown/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("success finalization uses the commit clock for input retention expiry", async (t) => {
  const { database, clock, report } = await runCommitExpiryScenario(t, {
    outcome: "succeeded",
    expireInput: true,
    expireLease: false,
  });

  assert.equal(clock.triggered, true);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /result_finalize_state_unknown/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("success finalization uses the commit clock for lease expiry", async (t) => {
  const { database, clock, report } = await runCommitExpiryScenario(t, {
    outcome: "succeeded",
    expireInput: false,
    expireLease: true,
  });

  assert.equal(clock.triggered, true);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /expired_lease/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("failed finalization uses the commit clock for input retention expiry", async (t) => {
  const { database, clock, report } = await runCommitExpiryScenario(t, {
    outcome: "failed",
    expireInput: true,
    expireLease: false,
  });

  assert.equal(clock.triggered, true);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /failed_finalize_state_unknown/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("failed finalization uses the commit clock for lease expiry", async (t) => {
  const { database, clock, report } = await runCommitExpiryScenario(t, {
    outcome: "failed",
    expireInput: false,
    expireLease: true,
  });

  assert.equal(clock.triggered, true);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /expired_lease/u);
  assert.deepEqual(await state(database), {
    dispatch_status: "unknown",
    attempt_status: "unknown",
    run_status: "running",
    settlement_status: "reconciliation_pending",
    reservation_status: "reconcile",
    results: 0,
  });
});

test("worker releases a cancellation observed before Provider invocation", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  await repository.acceptRun(acceptance(principal));
  let providerCalls = 0;
  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      provider: () => {
        void database
          .prepare("UPDATE ai_runs SET status = 'cancelled', version = version + 1")
          .run();
        return {
          id: "provider-pending",
          modelId: "model-pending",
          capabilities: new Set(["text"]),
          async execute() {
            providerCalls += 1;
            return { kind: "succeeded", delivery: "complete", output: "must-not-run" };
          },
        };
      },
    }),
  );

  assert.equal(providerCalls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.equal(report.records[0].reason, "run_cancelled_before_provider");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "failed",
    run_status: "cancelled",
    settlement_status: "settled",
    reservation_status: "released",
    results: 0,
  });
});

test("worker does not strand a pending queued cancellation", async (t) => {
  const { database, repository } = await createFixture(t);
  const principal = await createPrincipal(database);
  const accepted = await repository.acceptRun(acceptance(principal));
  await database
    .prepare("UPDATE ai_runs SET status = 'cancelled', version = version + 1 WHERE id = ?1")
    .bind(accepted.run.id)
    .run();
  let providerCalls = 0;

  const report = await runLocalAiDispatchWorker(
    workerOptions(database, {
      provider: {
        id: "provider-pending",
        modelId: "model-pending",
        capabilities: new Set(["text"]),
        async execute() {
          providerCalls += 1;
          return { kind: "succeeded", delivery: "complete", output: "must-not-run" };
        },
      },
    }),
  );

  assert.equal(providerCalls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.deepEqual(await state(database), {
    dispatch_status: "completed",
    attempt_status: "failed",
    run_status: "cancelled",
    settlement_status: "settled",
    reservation_status: "released",
    results: 0,
  });
});
