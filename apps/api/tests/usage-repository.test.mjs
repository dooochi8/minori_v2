import assert from "node:assert/strict";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createD1UsageRepository } from "../dist/domain/usage/repository.js";
import {
  UsageDomainError,
  calculateProviderCost,
  createJstMonthlyPeriod,
} from "../dist/domain/usage/index.js";
import { UsageRepositoryError } from "../dist/domain/usage/repository.js";
import { readUsageReconciliation } from "../dist/domain/usage/reconciliation.js";
import { applyAllMigrations } from "./helpers/migrations.mjs";

async function createFixture(t) {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "usage-repository-test",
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
          env: { DB: { type: "d1", name: "usage-repository-test" } },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyAllMigrations(database);
  return { database, repository: createD1UsageRepository(database) };
}

const scope = {
  organizationId: "org-synthetic-1",
  userId: "user-synthetic-1",
  featureId: "mail",
  runId: "run-synthetic-1",
};

function reservation(overrides = {}) {
  return {
    ...scope,
    reservationId: "reservation-synthetic-1",
    sourceEventKey: "source-reserve-1",
    period: createJstMonthlyPeriod(2026, 9),
    userCreditUnit: "generation_credit",
    reservedUserCredits: 2,
    reservedProviderCostJpyMicros: 100,
    reservedAt: "2026-09-30T14:59:59.999Z",
    ...overrides,
  };
}

function cost(overrides = {}) {
  return calculateProviderCost({
    providerId: "provider-synthetic",
    modelId: "model-synthetic",
    currency: "SYN",
    pricingVersion: "pricing-synthetic-v1",
    fxVersion: "fx-synthetic-v1",
    fxNumeratorJpyMicros: 3,
    fxDenominatorNativeMicros: 2,
    usageLines: [
      {
        unitType: "synthetic_input_unit",
        quantity: 1_001,
        rateNumeratorNativeMicros: 10,
        rateDenominatorUnits: 1_000,
      },
    ],
    ...overrides,
  });
}

function settleEvent(overrides = {}) {
  return {
    ...scope,
    type: "settle",
    sourceEventKey: "source-settle-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-10-01T00:00:00.000Z",
    consumedUserCredits: 1,
    providerUsage: { status: "known", cost: cost() },
    ...overrides,
  };
}

function releaseEvent(overrides = {}) {
  return {
    ...scope,
    type: "release",
    sourceEventKey: "source-release-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-10-01T00:00:00.000Z",
    reason: "cancelled",
    providerUsage: { status: "known", cost: cost() },
    ...overrides,
  };
}

test("a reservation is persisted once and an identical retry is a no-op", async (t) => {
  const { database, repository } = await createFixture(t);
  const input = {
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  };

  const first = await repository.reserve(input);
  const duplicate = await repository.reserve(input);

  assert.equal(first.duplicate, false);
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.reservation, first.reservation);
  const persisted = await repository.getReservation(input.reservation.reservationId);
  assert.deepEqual(persisted, first.reservation);

  const counts = await database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM quota_reservations) AS reservations, (SELECT COUNT(*) FROM usage_event_receipts) AS receipts",
    )
    .first();
  assert.deepEqual(counts, { reservations: 1, receipts: 1 });
});

test("the same source key with a different reservation payload is rejected", async (t) => {
  const { repository } = await createFixture(t);
  const input = {
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  };
  await repository.reserve(input);

  await assert.rejects(
    repository.reserve({
      ...input,
      reservation: reservation({
        reservationId: "reservation-synthetic-conflict",
        runId: "run-synthetic-conflict",
        reservedUserCredits: 1,
      }),
    }),
    (error) =>
      error instanceof UsageRepositoryError && error.code === "SOURCE_EVENT_CONFLICT",
  );
});

test("a first reservation above either configured limit is rejected without rows", async (t) => {
  const { database, repository } = await createFixture(t);
  await assert.rejects(
    repository.reserve({
      reservation: reservation(),
      userCreditLimit: 1,
      providerCostJpyMicrosLimit: 1_000,
    }),
    (error) =>
      error instanceof UsageRepositoryError && error.code === "QUOTA_EXCEEDED",
  );
  const count = await database
    .prepare("SELECT COUNT(*) AS count FROM quota_reservations")
    .first();
  assert.equal(count.count, 0);
});

