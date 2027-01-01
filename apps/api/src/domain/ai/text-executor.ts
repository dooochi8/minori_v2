import { TEXT_CONTENT_MAX_BYTES, encodeSearchedOutput, type TextFeatureId } from "@minori/contracts";
import { normalizeProviderResult, PROVIDER_PERMANENT_ERROR_CODES, REPAIRABLE_FAILURE_REASONS, type ProviderAdapter, type ProviderResult } from "./provider.js";
import { TEXT_FEATURES } from "./text-features.js";
import type { TextFeature } from "./text-run.js";

export interface TextExecution {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
  readonly attemptNumber: 1 | 2;
  readonly signal?: AbortSignal;
}

export function executeTextFeature({ featureId, ...execution }: TextExecution & { readonly featureId: TextFeatureId }): Promise<ProviderResult> {
  return runTextFeature(TEXT_FEATURES[featureId], execution);
}

export async function runTextFeature(feature: TextFeature<unknown>, options: TextExecution): Promise<ProviderResult> {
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
  const result = await feature.execute({ runId: options.runId, body: options.body, provider });
  const metadata = observed?.providerRequestId === undefined ? {} : { providerRequestId: observed.providerRequestId };
  switch (result.kind) {
    case "completed": {
      if (observed?.kind !== "succeeded") return { kind: "acceptance_unknown", errorCode: "provider_result_invalid", ...metadata };
      const output = result.sources === undefined ? observed.output : encodeSearchedOutput({ output: JSON.stringify(result.draft), sources: result.sources });
      return new TextEncoder().encode(output).byteLength <= TEXT_CONTENT_MAX_BYTES
        ? { ...observed, output, delivery: "complete" }
        : { kind: "repairable_failure", reason: "constraint_violation", ...metadata };
    }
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
