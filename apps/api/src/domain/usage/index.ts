import { isRecord } from "@minori/contracts";

export const JST_TIME_ZONE = "Asia/Tokyo" as const;

export type UsageDomainErrorCode =
  | "INVALID_INPUT"
  | "SCOPE_MISMATCH"
  | "SOURCE_EVENT_CONFLICT"
  | "INVALID_TRANSITION"
  | "ARITHMETIC_OVERFLOW";

export class UsageDomainError extends Error {
  readonly code: UsageDomainErrorCode;

  constructor(code: UsageDomainErrorCode, message: string) {
    super(message);
    this.name = "UsageDomainError";
    this.code = code;
  }
}

export interface JstMonthlyPeriod {
  readonly key: string;
  readonly timeZone: typeof JST_TIME_ZONE;
  readonly startsAtUtc: string;
  readonly endsAtUtc: string;
}

export interface UsageScope {
  readonly organizationId: string;
  readonly userId: string | null;
  readonly featureId: string;
  readonly runId: string;
}

export interface ProviderUsageLine {
  readonly unitType: string;
  readonly quantity: number;
  readonly rateNumeratorNativeMicros: number;
  readonly rateDenominatorUnits: number;
}

export interface ProviderCostInput {
  readonly providerId: string;
  readonly modelId: string;
  readonly currency: string;
  readonly pricingVersion: string;
  readonly fxVersion: string;
  readonly fxNumeratorJpyMicros: number;
  readonly fxDenominatorNativeMicros: number;
  readonly usageLines: readonly ProviderUsageLine[];
}

export interface ProviderCostQuote extends ProviderCostInput {
  readonly nativeCostMicros: number;
  readonly jpyCostMicros: number;
}

export interface CreateUsageReservationInput extends UsageScope {
  readonly reservationId: string;
  readonly sourceEventKey: string;
  readonly period: JstMonthlyPeriod;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: number;
  readonly reservedProviderCostJpyMicros: number;
  readonly reservedAt: string;
}

export type ReservationStatus = "pending" | "settled" | "released" | "reconcile";
export type ReservationDisposition = "settled" | "released";

export interface ProcessedSourceEvent {
  readonly sourceEventKey: string;
  readonly fingerprint: string;
}

export interface UsageReservation extends UsageScope {
  readonly reservationId: string;
  readonly sourceEventKey: string;
  readonly period: JstMonthlyPeriod;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: number;
  readonly reservedProviderCostJpyMicros: number;
  readonly heldUserCredits: number;
  readonly heldProviderCostJpyMicros: number;
  readonly consumedUserCredits: number;
  readonly providerCost: ProviderCostQuote | null;
  readonly providerUsageState: "reserved" | "unknown" | "confirmed";
  readonly status: ReservationStatus;
  readonly intendedDisposition: ReservationDisposition | null;
  readonly pendingReconciliationAttemptId: string | null;
  readonly pendingProviderRequestId: string | null;
  readonly reservedAt: string;
  readonly processedSourceEvents: readonly ProcessedSourceEvent[];
}

interface UsageEventBase extends UsageScope {
  readonly sourceEventKey: string;
  readonly attemptId: string | null;
  readonly providerRequestId: string | null;
}

export type ProviderUsageResult =
  | { readonly status: "known"; readonly cost: ProviderCostQuote }
  | { readonly status: "unknown" };

export interface SettleUsageEvent extends UsageEventBase {
  readonly type: "settle";
  readonly occurredAt: string;
  readonly consumedUserCredits: number;
  readonly providerUsage: ProviderUsageResult;
}

export interface ReleaseUsageEvent extends UsageEventBase {
  readonly type: "release";
  readonly occurredAt: string;
  readonly reason: "cancelled" | "failed" | "refused";
  readonly providerUsage: ProviderUsageResult;
}

export interface ReconcileUsageEvent extends UsageEventBase {
  readonly type: "reconcile";
  readonly occurredAt: string;
  readonly providerCost: ProviderCostQuote;
}

