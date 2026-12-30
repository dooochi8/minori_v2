import { isRecord, parseWebSources, type AiKeyFailureKind, type WebSource } from "@minori/contracts";

export const PROVIDER_CAPABILITIES = [
  "text",
  "structured_output",
  "streaming",
  "image",
  "audio",
  "search",
] as const;

export type ProviderCapability = (typeof PROVIDER_CAPABILITIES)[number];

export type RepairableFailureReason =
  | "schema_invalid"
  | "required_field_missing"
  | "constraint_violation"
  | "missing_citation"
  | "empty_output"
  | "temporary_failure";

export const REPAIRABLE_FAILURE_REASONS = [
  "schema_invalid",
  "required_field_missing",
  "constraint_violation",
  "missing_citation",
  "empty_output",
  "temporary_failure",
] as const satisfies readonly RepairableFailureReason[];

export const PROVIDER_REFUSAL_CODES = [
  "unsafe_input",
  "policy_refusal",
  "provider_refusal",
] as const;
export type ProviderRefusalCode = (typeof PROVIDER_REFUSAL_CODES)[number];

export const PROVIDER_PERMANENT_ERROR_CODES = [
  "forbidden",
  "invalid_request",
  "unsupported_model",
  "quota_exhausted",
  "provider_permanent_failure",
] as const;
export type ProviderPermanentErrorCode = (typeof PROVIDER_PERMANENT_ERROR_CODES)[number];

export const PROVIDER_ACCEPTANCE_UNKNOWN_CODES = [
  "provider_timeout",
  "provider_execution_state_unknown",
  "provider_result_invalid",
] as const;
export type ProviderAcceptanceUnknownCode =
  (typeof PROVIDER_ACCEPTANCE_UNKNOWN_CODES)[number];

export type UnchargedCause = "provider_not_called" | "provider_rejected_request";

export interface ProviderTokenUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly regionalRate: boolean;
  readonly webSearches?: number;
}

export type ProviderResult =
  | {
      readonly kind: "succeeded";
      readonly output: string;
      readonly delivery: "complete" | "streamed";
      readonly sources?: readonly WebSource[];
      readonly usage?: ProviderTokenUsage;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "repairable_failure";
      readonly reason: RepairableFailureReason;
      readonly usage?: ProviderTokenUsage;
      readonly uncharged?: UnchargedCause;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "refused";
      readonly refusalCode: ProviderRefusalCode;
      readonly usage?: ProviderTokenUsage;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "permanent_failure";
      readonly errorCode: ProviderPermanentErrorCode;
      readonly keyFailure?: AiKeyFailureKind;
      readonly usage?: ProviderTokenUsage;
      readonly uncharged?: UnchargedCause;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "acceptance_unknown";
      readonly errorCode: ProviderAcceptanceUnknownCode;
      readonly providerRequestId?: string;
    };

export type JsonSchema = Readonly<Record<string, unknown>>;

export interface ProviderSearch {
  readonly maxSearches: number;
}

export interface ProviderRequest {
  readonly runId: string;
  readonly attemptNumber: 1 | 2;
  readonly input: string;
  readonly maxOutputTokens: number;
  readonly outputSchema: JsonSchema | null;
  readonly search?: ProviderSearch;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly modelId: string;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  execute(request: ProviderRequest, signal?: AbortSignal): Promise<ProviderResult>;
}

export function unconfiguredProviderAdapter(id: string, modelId: string): ProviderAdapter {
  return {
    id,
    modelId,
    capabilities: new Set<ProviderCapability>(),
    async execute(): Promise<ProviderResult> {
      return { kind: "permanent_failure", errorCode: "provider_permanent_failure" };
    },
  };
}

export function missingCapabilities(
  provider: ProviderAdapter,
  required: ReadonlySet<ProviderCapability>,
): readonly ProviderCapability[] {
  return [...required].filter((capability) => !provider.capabilities.has(capability));
}

const PROVIDER_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export function optionalProviderRequestId(
  value: unknown,
): { readonly providerRequestId?: string } {
  return typeof value === "string" && PROVIDER_REQUEST_ID_PATTERN.test(value)
    ? { providerRequestId: value }
    : {};
}

export function normalizeProviderResult(value: unknown): ProviderResult {
  if (!isRecord(value) || typeof value.kind !== "string") {
    return { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
  }
  const requestId = optionalProviderRequestId(value.providerRequestId);
  if (
    value.kind === "succeeded" &&
    typeof value.output === "string" &&
    (value.delivery === "complete" || value.delivery === "streamed")
  ) {
    const succeeded = { kind: "succeeded", output: value.output, delivery: value.delivery, ...requestId } as const;
    if (value.sources === undefined) return succeeded;
    const sources = parseWebSources(value.sources);
    return sources === null ? { kind: "acceptance_unknown", errorCode: "provider_result_invalid", ...requestId } : { ...succeeded, sources };
  }
  if (
    value.kind === "repairable_failure" &&
    typeof value.reason === "string" &&
    REPAIRABLE_FAILURE_REASONS.includes(value.reason as RepairableFailureReason)
  ) {
    return {
      kind: "repairable_failure",
      reason: value.reason as RepairableFailureReason,
      ...requestId,
    };
  }
  if (value.kind === "refused") {
    const refusalCode =
      typeof value.refusalCode === "string" &&
      PROVIDER_REFUSAL_CODES.includes(
        value.refusalCode as (typeof PROVIDER_REFUSAL_CODES)[number],
      )
        ? (value.refusalCode as (typeof PROVIDER_REFUSAL_CODES)[number])
        : "provider_refusal";
    return { kind: "refused", refusalCode, ...requestId };
  }
  if (value.kind === "permanent_failure") {
    const errorCode =
      typeof value.errorCode === "string" &&
      PROVIDER_PERMANENT_ERROR_CODES.includes(
        value.errorCode as (typeof PROVIDER_PERMANENT_ERROR_CODES)[number],
      )
        ? (value.errorCode as (typeof PROVIDER_PERMANENT_ERROR_CODES)[number])
        : "provider_permanent_failure";
    return { kind: "permanent_failure", errorCode, ...requestId };
  }
  if (
    value.kind === "acceptance_unknown" &&
    typeof value.errorCode === "string" &&
    PROVIDER_ACCEPTANCE_UNKNOWN_CODES.includes(
      value.errorCode as (typeof PROVIDER_ACCEPTANCE_UNKNOWN_CODES)[number],
    )
  ) {
    return {
      kind: "acceptance_unknown",
      errorCode: value.errorCode as (typeof PROVIDER_ACCEPTANCE_UNKNOWN_CODES)[number],
      ...requestId,
    };
  }
  return { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
}
