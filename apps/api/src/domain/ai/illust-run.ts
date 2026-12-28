import {
  IMAGE_GENERATION_POLICY,
  parseIllustInput,
  parseIllustOutput,
  renderIllustPrompt,
  type IllustImage,
} from "@minori/contracts";

import type { FailedOutcomeCode } from "./outcome.js";
import {
  missingCapabilities,
  normalizeProviderResult,
  type ProviderAcceptanceUnknownCode,
  type ProviderAdapter,
  type ProviderRefusalCode,
} from "./provider.js";

export const ILLUST_MAX_OUTPUT_TOKENS = IMAGE_GENERATION_POLICY.maxOutputTokens;

export type IllustRun = (
  | { readonly kind: "completed"; readonly image: IllustImage }
  | { readonly kind: "empty" }
  | { readonly kind: "refused"; readonly code: ProviderRefusalCode }
  | { readonly kind: "failed"; readonly code: FailedOutcomeCode }
  | { readonly kind: "acceptance_unknown"; readonly code: ProviderAcceptanceUnknownCode }
) & { readonly providerRequestId?: string };

export async function executeIllust(input: {
  readonly runId: string;
  readonly body: unknown;
  readonly provider: ProviderAdapter;
  readonly attemptNumber?: 1 | 2;
  readonly signal?: AbortSignal;
}): Promise<IllustRun> {
  const parsed = parseIllustInput(input.body);
  if (parsed.kind === "rejected") return { kind: "failed", code: "invalid_request" };
  if (missingCapabilities(input.provider, new Set(["image"])).length > 0) {
    return { kind: "failed", code: "unsupported_model" };
  }
  if (input.signal?.aborted) return { kind: "acceptance_unknown", code: "provider_execution_state_unknown" };
  let raw: unknown;
  try {
    raw = await input.provider.execute({
      runId: input.runId,
      attemptNumber: input.attemptNumber ?? 1,
      input: renderIllustPrompt(parsed.value),
      maxOutputTokens: ILLUST_MAX_OUTPUT_TOKENS,
      outputSchema: null,
    }, input.signal);
  } catch {
    return { kind: "acceptance_unknown", code: "provider_execution_state_unknown" };
  }
  const result = normalizeProviderResult(raw);
  const outcome = await (async (): Promise<IllustRun> => {
    switch (result.kind) {
      case "succeeded": {
        const output = await parseIllustOutput(result.output);
        if (output.kind === "image") return { kind: "completed", image: output.image };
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
  })();
  return result.providerRequestId === undefined ? outcome : { ...outcome, providerRequestId: result.providerRequestId };
}
