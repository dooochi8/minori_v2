import { isRecord } from "@minori/contracts";

import {
  createJstMonthlyPeriod,
  escalationReceiptKeys,
  JST_TIME_ZONE,
  type JstMonthlyPeriod,
  type ProcessedSourceEvent,
} from "./index.js";
import { grantedProviderCost, grantWindowsSql, maxConcurrentGrantedCredits, type GrantWindow } from "../quota-grants/store.js";

export const USAGE_RECONCILIATION_DEFAULT_MAX_RECORDS = 100 as const;
export const USAGE_RECONCILIATION_MAX_RECORDS = 1_000 as const;
export const PROVIDER_COST_JPY_MICROS_UNIT = "provider_cost_jpy_micros" as const;

export interface UsageReconciliationScope {
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly period: JstMonthlyPeriod;
}

export interface UsageReconciliationOptions {
  readonly maxRecords?: number;
}

export type UsageReconciliationStatus =
  | "consistent"
  | "inconsistent"
  | "needs_reconciliation"
  | "not_recorded"
  | "partial";

export type UsageReconciliationFailureReason =
  | "invalid_input"
  | "database_unavailable"
  | "corrupt_state";

export type UsageReconciliationFindingCode =
  | "BALANCE_NOT_RECORDED"
  | "BALANCE_HELD_MISMATCH"
  | "BALANCE_CONSUMED_MISMATCH"
  | "BALANCE_OVER_LIMIT"
  | "LEDGER_RESERVATION_MISMATCH"
  | "LEDGER_SCOPE_MISMATCH"
  | "LEDGER_SOURCE_KEY_MISMATCH"
  | "LEDGER_RECEIPT_MISSING"
  | "RECEIPT_NOT_IN_RESERVATION_STATE"
  | "RECEIPT_RESERVATION_MISMATCH"
  | "RECEIPT_STATE_MISMATCH"
  | "RESERVATION_RECEIPT_MISSING"
  | "RESERVATION_STATE_INVALID"
  | "SOURCE_NOT_RECORDED"
  | "READ_LIMIT_REACHED";

export interface UsageReconciliationFinding {
  readonly code: UsageReconciliationFindingCode;
  readonly reservationId?: string;
  readonly unit?: string;
  readonly expected?: string;
  readonly actual?: string;
  readonly message: string;
}

export interface UsageReconciliationUnit {
  readonly unit: string;
  readonly balance: Readonly<{
    readonly limit: string;
    readonly held: string;
    readonly consumed: string;
  }> | null;
  readonly sources: Readonly<{
    readonly reservationCount: number;
    readonly ledgerCount: number;
    readonly held: string;
    readonly consumed: string;
    readonly ledgerConsumed: string;
  }>;
  readonly differences: Readonly<{
    readonly held: string | null;
    readonly consumed: string | null;
    readonly ledgerConsumed: string | null;
  }>;
}

export interface UsageReconciliationLifecycleBucket {
  readonly count: number;
  readonly reservedUserCredits: string;
  readonly reservedProviderCostJpyMicros: string;
  readonly heldUserCredits: string;
  readonly heldProviderCostJpyMicros: string;
  readonly consumedUserCredits: string;
}

export interface UsageReconciliationReport {
  readonly scope: Readonly<{
    readonly organizationId: string;
    readonly userId: string | null;
    readonly featureId: string;
    readonly period: string;
    readonly timeZone: typeof JST_TIME_ZONE;
  }>;
  readonly status: UsageReconciliationStatus;
  /** `not_recorded` is distinct from a recorded zero; `partial` is never a success. */
  readonly dataState: "recorded" | "not_recorded" | "partial";
  readonly boundedBy: number;
  readonly counts: Readonly<{
    readonly balances: number;
    readonly reservations: number;
    readonly receipts: number;
    readonly ledgerEntries: number;
  }>;
  readonly lifecycle: Readonly<{
    readonly pending: UsageReconciliationLifecycleBucket;
    readonly settled: UsageReconciliationLifecycleBucket;
    readonly released: UsageReconciliationLifecycleBucket;
    readonly reconcile: UsageReconciliationLifecycleBucket;
    readonly unknownProviderUsageCount: number;
  }>;
  readonly units: readonly UsageReconciliationUnit[];
  readonly findings: readonly UsageReconciliationFinding[];
}

export type UsageReconciliationResult =
  | Readonly<{ ok: true; report: UsageReconciliationReport }>
  | Readonly<{ ok: false; reason: UsageReconciliationFailureReason }>;

interface BalanceRow {
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly periodKey: string;
  readonly unit: string;
  readonly limit: bigint;
  readonly held: bigint;
  readonly consumed: bigint;
}

interface ReservationRow {
  readonly id: string;
  readonly sourceEventKey: string;
  readonly sourceEventFingerprint: string;
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly runId: string;
  readonly periodKey: string;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: bigint;
  readonly reservedProviderCostJpyMicros: bigint;
  readonly heldUserCredits: bigint;
  readonly heldProviderCostJpyMicros: bigint;
  readonly consumedUserCredits: bigint;
  readonly status: ReservationStatus;
  readonly providerUsageState: ProviderUsageState;
  readonly intendedDisposition: "settled" | "released" | null;
  readonly processedSourceEvents: readonly ProcessedSourceEvent[];
}

interface ReceiptRow {
  readonly sourceEventKey: string;
  readonly reservationId: string;
  readonly fingerprint: string;
}

