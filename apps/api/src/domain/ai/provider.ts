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

export type ProviderResult =
  | {
      readonly kind: "succeeded";
      readonly output: string;
      readonly delivery: "complete" | "streamed";
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "repairable_failure";
      readonly reason: RepairableFailureReason;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "refused";
      readonly refusalCode: ProviderRefusalCode;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "permanent_failure";
      readonly errorCode: ProviderPermanentErrorCode;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "acceptance_unknown";
      readonly errorCode: ProviderAcceptanceUnknownCode;
      readonly providerRequestId?: string;
    };

export interface ProviderRequest {
  readonly runId: string;
  readonly attemptNumber: 1 | 2;
  readonly input: string;
  readonly maxOutputTokens: number;
}

export interface ProviderAdapter {
  readonly id: string;
  readonly modelId: string;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  execute(request: ProviderRequest): Promise<ProviderResult>;
}

export function missingCapabilities(
  provider: ProviderAdapter,
  required: ReadonlySet<ProviderCapability>,
): readonly ProviderCapability[] {
  return [...required].filter((capability) => !provider.capabilities.has(capability));
}