test("simultaneous reservations cannot exceed either quota balance", async (t) => {
  const { database, repository } = await createFixture(t);
  const common = {
    userCreditLimit: 3,
    providerCostJpyMicrosLimit: 150,
  };
  const results = await Promise.allSettled([
    repository.reserve({ reservation: reservation(), ...common }),
    repository.reserve({
      reservation: reservation({
        reservationId: "reservation-synthetic-2",
        sourceEventKey: "source-reserve-2",
        runId: "run-synthetic-2",
      }),
      ...common,
    }),
  ]);

  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  const rejected = results.find(({ status }) => status === "rejected");
  assert.equal(rejected.status, "rejected");
  assert.ok(rejected.reason instanceof UsageRepositoryError);
  assert.equal(rejected.reason.code, "QUOTA_EXCEEDED");
  const persisted = await database
    .prepare("SELECT COUNT(*) AS reservations FROM quota_reservations")
    .first();
  assert.equal(persisted.reservations, 1);
  const balances = await database
    .prepare("SELECT unit, held_amount FROM quota_balances ORDER BY unit")
    .all();
  assert.deepEqual(balances.results, [
    { unit: "generation_credit", held_amount: 2 },
    { unit: "provider_cost_jpy_micros", held_amount: 100 },
  ]);
});

test("settlement atomically moves held balances and appends queryable ledger rows", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });

  const settled = await repository.applyEvent(
    "reservation-synthetic-1",
    settleEvent(),
  );
  const duplicate = await repository.applyEvent(
    "reservation-synthetic-1",
    settleEvent(),
  );

  assert.equal(settled.duplicate, false);
  assert.equal(settled.reservation.status, "settled");
  assert.equal(duplicate.duplicate, true);
  const balances = await database
    .prepare(
      "SELECT unit, held_amount, consumed_amount FROM quota_balances ORDER BY unit",
    )
    .all();
  assert.deepEqual(balances.results, [
    { unit: "generation_credit", held_amount: 0, consumed_amount: 1 },
    { unit: "provider_cost_jpy_micros", held_amount: 0, consumed_amount: 17 },
  ]);
  const ledger = await repository.listLedgerEntries("reservation-synthetic-1");
  assert.equal(ledger.length, 2);
  assert.deepEqual(
    ledger.map(({ kind, reservedPeriodKey }) => ({ kind, reservedPeriodKey })),
    [
      { kind: "provider_cost", reservedPeriodKey: "2026-09" },
      { kind: "user_credit", reservedPeriodKey: "2026-09" },
    ],
  );
  const providerEntry = ledger.find(({ kind }) => kind === "provider_cost");
  assert.equal(providerEntry.providerId, "provider-synthetic");
  assert.equal(providerEntry.modelId, "model-synthetic");
  assert.deepEqual(providerEntry.usageLines, cost().usageLines);
  const grouped = await database
    .prepare(
      "SELECT organization_id, user_id, feature_id, reserved_period_key, COUNT(*) AS entries FROM usage_ledger GROUP BY organization_id, user_id, feature_id, reserved_period_key",
    )
    .first();
  assert.deepEqual(grouped, {
    organization_id: scope.organizationId,
    user_id: scope.userId,
    feature_id: scope.featureId,
    reserved_period_key: "2026-09",
    entries: 2,
  });

  for (const statement of [
    "UPDATE usage_ledger SET jpy_cost_micros = 0 WHERE kind = 'provider_cost'",
    "DELETE FROM usage_ledger WHERE kind = 'provider_cost'",
    "UPDATE usage_event_receipts SET fingerprint = 'tampered' WHERE source_event_key = 'source-settle-1'",
    "DELETE FROM usage_event_receipts WHERE source_event_key = 'source-settle-1'",
    "UPDATE usage_ledger_quantities SET quantity = 0",
    "DELETE FROM usage_ledger_quantities",
  ]) {
    await assert.rejects(database.prepare(statement).run(), /IMMUTABLE/u);
  }
});

test("unknown Provider usage keeps its reservation until later reconciliation", async (t) => {
  const { repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });
  const unknownEvent = settleEvent({
    providerUsage: { status: "unknown" },
  });

  const pending = await repository.applyEvent(
    "reservation-synthetic-1",
    unknownEvent,
  );
  assert.equal(pending.reservation.status, "reconcile");
  assert.equal(pending.reservation.heldProviderCostJpyMicros, 100);
  assert.equal((await repository.listLedgerEntries("reservation-synthetic-1")).length, 1);

  const reconciled = await repository.applyEvent("reservation-synthetic-1", {
    ...scope,
    type: "reconcile",
    sourceEventKey: "source-reconcile-1",
    attemptId: unknownEvent.attemptId,
    providerRequestId: unknownEvent.providerRequestId,
    occurredAt: "2026-10-31T15:00:00.000Z",
    providerCost: cost(),
  });
  assert.equal(reconciled.reservation.status, "settled");
  assert.equal(reconciled.reservation.period.key, "2026-09");
  assert.equal(reconciled.reservation.heldProviderCostJpyMicros, 0);
  assert.equal((await repository.listLedgerEntries("reservation-synthetic-1")).length, 2);
});

