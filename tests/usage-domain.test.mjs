import assert from "node:assert/strict";
import test from "node:test";

import {
  UsageDomainError,
  applyUsageEvent,
  calculateProviderCost,
  createJstMonthlyPeriod,
  createUsageReservation,
} from "../apps/api/dist/domain/usage/index.js";

const scope = {
  organizationId: "org-synthetic-1",
  userId: "user-synthetic-1",
  featureId: "mail",
  runId: "run-synthetic-1",
};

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

function reservation(overrides = {}) {
  return createUsageReservation({
    ...scope,
    reservationId: "reservation-synthetic-1",
    sourceEventKey: "source-reserve-1",
    period: createJstMonthlyPeriod(2026, 9),
    userCreditUnit: "generation_credit",
    reservedUserCredits: 2,
    reservedProviderCostJpyMicros: 100,
    reservedAt: "2026-09-30T14:59:59.999Z",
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
    occurredAt: "2026-09-30T15:00:00.000Z",
    consumedUserCredits: 1,
    providerUsage: { status: "known", cost: cost() },
    ...overrides,
  };
}

test("versioned integer pricing and FX round up without floating point arithmetic", () => {
  const quote = cost();

  assert.equal(quote.nativeCostMicros, 11);
  assert.equal(quote.jpyCostMicros, 17);
  assert.equal(quote.providerId, "provider-synthetic");
  assert.equal(quote.modelId, "model-synthetic");
  assert.equal(quote.pricingVersion, "pricing-synthetic-v1");
  assert.equal(quote.fxVersion, "fx-synthetic-v1");
});

test("pricing rejects negative, fractional, non-finite, and overflowing values", () => {
  for (const quantity of [-1, 0.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => cost({ usageLines: [{ unitType: "u", quantity, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }] }),
      (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
    );
  }

  assert.throws(
    () =>
      cost({
        fxNumeratorJpyMicros: Number.MAX_SAFE_INTEGER,
        fxDenominatorNativeMicros: 1,
        usageLines: [
          {
            unitType: "u",
            quantity: Number.MAX_SAFE_INTEGER,
            rateNumeratorNativeMicros: Number.MAX_SAFE_INTEGER,
            rateDenominatorUnits: 1,
          },
        ],
      }),
    (error) => error instanceof UsageDomainError && error.code === "ARITHMETIC_OVERFLOW",
  );

  for (const missing of [
    { providerId: undefined },
    { modelId: undefined },
    { pricingVersion: undefined },
    { fxVersion: undefined },
    { currency: undefined },
  ]) {
    assert.throws(
      () => cost(missing),
      (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
    );
  }
});

test("JST monthly period is fixed at reservation time across UTC and year boundaries", () => {
  assert.deepEqual(createJstMonthlyPeriod(2026, 9), {
    key: "2026-09",
    timeZone: "Asia/Tokyo",
    startsAtUtc: "2026-08-31T15:00:00.000Z",
    endsAtUtc: "2026-09-30T15:00:00.000Z",
  });
  assert.deepEqual(createJstMonthlyPeriod(2026, 12), {
    key: "2026-12",
    timeZone: "Asia/Tokyo",
    startsAtUtc: "2026-11-30T15:00:00.000Z",
    endsAtUtc: "2026-12-31T15:00:00.000Z",
  });
});

test("reservation separates user credits, provider cost hold, and fixed period", () => {
  const current = reservation();

  assert.equal(current.heldUserCredits, 2);
  assert.equal(current.heldProviderCostJpyMicros, 100);
  assert.equal(current.consumedUserCredits, 0);
  assert.equal(current.providerCost, null);
  assert.equal(current.period.key, "2026-09");

  assert.throws(
    () => reservation({ reservedProviderCostJpyMicros: 0 }),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
  );
  assert.throws(
    () =>
      reservation({
        period: {
          ...createJstMonthlyPeriod(2026, 9),
          startsAtUtc: "2026-09-01T00:00:00.000Z",
        },
      }),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
  );
  for (const reservedAt of [
    "2026-09-30T15:00:00.000Z",
    "2026-10-01T00:00:00.000Z",
  ]) {
    assert.throws(
      () => reservation({ reservedAt }),
      (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
    );
  }
});

test("settlement emits separate user-credit and provider-cost ledger entries", () => {
  const result = applyUsageEvent(reservation(), settleEvent());

  assert.equal(result.reservation.status, "settled");
  assert.equal(result.reservation.heldUserCredits, 0);
  assert.equal(result.reservation.heldProviderCostJpyMicros, 0);
  assert.equal(result.reservation.consumedUserCredits, 1);
  assert.deepEqual(result.ledgerEntries.map((entry) => entry.kind), [
    "user_credit",
    "provider_cost",
  ]);
  assert.equal(result.ledgerEntries[0].reservedPeriodKey, "2026-09");
  assert.equal(result.ledgerEntries[1].reservedPeriodKey, "2026-09");
  assert.notEqual(result.ledgerEntries[0].sourceEventKey, result.ledgerEntries[1].sourceEventKey);
  assert.equal(result.ledgerEntries[0].sourceEventReceiptKey, "source-settle-1");
  assert.equal(result.ledgerEntries[1].sourceEventReceiptKey, "source-settle-1");
  assert.equal(result.reservation.reservedAt, "2026-09-30T14:59:59.999Z");
  assert.equal(settleEvent().occurredAt, "2026-09-30T15:00:00.000Z");
});

test("ledger identities use unambiguous tuples even when delimiters occur in IDs", () => {
  const first = applyUsageEvent(
    reservation({ reservationId: "r:a" }),
    settleEvent({ sourceEventKey: "b" }),
  );
  const second = applyUsageEvent(
    reservation({ reservationId: "r", sourceEventKey: "reserve-other" }),
    settleEvent({ sourceEventKey: "a:b" }),
  );

  assert.notEqual(first.ledgerEntries[0].entryId, second.ledgerEntries[0].entryId);
  assert.notEqual(first.ledgerEntries[1].entryId, second.ledgerEntries[1].entryId);
});

test("same source event and payload is a no-op after settlement", () => {
  const event = settleEvent();
  const first = applyUsageEvent(reservation(), event);
  const duplicate = applyUsageEvent(first.reservation, event);

  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.reservation, first.reservation);
  assert.deepEqual(duplicate.ledgerEntries, []);
});

test("reused source key with changed payload or scope is rejected", () => {
  const event = settleEvent();
  const first = applyUsageEvent(reservation(), event);

  assert.throws(
    () => applyUsageEvent(first.reservation, { ...event, consumedUserCredits: 2 }),
    (error) => error instanceof UsageDomainError && error.code === "SOURCE_EVENT_CONFLICT",
  );
  assert.throws(
    () => applyUsageEvent(first.reservation, { ...event, organizationId: "org-other" }),
    (error) => error instanceof UsageDomainError && error.code === "SCOPE_MISMATCH",
  );
  assert.throws(
    () => applyUsageEvent(first.reservation, { ...event, attemptId: "attempt-other" }),
    (error) => error instanceof UsageDomainError && error.code === "SOURCE_EVENT_CONFLICT",
  );
  assert.throws(
    () => applyUsageEvent(reservation(), { ...event, sourceEventKey: "source-reserve-1" }),
    (error) => error instanceof UsageDomainError && error.code === "SOURCE_EVENT_CONFLICT",
  );
});

test("unknown Provider usage is not zero and keeps conservative cost held for reconciliation", () => {
  const result = applyUsageEvent(
    reservation(),
    settleEvent({ providerUsage: { status: "unknown" } }),
  );

  assert.equal(result.reservation.status, "reconcile");
  assert.equal(result.reservation.providerUsageState, "unknown");
  assert.equal(result.reservation.providerCost, null);
  assert.equal(result.reservation.heldProviderCostJpyMicros, 100);
  assert.deepEqual(result.ledgerEntries.map((entry) => entry.kind), ["user_credit"]);
});

test("reconciliation confirms cost once and keeps the original reservation period", () => {
  const unknown = applyUsageEvent(
    reservation(),
    settleEvent({ providerUsage: { status: "unknown" } }),
  );
  const event = {
    ...scope,
    type: "reconcile",
    sourceEventKey: "source-reconcile-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-10-02T00:00:00.000Z",
    providerCost: cost(),
  };
  const reconciled = applyUsageEvent(unknown.reservation, event);
  const duplicate = applyUsageEvent(reconciled.reservation, event);

  assert.equal(reconciled.reservation.status, "settled");
  assert.equal(reconciled.reservation.period.key, "2026-09");
  assert.equal(reconciled.ledgerEntries[0].reservedPeriodKey, "2026-09");
  assert.equal(duplicate.duplicate, true);
  assert.deepEqual(duplicate.ledgerEntries, []);
});

test("cancellation returns user credits but retains confirmed Provider cost", () => {
  const result = applyUsageEvent(reservation(), {
    ...scope,
    type: "release",
    sourceEventKey: "source-release-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-09-30T15:00:01.000Z",
    reason: "cancelled",
    providerUsage: { status: "known", cost: cost() },
  });

  assert.equal(result.reservation.status, "released");
  assert.equal(result.reservation.consumedUserCredits, 0);
  assert.equal(result.reservation.heldUserCredits, 0);
  assert.equal(result.reservation.providerCost.jpyCostMicros, 17);
  assert.deepEqual(result.ledgerEntries.map((entry) => entry.kind), ["provider_cost"]);
});

test("cancellation with unknown usage stays reconcilable and later retains actual cost", () => {
  const releasedUnknown = applyUsageEvent(reservation(), {
    ...scope,
    type: "release",
    sourceEventKey: "source-release-unknown-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-09-30T15:00:01.000Z",
    reason: "failed",
    providerUsage: { status: "unknown" },
  });
  const reconciled = applyUsageEvent(releasedUnknown.reservation, {
    ...scope,
    type: "reconcile",
    sourceEventKey: "source-reconcile-release-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-10-03T00:00:00.000Z",
    providerCost: cost(),
  });

  assert.equal(releasedUnknown.reservation.status, "reconcile");
  assert.equal(releasedUnknown.reservation.heldProviderCostJpyMicros, 100);
  assert.equal(reconciled.reservation.status, "released");
  assert.equal(reconciled.reservation.consumedUserCredits, 0);
  assert.equal(reconciled.reservation.providerCost.jpyCostMicros, 17);
  assert.deepEqual(reconciled.ledgerEntries.map((entry) => entry.kind), ["provider_cost"]);
});

test("reconciliation cannot attribute unknown usage to a different attempt", () => {
  const unknown = applyUsageEvent(
    reservation(),
    settleEvent({ providerUsage: { status: "unknown" } }),
  );

  assert.throws(
    () =>
      applyUsageEvent(unknown.reservation, {
        ...scope,
        type: "reconcile",
        sourceEventKey: "source-reconcile-wrong-attempt-1",
        attemptId: "attempt-other",
        providerRequestId: "provider-request-other",
        occurredAt: "2026-10-03T00:00:00.000Z",
        providerCost: cost(),
      }),
    (error) => error instanceof UsageDomainError && error.code === "SCOPE_MISMATCH",
  );
});

test("known Provider request evidence cannot be replaced during reconciliation", () => {
  const unknown = applyUsageEvent(
    reservation(),
    settleEvent({ providerUsage: { status: "unknown" } }),
  );

  assert.equal(unknown.reservation.pendingProviderRequestId, "provider-request-synthetic-1");
  assert.throws(
    () =>
      applyUsageEvent(unknown.reservation, {
        ...scope,
        type: "reconcile",
        sourceEventKey: "source-reconcile-wrong-request-1",
        attemptId: "attempt-synthetic-1",
        providerRequestId: "provider-request-other",
        occurredAt: "2026-10-03T00:00:00.000Z",
        providerCost: cost(),
      }),
    (error) => error instanceof UsageDomainError && error.code === "SCOPE_MISMATCH",
  );
});

test("missing Provider request evidence may be filled when reconciliation identifies it", () => {
  const unknown = applyUsageEvent(
    reservation(),
    settleEvent({
      providerRequestId: null,
      providerUsage: { status: "unknown" },
    }),
  );
  const reconciled = applyUsageEvent(unknown.reservation, {
    ...scope,
    type: "reconcile",
    sourceEventKey: "source-reconcile-new-request-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-later-identified",
    occurredAt: "2026-10-03T00:00:00.000Z",
    providerCost: cost(),
  });

  assert.equal(unknown.reservation.pendingProviderRequestId, null);
  assert.equal(reconciled.reservation.status, "settled");
  assert.equal(
    reconciled.ledgerEntries[0].providerRequestId,
    "provider-request-later-identified",
  );
});

test("invalid state changes, over-consumption, and foreign run events fail closed", () => {
  assert.throws(
    () => applyUsageEvent(reservation(), settleEvent({ consumedUserCredits: 3 })),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
  );
  assert.throws(
    () => applyUsageEvent(reservation(), settleEvent({ runId: "run-other" })),
    (error) => error instanceof UsageDomainError && error.code === "SCOPE_MISMATCH",
  );

  const settled = applyUsageEvent(reservation(), settleEvent()).reservation;
  assert.throws(
    () => applyUsageEvent(settled, settleEvent({ sourceEventKey: "source-settle-2" })),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_TRANSITION",
  );
});

test("tampered calculated totals are rejected before ledger emission", () => {
  const quote = cost();
  assert.throws(
    () =>
      applyUsageEvent(
        reservation(),
        settleEvent({
          providerUsage: {
            status: "known",
            cost: { ...quote, jpyCostMicros: quote.jpyCostMicros + 1 },
          },
        }),
      ),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
  );
});

function escalateEvent(overrides = {}) {
  return {
    ...scope,
    type: "escalate",
    sourceEventKey: "source-escalate-1",
    attemptId: "attempt-synthetic-1",
    providerRequestId: "provider-request-synthetic-1",
    occurredAt: "2026-09-30T14:59:59.999Z",
    providerCost: cost(),
    fallbackProviderCostJpyMicros: 300,
    ...overrides,
  };
}

test("escalation records the failed Attempt cost, keeps user credits held, and holds the fallback reservation", () => {
  const escalated = applyUsageEvent(reservation(), escalateEvent());

  assert.equal(escalated.duplicate, false);
  assert.equal(escalated.reservation.status, "pending");
  assert.equal(escalated.reservation.heldUserCredits, 2);
  assert.equal(escalated.reservation.consumedUserCredits, 0);
  assert.equal(escalated.reservation.reservedProviderCostJpyMicros, 300);
  assert.equal(escalated.reservation.heldProviderCostJpyMicros, 300);
  assert.equal(escalated.reservation.providerUsageState, "reserved");
  assert.deepEqual(
    escalated.ledgerEntries.map((entry) => [entry.kind, entry.attemptId, entry.jpyCostMicros]),
    [["provider_cost", "attempt-synthetic-1", 17]],
  );

  const settled = applyUsageEvent(
    escalated.reservation,
    settleEvent({ attemptId: "attempt-synthetic-2", providerRequestId: "provider-request-synthetic-2" }),
  );
  assert.equal(settled.reservation.status, "settled");
  assert.equal(settled.reservation.heldProviderCostJpyMicros, 0);
  assert.deepEqual(
    settled.ledgerEntries.map((entry) => [entry.kind, entry.attemptId]),
    [["user_credit", "attempt-synthetic-2"], ["provider_cost", "attempt-synthetic-2"]],
  );
});

test("an unknown fallback Attempt keeps the fallback reservation held for reconciliation", () => {
  const escalated = applyUsageEvent(reservation(), escalateEvent()).reservation;
  const unknown = applyUsageEvent(escalated, {
    ...scope,
    type: "release",
    sourceEventKey: "source-release-2",
    attemptId: "attempt-synthetic-2",
    providerRequestId: null,
    occurredAt: "2026-09-30T15:00:00.000Z",
    reason: "failed",
    providerUsage: { status: "unknown" },
  });

  assert.equal(unknown.reservation.status, "reconcile");
  assert.equal(unknown.reservation.heldProviderCostJpyMicros, 300);
  assert.equal(unknown.reservation.pendingReconciliationAttemptId, "attempt-synthetic-2");
});

test("escalation happens at most once, only while pending, and replays as a no-op", () => {
  const escalated = applyUsageEvent(reservation(), escalateEvent()).reservation;

  assert.equal(applyUsageEvent(escalated, escalateEvent()).duplicate, true);
  assert.throws(
    () => applyUsageEvent(escalated, escalateEvent({ sourceEventKey: "source-escalate-2", attemptId: "attempt-synthetic-2" })),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_TRANSITION",
  );
  const settled = applyUsageEvent(reservation(), settleEvent()).reservation;
  assert.throws(
    () => applyUsageEvent(settled, escalateEvent()),
    (error) => error instanceof UsageDomainError && error.code === "INVALID_TRANSITION",
  );
});

test("escalation rejects a missing Attempt, a tampered cost, and a non-positive fallback hold", () => {
  for (const overrides of [
    { attemptId: null },
    { providerCost: { ...cost(), jpyCostMicros: 1 } },
    { fallbackProviderCostJpyMicros: 0 },
    { fallbackProviderCostJpyMicros: 1.5 },
  ]) {
    assert.throws(
      () => applyUsageEvent(reservation(), escalateEvent(overrides)),
      (error) => error instanceof UsageDomainError && error.code === "INVALID_INPUT",
      JSON.stringify(overrides),
    );
  }
});

test("an escalated Attempt can no longer settle or release the reservation", () => {
  const escalated = applyUsageEvent(reservation(), escalateEvent()).reservation;

  for (const event of [
    settleEvent({ sourceEventKey: "source-settle-escalated" }),
    {
      ...scope,
      type: "release",
      sourceEventKey: "source-release-escalated",
      attemptId: "attempt-synthetic-1",
      providerRequestId: null,
      occurredAt: "2026-09-30T15:00:00.000Z",
      reason: "failed",
      providerUsage: { status: "known", cost: cost() },
    },
  ]) {
    assert.throws(
      () => applyUsageEvent(escalated, event),
      (error) => error instanceof UsageDomainError && error.code === "INVALID_TRANSITION",
    );
  }
});