interface LedgerRow {
  readonly entryId: string;
  readonly sourceEventKey: string;
  readonly sourceEventReceiptKey: string;
  readonly reservationId: string;
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly runId: string;
  readonly reservedPeriodKey: string;
  readonly reservationOrganizationId: string;
  readonly reservationUserId: string | null;
  readonly reservationFeatureId: string;
  readonly reservationRunId: string;
  readonly reservationPeriodKey: string;
  readonly kind: "user_credit" | "provider_cost";
  readonly unit: string | null;
  readonly quantity: bigint | null;
  readonly jpyCostMicros: bigint | null;
}

type ReservationStatus = "pending" | "settled" | "released" | "reconcile";
type ProviderUsageState = "reserved" | "unknown" | "confirmed";

interface QueryRows {
  readonly rows: readonly Record<string, unknown>[];
  readonly limited: boolean;
}

interface Snapshot {
  readonly balances: readonly BalanceRow[];
  readonly reservations: readonly ReservationRow[];
  readonly receipts: readonly ReceiptRow[];
  readonly ledgerEntries: readonly LedgerRow[];
  readonly grantedCredits: bigint;
  readonly limitedSources: readonly string[];
}

interface UnitAccumulator {
  reservationCount: number;
  ledgerCount: number;
  held: bigint;
  consumed: bigint;
  ledgerConsumed: bigint;
}

interface MutableLifecycleBucket {
  count: number;
  reservedUserCredits: bigint;
  reservedProviderCostJpyMicros: bigint;
  heldUserCredits: bigint;
  heldProviderCostJpyMicros: bigint;
  consumedUserCredits: bigint;
}

interface MutableLifecycle {
  pending: MutableLifecycleBucket;
  settled: MutableLifecycleBucket;
  released: MutableLifecycleBucket;
  reconcile: MutableLifecycleBucket;
  unknownProviderUsageCount: number;
}

/**
 * Read-only reconciliation of immutable usage sources against quota_balances.
 *
 * A result with `status: partial` or `status: needs_reconciliation` must not be
 * treated as a successful accounting reconciliation.
 */
export async function readUsageReconciliation(
  database: D1Database,
  scope: UsageReconciliationScope,
  options: UsageReconciliationOptions = {},
): Promise<UsageReconciliationResult> {
  const maxRecords = validateInput(scope, options);
  if (maxRecords === null) return { ok: false, reason: "invalid_input" };

  let snapshot: Snapshot;
  try {
    snapshot = await readSnapshot(database, scope, maxRecords);
  } catch (error) {
    if (error instanceof ReconciliationStateError) {
      return { ok: false, reason: "corrupt_state" };
    }
    return { ok: false, reason: "database_unavailable" };
  }

  return {
    ok: true,
    report: buildReport(scope, maxRecords, snapshot),
  };
}

export const diagnoseUsageReconciliation = readUsageReconciliation;

export interface UsageReconciliationReader {
  readonly read: (
    scope: UsageReconciliationScope,
    options?: UsageReconciliationOptions,
  ) => Promise<UsageReconciliationResult>;
}

/** Narrow adapter boundary for callers that are already trusted to inspect D1. */
export function createUsageReconciliationReader(
  database: D1Database,
): UsageReconciliationReader {
  return {
    read: (scope, options) => readUsageReconciliation(database, scope, options),
  };
}

