import { isRecord } from "@minori/contracts";

import {
  applyUsageEvent,
  createUsageReservation,
  isProviderCostQuote,
  type CreateUsageReservationInput,
  type EscalateUsageEvent,
  type ProcessedSourceEvent,
  type UsageEvent,
  type UsageLedgerEntry,
  type UsageReservation,
  type UsageTransitionResult,
} from "./index.js";
import {
  grantedCreditsSql,
  grantedProviderCost,
  grantedProviderCostSql,
  readGrantedCredits,
} from "../quota-grants/store.js";

export const PROVIDER_COST_JPY_MICROS_UNIT = "provider_cost_jpy_micros" as const;

const RESERVATION_GUARD_SQL = `INSERT INTO usage_transaction_guards (id, assertion)
  WITH granted AS (SELECT (${grantedCreditsSql("?11", "?12", "?13")}) AS credits)
  SELECT ?1, CASE WHEN
      NOT EXISTS (SELECT 1 FROM quota_reservations WHERE id = ?2 OR source_event_key = ?3 OR run_id = ?4)
      AND EXISTS (SELECT 1 FROM quota_balances WHERE id = ?5 AND limit_amount = ?6
        AND held_amount + consumed_amount + ?7 <= limit_amount + granted.credits)
      AND EXISTS (SELECT 1 FROM quota_balances WHERE id = ?8 AND limit_amount = ?9
        AND held_amount + consumed_amount + ?10 <= limit_amount + ${grantedProviderCostSql("granted.credits", "?6", "?9")})
    THEN 1 ELSE 0 END
  FROM granted`;

interface ReservationGuardBindings {
  readonly guardId: string;
  readonly reservation: UsageReservation;
  readonly userBalanceId: string;
  readonly providerBalanceId: string;
  readonly input: ReserveUsageInput;
}

function reservationGuardBindings(bindings: ReservationGuardBindings): readonly (string | number)[] {
  const { guardId, reservation, userBalanceId, providerBalanceId, input } = bindings;
  return [
    guardId,
    reservation.reservationId,
    reservation.sourceEventKey,
    reservation.runId,
    userBalanceId,
    input.userCreditLimit,
    reservation.reservedUserCredits,
    providerBalanceId,
    input.providerCostJpyMicrosLimit,
    reservation.reservedProviderCostJpyMicros,
    reservation.organizationId,
    reservation.featureId,
    Date.parse(reservation.reservedAt),
  ];
}

export type UsageRepositoryErrorCode =
  | "INVALID_INPUT"
  | "RESERVATION_NOT_FOUND"
  | "SOURCE_EVENT_CONFLICT"
  | "QUOTA_EXCEEDED"
  | "BALANCE_LIMIT_CONFLICT"
  | "CONCURRENT_MODIFICATION"
  | "CORRUPT_STATE";

export class UsageRepositoryError extends Error {
  readonly code: UsageRepositoryErrorCode;

  constructor(code: UsageRepositoryErrorCode, message: string) {
    super(message);
    this.name = "UsageRepositoryError";
    this.code = code;
  }
}

export interface ReserveUsageInput {
  readonly reservation: CreateUsageReservationInput;
  readonly userCreditLimit: number;
  readonly providerCostJpyMicrosLimit: number;
}

export interface ReserveUsageResult {
  readonly reservation: UsageReservation;
  readonly duplicate: boolean;
}

export interface AtomicReservationStatementContext {
  readonly reservation: UsageReservation;
  readonly receipt: ProcessedSourceEvent;
  readonly recordedAt: string;
}

export type AtomicReservationStatementFactory = (
  context: AtomicReservationStatementContext,
) => readonly D1PreparedStatement[];

/**
 * Statements that must commit together with a Usage event transition.
 *
 * Callers use the resulting reservation in their statements; the previous
 * reservation is exposed so a caller can add an optimistic guard without
 * re-reading the database in a second transaction.
 */
export interface AtomicUsageEventStatementContext {
  readonly previousReservation: UsageReservation;
  readonly reservation: UsageReservation;
  readonly transition: UsageTransitionResult;
  readonly event: UsageEvent;
  readonly receipt: ProcessedSourceEvent;
  readonly recordedAt: string;
}

export type AtomicUsageEventStatementFactory = (
  context: AtomicUsageEventStatementContext,
) => readonly D1PreparedStatement[];

export interface QuotaBalanceKey {
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly periodKey: string;
  readonly unit: string;
}

export interface QuotaBalance extends QuotaBalanceKey {
  readonly limitAmount: number;
  readonly heldAmount: number;
  readonly consumedAmount: number;
}

export interface StoredReservationRow {
  readonly id: string;
  readonly source_event_key: string;
  readonly source_event_fingerprint: string;
  readonly run_id: string;
  readonly state_json: string;
  readonly version: number;
  readonly status: string;
}

const STORED_RESERVATION_COLUMNS = ["id", "source_event_key", "source_event_fingerprint", "run_id", "state_json", "version", "status"] as const satisfies readonly (keyof StoredReservationRow)[];

