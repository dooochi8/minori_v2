import type { ProviderResult } from "./provider.js";

export type FallbackEligibleResult = Extract<ProviderResult, { readonly kind: "repairable_failure" }>;

export function mayStartFallbackAttempt(
  result: ProviderResult,
  attemptNumber: 1 | 2,
): result is FallbackEligibleResult {
  return attemptNumber === 1 && result.kind === "repairable_failure";
}
