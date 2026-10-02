import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createJstMonthlyPeriod, calculateProviderCost } from "../dist/domain/usage/index.js";
import { createD1UsageRepository } from "../dist/domain/usage/repository.js";
import { readUsageReconciliation } from "../dist/domain/usage/reconciliation.js";

const PERIOD = createJstMonthlyPeriod(2026, 9);
const BASE_SCOPE = {
  organizationId: "org-reconciliation-test",
  userId: "user-reconciliation-test",
  featureId: "mail",
  period: PERIOD,
};

async function createFixture(t) {
  const name = `usage-reconciliation-${crypto.randomUUID()}`;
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
  const migration = await readFile(
    new URL("../../../packages/db/drizzle/0006_rich_nehzno.sql", import.meta.url),
    "utf8",
  );
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim().length > 0) await database.prepare(statement).run();
  }
  return { database, repository: createD1UsageRepository(database) };
}

function reservation(overrides = {}) {
  return {
    ...BASE_SCOPE,
    runId: "run-reconciliation-test",
    reservationId: "reservation-reconciliation-1",
    sourceEventKey: "source-reconciliation-reserve-1",
    userCreditUnit: "generation_credit",
    reservedUserCredits: 2,
    reservedProviderCostJpyMicros: 100,
    reservedAt: "2026-09-15T00:00:00.000Z",
    ...overrides,
  };
}

function providerCost() {
  return calculateProviderCost({
    providerId: "provider-synthetic",
    modelId: "model-synthetic",
    currency: "SYN",
    pricingVersion: "pricing-synthetic-v1",
    fxVersion: "fx-synthetic-v1",
    fxNumeratorJpyMicros: 1,
    fxDenominatorNativeMicros: 1,
    usageLines: [{
      unitType: "synthetic_input_unit",
      quantity: 1,
      rateNumeratorNativeMicros: 100,
      rateDenominatorUnits: 1,
    }],
  });
}

function settleEvent(overrides = {}) {
  return {
    ...BASE_SCOPE,
    runId: "run-reconciliation-test",
    type: "settle",
    sourceEventKey: "source-reconciliation-settle-1",
    attemptId: "attempt-reconciliation-1",
    providerRequestId: "provider-request-reconciliation-1",
    occurredAt: "2026-09-16T00:00:00.000Z",
    consumedUserCredits: 1,
    providerUsage: { status: "known", cost: providerCost() },
    ...overrides,
  };
}

function reconciliationScope(overrides = {}) {
  return { ...BASE_SCOPE, ...overrides };
}

test("pending reservation is read as a consistent held state and is not zero-filled", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 10,
    providerCostJpyMicrosLimit: 1_000,
  });

  const result = await readUsageReconciliation(database, reconciliationScope());

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "consistent");
  assert.equal(result.report.dataState, "recorded");
  assert.equal(result.report.lifecycle.pending.count, 1);
  assert.equal(result.report.lifecycle.pending.heldUserCredits, "2");
  assert.equal(result.report.lifecycle.pending.heldProviderCostJpyMicros, "100");
  assert.equal(result.report.lifecycle.settled.count, 0);
  assert.deepEqual(result.report.units.map(({ unit, balance, sources }) => ({
    unit,
    balance,
    held: sources.held,
    consumed: sources.consumed,
    ledgerConsumed: sources.ledgerConsumed,
  })), [
    {
      unit: "generation_credit",
      balance: { limit: "10", held: "2", consumed: "0" },
      held: "2",
      consumed: "0",
      ledgerConsumed: "0",
    },
    {
      unit: "provider_cost_jpy_micros",
      balance: { limit: "1000", held: "100", consumed: "0" },
      held: "100",
      consumed: "0",
      ledgerConsumed: "0",
    },
  ]);
});

test("settled reservation compares both immutable ledger kinds and reports exact lifecycle", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 10,
    providerCostJpyMicrosLimit: 1_000,
  });
  await repository.applyEvent("reservation-reconciliation-1", settleEvent());

  const result = await readUsageReconciliation(database, reconciliationScope());

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "consistent");
  assert.equal(result.report.lifecycle.pending.count, 0);
  assert.equal(result.report.lifecycle.settled.count, 1);
  assert.equal(result.report.lifecycle.settled.consumedUserCredits, "1");
  assert.equal(result.report.counts.receipts, 2);
  assert.equal(result.report.counts.ledgerEntries, 2);
  assert.deepEqual(result.report.units.map(({ unit, balance, differences }) => ({ unit, balance, differences })), [
    {
      unit: "generation_credit",
      balance: { limit: "10", held: "0", consumed: "1" },
      differences: { held: "0", consumed: "0", ledgerConsumed: "0" },
    },
    {
      unit: "provider_cost_jpy_micros",
      balance: { limit: "1000", held: "0", consumed: "100" },
      differences: { held: "0", consumed: "0", ledgerConsumed: "0" },
    },
  ]);
});