export interface EscalateUsageEvent extends UsageEventBase {
  readonly type: "escalate";
  readonly occurredAt: string;
  readonly providerCost: ProviderCostQuote;
  readonly fallbackProviderCostJpyMicros: number;
}

export type UsageEvent =
  | SettleUsageEvent
  | ReleaseUsageEvent
  | ReconcileUsageEvent
  | EscalateUsageEvent;

interface LedgerEntryBase extends UsageScope {
  readonly entryId: string;
  readonly sourceEventKey: string;
  readonly sourceEventReceiptKey: string;
  readonly attemptId: string | null;
  readonly providerRequestId: string | null;
  readonly occurredAt: string;
  readonly reservedPeriodKey: string;
}

export interface UserCreditLedgerEntry extends LedgerEntryBase {
  readonly kind: "user_credit";
  readonly unit: string;
  readonly quantity: number;
}

export interface ProviderCostLedgerEntry extends LedgerEntryBase {
  readonly kind: "provider_cost";
  readonly certainty: "confirmed";
  readonly providerId: string;
  readonly modelId: string;
  readonly nativeCostMicros: number;
  readonly currency: string;
  readonly pricingVersion: string;
  readonly fxVersion: string;
  readonly fxNumeratorJpyMicros: number;
  readonly fxDenominatorNativeMicros: number;
  readonly usageLines: readonly ProviderUsageLine[];
  readonly jpyCostMicros: number;
}

export type UsageLedgerEntry = UserCreditLedgerEntry | ProviderCostLedgerEntry;

export interface UsageTransitionResult {
  readonly reservation: UsageReservation;
  readonly ledgerEntries: readonly UsageLedgerEntry[];
  readonly duplicate: boolean;
}

export function createJstMonthlyPeriod(year: number, month: number): JstMonthlyPeriod {
  assertSafeInteger("year", year, 100);
  if (year > 9999) invalid("year must not exceed 9999");
  assertSafeInteger("month", month, 1);
  if (month > 12) invalid("month must be between 1 and 12");

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const startsAtUtc = new Date(Date.UTC(year, month - 1, 1) - 9 * 60 * 60 * 1000);
  const endsAtUtc = new Date(Date.UTC(nextYear, nextMonth - 1, 1) - 9 * 60 * 60 * 1000);

  return {
    key: `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}`,
    timeZone: JST_TIME_ZONE,
    startsAtUtc: startsAtUtc.toISOString(),
    endsAtUtc: endsAtUtc.toISOString(),
  };
}

export function currentJstMonthlyPeriod(nowEpochMs: number): JstMonthlyPeriod {
  const jst = new Date(nowEpochMs + 9 * 60 * 60 * 1000);
  return createJstMonthlyPeriod(jst.getUTCFullYear(), jst.getUTCMonth() + 1);
}

export function calculateProviderCost(input: ProviderCostInput): ProviderCostQuote {
  return calculateProviderCostFromUnknown(input);
}

export function isProviderCostQuote(value: unknown): value is ProviderCostQuote {
  try {
    assertProviderCost(value);
    return true;
  } catch (error) {
    if (error instanceof UsageDomainError) return false;
    throw error;
  }
}

