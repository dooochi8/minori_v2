import { TEXT_CONTENT_MAX_BYTES, TEXT_FEATURE_IDS } from "@minori/contracts";
import { executeGeki } from "./geki-run.js";
import { executeMailReply } from "./mail-run.js";
import { executeSeisaku } from "./seisaku-run.js";
import { executeYouroku } from "./youroku-run.js";
import type { FailedOutcomeCode } from "./outcome.js";
import { normalizeProviderResult, PROVIDER_PERMANENT_ERROR_CODES, REPAIRABLE_FAILURE_REASONS, type ProviderAcceptanceUnknownCode, type ProviderAdapter, type ProviderRefusalCode, type ProviderResult } from "./provider.js";

export const TEXT_RUN_FEATURE_IDS = [...TEXT_FEATURE_IDS, "geki"] as const;
export type TextRunFeatureId = (typeof TEXT_RUN_FEATURE_IDS)[number];
export function isTextRunFeatureId(value: unknown): value is TextRunFeatureId {
  return typeof value === "string" && TEXT_RUN_FEATURE_IDS.some((id) => id === value);
}
type TextRunResult =
  | { readonly kind: "completed" }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "acceptance_unknown"; readonly code: ProviderAcceptanceUnknownCode };
type TextRunExecutor = (input: { readonly runId: string; readonly body: unknown; readonly provider: ProviderAdapter }) => Promise<TextRunResult>;
const TEXT_RUN_EXECUTORS: Readonly<Record<TextRunFeatureId, TextRunExecutor>> = { mail: executeMailReply, seisaku: executeSeisaku, youroku: executeYouroku, geki: executeGeki };
export async function executeTextFeature(options: {
  readonly featureId: TextRunFeatureId; readonly runId: string; readonly body: unknown;
  readonly provider: ProviderAdapter; readonly attemptNumber: 1 | 2; readonly signal?: AbortSignal;
}): Promise<ProviderResult> {
  let observed: ProviderResult | undefined;
  let invoked = false;
  const provider: ProviderAdapter = {
    id: options.provider.id, modelId: options.provider.modelId, capabilities: options.provider.capabilities,
    async execute(request) {
      if (options.signal?.aborted || invoked) return { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" };
      invoked = true;
      observed = normalizeProviderResult(await options.provider.execute({ ...request, runId: options.runId, attemptNumber: options.attemptNumber }, options.signal));
      return observed;
    },
  };
  const result = await TEXT_RUN_EXECUTORS[options.featureId]({ runId: options.runId, body: options.body, provider });
  const metadata = observed?.providerRequestId === undefined ? {} : { providerRequestId: observed.providerRequestId };
  switch (result.kind) {
    case "completed":
      if (observed?.kind !== "succeeded") return { kind: "acceptance_unknown", errorCode: "provider_result_invalid", ...metadata };
      return new TextEncoder().encode(observed.output).byteLength <= TEXT_CONTENT_MAX_BYTES
        ? { ...observed, delivery: "complete" }
        : { kind: "repairable_failure", reason: "constraint_violation", ...metadata };
    case "empty": return { kind: "repairable_failure", reason: "empty_output", ...metadata };
    case "refused": return { kind: "refused", refusalCode: result.code, ...metadata };
    case "acceptance_unknown": return { kind: "acceptance_unknown", errorCode: result.code, ...metadata };
    case "failed": {
      const permanent = PROVIDER_PERMANENT_ERROR_CODES.find((code) => code === result.code);
      const repairable = REPAIRABLE_FAILURE_REASONS.find((code) => code === result.code);
      return permanent === undefined
        ? { kind: "repairable_failure", reason: repairable ?? "schema_invalid", ...metadata }
        : { kind: "permanent_failure", errorCode: permanent, ...metadata };
    }
  }
}