async function readSnapshot(
  database: D1Database,
  scope: UsageReconciliationScope,
  maxRecords: number,
): Promise<Snapshot> {
  const balanceScope = scopeWhere("b", scope, "period_key");
  const reservationScope = scopeWhere("r", scope, "period_key");
  const receiptScope = scopeWhere("rsv", scope, "period_key");
  const ledgerReservationScope = scopeWhere("rsv", scope, "period_key");
  const ledgerScope = scopeWhere("l", scope, "reserved_period_key");
  const limit = maxRecords + 1;

  const statements = [
    database
      .prepare(
        `SELECT b.organization_id AS organization_id,
                b.user_id AS user_id,
                b.feature_id AS feature_id,
                b.period_key AS period_key,
                b.unit AS unit,
                CAST(b.limit_amount AS TEXT) AS limit_amount,
                CAST(b.held_amount AS TEXT) AS held_amount,
                CAST(b.consumed_amount AS TEXT) AS consumed_amount
           FROM quota_balances b
          WHERE ${balanceScope.sql}
          ORDER BY b.unit
          LIMIT ?`,
      )
      .bind(...balanceScope.params, limit),
    database
      .prepare(
        `SELECT r.id AS id,
                r.source_event_key AS source_event_key,
                r.source_event_fingerprint AS source_event_fingerprint,
                r.organization_id AS organization_id,
                r.user_id AS user_id,
                r.feature_id AS feature_id,
                r.run_id AS run_id,
                r.period_key AS period_key,
                r.user_credit_unit AS user_credit_unit,
                CAST(r.reserved_user_credits AS TEXT) AS reserved_user_credits,
                CAST(r.reserved_provider_cost_jpy_micros AS TEXT) AS reserved_provider_cost_jpy_micros,
                CAST(r.held_user_credits AS TEXT) AS held_user_credits,
                CAST(r.held_provider_cost_jpy_micros AS TEXT) AS held_provider_cost_jpy_micros,
                CAST(r.consumed_user_credits AS TEXT) AS consumed_user_credits,
                r.status AS status,
                r.provider_usage_state AS provider_usage_state,
                r.intended_disposition AS intended_disposition,
                r.state_json AS state_json
           FROM quota_reservations r
          WHERE ${reservationScope.sql}
          ORDER BY r.id
          LIMIT ?`,
      )
      .bind(...reservationScope.params, limit),
    database
      .prepare(
        `SELECT receipts.source_event_key AS source_event_key,
                receipts.reservation_id AS reservation_id,
                receipts.fingerprint AS fingerprint
           FROM usage_event_receipts receipts
           INNER JOIN quota_reservations rsv ON rsv.id = receipts.reservation_id
          WHERE ${receiptScope.sql}
          ORDER BY receipts.source_event_key
          LIMIT ?`,
      )
      .bind(...receiptScope.params, limit),
    database
      .prepare(
        `SELECT l.entry_id AS entry_id,
                l.source_event_key AS source_event_key,
                l.source_event_receipt_key AS source_event_receipt_key,
                l.reservation_id AS reservation_id,
                l.organization_id AS organization_id,
                l.user_id AS user_id,
                l.feature_id AS feature_id,
                l.run_id AS run_id,
                l.reserved_period_key AS reserved_period_key,
                rsv.organization_id AS reservation_organization_id,
                rsv.user_id AS reservation_user_id,
                rsv.feature_id AS reservation_feature_id,
                rsv.run_id AS reservation_run_id,
                rsv.period_key AS reservation_period_key,
                l.kind AS kind,
                l.unit AS unit,
                CAST(l.quantity AS TEXT) AS quantity,
                CAST(l.jpy_cost_micros AS TEXT) AS jpy_cost_micros
           FROM usage_ledger l
           INNER JOIN quota_reservations rsv ON rsv.id = l.reservation_id
          WHERE (${ledgerReservationScope.sql}) OR (${ledgerScope.sql})
          ORDER BY l.recorded_at, l.entry_id
          LIMIT ?`,
      )
      .bind(...ledgerReservationScope.params, ...ledgerScope.params, limit),
    database
      .prepare(`${grantWindowsSql("?1", "?2", "?3", "?4")} LIMIT ?5`)
      .bind(
        scope.organizationId,
        scope.featureId,
        Date.parse(scope.period.startsAtUtc),
        Date.parse(scope.period.endsAtUtc),
        limit,
      ),
  ];

  let results: readonly D1Result<unknown>[];
  try {
    results = await database.batch(statements);
  } catch (error) {
    throw new DatabaseUnavailableError(error);
  }
  const sourceNames = ["balances", "reservations", "receipts", "ledgerEntries", "quotaGrants"] as const;
  if (results.length !== sourceNames.length) throw new DatabaseUnavailableError();
  const bounded = results.map((result, index) => {
    if (result.success !== true || !Array.isArray(result.results)) {
      throw new DatabaseUnavailableError();
    }
    const rows = result.results.filter(isRecord);
    if (rows.length !== result.results.length) throw new ReconciliationStateError();
    const source = sourceNames[index];
    if (source === undefined) throw new DatabaseUnavailableError();
    return boundedRows(rows, maxRecords, source);
  });

  const [balances, reservations, receipts, ledgerEntries, quotaGrants] = bounded;
  if (
    balances === undefined || reservations === undefined || receipts === undefined ||
    ledgerEntries === undefined || quotaGrants === undefined
  ) {
    throw new DatabaseUnavailableError();
  }

  return {
    balances: balances.rows.map(parseBalanceRow),
    reservations: reservations.rows.map(parseReservationRow),
    receipts: receipts.rows.map(parseReceiptRow),
    ledgerEntries: ledgerEntries.rows.map(parseLedgerRow),
    grantedCredits: maxConcurrentGrantedCredits(quotaGrants.rows.map(parseGrantWindow)),
    limitedSources: bounded.filter((item) => item.limited).map((item) => item.source),
  };
}

function grantedAllowance(balance: BalanceRow, snapshot: Snapshot): bigint {
  if (balance.unit !== PROVIDER_COST_JPY_MICROS_UNIT) return snapshot.grantedCredits;
  const userLimit = snapshot.balances.find((row) => row.unit !== PROVIDER_COST_JPY_MICROS_UNIT)?.limit ?? 0n;
  return grantedProviderCost(snapshot.grantedCredits, userLimit, balance.limit);
}