test("release returns user credits while preserving confirmed Provider cost", async (t) => {
  const { repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });

  const released = await repository.applyEvent(
    "reservation-synthetic-1",
    releaseEvent(),
  );
  assert.equal(released.reservation.status, "released");
  assert.equal(released.reservation.consumedUserCredits, 0);
  const userBalance = await repository.getBalance({
    ...scope,
    periodKey: "2026-09",
    unit: "generation_credit",
  });
  const providerBalance = await repository.getBalance({
    ...scope,
    periodKey: "2026-09",
    unit: "provider_cost_jpy_micros",
  });
  assert.deepEqual(
    {
      held: userBalance.heldAmount,
      consumed: userBalance.consumedAmount,
    },
    { held: 0, consumed: 0 },
  );
  assert.deepEqual(
    {
      held: providerBalance.heldAmount,
      consumed: providerBalance.consumedAmount,
    },
    { held: 0, consumed: 17 },
  );
  const ledger = await repository.listLedgerEntries("reservation-synthetic-1");
  assert.deepEqual(ledger.map(({ kind }) => kind), ["provider_cost"]);
});

test("actual Provider cost above the hold is recorded and blocks later reservations", async (t) => {
  const { repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation({ reservedProviderCostJpyMicros: 10 }),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 10,
  });
  await repository.applyEvent("reservation-synthetic-1", settleEvent());
  const providerBalance = await repository.getBalance({
    ...scope,
    periodKey: "2026-09",
    unit: "provider_cost_jpy_micros",
  });
  assert.deepEqual(
    { held: providerBalance.heldAmount, consumed: providerBalance.consumedAmount },
    { held: 0, consumed: 17 },
  );

  await assert.rejects(
    repository.reserve({
      reservation: reservation({
        reservationId: "reservation-after-overage",
        sourceEventKey: "source-after-overage",
        runId: "run-after-overage",
        reservedProviderCostJpyMicros: 1,
      }),
      userCreditLimit: 5,
      providerCostJpyMicrosLimit: 10,
    }),
    (error) =>
      error instanceof UsageRepositoryError && error.code === "QUOTA_EXCEEDED",
  );
});

test("balance reads fail closed after exact D1 totals exceed safe integers", async (t) => {
  const { database, repository } = await createFixture(t);
  const maximumSafeCost = cost({
    fxNumeratorJpyMicros: 1,
    fxDenominatorNativeMicros: 1,
    usageLines: [
      {
        unitType: "synthetic_input_unit",
        quantity: Number.MAX_SAFE_INTEGER,
        rateNumeratorNativeMicros: 1,
        rateDenominatorUnits: 1,
      },
    ],
  });

  for (const index of [1, 2, 3]) {
    await repository.reserve({
      reservation: reservation({
        reservationId: `reservation-safe-integer-${index}`,
        sourceEventKey: `source-reserve-safe-integer-${index}`,
        runId: `run-safe-integer-${index}`,
        reservedUserCredits: 0,
        reservedProviderCostJpyMicros: 1,
      }),
      userCreditLimit: Number.MAX_SAFE_INTEGER,
      providerCostJpyMicrosLimit: Number.MAX_SAFE_INTEGER,
    });
  }

  await repository.applyEvent(
    "reservation-safe-integer-1",
    settleEvent({
      runId: "run-safe-integer-1",
      sourceEventKey: "source-settle-safe-integer-1",
      attemptId: "attempt-safe-integer-1",
      providerRequestId: "provider-request-safe-integer-1",
      consumedUserCredits: 0,
      providerUsage: { status: "known", cost: maximumSafeCost },
    }),
  );
  const boundaryBalance = await repository.getBalance({
    ...scope,
    periodKey: "2026-09",
    unit: "provider_cost_jpy_micros",
  });
  assert.equal(boundaryBalance.limitAmount, Number.MAX_SAFE_INTEGER);
  assert.equal(boundaryBalance.heldAmount, 2);
  assert.equal(boundaryBalance.consumedAmount, Number.MAX_SAFE_INTEGER);

  for (const index of [2, 3]) {
    await repository.applyEvent(
      `reservation-safe-integer-${index}`,
      settleEvent({
        runId: `run-safe-integer-${index}`,
        sourceEventKey: `source-settle-safe-integer-${index}`,
        attemptId: `attempt-safe-integer-${index}`,
        providerRequestId: `provider-request-safe-integer-${index}`,
        consumedUserCredits: 0,
        providerUsage: { status: "known", cost: maximumSafeCost },
      }),
    );
  }

  const stored = await database
    .prepare(
      "SELECT printf('%lld', SUM(jpy_cost_micros)) AS exact_provider_cost FROM usage_ledger WHERE kind = 'provider_cost'",
    )
    .first();
  assert.equal(stored.exact_provider_cost, "27021597764222973");
  await assert.rejects(
    repository.getBalance({
      ...scope,
      periodKey: "2026-09",
      unit: "provider_cost_jpy_micros",
    }),
    (error) => error instanceof UsageRepositoryError && error.code === "CORRUPT_STATE",
  );
});

