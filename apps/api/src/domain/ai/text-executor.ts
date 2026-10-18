import { isTextFeatureId, TEXT_CONTENT_MAX_BYTES, type TextFeatureId } from "@minori/contracts";
import { executeMailReply } from "./mail-run.js";
import { executeSeisaku } from "./seisaku-run.js";
import { executeYouroku } from "./youroku-run.js";
import { normalizeProviderResult, PROVIDER_PERMANENT_ERROR_CODES, REPAIRABLE_FAILURE_REASONS, type ProviderAdapter, type ProviderResult } from "./provider.js";

export { isTextFeatureId };
export async function executeTextFeature(options: {
  readonly featureId: TextFeatureId; readonly runId: string; readonly body: unknown;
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
  const execute = options.featureId === "mail" ? executeMailReply : options.featureId === "seisaku" ? executeSeisaku : executeYouroku;
  const result = await execute({ runId: options.runId, body: options.body, provider });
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