function buildReport(
  scope: UsageReconciliationScope,
  maxRecords: number,
  snapshot: Snapshot,
): UsageReconciliationReport {
  const findings: UsageReconciliationFinding[] = snapshot.limitedSources.map((source) => ({
    code: "READ_LIMIT_REACHED",
    message: `${source} exceeded the bounded read limit; totals are partial and cannot establish consistency`,
  }));

  const reservationById = new Map(snapshot.reservations.map((row) => [row.id, row]));
  const ledgerByReservation = new Map<string, LedgerRow[]>();
  const receiptByKey = new Map<string, ReceiptRow>();
  const balanceByUnit = new Map<string, BalanceRow>();
  const units = new Set<string>();
  const sourceByUnit = new Map<string, UnitAccumulator>();

  for (const balance of snapshot.balances) {
    units.add(balance.unit);
    if (balanceByUnit.has(balance.unit)) {
      findings.push({
        code: "SOURCE_NOT_RECORDED",
        unit: balance.unit,
        message: "multiple balances were returned for one unique scope and unit",
      });
    } else {
      balanceByUnit.set(balance.unit, balance);
    }
    const grantedLimit = balance.limit + grantedAllowance(balance, snapshot);
    if (balance.held + balance.consumed > grantedLimit) {
      findings.push({
        code: "BALANCE_OVER_LIMIT",
        unit: balance.unit,
        expected: grantedLimit.toString(),
        actual: (balance.held + balance.consumed).toString(),
        message: "held plus consumed exceeds the recorded quota limit",
      });
    }
  }

  for (const receipt of snapshot.receipts) {
    if (receiptByKey.has(receipt.sourceEventKey)) {
      findings.push({
        code: "RECEIPT_STATE_MISMATCH",
        message: "multiple immutable receipts share one source event key",
      });
    } else {
      receiptByKey.set(receipt.sourceEventKey, receipt);
    }
  }

  const lifecycle = createLifecycle();
  for (const reservation of snapshot.reservations) {
    validateReservationReceipts(reservation, receiptByKey, snapshot.receipts, findings);
    const bucket = lifecycle[reservation.status];
    bucket.count += 1;
    bucket.reservedUserCredits += reservation.reservedUserCredits;
    bucket.reservedProviderCostJpyMicros += reservation.reservedProviderCostJpyMicros;
    bucket.heldUserCredits += reservation.heldUserCredits;
    bucket.heldProviderCostJpyMicros += reservation.heldProviderCostJpyMicros;
    bucket.consumedUserCredits += reservation.consumedUserCredits;
    if (reservation.providerUsageState === "unknown") lifecycle.unknownProviderUsageCount += 1;

    addUnitSource(sourceByUnit, reservation.userCreditUnit, "reservationCount", 1);
    addUnitSource(sourceByUnit, reservation.userCreditUnit, "held", reservation.heldUserCredits);
    addUnitSource(sourceByUnit, reservation.userCreditUnit, "consumed", reservation.consumedUserCredits);
    addUnitSource(sourceByUnit, PROVIDER_COST_JPY_MICROS_UNIT, "reservationCount", 1);
    addUnitSource(
      sourceByUnit,
      PROVIDER_COST_JPY_MICROS_UNIT,
      "held",
      reservation.heldProviderCostJpyMicros,
    );
    validateReservationState(reservation, findings);
    units.add(reservation.userCreditUnit);
    units.add(PROVIDER_COST_JPY_MICROS_UNIT);
  }

  for (const ledger of snapshot.ledgerEntries) {
    const entries = ledgerByReservation.get(ledger.reservationId) ?? [];
    entries.push(ledger);
    ledgerByReservation.set(ledger.reservationId, entries);
    units.add(ledger.kind === "provider_cost" ? PROVIDER_COST_JPY_MICROS_UNIT : ledger.unit ?? "");
    const unit = ledger.kind === "provider_cost" ? PROVIDER_COST_JPY_MICROS_UNIT : ledger.unit;
    if (unit === null || unit.length === 0) {
      findings.push({
        code: "LEDGER_RESERVATION_MISMATCH",
        reservationId: ledger.reservationId,
        message: "ledger entry has no usable unit",
      });
      continue;
    }
    addUnitSource(sourceByUnit, unit, "ledgerCount", 1);
    addUnitSource(
      sourceByUnit,
      unit,
      "ledgerConsumed",
      ledger.kind === "provider_cost" ? ledger.jpyCostMicros ?? 0n : ledger.quantity ?? 0n,
    );
    validateLedgerRecord(
      ledger,
      reservationById.get(ledger.reservationId) ?? null,
      receiptByKey,
      findings,
      unit,
    );
  }

  for (const reservation of snapshot.reservations) {
    checkReservationLedger(reservation, ledgerByReservation.get(reservation.id) ?? [], findings);
  }

  const reconciliationUnits = [...units].filter((unit) => unit.length > 0).sort().map((unit) => {
    const balance = balanceByUnit.get(unit) ?? null;
    const accumulator = sourceByUnit.get(unit) ?? emptyAccumulator();
    const expectedHeld = accumulator.held;
    const expectedConsumed = unit === PROVIDER_COST_JPY_MICROS_UNIT
      ? accumulator.ledgerConsumed
      : accumulator.consumed;
    const heldDifference = balance === null ? null : balance.held - expectedHeld;
    const consumedDifference = balance === null ? null : balance.consumed - expectedConsumed;
    const ledgerDifference = unit === PROVIDER_COST_JPY_MICROS_UNIT
      ? balance === null ? null : balance.consumed - accumulator.ledgerConsumed
      : balance === null ? null : balance.consumed - accumulator.ledgerConsumed;

    if (balance === null && (accumulator.reservationCount > 0 || accumulator.ledgerCount > 0)) {
      findings.push({
        code: "BALANCE_NOT_RECORDED",
        unit,
        message: "immutable usage sources exist but the balance projection is missing; missing is not zero",
      });
    } else if (balance !== null) {
      if (heldDifference !== 0n) {
        findings.push({
          code: "BALANCE_HELD_MISMATCH",
          unit,
          expected: expectedHeld.toString(),
          actual: balance.held.toString(),
          message: "balance held amount does not match reservation holds",
        });
      }
      if (consumedDifference !== 0n) {
        findings.push({
          code: "BALANCE_CONSUMED_MISMATCH",
          unit,
          expected: expectedConsumed.toString(),
          actual: balance.consumed.toString(),
          message: "balance consumed amount does not match the immutable source",
        });
      }
      if (ledgerDifference !== 0n) {
        findings.push({
          code: "LEDGER_RESERVATION_MISMATCH",
          unit,
          expected: accumulator.ledgerConsumed.toString(),
          actual: balance.consumed.toString(),
          message: "balance consumed amount does not match the ledger total",
        });
      }
      if (accumulator.reservationCount === 0 && accumulator.ledgerCount === 0) {
        findings.push({
          code: "SOURCE_NOT_RECORDED",
          unit,
          message: "a projection row exists without an immutable reservation or ledger source",
        });
      }
    }

    return {
      unit,
      balance: balance === null ? null : {
        limit: balance.limit.toString(),
        held: balance.held.toString(),
        consumed: balance.consumed.toString(),
      },
      sources: {
        reservationCount: accumulator.reservationCount,
        ledgerCount: accumulator.ledgerCount,
        held: expectedHeld.toString(),
        consumed: expectedConsumed.toString(),
        ledgerConsumed: accumulator.ledgerConsumed.toString(),
      },
      differences: {
        held: heldDifference?.toString() ?? null,
        consumed: consumedDifference?.toString() ?? null,
        ledgerConsumed: ledgerDifference?.toString() ?? null,
      },
    } satisfies UsageReconciliationUnit;
  });

  const allEmpty = snapshot.balances.length === 0 &&
    snapshot.reservations.length === 0 &&
    snapshot.receipts.length === 0 &&
    snapshot.ledgerEntries.length === 0;
  const missingSources = findings.some((finding) => finding.code === "SOURCE_NOT_RECORDED");
  const hardFindings = findings.some((finding) =>
    finding.code !== "SOURCE_NOT_RECORDED" && finding.code !== "READ_LIMIT_REACHED",
  );
  const hasUnknownProviderUsage = lifecycle.unknownProviderUsageCount > 0;
  const status: UsageReconciliationStatus = snapshot.limitedSources.length > 0
    ? "partial"
    : hardFindings
      ? "inconsistent"
      : hasUnknownProviderUsage
        ? "needs_reconciliation"
        : missingSources
          ? "partial"
          : allEmpty
            ? "not_recorded"
            : "consistent";

  return {
    scope: {
      organizationId: scope.organizationId,
      userId: scope.userId,
      featureId: scope.featureId,
      period: scope.period.key,
      timeZone: JST_TIME_ZONE,
    },
    status,
    dataState: allEmpty ? "not_recorded" : snapshot.limitedSources.length > 0 || missingSources ? "partial" : "recorded",
    boundedBy: maxRecords,
    counts: {
      balances: snapshot.balances.length,
      reservations: snapshot.reservations.length,
      receipts: snapshot.receipts.length,
      ledgerEntries: snapshot.ledgerEntries.length,
    },
    lifecycle: {
      pending: freezeLifecycle(lifecycle.pending),
      settled: freezeLifecycle(lifecycle.settled),
      released: freezeLifecycle(lifecycle.released),
      reconcile: freezeLifecycle(lifecycle.reconcile),
      unknownProviderUsageCount: lifecycle.unknownProviderUsageCount,
    },
    units: reconciliationUnits,
    findings,
  };
}