test("settlement and release racing on one reservation cannot both commit", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });

  const results = await Promise.allSettled([
    repository.applyEvent("reservation-synthetic-1", settleEvent()),
    repository.applyEvent("reservation-synthetic-1", releaseEvent()),
  ]);
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  const rejected = results.find(({ status }) => status === "rejected");
  assert.equal(rejected.status, "rejected");
  assert.ok(
    (rejected.reason instanceof UsageRepositoryError &&
      rejected.reason.code === "CONCURRENT_MODIFICATION") ||
      (rejected.reason instanceof UsageDomainError &&
        rejected.reason.code === "INVALID_TRANSITION"),
  );
  const counts = await database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM usage_event_receipts) AS receipts, (SELECT COUNT(*) FROM usage_ledger) AS ledger_entries",
    )
    .first();
  assert.equal(counts.receipts, 2);
  assert.ok(counts.ledger_entries === 1 || counts.ledger_entries === 2);
});

test("a ledger write failure rolls back reservation, receipt, and both balances", async (t) => {
  const { database, repository } = await createFixture(t);
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });
  await database
    .prepare(
      "CREATE TRIGGER fail_provider_ledger BEFORE INSERT ON usage_ledger WHEN NEW.kind = 'provider_cost' BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_LEDGER_FAILURE'); END",
    )
    .run();

  await assert.rejects(
    repository.applyEvent("reservation-synthetic-1", settleEvent()),
    /SYNTHETIC_LEDGER_FAILURE/u,
  );
  const persisted = await repository.getReservation("reservation-synthetic-1");
  assert.equal(persisted.status, "pending");
  const state = await database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM usage_event_receipts) AS receipts, (SELECT COUNT(*) FROM usage_ledger) AS ledger_entries, (SELECT SUM(held_amount) FROM quota_balances) AS held_total, (SELECT SUM(consumed_amount) FROM quota_balances) AS consumed_total",
    )
    .first();
  assert.deepEqual(state, {
    receipts: 1,
    ledger_entries: 0,
    held_total: 102,
    consumed_total: 0,
  });
});

test("保存状態の providerCost は null か正しい見積もりだけを読み出し、ほかは CORRUPT_STATE にする", async (t) => {
  const { database, repository } = await createFixture(t);
  const { reservationId } = reservation();
  await repository.reserve({
    reservation: reservation(),
    userCreditLimit: 5,
    providerCostJpyMicrosLimit: 1_000,
  });
  const { state_json: original } = await database
    .prepare("SELECT state_json FROM quota_reservations WHERE id = ?1")
    .bind(reservationId)
    .first();
  const storeJsonAt = (path, value) =>
    database
      .prepare("UPDATE quota_reservations SET state_json = json_set(?1, ?2, json(?3)) WHERE id = ?4")
      .bind(original, path, JSON.stringify(value), reservationId)
      .run();

  assert.equal((await repository.getReservation(reservationId)).providerCost, null);

  const quote = cost();
  const [line] = quote.usageLines;
  const readable = [
    ["正しい見積もり", quote],
    ["余分なキーのある見積もり", { ...quote, note: "extra", usageLines: [{ ...line, note: "extra" }] }],
  ];
  for (const [name, providerCost] of readable) {
    await storeJsonAt("$.providerCost", providerCost);
    assert.deepEqual(
      (await repository.getReservation(reservationId)).providerCost,
      providerCost,
      name,
    );
  }

  const { jpyCostMicros: _omitted, ...withoutJpyCost } = quote;
  const corrupt = [
    ["空の配列", []],
    ["空のオブジェクト", {}],
    ["jpyCostMicros の欠け", withoutJpyCost],
    ["providerId が数値", { ...quote, providerId: 1 }],
    ["providerId が空白", { ...quote, providerId: " " }],
    ["fxNumeratorJpyMicros が文字列", { ...quote, fxNumeratorJpyMicros: "3" }],
    ["usageLines が空", { ...quote, usageLines: [] }],
    ["usageLines の行が null", { ...quote, usageLines: [null] }],
    ["usageLines の数量が負", { ...quote, usageLines: [{ ...line, quantity: -1 }] }],
    ["nativeCostMicros の不一致", { ...quote, nativeCostMicros: quote.nativeCostMicros + 1 }],
    ["jpyCostMicros の不一致", { ...quote, jpyCostMicros: quote.jpyCostMicros + 1 }],
    [
      "計算が安全な整数を超える",
      {
        ...quote,
        usageLines: [
          {
            ...line,
            quantity: Number.MAX_SAFE_INTEGER,
            rateNumeratorNativeMicros: Number.MAX_SAFE_INTEGER,
            rateDenominatorUnits: 1,
          },
        ],
      },
    ],
  ];
  const corruptPaths = [
    ["状態全体が配列", "$", []],
    ["period が配列", "$.period", []],
    ["受領記録が配列", "$.processedSourceEvents[0]", []],
  ];
  for (const [name, path, value] of [
    ...corrupt.map(([name, providerCost]) => [name, "$.providerCost", providerCost]),
    ...corruptPaths,
  ]) {
    await storeJsonAt(path, value);
    await assert.rejects(
      repository.getReservation(reservationId),
      (error) => error instanceof UsageRepositoryError && error.code === "CORRUPT_STATE",
      name,
    );
  }
});