function calculateProviderCostFromUnknown(input: unknown): ProviderCostQuote {
  if (!isRecord(input)) invalid("provider cost input must be an object");
  assertNonEmpty("providerId", input.providerId);
  assertNonEmpty("modelId", input.modelId);
  assertNonEmpty("currency", input.currency);
  assertNonEmpty("pricingVersion", input.pricingVersion);
  assertNonEmpty("fxVersion", input.fxVersion);
  assertSafeInteger("fxNumeratorJpyMicros", input.fxNumeratorJpyMicros, 1);
  assertSafeInteger("fxDenominatorNativeMicros", input.fxDenominatorNativeMicros, 1);
  if (!Array.isArray(input.usageLines)) invalid("usageLines must be an array");
  if (input.usageLines.length === 0) invalid("usageLines must not be empty");

  let nativeCost = 0n;
  const usageLines = input.usageLines.map((rawLine, index): ProviderUsageLine => {
    if (!isRecord(rawLine)) invalid(`usageLines[${index}] must be an object`);
    const { unitType, quantity, rateNumeratorNativeMicros, rateDenominatorUnits } = rawLine;
    assertNonEmpty(`usageLines[${index}].unitType`, unitType);
    assertSafeInteger(`usageLines[${index}].quantity`, quantity, 0);
    assertSafeInteger(
      `usageLines[${index}].rateNumeratorNativeMicros`,
      rateNumeratorNativeMicros,
      0,
    );
    assertSafeInteger(
      `usageLines[${index}].rateDenominatorUnits`,
      rateDenominatorUnits,
      1,
    );
    const line: ProviderUsageLine = { unitType, quantity, rateNumeratorNativeMicros, rateDenominatorUnits };
    nativeCost += divideRoundUp(
      BigInt(line.quantity) * BigInt(line.rateNumeratorNativeMicros),
      BigInt(line.rateDenominatorUnits),
    );
    return {
      unitType: line.unitType,
      quantity: line.quantity,
      rateNumeratorNativeMicros: line.rateNumeratorNativeMicros,
      rateDenominatorUnits: line.rateDenominatorUnits,
    };
  });

  const jpyCost = divideRoundUp(
    nativeCost * BigInt(input.fxNumeratorJpyMicros),
    BigInt(input.fxDenominatorNativeMicros),
  );

  return {
    providerId: input.providerId,
    modelId: input.modelId,
    currency: input.currency,
    pricingVersion: input.pricingVersion,
    fxVersion: input.fxVersion,
    fxNumeratorJpyMicros: input.fxNumeratorJpyMicros,
    fxDenominatorNativeMicros: input.fxDenominatorNativeMicros,
    usageLines,
    nativeCostMicros: toSafeNumber("nativeCostMicros", nativeCost),
    jpyCostMicros: toSafeNumber("jpyCostMicros", jpyCost),
  };
}

export function createUsageReservation(
  input: CreateUsageReservationInput,
): UsageReservation {
  if (!isRecord(input)) invalid("reservation input must be an object");
  assertScope(input);
  assertNonEmpty("reservationId", input.reservationId);
  assertNonEmpty("sourceEventKey", input.sourceEventKey);
  assertNonEmpty("userCreditUnit", input.userCreditUnit);
  assertSafeInteger("reservedUserCredits", input.reservedUserCredits, 0);
  assertSafeInteger(
    "reservedProviderCostJpyMicros",
    input.reservedProviderCostJpyMicros,
    1,
  );
  assertUtcTimestamp("reservedAt", input.reservedAt);
  assertPeriod(input.period);
  const reservedAtEpoch = Date.parse(input.reservedAt);
  if (
    reservedAtEpoch < Date.parse(input.period.startsAtUtc) ||
    reservedAtEpoch >= Date.parse(input.period.endsAtUtc)
  ) {
    invalid("reservedAt must be within the fixed reservation period [start, end)");
  }

  return {
    organizationId: input.organizationId,
    userId: input.userId,
    featureId: input.featureId,
    runId: input.runId,
    reservationId: input.reservationId,
    sourceEventKey: input.sourceEventKey,
    period: { ...input.period },
    userCreditUnit: input.userCreditUnit,
    reservedUserCredits: input.reservedUserCredits,
    reservedProviderCostJpyMicros: input.reservedProviderCostJpyMicros,
    heldUserCredits: input.reservedUserCredits,
    heldProviderCostJpyMicros: input.reservedProviderCostJpyMicros,
    consumedUserCredits: 0,
    providerCost: null,
    providerUsageState: "reserved",
    status: "pending",
    intendedDisposition: null,
    pendingReconciliationAttemptId: null,
    pendingProviderRequestId: null,
    reservedAt: input.reservedAt,
    processedSourceEvents: [
      {
        sourceEventKey: input.sourceEventKey,
        fingerprint: canonicalJson({ ...input, type: "reserve" }),
      },
    ],
  };
}