export function storedReservationColumns(alias: string): string {
  return STORED_RESERVATION_COLUMNS.map((column) => `${alias}.${column}`).join(", ");
}

interface StoredReceiptRow {
  readonly reservation_id: string;
  readonly fingerprint: string;
}

interface StoredBalanceRow {
  readonly organization_id: string;
  readonly user_id: string | null;
  readonly feature_id: string;
  readonly period_key: string;
  readonly unit: string;
  readonly limit_amount: number;
  readonly held_amount: number;
  readonly consumed_amount: number;
}

interface StoredQuantityRow {
  readonly ledger_entry_id: string;
  readonly line_index: number;
  readonly unit_type: string;
  readonly quantity: number;
  readonly rate_numerator_native_micros: number;
  readonly rate_denominator_units: number;
}

export class D1UsageRepository {
  readonly #database: D1Database;

  constructor(database: D1Database) {
    this.#database = database;
  }

  async reserve(input: ReserveUsageInput): Promise<ReserveUsageResult> {
    return this.reserveWithAtomicStatements(input, () => []);
  }

  async reserveWithAtomicStatements(
    input: ReserveUsageInput,
    statementFactory: AtomicReservationStatementFactory,
  ): Promise<ReserveUsageResult> {
    assertLimit("userCreditLimit", input.userCreditLimit);
    assertLimit("providerCostJpyMicrosLimit", input.providerCostJpyMicrosLimit);
    const reservation = createUsageReservation(input.reservation);
    if (reservation.userCreditUnit === PROVIDER_COST_JPY_MICROS_UNIT) {
      throw new UsageRepositoryError(
        "INVALID_INPUT",
        "userCreditUnit is reserved for Provider cost balances",
      );
    }
    if (
      reservation.reservedUserCredits > input.userCreditLimit ||
      reservation.reservedProviderCostJpyMicros > input.providerCostJpyMicrosLimit
    ) {
      throw new UsageRepositoryError("QUOTA_EXCEEDED", "quota reservation exceeds its limit");
    }
    const receipt = reservation.processedSourceEvents[0];
    if (receipt === undefined) {
      throw new UsageRepositoryError("CORRUPT_STATE", "reservation receipt is missing");
    }

    const collision = await this.#findReservationCollision(reservation);
    if (collision !== null) return duplicateOrConflict(collision, reservation, receipt);

    const userBalanceId = balanceId(reservation, reservation.userCreditUnit);
    const providerBalanceId = balanceId(reservation, PROVIDER_COST_JPY_MICROS_UNIT);
    const userScopeKey = toUserScopeKey(reservation.userId);
    const guardId = crypto.randomUUID();
    const recordedAt = reservation.reservedAt;

    let additionalStatements: readonly D1PreparedStatement[];
    try {
      additionalStatements = statementFactory({
        reservation,
        receipt,
        recordedAt,
      });
      if (!Array.isArray(additionalStatements)) {
        throw new UsageRepositoryError(
          "INVALID_INPUT",
          "atomic reservation statement factory must return an array",
        );
      }
      await this.#database.batch([
        this.#database
          .prepare(
            "INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, ?9, ?9) ON CONFLICT(id) DO NOTHING",
          )
          .bind(
            userBalanceId,
            reservation.organizationId,
            reservation.userId,
            userScopeKey,
            reservation.featureId,
            reservation.period.key,
            reservation.userCreditUnit,
            input.userCreditLimit,
            recordedAt,
          ),
        this.#database
          .prepare(
            "INSERT INTO quota_balances (id, organization_id, user_id, user_scope_key, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 0, 0, ?9, ?9) ON CONFLICT(id) DO NOTHING",
          )
          .bind(
            providerBalanceId,
            reservation.organizationId,
            reservation.userId,
            userScopeKey,
            reservation.featureId,
            reservation.period.key,
            PROVIDER_COST_JPY_MICROS_UNIT,
            input.providerCostJpyMicrosLimit,
            recordedAt,
          ),
        this.#database
          .prepare(RESERVATION_GUARD_SQL)
          .bind(...reservationGuardBindings({ guardId, reservation, userBalanceId, providerBalanceId, input })),
        reservationInsert(this.#database, reservation, receipt, recordedAt),
        this.#database
          .prepare(
            "INSERT INTO usage_event_receipts (source_event_key, reservation_id, fingerprint, recorded_at) VALUES (?1, ?2, ?3, ?4)",
          )
          .bind(
            receipt.sourceEventKey,
            reservation.reservationId,
            receipt.fingerprint,
            recordedAt,
          ),
        this.#database
          .prepare(
            "UPDATE quota_balances SET held_amount = held_amount + ?1, updated_at = ?2 WHERE id = ?3",
          )
          .bind(reservation.reservedUserCredits, recordedAt, userBalanceId),
        this.#database
          .prepare(
            "UPDATE quota_balances SET held_amount = held_amount + ?1, updated_at = ?2 WHERE id = ?3",
          )
          .bind(
            reservation.reservedProviderCostJpyMicros,
            recordedAt,
            providerBalanceId,
          ),
        ...additionalStatements,
        this.#database
          .prepare("DELETE FROM usage_transaction_guards WHERE id = ?1")
          .bind(guardId),
      ]);
    } catch (error) {
      return this.#diagnoseReservationFailure(input, reservation, receipt, error);
    }

