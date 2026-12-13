import {
  MAIL_REPLY_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  parseMailInput,
  parseSeisakuInput,
  parseYourokuInput,
  type Core6FeatureId,
} from "@minori/contracts";

import type { ProviderCostQuote } from "../usage/index.js";
import type { ProviderAdapter, ProviderCapability } from "./provider.js";

interface WorkerFeature {
  readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean;
  readonly syntheticOutput: unknown;
}

export const WORKER_FEATURES = {
  mail: {
    validateInput: (input) => parseMailInput(input).kind === "accepted",
    syntheticOutput: MAIL_REPLY_FIXTURES[0].draft,
  },
  seisaku: {
    validateInput: (input) => parseSeisakuInput(input).kind === "accepted",
    syntheticOutput: SEISAKU_FIXTURES[0].draft,
  },
  youroku: {
    validateInput: (input) => parseYourokuInput(input).kind === "accepted",
    syntheticOutput: YOUROKU_FIXTURES[0].draft,
  },
} as const satisfies Partial<Record<Core6FeatureId, WorkerFeature>>;

export type WorkerFeatureId = keyof typeof WORKER_FEATURES;

export function isWorkerFeatureId(value: string): value is WorkerFeatureId {
  return Object.hasOwn(WORKER_FEATURES, value);
}

export interface WorkerProviderTarget {
  readonly featureId: WorkerFeatureId;
  readonly providerId: string;
  readonly modelId: string;
}

export interface WorkerProvider {
  readonly appEnvironments: readonly string[];
  readonly createAdapter: (target: WorkerProviderTarget) => ProviderAdapter;
  readonly quote: (target: WorkerProviderTarget) => ProviderCostQuote;
}

const SYNTHETIC_TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text"]);

const WORKER_PROVIDERS: ReadonlyMap<string, WorkerProvider> = new Map([
  ["synthetic", {
    appEnvironments: ["development"],
    createAdapter: ({ featureId, providerId, modelId }) => ({
      id: providerId,
      modelId,
      capabilities: SYNTHETIC_TEXT_CAPABILITIES,
      async execute(request) {
        return {
          kind: "succeeded",
          delivery: "complete",
          output: JSON.stringify(WORKER_FEATURES[featureId].syntheticOutput),
          providerRequestId: `synthetic:${request.runId}:${request.attemptNumber}`,
        };
      },
    }),
    quote: ({ providerId, modelId }) => ({
      providerId,
      modelId,
      currency: "JPY",
      pricingVersion: "synthetic-not-real-cost",
      fxVersion: "synthetic-1",
      fxNumeratorJpyMicros: 1,
      fxDenominatorNativeMicros: 1,
      usageLines: [{ unitType: "synthetic", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
      nativeCostMicros: 1,
      jpyCostMicros: 1,
    }),
  }],
]);

export function workerProviderFor(providerId: unknown, appEnvironment: string): WorkerProvider | undefined {
  const provider = typeof providerId === "string" ? WORKER_PROVIDERS.get(providerId) : undefined;
  return provider?.appEnvironments.includes(appEnvironment) === true ? provider : undefined;
}