export function applyUsageEvent(
  reservation: UsageReservation,
  event: UsageEvent,
): UsageTransitionResult {
  assertUsageEvent(event);
  assertScope(event);
  assertEventScopeMatches(reservation, event);
  assertNonEmpty("sourceEventKey", event.sourceEventKey);
  if (event.attemptId !== null) assertNonEmpty("attemptId", event.attemptId);
  if (event.providerRequestId !== null) {
    assertNonEmpty("providerRequestId", event.providerRequestId);
  }
  assertUtcTimestamp("occurredAt", event.occurredAt);

  const fingerprint = canonicalJson(event);
  const previous = reservation.processedSourceEvents.find(
    (item) => item.sourceEventKey === event.sourceEventKey,
  );
  if (previous !== undefined) {
    if (previous.fingerprint !== fingerprint) {
      throw new UsageDomainError(
        "SOURCE_EVENT_CONFLICT",
        "sourceEventKey was already used with a different payload",
      );
    }
    return { reservation, ledgerEntries: [], duplicate: true };
  }

  const receipt = { sourceEventKey: event.sourceEventKey, fingerprint };
  assertNotEscalatedAttempt(reservation, event);
  if (event.type === "settle") return settle(reservation, event, receipt);
  if (event.type === "release") return release(reservation, event, receipt);
  if (event.type === "escalate") return escalate(reservation, event, receipt);
  return reconcile(reservation, event, receipt);
}

function settle(
  reservation: UsageReservation,
  event: SettleUsageEvent,
  receipt: ProcessedSourceEvent,
): UsageTransitionResult {
  requireStatus(reservation, "pending", event.type);
  assertSafeInteger("consumedUserCredits", event.consumedUserCredits, 0);
  if (event.consumedUserCredits > reservation.reservedUserCredits) {
    invalid("consumedUserCredits must not exceed reservedUserCredits");
  }

  const ledgerEntries: UsageLedgerEntry[] = [
    userCreditEntry(reservation, event, event.consumedUserCredits),
  ];
  const provider = resolveProviderUsage(reservation, event, event.providerUsage, ledgerEntries);

  return {
    reservation: {
      ...reservation,
      heldUserCredits: 0,
      consumedUserCredits: event.consumedUserCredits,
      ...provider,
      status: event.providerUsage.status === "unknown" ? "reconcile" : "settled",
      intendedDisposition: "settled",
      pendingReconciliationAttemptId:
        event.providerUsage.status === "unknown" ? event.attemptId : null,
      pendingProviderRequestId:
        event.providerUsage.status === "unknown" ? event.providerRequestId : null,
      processedSourceEvents: [...reservation.processedSourceEvents, receipt],
    },
    ledgerEntries,
    duplicate: false,
  };
}

function release(
  reservation: UsageReservation,
  event: ReleaseUsageEvent,
  receipt: ProcessedSourceEvent,
): UsageTransitionResult {
  requireStatus(reservation, "pending", event.type);
  const ledgerEntries: UsageLedgerEntry[] = [];
  const provider = resolveProviderUsage(reservation, event, event.providerUsage, ledgerEntries);

  return {
    reservation: {
      ...reservation,
      heldUserCredits: 0,
      consumedUserCredits: 0,
      ...provider,
      status: event.providerUsage.status === "unknown" ? "reconcile" : "released",
      intendedDisposition: "released",
      pendingReconciliationAttemptId:
        event.providerUsage.status === "unknown" ? event.attemptId : null,
      pendingProviderRequestId:
        event.providerUsage.status === "unknown" ? event.providerRequestId : null,
      processedSourceEvents: [...reservation.processedSourceEvents, receipt],
    },
    ledgerEntries,
    duplicate: false,
  };
}