    return { reservation, duplicate: false };
  }

  async applyEvent(
    reservationId: string,
    event: UsageEvent,
  ): Promise<UsageTransitionResult> {
    return this.applyEventWithAtomicStatements(reservationId, event, () => []);
  }

  async applyEventWithAtomicStatements(
    reservationId: string,
    event: UsageEvent,
    statementFactory: AtomicUsageEventStatementFactory,
  ): Promise<UsageTransitionResult> {
    const stored = await this.#findReservationById(reservationId);
    if (stored === null) {
      throw new UsageRepositoryError("RESERVATION_NOT_FOUND", "reservation was not found");
    }
    const prepared = prepareUsageEvent(this.#database, stored, event, statementFactory);
    if (prepared.kind === "duplicate") return prepared.transition;

    try {
      await this.#database.batch([...prepared.statements]);
    } catch (error) {
      return this.#diagnoseEventFailure(
        reservationId,
        event,
        prepared.receipt,
        stored.version,
        error,
      );
    }
    return prepared.transition;
  }

  async getReservation(reservationId: string): Promise<UsageReservation | null> {
    const stored = await this.#findReservationById(reservationId);
    return stored === null ? null : decodeStoredReservation(stored);
  }

  async getReservationForRun(runId: string, organizationId: string): Promise<UsageReservation | null> {
    const stored = await this.#database
      .prepare(
        `SELECT ${storedReservationColumns("quota_reservations")} FROM quota_reservations WHERE run_id = ?1 AND organization_id = ?2`,
      )
      .bind(runId, organizationId)
      .first<StoredReservationRow>();
    return stored === null ? null : decodeStoredReservation(stored);
  }

  async getBalance(key: QuotaBalanceKey): Promise<QuotaBalance | null> {
    const row = await this.#database
      .prepare(
        "SELECT organization_id, user_id, feature_id, period_key, unit, limit_amount, held_amount, consumed_amount FROM quota_balances WHERE id = ?1",
      )
      .bind(balanceId(key, key.unit))
      .first<StoredBalanceRow>();
    if (row === null) return null;
    return {
      organizationId: row.organization_id,
      userId: row.user_id,
      featureId: row.feature_id,
      periodKey: row.period_key,
      unit: row.unit,
      limitAmount: nonNegativeSafeInteger(row.limit_amount, "limit_amount"),
      heldAmount: nonNegativeSafeInteger(row.held_amount, "held_amount"),
      consumedAmount: nonNegativeSafeInteger(row.consumed_amount, "consumed_amount"),
    };
  }

  async listLedgerEntries(reservationId: string): Promise<readonly UsageLedgerEntry[]> {
    const [entries, quantities] = await Promise.all([
      this.#database
        .prepare(
          "SELECT entry_id, source_event_key, source_event_receipt_key, organization_id, user_id, feature_id, run_id, attempt_id, provider_request_id, kind, unit, quantity, certainty, provider_id, model_id, native_cost_micros, currency, pricing_version, fx_version, fx_numerator_jpy_micros, fx_denominator_native_micros, jpy_cost_micros, occurred_at, reserved_period_key FROM usage_ledger WHERE reservation_id = ?1 ORDER BY recorded_at, entry_id",
        )
        .bind(reservationId)
        .all<Record<string, unknown>>(),
      this.#database
        .prepare(
          "SELECT q.ledger_entry_id, q.line_index, q.unit_type, q.quantity, q.rate_numerator_native_micros, q.rate_denominator_units FROM usage_ledger_quantities q INNER JOIN usage_ledger l ON l.entry_id = q.ledger_entry_id WHERE l.reservation_id = ?1 ORDER BY q.ledger_entry_id, q.line_index",
        )
        .bind(reservationId)
        .all<StoredQuantityRow>(),
    ]);
    const quantitiesByEntry = new Map<string, StoredQuantityRow[]>();
    for (const row of quantities.results) {
      const existing = quantitiesByEntry.get(row.ledger_entry_id) ?? [];
      existing.push(row);
      quantitiesByEntry.set(row.ledger_entry_id, existing);
    }
    return entries.results.map((row) =>
      decodeLedgerEntry(row, quantitiesByEntry.get(stringField(row, "entry_id")) ?? []),
    );
  }

  async #findReservationById(id: string): Promise<StoredReservationRow | null> {
    return this.#database
      .prepare(
        `SELECT ${storedReservationColumns("quota_reservations")} FROM quota_reservations WHERE id = ?1`,
      )
      .bind(id)
      .first<StoredReservationRow>();
  }

  async #findReservationCollision(
    reservation: UsageReservation,
  ): Promise<StoredReservationRow | null> {
    return this.#database
      .prepare(
        `SELECT ${storedReservationColumns("quota_reservations")} FROM quota_reservations WHERE id = ?1 OR source_event_key = ?2 OR run_id = ?3 LIMIT 1`,
      )
      .bind(reservation.reservationId, reservation.sourceEventKey, reservation.runId)
      .first<StoredReservationRow>();
  }

  async #diagnoseReservationFailure(
    input: ReserveUsageInput,
    reservation: UsageReservation,
    receipt: ProcessedSourceEvent,
    originalError: unknown,
  ): Promise<ReserveUsageResult> {
    const collision = await this.#findReservationCollision(reservation);
    if (collision !== null) return duplicateOrConflict(collision, reservation, receipt);
    const [userBalance, providerBalance] = await Promise.all([
      this.getBalance({
        ...reservation,
        periodKey: reservation.period.key,
        unit: reservation.userCreditUnit,
      }),
      this.getBalance({
        ...reservation,
        periodKey: reservation.period.key,
        unit: PROVIDER_COST_JPY_MICROS_UNIT,
      }),
    ]);
    if (
      (userBalance !== null && userBalance.limitAmount !== input.userCreditLimit) ||
      (providerBalance !== null &&
        providerBalance.limitAmount !== input.providerCostJpyMicrosLimit)
    ) {
      throw new UsageRepositoryError(
        "BALANCE_LIMIT_CONFLICT",
        "quota limit differs from the existing balance policy",
      );
    }
    const grantedCredits = await readGrantedCredits(
      this.#database,
      reservation.organizationId,
      reservation.featureId,
      Date.parse(reservation.reservedAt),
    );
    const exceeds = (balance: QuotaBalance, reserved: number, granted: bigint) =>
      BigInt(balance.heldAmount + balance.consumedAmount + reserved) > BigInt(balance.limitAmount) + granted;
    const grantedCost = grantedProviderCost(
      grantedCredits,
      BigInt(input.userCreditLimit),
      BigInt(input.providerCostJpyMicrosLimit),
    );
    if (
      userBalance !== null &&
      providerBalance !== null &&
      (exceeds(userBalance, reservation.reservedUserCredits, grantedCredits) ||
        exceeds(providerBalance, reservation.reservedProviderCostJpyMicros, grantedCost))
    ) {
      throw new UsageRepositoryError("QUOTA_EXCEEDED", "quota reservation exceeds its limit");
    }
    throw originalError;
  }

  async #escalationExceedsLimit(reservationId: string, event: EscalateUsageEvent): Promise<boolean> {
    const reservation = await this.getReservation(reservationId);
    if (reservation === null || reservation.status !== "pending") return false;
    const [userBalance, providerBalance] = await Promise.all([
      this.getBalance({ ...reservation, periodKey: reservation.period.key, unit: reservation.userCreditUnit }),
      this.getBalance({ ...reservation, periodKey: reservation.period.key, unit: PROVIDER_COST_JPY_MICROS_UNIT }),
    ]);
    if (userBalance === null || providerBalance === null) return false;
    const grantedCredits = await readGrantedCredits(
      this.#database,
      reservation.organizationId,
      reservation.featureId,
      Date.parse(event.occurredAt),
    );
    const grantedCost = grantedProviderCost(
      grantedCredits,
      BigInt(userBalance.limitAmount),
      BigInt(providerBalance.limitAmount),
    );
    const after =
      BigInt(providerBalance.heldAmount) -
      BigInt(reservation.heldProviderCostJpyMicros) +
      BigInt(event.fallbackProviderCostJpyMicros) +
      BigInt(providerBalance.consumedAmount) +
      BigInt(event.providerCost.jpyCostMicros);
    return after > BigInt(providerBalance.limitAmount) + grantedCost;
  }

  async #diagnoseEventFailure(
    reservationId: string,
    event: UsageEvent,
    receipt: ProcessedSourceEvent,
    expectedVersion: number,
    originalError: unknown,
  ): Promise<UsageTransitionResult> {
    const storedReceipt = await this.#database
      .prepare(
        "SELECT reservation_id, fingerprint FROM usage_event_receipts WHERE source_event_key = ?1",
      )
      .bind(receipt.sourceEventKey)
      .first<StoredReceiptRow>();
    if (storedReceipt !== null) {
      if (
        storedReceipt.reservation_id !== reservationId ||
        storedReceipt.fingerprint !== receipt.fingerprint
      ) {
        throw new UsageRepositoryError(
          "SOURCE_EVENT_CONFLICT",
          "sourceEventKey was already used with a different payload or reservation",
        );
      }
      const latest = await this.getReservation(reservationId);
      if (latest === null) {
        throw new UsageRepositoryError("CORRUPT_STATE", "reservation disappeared");
      }
      return applyUsageEvent(latest, event);
    }
    const latest = await this.#findReservationById(reservationId);
    if (latest !== null && latest.version !== expectedVersion) {
      throw new UsageRepositoryError(
        "CONCURRENT_MODIFICATION",
        "reservation changed while applying the event",
      );
    }
    if (event.type === "escalate" && await this.#escalationExceedsLimit(reservationId, event)) {
      throw new UsageRepositoryError("QUOTA_EXCEEDED", "fallback reservation exceeds its limit");
    }
    throw originalError;
  }
}