async function grantQuota(database, { id, credits, grantedAt, expiresAt }) {
  await database.batch([
    database.prepare("INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?1, '合成園', ?1, 0)")
      .bind(scope.organizationId),
    database.prepare(
      `INSERT INTO organization_quota_grants
         (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms)
       VALUES (?1, ?2, ?3, ?4, '試験の追加枠', 'operator-synthetic', ?5, ?6)`,
    ).bind(id, scope.organizationId, scope.featureId, credits, Date.parse(grantedAt), Date.parse(expiresAt)),
  ]);
}

const grantScope = { ...scope, period: createJstMonthlyPeriod(2026, 9) };

test("the provider-cost extra of a quota grant is rounded down the same way when reserving and when explaining a refusal", async (t) => {
  const { database, repository } = await createFixture(t);
  await grantQuota(database, {
    id: "grant-synthetic-1", credits: 1, grantedAt: "2026-09-30T00:00:00.000Z", expiresAt: "2026-10-01T00:00:00.000Z",
  });
  const limits = { userCreditLimit: 3, providerCostJpyMicrosLimit: 200 };
  const reserve = (suffix, providerCost) => repository.reserve({
    reservation: reservation({
      reservationId: `reservation-grant-${suffix}`,
      sourceEventKey: `source-grant-${suffix}`,
      runId: `run-grant-${suffix}`,
      reservedUserCredits: 1,
      reservedProviderCostJpyMicros: providerCost,
    }),
    ...limits,
  });

  await reserve("a", 200);
  await reserve("b", 66);
  await assert.rejects(
    reserve("c", 1),
    (error) => error instanceof UsageRepositoryError && error.code === "QUOTA_EXCEEDED",
    "200 + floor(1 * 200 / 3) = 266 を超える予約は通さない",
  );

  const result = await readUsageReconciliation(database, grantScope);
  assert.equal(result.ok, true);
  assert.deepEqual(result.report.findings.filter((finding) => finding.code === "BALANCE_OVER_LIMIT"), []);
});

test("reconciliation allows only the largest grant total that was active at one time", async (t) => {
  const { database, repository } = await createFixture(t);
  await grantQuota(database, {
    id: "grant-early", credits: 10, grantedAt: "2026-09-01T00:00:00.000Z", expiresAt: "2026-09-10T00:00:00.000Z",
  });
  await grantQuota(database, {
    id: "grant-late", credits: 10, grantedAt: "2026-09-20T00:00:00.000Z", expiresAt: "2026-10-01T00:00:00.000Z",
  });
  await repository.reserve({ reservation: reservation({ reservedUserCredits: 1 }), userCreditLimit: 3, providerCostJpyMicrosLimit: 1_000 });
  await database.prepare("UPDATE quota_balances SET consumed_amount = 22 WHERE unit = 'generation_credit'").run();

  const result = await readUsageReconciliation(database, grantScope);
  assert.equal(result.ok, true);
  const overLimit = result.report.findings.find((finding) => finding.code === "BALANCE_OVER_LIMIT" && finding.unit === "generation_credit");
  assert.equal(overLimit?.expected, "13", "同時に有効だった枠は最大 10 回なので、上限は 3 + 10");
  assert.equal(overLimit?.actual, "23");
});