export function escalatedAttemptIds(receipts: readonly ProcessedSourceEvent[]): readonly string[] {
  return receipts.flatMap((receipt) => {
    let event: unknown;
    try {
      event = JSON.parse(receipt.fingerprint);
    } catch {
      return [];
    }
    return isRecord(event) && event.type === "escalate" && typeof event.attemptId === "string"
      ? [event.attemptId]
      : [];
  });
}

export function escalationReceiptKeys(receipts: readonly ProcessedSourceEvent[]): ReadonlySet<string> {
  return new Set(
    receipts
      .filter((receipt) => escalatedAttemptIds([receipt]).length > 0)
      .map((receipt) => receipt.sourceEventKey),
  );
}

function assertNotEscalatedAttempt(reservation: UsageReservation, event: UsageEvent): void {
  if (event.attemptId !== null && escalatedAttemptIds(reservation.processedSourceEvents).includes(event.attemptId)) {
    throw new UsageDomainError("INVALID_TRANSITION", "an escalated Attempt cannot settle the reservation again");
  }
}

function escalate(
  reservation: UsageReservation,
  event: EscalateUsageEvent,
  receipt: ProcessedSourceEvent,
): UsageTransitionResult {
  requireStatus(reservation, "pending", event.type);
  if (escalatedAttemptIds(reservation.processedSourceEvents).length > 0) {
    throw new UsageDomainError("INVALID_TRANSITION", "a reservation escalates at most once");
  }
  if (event.attemptId === null) invalid("escalate requires the failed attemptId");
  assertProviderCost(event.providerCost);
  return {
    reservation: {
      ...reservation,
      reservedProviderCostJpyMicros: event.fallbackProviderCostJpyMicros,
      heldProviderCostJpyMicros: event.fallbackProviderCostJpyMicros,
      processedSourceEvents: [...reservation.processedSourceEvents, receipt],
    },
    ledgerEntries: [providerCostEntry(reservation, event, event.providerCost)],
    duplicate: false,
  };
}

function reconcile(
  reservation: UsageReservation,
  event: ReconcileUsageEvent,
  receipt: ProcessedSourceEvent,
): UsageTransitionResult {
  requireStatus(reservation, "reconcile", event.type);
  if (reservation.intendedDisposition === null) {
    throw new UsageDomainError("INVALID_TRANSITION", "reconcile state has no disposition");
  }
  if (reservation.pendingReconciliationAttemptId !== event.attemptId) {
    throw new UsageDomainError(
      "SCOPE_MISMATCH",
      "reconciliation attempt does not match the unknown Provider usage",
    );
  }
  if (
    reservation.pendingProviderRequestId !== null &&
    reservation.pendingProviderRequestId !== event.providerRequestId
  ) {
    throw new UsageDomainError(
      "SCOPE_MISMATCH",
      "reconciliation Provider request does not match the unknown usage evidence",
    );
  }
  assertProviderCost(event.providerCost);
  const entry = providerCostEntry(reservation, event, event.providerCost);

  return {
    reservation: {
      ...reservation,
      heldProviderCostJpyMicros: 0,
      providerCost: cloneCost(event.providerCost),
      providerUsageState: "confirmed",
      status: reservation.intendedDisposition,
      pendingReconciliationAttemptId: null,
      pendingProviderRequestId: null,
      processedSourceEvents: [...reservation.processedSourceEvents, receipt],
    },
    ledgerEntries: [entry],
    duplicate: false,
  };
}

function resolveProviderUsage(
  reservation: UsageReservation,
  event: SettleUsageEvent | ReleaseUsageEvent,
  usage: ProviderUsageResult,
  entries: UsageLedgerEntry[],
): Pick<
  UsageReservation,
  "heldProviderCostJpyMicros" | "providerCost" | "providerUsageState"
> {
  if (usage.status === "unknown") {
    return {
      heldProviderCostJpyMicros: reservation.reservedProviderCostJpyMicros,
      providerCost: null,
      providerUsageState: "unknown",
    };
  }

  assertProviderCost(usage.cost);
  entries.push(providerCostEntry(reservation, event, usage.cost));
  return {
    heldProviderCostJpyMicros: 0,
    providerCost: cloneCost(usage.cost),
    providerUsageState: "confirmed",
  };
}