export type PreparedUsageEvent =
  | { readonly kind: "duplicate"; readonly transition: UsageTransitionResult }
  | {
      readonly kind: "prepared";
      readonly transition: UsageTransitionResult;
      readonly receipt: ProcessedSourceEvent;
      readonly holdReductions: readonly { readonly balanceId: string; readonly amount: number }[];
      readonly statements: readonly D1PreparedStatement[];
    };

export function prepareUsageEvent(
  database: D1Database,
  stored: StoredReservationRow,
  event: UsageEvent,
  statementFactory: AtomicUsageEventStatementFactory,
): PreparedUsageEvent {
  const current = decodeStoredReservation(stored);
  const transition = applyUsageEvent(current, event);
  if (transition.duplicate) return { kind: "duplicate", transition };

  const receipt = transition.reservation.processedSourceEvents.at(-1);
  if (receipt === undefined || receipt.sourceEventKey !== event.sourceEventKey) {
    throw new UsageRepositoryError("CORRUPT_STATE", "event receipt is missing");
  }
  const guardId = crypto.randomUUID();
  const userBalanceId = balanceId(current, current.userCreditUnit);
  const providerBalanceId = balanceId(current, PROVIDER_COST_JPY_MICROS_UNIT);
  const userHeldDelta = current.heldUserCredits - transition.reservation.heldUserCredits;
  const providerHeldDelta =
    current.heldProviderCostJpyMicros -
    transition.reservation.heldProviderCostJpyMicros;
  const userConsumedDelta = sumLedger(transition.ledgerEntries, "user_credit");
  const providerConsumedDelta = sumLedger(transition.ledgerEntries, "provider_cost");
  let additionalStatements: readonly D1PreparedStatement[];
  try {
    additionalStatements = statementFactory({
      previousReservation: current,
      reservation: transition.reservation,
      transition,
      event,
      receipt,
      recordedAt: event.occurredAt,
    });
    if (!Array.isArray(additionalStatements)) {
      throw new UsageRepositoryError(
        "INVALID_INPUT",
        "atomic Usage event statement factory must return an array",
      );
    }
  } catch (error) {
    if (error instanceof UsageRepositoryError) throw error;
    throw new UsageRepositoryError(
      "INVALID_INPUT",
      "atomic Usage event statement factory failed",
    );
  }
  const statements: D1PreparedStatement[] = [
    database
      .prepare(
        "INSERT INTO usage_transaction_guards (id, assertion) SELECT ?1, CASE WHEN EXISTS (SELECT 1 FROM quota_reservations WHERE id = ?2 AND version = ?3 AND status = ?4) AND NOT EXISTS (SELECT 1 FROM usage_event_receipts WHERE source_event_key = ?5) AND EXISTS (SELECT 1 FROM quota_balances WHERE id = ?6) AND EXISTS (SELECT 1 FROM quota_balances WHERE id = ?7) THEN 1 ELSE 0 END",
      )
      .bind(
        guardId,
        stored.id,
        stored.version,
        stored.status,
        receipt.sourceEventKey,
        userBalanceId,
        providerBalanceId,
      ),
    reservationUpdate(
      database,
      transition.reservation,
      stored.version + 1,
      event.occurredAt,
      stored.version,
    ),
    database
      .prepare(
        "INSERT INTO usage_event_receipts (source_event_key, reservation_id, fingerprint, recorded_at) VALUES (?1, ?2, ?3, ?4)",
      )
      .bind(receipt.sourceEventKey, stored.id, receipt.fingerprint, event.occurredAt),
    database
      .prepare(
        "UPDATE quota_balances SET held_amount = held_amount - ?1, consumed_amount = consumed_amount + ?2, updated_at = ?3 WHERE id = ?4",
      )
      .bind(userHeldDelta, userConsumedDelta, event.occurredAt, userBalanceId),
    database
      .prepare(
        "UPDATE quota_balances SET held_amount = held_amount - ?1, consumed_amount = consumed_amount + ?2, updated_at = ?3 WHERE id = ?4",
      )
      .bind(
        providerHeldDelta,
        providerConsumedDelta,
        event.occurredAt,
        providerBalanceId,
      ),
    ...transition.ledgerEntries.flatMap((entry) =>
      ledgerStatements(database, stored.id, entry, event.occurredAt),
    ),
    ...(event.type === "escalate"
      ? escalationLimitStatements(database, current, userBalanceId, providerBalanceId, event.occurredAt)
      : []),
    ...additionalStatements,
    database
      .prepare("DELETE FROM usage_transaction_guards WHERE id = ?1")
      .bind(guardId),
  ];
  const holdReductions = [
    { balanceId: userBalanceId, amount: userHeldDelta },
    { balanceId: providerBalanceId, amount: providerHeldDelta },
  ];
  return { kind: "prepared", transition, receipt, holdReductions, statements };
}

