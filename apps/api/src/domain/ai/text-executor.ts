import { TEXT_CONTENT_MAX_BYTES, type TextDraftByFeature, type TextFeatureId } from "@minori/contracts";
import { GEKI_RUN } from "./geki-run.js";
import { MAIL_RUN } from "./mail-run.js";
import { normalizeProviderResult, PROVIDER_PERMANENT_ERROR_CODES, REPAIRABLE_FAILURE_REASONS, type ProviderAdapter, type ProviderResult } from "./provider.js";
import { SEISAKU_RUN } from "./seisaku-run.js";
import type { TextRun } from "./text-run.js";
import { YOUROKU_RUN } from "./youroku-run.js";

export const TEXT_RUNS: { readonly [Id in TextFeatureId]: TextRun<TextDraftByFeature[Id]> } = {
  mail: MAIL_RUN,
  seisaku: SEISAKU_RUN,
  youroku: YOUROKU_RUN,
  geki: GEKI_RUN,
};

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
  const result = await TEXT_RUNS[options.featureId].execute({ runId: options.runId, body: options.body, provider });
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
