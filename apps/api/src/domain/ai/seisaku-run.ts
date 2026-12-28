import {
  SEISAKU_OUTPUT_SCHEMA,
  parseSeisakuInput,
  parseSeisakuOutput,
  renderSeisakuPrompt,
  type SeisakuDraft,
} from "@minori/contracts";

import type { FailedOutcomeCode } from "./outcome.js";
import {
  missingCapabilities,
  normalizeProviderResult,
  type ProviderAcceptanceUnknownCode,
  type ProviderAdapter,
  type ProviderRefusalCode,
} from "./provider.js";

export const SEISAKU_MAX_OUTPUT_TOKENS = 1024;

export type SeisakuRun =
  | { readonly kind: "completed"; readonly draft: SeisakuDraft }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "acceptance_unknown"; readonly code: ProviderAcceptanceUnknownCode };

export async function executeSeisaku(input: {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
}): Promise<SeisakuRun> {
  const parsed = parseSeisakuInput(input.body);
  if (parsed.kind === "rejected") return { kind: "failed", code: "invalid_request" };
  if (missingCapabilities(input.provider, new Set(["text"])).length > 0) {
    return { kind: "failed", code: "unsupported_model" };
  }
  let raw: unknown;
  try {
    raw = await input.provider.execute({
      runId: input.runId,
      attemptNumber: 1,
      input: renderSeisakuPrompt(parsed.value),
      maxOutputTokens: SEISAKU_MAX_OUTPUT_TOKENS,
      outputSchema: SEISAKU_OUTPUT_SCHEMA,
    });
  } catch {
    return { kind: "acceptance_unknown", code: "provider_execution_state_unknown" };
  }
  const result = normalizeProviderResult(raw);
  switch (result.kind) {
    case "succeeded": {
      const output = parseSeisakuOutput(result.output);
      if (output.kind === "draft") return { kind: "completed", draft: output.draft };
      if (output.kind === "empty") return { kind: "empty" };
      return { kind: "failed", code: "schema_invalid" };
    }
    case "refused":
      return { kind: "refused", code: result.refusalCode };
    case "repairable_failure":
      return result.reason === "empty_output"
        ? { kind: "empty" }
        : { kind: "failed", code: result.reason };
    case "permanent_failure":
      return { kind: "failed", code: result.errorCode };
    case "acceptance_unknown":
      return { kind: "acceptance_unknown", code: result.errorCode };
    default: {
      const unreachable: never = result;
      return unreachable;
    }
  }
}
