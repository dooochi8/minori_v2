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
      readonly refusalCode: string;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "permanent_failure";
      readonly errorCode: string;
      readonly providerRequestId?: string;
    }
  | {
      readonly kind: "acceptance_unknown";
      readonly errorCode: string;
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