function validateReservationReceipts(
  reservation: ReservationRow,
  receiptByKey: ReadonlyMap<string, ReceiptRow>,
  receipts: readonly ReceiptRow[],
  findings: UsageReconciliationFinding[],
): void {
  const firstEvent = reservation.processedSourceEvents[0];
  if (
    firstEvent === undefined ||
    firstEvent.sourceEventKey !== reservation.sourceEventKey ||
    firstEvent.fingerprint !== reservation.sourceEventFingerprint
  ) {
    findings.push({
      code: "RECEIPT_STATE_MISMATCH",
      reservationId: reservation.id,
      message: "reservation source event columns do not match its canonical state receipt",
    });
  }

  const stateSourceEventKeys = new Set<string>();
  for (const event of reservation.processedSourceEvents) {
    stateSourceEventKeys.add(event.sourceEventKey);
    const receipt = receiptByKey.get(event.sourceEventKey);
    if (receipt === undefined) {
      findings.push({
        code: event.sourceEventKey === reservation.sourceEventKey
          ? "RESERVATION_RECEIPT_MISSING"
          : "RECEIPT_STATE_MISMATCH",
        reservationId: reservation.id,
        message: "canonical reservation state receipt is missing from the immutable receipt set",
      });
      continue;
    }
    if (receipt.reservationId !== reservation.id || receipt.fingerprint !== event.fingerprint) {
      findings.push({
        code: "RECEIPT_STATE_MISMATCH",
        reservationId: reservation.id,
        message: "immutable receipt ownership or fingerprint does not match canonical reservation state",
      });
    }
  }

  for (const receipt of receipts) {
    if (receipt.reservationId === reservation.id && !stateSourceEventKeys.has(receipt.sourceEventKey)) {
      findings.push({
        code: "RECEIPT_NOT_IN_RESERVATION_STATE",
        reservationId: reservation.id,
        message: "immutable receipt is not present in the reservation canonical state",
      });
    }
  }
}

