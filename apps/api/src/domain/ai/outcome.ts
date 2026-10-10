import {
  PROVIDER_PERMANENT_ERROR_CODES,
  PROVIDER_REFUSAL_CODES,
  REPAIRABLE_FAILURE_REASONS,
  type ProviderPermanentErrorCode,
  type ProviderRefusalCode,
  type ProviderResult,
  type RepairableFailureReason,
} from "./provider.js";
export const FAILED_OUTCOME_CODES = [
  "schema_invalid",
  "required_field_missing",
  "constraint_violation",
  "missing_citation",
  "temporary_failure",
  "forbidden",
  "invalid_request",
  "unsupported_model",
  "quota_exhausted",
  "provider_permanent_failure",
  "fallback_authorization_unknown",
] as const;

export type FailedOutcomeCode = (typeof FAILED_OUTCOME_CODES)[number];

type RepairableFailedCode = Exclude<RepairableFailureReason, "empty_output">;

const REPAIRABLE_FAILED_CODES: readonly RepairableFailedCode[] =
  REPAIRABLE_FAILURE_REASONS.filter(
    (reason): reason is RepairableFailedCode => reason !== "empty_output",
  );

const PERMANENT_FAILED_CODES: readonly ProviderPermanentErrorCode[] =
  PROVIDER_PERMANENT_ERROR_CODES;

const FAILED_CODE_SET: ReadonlySet<string> = new Set<FailedOutcomeCode>([
  ...REPAIRABLE_FAILED_CODES,
  ...PERMANENT_FAILED_CODES,
  "fallback_authorization_unknown",
]);

const REFUSAL_CODE_SET: ReadonlySet<string> = new Set(PROVIDER_REFUSAL_CODES);

export type RunOutcome =
  | { readonly kind: "completed"; readonly code: null }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "empty"; readonly code: "empty_output" }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "cancelled"; readonly code: null };

export type DispatchRunOutcome = Exclude<RunOutcome, { readonly kind: "cancelled" }>;

export function isRunOutcome(value: unknown): value is RunOutcome {
  if (typeof value !== "object" || value === null) return false;
  const record = value as { kind?: unknown; code?: unknown };
  if (record.kind === "completed" || record.kind === "cancelled") {
    return record.code === null;
  }
  if (record.kind === "refused") {
    return typeof record.code === "string" && REFUSAL_CODE_SET.has(record.code);
  }
  if (record.kind === "empty") {
    return record.code === "empty_output";
  }
  if (record.kind === "failed") {
    return typeof record.code === "string" && FAILED_CODE_SET.has(record.code);
  }
  return false;
}

export function isDispatchRunOutcome(value: unknown): value is DispatchRunOutcome {
  return isRunOutcome(value) && value.kind !== "cancelled";
}

export function outcomeFromProviderResult(
  result: Exclude<ProviderResult, { readonly kind: "acceptance_unknown" }>,
): DispatchRunOutcome {
  switch (result.kind) {
    case "succeeded":
      return { kind: "completed", code: null };
    case "refused":
      return { kind: "refused", code: result.refusalCode };
    case "permanent_failure":
      return { kind: "failed", code: result.errorCode };
    case "repairable_failure":
      if (result.reason === "empty_output") {
        return { kind: "empty", code: "empty_output" };
      }
      return { kind: "failed", code: result.reason };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}

export function outcomeMatchesRunStatus(
  status: string,
  outcome: RunOutcome | null,
): boolean {
  if (outcome === null) return true;
  if (status === "succeeded") return outcome.kind === "completed";
  if (status === "cancelled") return outcome.kind === "cancelled";
  if (status === "failed") {
    return (
      outcome.kind === "refused" ||
      outcome.kind === "empty" ||
      outcome.kind === "failed"
    );
  }
  return false;
}

export function parseStoredRunOutcome(kind: unknown, code: unknown): RunOutcome | null {
  if (kind == null && code == null) return null;
  const value = { kind, code };
  if (!isRunOutcome(value)) {
    throw new Error("stored run outcome is invalid");
  }
  return value;
}