test("unknown Provider usage remains explicitly reconcile/unknown", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 10,
    providerCostJpyMicrosLimit: 1_000,
  });
  await repository.applyEvent("reservation-reconciliation-1", settleEvent({
    providerUsage: { status: "unknown" },
  }));

  const result = await readUsageReconciliation(database, reconciliationScope());

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "needs_reconciliation");
  assert.equal(result.report.lifecycle.reconcile.count, 1);
  assert.equal(result.report.lifecycle.unknownProviderUsageCount, 1);
  assert.equal(result.report.lifecycle.reconcile.heldProviderCostJpyMicros, "100");
  assert.equal(result.report.units.find(({ unit }) => unit === "provider_cost_jpy_micros").sources.ledgerConsumed, "0");
});

test("projection mismatch is diagnosed without changing the immutable sources", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 10,
    providerCostJpyMicrosLimit: 1_000,
  });
  await repository.applyEvent("reservation-reconciliation-1", settleEvent());
  await database
    .prepare("UPDATE quota_balances SET consumed_amount = consumed_amount + 1 WHERE organization_id = ?")
    .bind(BASE_SCOPE.organizationId)
    .run();

  const result = await readUsageReconciliation(database, reconciliationScope());

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "inconsistent");
  assert.ok(result.report.findings.some((finding) => finding.code === "BALANCE_CONSUMED_MISMATCH"));
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM usage_ledger").first()).count, 2);
});

test("missing scope is not interpreted as a recorded zero", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 10,
    providerCostJpyMicrosLimit: 1_000,
  });

  const result = await readUsageReconciliation(database, reconciliationScope({ userId: "other-user" }));

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "not_recorded");
  assert.equal(result.report.dataState, "not_recorded");
  assert.equal(result.report.units.length, 0);
});

test("bounded source reads return partial and never claim consistency", async (t) => {
  const { database } = await createFixture(t);
  await database.batch([
    database.prepare("INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES ('balance-a', ?, ?, 'user:' || ?, ?, ?, 'generation_credit', 10, 0, 0, ?, ?)").bind(BASE_SCOPE.organizationId, BASE_SCOPE.userId, BASE_SCOPE.userId, BASE_SCOPE.featureId, PERIOD.key, "2026-09-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z"),
    database.prepare("INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES ('balance-b', ?, ?, 'user:' || ?, ?, ?, 'other_credit', 10, 0, 0, ?, ?)").bind(BASE_SCOPE.organizationId, BASE_SCOPE.userId, BASE_SCOPE.userId, BASE_SCOPE.featureId, PERIOD.key, "2026-09-01T00:00:00.000Z", "2026-09-01T00:00:00.000Z"),
  ]);

  const result = await readUsageReconciliation(database, reconciliationScope(), { maxRecords: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.report.status, "partial");
  assert.equal(result.report.dataState, "partial");
  assert.equal(result.report.counts.balances, 1);
  assert.ok(result.report.findings.some((finding) => finding.code === "READ_LIMIT_REACHED"));
});

test("database failure and invalid periods fail closed", async () => {
  const unavailable = await readUsageReconciliation({
    batch: async () => { throw new Error("synthetic D1 unavailable"); },
  }, reconciliationScope());
  assert.deepEqual(unavailable, { ok: false, reason: "database_unavailable" });

  const invalidPeriod = await readUsageReconciliation(
    { batch: async () => [] },
    reconciliationScope({ period: { ...PERIOD, key: "2026-00" } }),
  );
  assert.deepEqual(invalidPeriod, { ok: false, reason: "invalid_input" });
});

test("large integers are read from decimal text without JavaScript rounding", async (t) => {
  const { database } = await createFixture(t);
  await database.prepare(
    "INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES ('balance-large', ?, ?, 'user:' || ?, ?, ?, 'generation_credit', 9007199254740993, 0, 0, ?, ?)",
  ).bind(
    BASE_SCOPE.organizationId,
    BASE_SCOPE.userId,
    BASE_SCOPE.userId,
    BASE_SCOPE.featureId,
    PERIOD.key,
    "2026-09-01T00:00:00.000Z",
    "2026-09-01T00:00:00.000Z",
  ).run();

  const result = await readUsageReconciliation(database, reconciliationScope());

  assert.equal(result.ok, true);
  assert.equal(result.report.units[0].balance.limit, "9007199254740993");
  assert.notEqual(result.report.units[0].balance.limit, String(Number("9007199254740993")));
  assert.equal(result.report.status, "partial");
});