export function createD1UsageRepository(database: D1Database): D1UsageRepository {
  return new D1UsageRepository(database);
}

function reservationInsert(
  database: D1Database,
  reservation: UsageReservation,
  receipt: ProcessedSourceEvent,
  updatedAt: string,
): D1PreparedStatement {
  return database
    .prepare(
      "INSERT INTO quota_reservations (id, source_event_key, source_event_fingerprint, organization_id, user_id, user_scope_key, feature_id, run_id, period_key, period_starts_at_utc, period_ends_at_utc, user_credit_unit, reserved_user_credits, reserved_provider_cost_jpy_micros, held_user_credits, held_provider_cost_jpy_micros, consumed_user_credits, status, provider_usage_state, intended_disposition, pending_reconciliation_attempt_id, pending_provider_request_id, reserved_at, state_json, version, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, 1, ?25)",
    )
    .bind(
      reservation.reservationId,
      reservation.sourceEventKey,
      receipt.fingerprint,
      reservation.organizationId,
      reservation.userId,
      toUserScopeKey(reservation.userId),
      reservation.featureId,
      reservation.runId,
      reservation.period.key,
      reservation.period.startsAtUtc,
      reservation.period.endsAtUtc,
      reservation.userCreditUnit,
      reservation.reservedUserCredits,
      reservation.reservedProviderCostJpyMicros,
      reservation.heldUserCredits,
      reservation.heldProviderCostJpyMicros,
      reservation.consumedUserCredits,
      reservation.status,
      reservation.providerUsageState,
      reservation.intendedDisposition,
      reservation.pendingReconciliationAttemptId,
      reservation.pendingProviderRequestId,
      reservation.reservedAt,
      JSON.stringify(reservation),
      updatedAt,
    );
}