function validateLedgerRecord(
  ledger: LedgerRow,
  reservation: ReservationRow | null,
  receiptByKey: ReadonlyMap<string, ReceiptRow>,
  findings: UsageReconciliationFinding[],
  unit: string,
): void {
  if (reservation === null) {
    findings.push({
      code: "LEDGER_RESERVATION_MISMATCH",
      reservationId: ledger.reservationId,
      unit,
      message: "ledger entry reservation is outside the requested reservation scope",
    });
  }
  if (
    ledger.organizationId !== ledger.reservationOrganizationId ||
    ledger.userId !== ledger.reservationUserId ||
    ledger.featureId !== ledger.reservationFeatureId ||
    ledger.runId !== ledger.reservationRunId ||
    ledger.reservedPeriodKey !== ledger.reservationPeriodKey
  ) {
    findings.push({
      code: "LEDGER_SCOPE_MISMATCH",
      reservationId: ledger.reservationId,
      unit,
      message: "ledger scope fields do not match its joined reservation scope",
    });
  }

  const receipt = receiptByKey.get(ledger.sourceEventReceiptKey);
  if (receipt === undefined) {
    findings.push({
      code: "LEDGER_RECEIPT_MISSING",
      reservationId: ledger.reservationId,
      unit,
      message: "ledger entry points to a source event without an immutable receipt",
    });
  } else {
    if (receipt.reservationId !== ledger.reservationId) {
      findings.push({
        code: "RECEIPT_RESERVATION_MISMATCH",
        reservationId: ledger.reservationId,
        unit,
        message: "ledger receipt belongs to a different reservation",
      });
    }
    if (reservation !== null) {
      const stateEvent = reservation.processedSourceEvents.find(
        (event) => event.sourceEventKey === ledger.sourceEventReceiptKey,
      );
      if (stateEvent === undefined || stateEvent.fingerprint !== receipt.fingerprint) {
        findings.push({
          code: "RECEIPT_STATE_MISMATCH",
          reservationId: ledger.reservationId,
          unit,
          message: "ledger receipt does not match the canonical reservation state",
        });
      }
    }
  }

  const canonicalSourceEventKey = JSON.stringify([
    "usage-ledger-source",
    ledger.sourceEventReceiptKey,
    ledger.kind,
  ]);
  if (ledger.sourceEventKey !== canonicalSourceEventKey) {
    findings.push({
      code: "LEDGER_SOURCE_KEY_MISMATCH",
      reservationId: ledger.reservationId,
      unit,
      message: "ledger source event key does not match its canonical receipt and kind",
    });
  }
}

function validateReservationState(
  reservation: ReservationRow,
  findings: UsageReconciliationFinding[],
): void {
  const invalid = (message: string) => findings.push({
    code: "RESERVATION_STATE_INVALID",
    reservationId: reservation.id,
    message,
  });
  if (reservation.consumedUserCredits > reservation.reservedUserCredits) {
    invalid("reservation consumed user credits exceed its reserved user credits");
  }
  if (reservation.status === "pending") {
    if (reservation.providerUsageState !== "reserved" || reservation.intendedDisposition !== null) {
      invalid("pending reservation must keep reserved Provider usage and no intended disposition");
    }
    if (
      reservation.heldUserCredits !== reservation.reservedUserCredits ||
      reservation.heldProviderCostJpyMicros !== reservation.reservedProviderCostJpyMicros ||
      reservation.consumedUserCredits !== 0n
    ) invalid("pending reservation amounts do not match its reservation");
    return;
  }
  if (reservation.status === "reconcile") {
    if (reservation.providerUsageState !== "unknown" || reservation.heldProviderCostJpyMicros <= 0n) {
      invalid("reconcile reservation must retain an unknown Provider hold");
    }
    if (reservation.intendedDisposition === null || reservation.heldUserCredits !== 0n) {
      invalid("reconcile reservation must retain its intended disposition and release user hold");
    }
    return;
  }
  if (
    reservation.providerUsageState !== "confirmed" ||
    reservation.intendedDisposition !== reservation.status ||
    reservation.heldUserCredits !== 0n ||
    reservation.heldProviderCostJpyMicros !== 0n
  ) invalid("terminal reservation state does not match its holds or provider usage state");
  if (reservation.status === "released" && reservation.consumedUserCredits !== 0n) {
    invalid("released reservation must not consume user credits");
  }
}

function checkReservationLedger(
  reservation: ReservationRow,
  entries: readonly LedgerRow[],
  findings: UsageReconciliationFinding[],
): void {
  const userEntries = entries.filter((entry) => entry.kind === "user_credit");
  const providerEntries = entries.filter((entry) => entry.kind === "provider_cost");
  const userTotal = userEntries.reduce((total, entry) => total + (entry.quantity ?? 0n), 0n);
  const escalationReceipts = escalationReceiptKeys(reservation.processedSourceEvents);
  const escalationEntries = providerEntries.filter((entry) => escalationReceipts.has(entry.sourceEventReceiptKey));
  if (escalationReceipts.size > 1 || escalationEntries.length !== escalationReceipts.size) {
    findings.push({
      code: "LEDGER_RESERVATION_MISMATCH",
      reservationId: reservation.id,
      message: "escalated reservation must record exactly one failed Attempt cost",
    });
  }
  if (reservation.status === "pending") {
    if (userEntries.length > 0 || providerEntries.length !== escalationEntries.length) findings.push({
      code: "LEDGER_RESERVATION_MISMATCH",
      reservationId: reservation.id,
      message: "pending reservation has immutable ledger entries before terminal disposition",
    });
    return;
  }
  if (reservation.status === "settled") {
    if (userEntries.length !== 1 || userTotal !== reservation.consumedUserCredits || providerEntries.length - escalationEntries.length !== 1) {
      findings.push({
        code: "LEDGER_RESERVATION_MISMATCH",
        reservationId: reservation.id,
        expected: reservation.consumedUserCredits.toString(),
        actual: userTotal.toString(),
        message: "settled reservation ledger entries do not match its consumed user credits and Provider cost",
      });
    }
    return;
  }
  if (reservation.status === "released") {
    if (userEntries.length > 0 || userTotal !== 0n || providerEntries.length - escalationEntries.length !== 1) {
      findings.push({
        code: "LEDGER_RESERVATION_MISMATCH",
        reservationId: reservation.id,
        expected: "0",
        actual: userTotal.toString(),
        message: "released reservation ledger entries do not match its user-credit disposition",
      });
    }
    return;
  }
  if (providerEntries.length !== escalationEntries.length) {
    findings.push({
      code: "LEDGER_RESERVATION_MISMATCH",
      reservationId: reservation.id,
      message: "reconcile reservation must not have a confirmed Provider ledger entry before reconciliation",
    });
  }
}

