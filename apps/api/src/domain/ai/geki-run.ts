import {
  GEKI_OUTPUT_SCHEMA,
  gekiCastingIssues,
  parseGekiInput,
  parseGekiOutput,
  renderGekiPrompt,
  type GekiDraft,
} from "@minori/contracts";

import type { FailedOutcomeCode } from "./outcome.js";
import {
  missingCapabilities,
  normalizeProviderResult,
  type ProviderAcceptanceUnknownCode,
  type ProviderAdapter,
  type ProviderRefusalCode,
} from "./provider.js";

export const GEKI_MAX_OUTPUT_TOKENS = 8192;

export type GekiRun =
  | { readonly kind: "completed"; readonly draft: GekiDraft }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "acceptance_unknown"; readonly code: ProviderAcceptanceUnknownCode };

export async function executeGeki(input: {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
}): Promise<GekiRun> {
  const parsed = parseGekiInput(input.body);
  if (parsed.kind === "rejected") return { kind: "failed", code: "invalid_request" };
  if (missingCapabilities(input.provider, new Set(["text"])).length > 0) {
    return { kind: "failed", code: "unsupported_model" };
  }
  let raw: unknown;
  try {
    raw = await input.provider.execute({
      runId: input.runId,
      attemptNumber: 1,
      input: renderGekiPrompt(parsed.value),
      maxOutputTokens: GEKI_MAX_OUTPUT_TOKENS,
      outputSchema: GEKI_OUTPUT_SCHEMA,
    });
  } catch {
    return { kind: "acceptance_unknown", code: "provider_execution_state_unknown" };
  }
  const result = normalizeProviderResult(raw);
  switch (result.kind) {
    case "succeeded": {
      const output = parseGekiOutput(result.output);
      if (output.kind === "empty") return { kind: "empty" };
      if (output.kind === "schema_invalid") return { kind: "failed", code: "schema_invalid" };
      return gekiCastingIssues(output.draft, parsed.value).length === 0
        ? { kind: "completed", draft: output.draft }
        : { kind: "failed", code: "constraint_violation" };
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