function reservationUpdate(
  database: D1Database,
  reservation: UsageReservation,
  nextVersion: number,
  updatedAt: string,
  expectedVersion: number,
): D1PreparedStatement {
  return database
    .prepare(
      "UPDATE quota_reservations SET held_user_credits = ?1, held_provider_cost_jpy_micros = ?2, consumed_user_credits = ?3, status = ?4, provider_usage_state = ?5, intended_disposition = ?6, pending_reconciliation_attempt_id = ?7, pending_provider_request_id = ?8, state_json = ?9, version = ?10, updated_at = ?11, reserved_provider_cost_jpy_micros = ?14 WHERE id = ?12 AND version = ?13",
    )
    .bind(
      reservation.heldUserCredits,
      reservation.heldProviderCostJpyMicros,
      reservation.consumedUserCredits,
      reservation.status,
      reservation.providerUsageState,
      reservation.intendedDisposition,
      reservation.pendingReconciliationAttemptId,
      reservation.pendingProviderRequestId,
      JSON.stringify(reservation),
      nextVersion,
      updatedAt,
      reservation.reservationId,
      expectedVersion,
      reservation.reservedProviderCostJpyMicros,
    );
}

function escalationLimitStatements(
  database: D1Database,
  reservation: UsageReservation,
  userBalanceId: string,
  providerBalanceId: string,
  occurredAt: string,
): D1PreparedStatement[] {
  const guardId = crypto.randomUUID();
  return [
    database
      .prepare(
        `INSERT INTO usage_transaction_guards (id, assertion)
  WITH granted AS (SELECT (${grantedCreditsSql("?3", "?4", "?5")}) AS credits)
  SELECT ?1, CASE WHEN EXISTS (
      SELECT 1 FROM quota_balances AS provider_balance, quota_balances AS user_balance
       WHERE provider_balance.id = ?2 AND user_balance.id = ?6
         AND provider_balance.held_amount + provider_balance.consumed_amount <= provider_balance.limit_amount
           + ${grantedProviderCostSql("granted.credits", "user_balance.limit_amount", "provider_balance.limit_amount")}
    ) THEN 1 ELSE 0 END
  FROM granted`,
      )
      .bind(
        guardId,
        providerBalanceId,
        reservation.organizationId,
        reservation.featureId,
        Date.parse(occurredAt),
        userBalanceId,
      ),
    database.prepare("DELETE FROM usage_transaction_guards WHERE id = ?1").bind(guardId),
  ];
}