function createLifecycle(): MutableLifecycle {
  const bucket = () => ({
    count: 0,
    reservedUserCredits: 0n,
    reservedProviderCostJpyMicros: 0n,
    heldUserCredits: 0n,
    heldProviderCostJpyMicros: 0n,
    consumedUserCredits: 0n,
  });
  return { pending: bucket(), settled: bucket(), released: bucket(), reconcile: bucket(), unknownProviderUsageCount: 0 };
}

function freezeLifecycle(bucket: MutableLifecycleBucket): UsageReconciliationLifecycleBucket {
  return {
    count: bucket.count,
    reservedUserCredits: bucket.reservedUserCredits.toString(),
    reservedProviderCostJpyMicros: bucket.reservedProviderCostJpyMicros.toString(),
    heldUserCredits: bucket.heldUserCredits.toString(),
    heldProviderCostJpyMicros: bucket.heldProviderCostJpyMicros.toString(),
    consumedUserCredits: bucket.consumedUserCredits.toString(),
  };
}

function emptyAccumulator(): UnitAccumulator {
  return { reservationCount: 0, ledgerCount: 0, held: 0n, consumed: 0n, ledgerConsumed: 0n };
}

function addUnitSource(
  map: Map<string, UnitAccumulator>,
  unit: string,
  field: "reservationCount" | "ledgerCount" | "held" | "consumed" | "ledgerConsumed",
  value: number | bigint,
): void {
  const accumulator = map.get(unit) ?? emptyAccumulator();
  if (field === "reservationCount" || field === "ledgerCount") {
    if (typeof value !== "number") throw new ReconciliationStateError();
    if (field === "reservationCount") accumulator.reservationCount += value;
    else accumulator.ledgerCount += value;
  } else if (typeof value === "bigint") {
    if (field === "held") accumulator.held += value;
    else if (field === "consumed") accumulator.consumed += value;
    else accumulator.ledgerConsumed += value;
  } else {
    throw new ReconciliationStateError();
  }
  map.set(unit, accumulator);
}

function scopeWhere(
  alias: string,
  scope: UsageReconciliationScope,
  periodColumn: "period_key" | "reserved_period_key",
): { readonly sql: string; readonly params: readonly unknown[] } {
  const user = scope.userId === null ? `${alias}.user_id IS NULL` : `${alias}.user_id = ?`;
  return {
    sql: `${alias}.organization_id = ? AND ${user} AND ${alias}.feature_id = ? AND ${alias}.${periodColumn} = ?`,
    params: scope.userId === null
      ? [scope.organizationId, scope.featureId, scope.period.key]
      : [scope.organizationId, scope.userId, scope.featureId, scope.period.key],
  };
}

function boundedRows(
  rows: readonly Record<string, unknown>[],
  maxRecords: number,
  source: string,
): QueryRows & { readonly source: string } {
  return {
    rows: rows.length > maxRecords ? rows.slice(0, maxRecords) : rows,
    limited: rows.length > maxRecords,
    source,
  };
}

function parseGrantWindow(row: Record<string, unknown>): GrantWindow {
  return {
    startsAtMs: nonNegativeInteger(row, "starts_at_ms"),
    endsAtMs: nonNegativeInteger(row, "ends_at_ms"),
    credits: nonNegativeInteger(row, "user_credits"),
  };
}

function parseBalanceRow(row: Record<string, unknown>): BalanceRow {
  return {
    organizationId: text(row, "organization_id"),
    userId: nullableText(row, "user_id"),
    featureId: text(row, "feature_id"),
    periodKey: text(row, "period_key"),
    unit: text(row, "unit"),
    limit: nonNegativeInteger(row, "limit_amount"),
    held: nonNegativeInteger(row, "held_amount"),
    consumed: nonNegativeInteger(row, "consumed_amount"),
  };
}

function parseReservationRow(row: Record<string, unknown>): ReservationRow {
  const status = text(row, "status");
  const providerUsageState = text(row, "provider_usage_state");
  const intendedDisposition = nullableText(row, "intended_disposition");
  if (!isReservationStatus(status) || !isProviderUsageState(providerUsageState) ||
      (intendedDisposition !== null && intendedDisposition !== "settled" && intendedDisposition !== "released")) {
    throw new ReconciliationStateError();
  }
  return {
    id: text(row, "id"),
    sourceEventKey: text(row, "source_event_key"),
    sourceEventFingerprint: text(row, "source_event_fingerprint"),
    organizationId: text(row, "organization_id"),
    userId: nullableText(row, "user_id"),
    featureId: text(row, "feature_id"),
    runId: text(row, "run_id"),
    periodKey: text(row, "period_key"),
    userCreditUnit: text(row, "user_credit_unit"),
    reservedUserCredits: nonNegativeInteger(row, "reserved_user_credits"),
    reservedProviderCostJpyMicros: nonNegativeInteger(row, "reserved_provider_cost_jpy_micros"),
    heldUserCredits: nonNegativeInteger(row, "held_user_credits"),
    heldProviderCostJpyMicros: nonNegativeInteger(row, "held_provider_cost_jpy_micros"),
    consumedUserCredits: nonNegativeInteger(row, "consumed_user_credits"),
    status,
    providerUsageState,
    intendedDisposition,
    processedSourceEvents: parseProcessedSourceEvents(text(row, "state_json")),
  };
}