function userCreditEntry(
  reservation: UsageReservation,
  event: SettleUsageEvent,
  quantity: number,
): UserCreditLedgerEntry {
  const kind = "user_credit" as const;
  return {
    ...scopeOf(reservation),
    entryId: encodeTuple("usage-entry", reservation.reservationId, event.sourceEventKey, kind),
    sourceEventKey: encodeTuple("usage-ledger-source", event.sourceEventKey, kind),
    sourceEventReceiptKey: event.sourceEventKey,
    attemptId: event.attemptId,
    providerRequestId: event.providerRequestId,
    occurredAt: event.occurredAt,
    reservedPeriodKey: reservation.period.key,
    kind,
    unit: reservation.userCreditUnit,
    quantity,
  };
}

function providerCostEntry(
  reservation: UsageReservation,
  event: UsageEvent,
  cost: ProviderCostQuote,
): ProviderCostLedgerEntry {
  const kind = "provider_cost" as const;
  return {
    ...scopeOf(reservation),
    entryId: encodeTuple("usage-entry", reservation.reservationId, event.sourceEventKey, kind),
    sourceEventKey: encodeTuple("usage-ledger-source", event.sourceEventKey, kind),
    sourceEventReceiptKey: event.sourceEventKey,
    attemptId: event.attemptId,
    providerRequestId: event.providerRequestId,
    occurredAt: event.occurredAt,
    reservedPeriodKey: reservation.period.key,
    kind,
    certainty: "confirmed",
    providerId: cost.providerId,
    modelId: cost.modelId,
    nativeCostMicros: cost.nativeCostMicros,
    currency: cost.currency,
    pricingVersion: cost.pricingVersion,
    fxVersion: cost.fxVersion,
    fxNumeratorJpyMicros: cost.fxNumeratorJpyMicros,
    fxDenominatorNativeMicros: cost.fxDenominatorNativeMicros,
    usageLines: cost.usageLines.map((line) => ({ ...line })),
    jpyCostMicros: cost.jpyCostMicros,
  };
}

function assertProviderCost(cost: unknown): asserts cost is ProviderCostQuote {
  if (!isRecord(cost)) invalid("provider cost must be an object");
  const recalculated = calculateProviderCostFromUnknown(cost);
  if (
    recalculated.nativeCostMicros !== cost.nativeCostMicros ||
    recalculated.jpyCostMicros !== cost.jpyCostMicros
  ) {
    invalid("provider cost totals do not match the versioned usage and FX inputs");
  }
}

function cloneCost(cost: ProviderCostQuote): ProviderCostQuote {
  return { ...cost, usageLines: cost.usageLines.map((line) => ({ ...line })) };
}

function assertPeriod(period: JstMonthlyPeriod): void {
  if (!isRecord(period)) invalid("period must be an object");
  if (period.timeZone !== JST_TIME_ZONE) invalid("period.timeZone must be Asia/Tokyo");
  if (!/^\d{4}-\d{2}$/u.test(period.key)) invalid("period.key must be YYYY-MM");
  assertUtcTimestamp("period.startsAtUtc", period.startsAtUtc);
  assertUtcTimestamp("period.endsAtUtc", period.endsAtUtc);
  if (Date.parse(period.startsAtUtc) >= Date.parse(period.endsAtUtc)) {
    invalid("period start must be before period end");
  }
  const [yearText, monthText] = period.key.split("-");
  const expected = createJstMonthlyPeriod(Number(yearText), Number(monthText));
  if (
    period.startsAtUtc !== expected.startsAtUtc ||
    period.endsAtUtc !== expected.endsAtUtc
  ) {
    invalid("period boundaries must exactly match its JST calendar month");
  }
}