function ledgerStatements(
  database: D1Database,
  reservationId: string,
  entry: UsageLedgerEntry,
  recordedAt: string,
): D1PreparedStatement[] {
  const userCredit = entry.kind === "user_credit" ? entry : null;
  const providerCost = entry.kind === "provider_cost" ? entry : null;
  const ledger = database
    .prepare(
      "INSERT INTO usage_ledger (entry_id, source_event_key, source_event_receipt_key, reservation_id, organization_id, user_id, feature_id, run_id, attempt_id, provider_request_id, kind, unit, quantity, certainty, provider_id, model_id, native_cost_micros, currency, pricing_version, fx_version, fx_numerator_jpy_micros, fx_denominator_native_micros, jpy_cost_micros, occurred_at, reserved_period_key, recorded_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26)",
    )
    .bind(
      entry.entryId,
      entry.sourceEventKey,
      entry.sourceEventReceiptKey,
      reservationId,
      entry.organizationId,
      entry.userId,
      entry.featureId,
      entry.runId,
      entry.attemptId,
      entry.providerRequestId,
      entry.kind,
      userCredit?.unit ?? null,
      userCredit?.quantity ?? null,
      providerCost?.certainty ?? null,
      providerCost?.providerId ?? null,
      providerCost?.modelId ?? null,
      providerCost?.nativeCostMicros ?? null,
      providerCost?.currency ?? null,
      providerCost?.pricingVersion ?? null,
      providerCost?.fxVersion ?? null,
      providerCost?.fxNumeratorJpyMicros ?? null,
      providerCost?.fxDenominatorNativeMicros ?? null,
      providerCost?.jpyCostMicros ?? null,
      entry.occurredAt,
      entry.reservedPeriodKey,
      recordedAt,
    );
  if (providerCost === null) return [ledger];
  return [
    ledger,
    ...providerCost.usageLines.map((line, lineIndex) =>
      database
        .prepare(
          "INSERT INTO usage_ledger_quantities (id, ledger_entry_id, line_index, unit_type, quantity, rate_numerator_native_micros, rate_denominator_units) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
        )
        .bind(
          JSON.stringify(["usage-ledger-quantity", entry.entryId, lineIndex]),
          entry.entryId,
          lineIndex,
          line.unitType,
          line.quantity,
          line.rateNumeratorNativeMicros,
          line.rateDenominatorUnits,
        ),
    ),
  ];
}

function duplicateOrConflict(
  stored: StoredReservationRow,
  reservation: UsageReservation,
  receipt: ProcessedSourceEvent,
): ReserveUsageResult {
  if (
    stored.id === reservation.reservationId &&
    stored.source_event_key === reservation.sourceEventKey &&
    stored.run_id === reservation.runId &&
    stored.source_event_fingerprint === receipt.fingerprint
  ) {
    return { reservation: decodeStoredReservation(stored), duplicate: true };
  }
  throw new UsageRepositoryError(
    "SOURCE_EVENT_CONFLICT",
    "reservation identity, run, or sourceEventKey was already used",
  );
}

function balanceId(
  scope:
    | Pick<UsageReservation, "organizationId" | "userId" | "featureId" | "period">
    | QuotaBalanceKey,
  unit: string,
): string {
  const periodKey = "periodKey" in scope ? scope.periodKey : scope.period.key;
  return JSON.stringify([
    "quota-balance",
    scope.organizationId,
    scope.userId,
    scope.featureId,
    periodKey,
    unit,
  ]);
}

function toUserScopeKey(userId: string | null): string {
  return userId === null ? "null" : `user:${userId}`;
}

function assertLimit(name: string, value: number): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new UsageRepositoryError("INVALID_INPUT", `${name} must be a non-negative integer`);
  }
}

function sumLedger(entries: readonly UsageLedgerEntry[], kind: UsageLedgerEntry["kind"]): number {
  return entries.reduce((total, entry) => {
    if (entry.kind !== kind) return total;
    return total + (entry.kind === "user_credit" ? entry.quantity : entry.jpyCostMicros);
  }, 0);
}

function decodeReservation(serialized: string): UsageReservation {
  let value: unknown;
  try {
    value = JSON.parse(serialized);
  } catch {
    throw new UsageRepositoryError("CORRUPT_STATE", "reservation state is not valid JSON");
  }
  if (!isReservationSnapshot(value)) {
    throw new UsageRepositoryError("CORRUPT_STATE", "reservation state shape is invalid");
  }
  return value;
}

function decodeStoredReservation(stored: StoredReservationRow): UsageReservation {
  const reservation = decodeReservation(stored.state_json);
  const firstReceipt = reservation.processedSourceEvents[0];
  if (
    !Number.isSafeInteger(stored.version) ||
    stored.version < 1 ||
    reservation.reservationId !== stored.id ||
    reservation.sourceEventKey !== stored.source_event_key ||
    reservation.runId !== stored.run_id ||
    reservation.status !== stored.status ||
    firstReceipt === undefined ||
    firstReceipt.sourceEventKey !== stored.source_event_key ||
    firstReceipt.fingerprint !== stored.source_event_fingerprint
  ) {
    throw new UsageRepositoryError(
      "CORRUPT_STATE",
      "reservation columns and state snapshot do not match",
    );
  }
  return reservation;
}

