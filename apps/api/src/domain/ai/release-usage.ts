import type { ProviderUsageResult } from "../usage/index.js";
import type { DurableAttempt } from "./persistence.js";
import type { UnchargedCause } from "./provider.js";
import type { AiRun } from "./run.js";

export function releaseUsageEvent(
  run: AiRun,
  attempt: DurableAttempt,
  now: string,
  providerRequestId: string | null,
  providerUsage: ProviderUsageResult,
  reason: "cancelled" | "failed" | "refused",
) {
  return {
    type: "release" as const,
    organizationId: run.organizationId,
    userId: run.userId,
    featureId: run.featureId,
    runId: run.id,
    attemptId: attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${run.id}:release:${attempt.id}`,
    occurredAt: now,
    reason,
    providerUsage,
  };
}

const UNCHARGED_PRICING_VERSIONS: Readonly<Record<UnchargedCause, string>> = {
  provider_not_called: "local-provider-not-called-v1",
  provider_rejected_request: "provider-rejected-request-v1",
};

export function unchargedUsage(attempt: DurableAttempt, cause: UnchargedCause): ProviderUsageResult {
  return {
    status: "known",
    cost: {
      providerId: attempt.providerId,
      modelId: attempt.modelId,
      currency: "JPY",
      pricingVersion: UNCHARGED_PRICING_VERSIONS[cause],
      fxVersion: UNCHARGED_PRICING_VERSIONS[cause],
      fxNumeratorJpyMicros: 1,
      fxDenominatorNativeMicros: 1,
      usageLines: [
        {
          unitType: cause,
          quantity: 0,
          rateNumeratorNativeMicros: 0,
          rateDenominatorUnits: 1,
        },
      ],
      nativeCostMicros: 0,
      jpyCostMicros: 0,
    },
  };
}