function assertEventScopeMatches(reservation: UsageReservation, event: UsageEvent): void {
  if (
    reservation.organizationId !== event.organizationId ||
    reservation.userId !== event.userId ||
    reservation.featureId !== event.featureId ||
    reservation.runId !== event.runId
  ) {
    throw new UsageDomainError(
      "SCOPE_MISMATCH",
      "usage event scope does not match its reservation",
    );
  }
}

function requireStatus(
  reservation: UsageReservation,
  required: ReservationStatus,
  eventType: UsageEvent["type"],
): void {
  if (reservation.status !== required) {
    throw new UsageDomainError(
      "INVALID_TRANSITION",
      `${eventType} cannot be applied while reservation is ${reservation.status}`,
    );
  }
}

function scopeOf(scope: UsageScope): UsageScope {
  return {
    organizationId: scope.organizationId,
    userId: scope.userId,
    featureId: scope.featureId,
    runId: scope.runId,
  };
}

function assertScope(scope: UsageScope): void {
  if (!isRecord(scope)) invalid("scope must be an object");
  assertNonEmpty("organizationId", scope.organizationId);
  if (scope.userId !== null) assertNonEmpty("userId", scope.userId);
  assertNonEmpty("featureId", scope.featureId);
  assertNonEmpty("runId", scope.runId);
}

function assertUsageEvent(event: UsageEvent): void {
  if (!isRecord(event)) invalid("usage event must be an object");
  if (
    event.type !== "settle" &&
    event.type !== "release" &&
    event.type !== "reconcile" &&
    event.type !== "escalate"
  ) {
    invalid("usage event type is invalid");
  }
  if (event.attemptId !== null && typeof event.attemptId !== "string") {
    invalid("attemptId must be a string or null");
  }
  if (event.providerRequestId !== null && typeof event.providerRequestId !== "string") {
    invalid("providerRequestId must be a string or null");
  }
  if (event.type === "settle") {
    assertSafeInteger("consumedUserCredits", event.consumedUserCredits, 0);
    assertProviderUsageResult(event.providerUsage);
  } else if (event.type === "release") {
    if (event.reason !== "cancelled" && event.reason !== "failed" && event.reason !== "refused") {
      invalid("release reason is invalid");
    }
    assertProviderUsageResult(event.providerUsage);
  } else if (event.type === "escalate") {
    assertProviderCost(event.providerCost);
    assertSafeInteger("fallbackProviderCostJpyMicros", event.fallbackProviderCostJpyMicros, 1);
  } else {
    assertProviderCost(event.providerCost);
  }
}

function assertProviderUsageResult(usage: ProviderUsageResult): void {
  if (!isRecord(usage)) invalid("providerUsage must be an object");
  if (usage.status === "known") {
    assertProviderCost(usage.cost);
    return;
  }
  if (usage.status !== "unknown") invalid("providerUsage.status is invalid");
}

function assertNonEmpty(name: string, value: unknown): asserts value is string {
  if (typeof value !== "string" || value.trim().length === 0) {
    invalid(`${name} must be a non-empty string`);
  }
}

function assertSafeInteger(name: string, value: unknown, minimum: number): asserts value is number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum) {
    invalid(`${name} must be a safe integer greater than or equal to ${minimum}`);
  }
}

function assertUtcTimestamp(name: string, value: string): void {
  const parsed = typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) ||
    !Number.isFinite(parsed) ||
    new Date(parsed).toISOString() !== value
  ) {
    invalid(`${name} must be a valid UTC timestamp ending in Z`);
  }
}

function divideRoundUp(numerator: bigint, denominator: bigint): bigint {
  return numerator === 0n ? 0n : (numerator + denominator - 1n) / denominator;
}

function encodeTuple(...parts: readonly string[]): string {
  return JSON.stringify(parts);
}

function toSafeNumber(name: string, value: bigint): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new UsageDomainError("ARITHMETIC_OVERFLOW", `${name} exceeds safe integer range`);
  }
  return Number(value);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) invalid("event contains an unsupported value");
    return encoded;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(",")}}`;
}

function invalid(message: string): never {
  throw new UsageDomainError("INVALID_INPUT", message);
}