function isReservationSnapshot(value: unknown): value is UsageReservation {
  if (!isRecord(value) || !isRecord(value.period)) return false;
  if (!Array.isArray(value.processedSourceEvents)) return false;
  return (
    typeof value.organizationId === "string" &&
    (typeof value.userId === "string" || value.userId === null) &&
    typeof value.featureId === "string" &&
    typeof value.runId === "string" &&
    typeof value.reservationId === "string" &&
    typeof value.sourceEventKey === "string" &&
    typeof value.period.key === "string" &&
    value.period.timeZone === "Asia/Tokyo" &&
    typeof value.period.startsAtUtc === "string" &&
    typeof value.period.endsAtUtc === "string" &&
    typeof value.userCreditUnit === "string" &&
    Number.isSafeInteger(value.reservedUserCredits) &&
    Number.isSafeInteger(value.reservedProviderCostJpyMicros) &&
    Number.isSafeInteger(value.heldUserCredits) &&
    Number.isSafeInteger(value.heldProviderCostJpyMicros) &&
    Number.isSafeInteger(value.consumedUserCredits) &&
    (value.providerCost === null || isProviderCostQuote(value.providerCost)) &&
    (value.providerUsageState === "reserved" ||
      value.providerUsageState === "unknown" ||
      value.providerUsageState === "confirmed") &&
    (value.status === "pending" ||
      value.status === "settled" ||
      value.status === "released" ||
      value.status === "reconcile") &&
    (value.intendedDisposition === null ||
      value.intendedDisposition === "settled" ||
      value.intendedDisposition === "released") &&
    (value.pendingReconciliationAttemptId === null ||
      typeof value.pendingReconciliationAttemptId === "string") &&
    (value.pendingProviderRequestId === null ||
      typeof value.pendingProviderRequestId === "string") &&
    typeof value.reservedAt === "string" &&
    value.processedSourceEvents.every(
      (item) =>
        isRecord(item) &&
        typeof item.sourceEventKey === "string" &&
        typeof item.fingerprint === "string",
    )
  );
}

function decodeLedgerEntry(
  row: Record<string, unknown>,
  quantityRows: readonly StoredQuantityRow[],
): UsageLedgerEntry {
  const base = {
    entryId: stringField(row, "entry_id"),
    sourceEventKey: stringField(row, "source_event_key"),
    sourceEventReceiptKey: stringField(row, "source_event_receipt_key"),
    organizationId: stringField(row, "organization_id"),
    userId: nullableStringField(row, "user_id"),
    featureId: stringField(row, "feature_id"),
    runId: stringField(row, "run_id"),
    attemptId: nullableStringField(row, "attempt_id"),
    providerRequestId: nullableStringField(row, "provider_request_id"),
    occurredAt: stringField(row, "occurred_at"),
    reservedPeriodKey: stringField(row, "reserved_period_key"),
  };
  if (row.kind === "user_credit") {
    return {
      ...base,
      kind: "user_credit",
      unit: stringField(row, "unit"),
      quantity: integerField(row, "quantity"),
    };
  }
  if (row.kind === "provider_cost" && row.certainty === "confirmed") {
    if (quantityRows.length === 0) {
      throw new UsageRepositoryError(
        "CORRUPT_STATE",
        "Provider cost ledger entry has no usage quantities",
      );
    }
    return {
      ...base,
      kind: "provider_cost",
      certainty: "confirmed",
      providerId: stringField(row, "provider_id"),
      modelId: stringField(row, "model_id"),
      nativeCostMicros: integerField(row, "native_cost_micros"),
      currency: stringField(row, "currency"),
      pricingVersion: stringField(row, "pricing_version"),
      fxVersion: stringField(row, "fx_version"),
      fxNumeratorJpyMicros: integerField(row, "fx_numerator_jpy_micros"),
      fxDenominatorNativeMicros: integerField(row, "fx_denominator_native_micros"),
      usageLines: quantityRows.map((quantity) => ({
        unitType: quantity.unit_type,
        quantity: quantity.quantity,
        rateNumeratorNativeMicros: quantity.rate_numerator_native_micros,
        rateDenominatorUnits: quantity.rate_denominator_units,
      })),
      jpyCostMicros: integerField(row, "jpy_cost_micros"),
    };
  }
  throw new UsageRepositoryError("CORRUPT_STATE", "usage ledger entry is invalid");
}

function stringField(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string") {
    throw new UsageRepositoryError("CORRUPT_STATE", `${key} is not a string`);
  }
  return value;
}

function nullableStringField(row: Record<string, unknown>, key: string): string | null {
  const value = row[key];
  if (value !== null && typeof value !== "string") {
    throw new UsageRepositoryError("CORRUPT_STATE", `${key} is not nullable text`);
  }
  return value;
}

function integerField(row: Record<string, unknown>, key: string): number {
  const value = row[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new UsageRepositoryError("CORRUPT_STATE", `${key} is not an integer`);
  }
  return value;
}

function nonNegativeSafeInteger(value: unknown, key: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new UsageRepositoryError(
      "CORRUPT_STATE",
      `${key} is not a non-negative safe integer`,
    );
  }
  return value;
}