function parseReceiptRow(row: Record<string, unknown>): ReceiptRow {
  return {
    sourceEventKey: text(row, "source_event_key"),
    reservationId: text(row, "reservation_id"),
    fingerprint: text(row, "fingerprint"),
  };
}

function parseLedgerRow(row: Record<string, unknown>): LedgerRow {
  const kind = text(row, "kind");
  if (kind !== "user_credit" && kind !== "provider_cost") throw new ReconciliationStateError();
  const unit = nullableText(row, "unit");
  const quantity = nullableInteger(row, "quantity");
  const jpyCostMicros = nullableInteger(row, "jpy_cost_micros");
  if (kind === "user_credit" && (unit === null || quantity === null || jpyCostMicros !== null)) {
    throw new ReconciliationStateError();
  }
  if (kind === "provider_cost" && (unit !== null || quantity !== null || jpyCostMicros === null)) {
    throw new ReconciliationStateError();
  }
  return {
    entryId: text(row, "entry_id"),
    sourceEventKey: text(row, "source_event_key"),
    sourceEventReceiptKey: text(row, "source_event_receipt_key"),
    reservationId: text(row, "reservation_id"),
    organizationId: text(row, "organization_id"),
    userId: nullableText(row, "user_id"),
    featureId: text(row, "feature_id"),
    runId: text(row, "run_id"),
    reservedPeriodKey: text(row, "reserved_period_key"),
    reservationOrganizationId: text(row, "reservation_organization_id"),
    reservationUserId: nullableText(row, "reservation_user_id"),
    reservationFeatureId: text(row, "reservation_feature_id"),
    reservationRunId: text(row, "reservation_run_id"),
    reservationPeriodKey: text(row, "reservation_period_key"),
    kind,
    unit,
    quantity,
    jpyCostMicros,
  };
}

function parseProcessedSourceEvents(serialized: string): readonly ProcessedSourceEvent[] {
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new ReconciliationStateError();
  }
  if (!isRecord(value) || !Array.isArray(value.processedSourceEvents) || value.processedSourceEvents.length === 0) {
    throw new ReconciliationStateError();
  }
  const keys = new Set<string>();
  return value.processedSourceEvents.map((item): ProcessedSourceEvent => {
    if (!isRecord(item) || !nonEmpty(item.sourceEventKey) || !nonEmpty(item.fingerprint)) {
      throw new ReconciliationStateError();
    }
    if (keys.has(item.sourceEventKey)) throw new ReconciliationStateError();
    keys.add(item.sourceEventKey);
    return { sourceEventKey: item.sourceEventKey, fingerprint: item.fingerprint };
  });
}

function validateInput(
  scope: UsageReconciliationScope,
  options: UsageReconciliationOptions,
): number | null {
  if (!isRecord(scope) || typeof options !== "object" || options === null || Array.isArray(options)) return null;
  if (!nonEmpty(scope.organizationId) ||
      (scope.userId !== null && !nonEmpty(scope.userId)) ||
      !nonEmpty(scope.featureId) ||
      !isRecord(scope.period) ||
      scope.period.timeZone !== JST_TIME_ZONE ||
      !/^\d{4}-\d{2}$/u.test(scope.period.key)) return null;
  const [yearText, monthText] = scope.period.key.split("-");
  let expected: JstMonthlyPeriod;
  try {
    expected = createJstMonthlyPeriod(Number(yearText), Number(monthText));
  } catch {
    return null;
  }
  if (scope.period.startsAtUtc !== expected.startsAtUtc || scope.period.endsAtUtc !== expected.endsAtUtc) return null;
  const maxRecords = (options as UsageReconciliationOptions).maxRecords ?? USAGE_RECONCILIATION_DEFAULT_MAX_RECORDS;
  if (!Number.isSafeInteger(maxRecords) || maxRecords < 1 || maxRecords > USAGE_RECONCILIATION_MAX_RECORDS) return null;
  return maxRecords;
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function text(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (!nonEmpty(value)) throw new ReconciliationStateError();
  return value;
}

function nullableText(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (!nonEmpty(value)) throw new ReconciliationStateError();
  return value;
}

function nonNegativeInteger(row: Record<string, unknown>, key: string): bigint {
  const value = row[key];
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/u.test(value)) throw new ReconciliationStateError();
  const integer = BigInt(value);
  if (integer < 0n) throw new ReconciliationStateError();
  return integer;
}

function nullableInteger(row: Record<string, unknown>, key: string): bigint | null {
  const value = row[key];
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/u.test(value)) throw new ReconciliationStateError();
  return BigInt(value);
}

function isReservationStatus(value: string): value is ReservationStatus {
  return value === "pending" || value === "settled" || value === "released" || value === "reconcile";
}

function isProviderUsageState(value: string): value is ProviderUsageState {
  return value === "reserved" || value === "unknown" || value === "confirmed";
}

class ReconciliationStateError extends Error {}
class DatabaseUnavailableError extends Error {
  constructor(cause?: unknown) {
    super("usage reconciliation database read failed", { cause });
  }
}
