import {
  MAIL_REPLY_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  parseMailInput,
  parseSeisakuInput,
  parseYourokuInput,
  publishFeatures,
  type Core6FeatureId,
  type FeatureManifest,
} from "@minori/contracts";

import type { LocalSyntheticProviderContext } from "../../domain/ai/dispatch-worker.js";
import type { ProviderAdapter, ProviderCapability } from "../../domain/ai/provider.js";
import {
  runWorkerAiDispatch,
  WORKER_AI_DISPATCH_BATCHES,
  type WorkerAiDispatchSummary,
} from "../../domain/ai/worker-dispatch.js";
import type { ProviderCostQuote } from "../../domain/usage/index.js";
import {
  isAiAcceptanceFeatureConfig,
  type AiAcceptanceFeatureConfig,
  type AiAcceptanceServerConfig,
} from "./acceptance-router.js";

type AppEnvironmentName = NonNullable<CloudflareBindings["APP_ENV"]>;

interface WorkerFeature {
  readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean;
  readonly syntheticOutput: unknown;
}

const WORKER_FEATURES = {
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

type WorkerFeatureId = keyof typeof WORKER_FEATURES;

interface WorkerProviderContext {
  readonly featureId: WorkerFeatureId;
  readonly providerId: string;
  readonly modelId: string;
}

interface WorkerProvider {
  readonly appEnvironments: readonly AppEnvironmentName[];
  readonly createAdapter: (context: WorkerProviderContext) => ProviderAdapter;
  readonly quote: (context: WorkerProviderContext) => ProviderCostQuote;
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

const FEATURE_CONFIG_KEYS = [
  "providerId",
  "modelId",
  "userCreditUnit",
  "reservedUserCredits",
  "reservedProviderCostJpyMicros",
  "userCreditLimit",
  "providerCostJpyMicrosLimit",
] as const;

export interface AiWorkerRuntime {
  readonly featureManifest: readonly FeatureManifest[];
  readonly acceptance: AiAcceptanceServerConfig;
  readonly dispatch: (bindings: CloudflareBindings, maxBatches: WorkerAiDispatchBatches) => Promise<WorkerAiDispatchSummary>;
}

export type WorkerAiDispatchBatches = (typeof WORKER_AI_DISPATCH_BATCHES)[keyof typeof WORKER_AI_DISPATCH_BATCHES];
export { WORKER_AI_DISPATCH_BATCHES };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isWorkerFeatureId(value: string): value is WorkerFeatureId {
  return Object.hasOwn(WORKER_FEATURES, value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function parsePublishedFeatures(value: string | undefined): readonly WorkerFeatureId[] | null {
  if (value === undefined) return null;
  const featureIds = value.split(",").map((item) => item.trim());
  if (new Set(featureIds).size !== featureIds.length) return null;
  return featureIds.every(isWorkerFeatureId) ? featureIds : null;
}

function allowedProvider(providerId: unknown, appEnvironment: CloudflareBindings["APP_ENV"] | undefined): WorkerProvider | undefined {
  const provider = typeof providerId === "string" ? WORKER_PROVIDERS.get(providerId) : undefined;
  return provider !== undefined && appEnvironment !== undefined && provider.appEnvironments.includes(appEnvironment)
    ? provider
    : undefined;
}

function parseFeatureConfig(
  featureId: WorkerFeatureId,
  value: unknown,
  appEnvironment: CloudflareBindings["APP_ENV"] | undefined,
): AiAcceptanceFeatureConfig | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== FEATURE_CONFIG_KEYS.length || !FEATURE_CONFIG_KEYS.every((key) => keys.includes(key))) {
    return null;
  }
  if (allowedProvider(value.providerId, appEnvironment) === undefined) return null;
  const config = { ...value, validateInput: WORKER_FEATURES[featureId].validateInput };
  return isAiAcceptanceFeatureConfig(config) ? config : null;
}

function parseFeatureConfigs(
  value: string | undefined,
  appEnvironment: CloudflareBindings["APP_ENV"] | undefined,
): Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>> | null {
  if (value === undefined) return null;
  const parsed = parseJson(value);
  if (!isRecord(parsed)) return null;
  const configs: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>> = {};
  for (const [featureId, entry] of Object.entries(parsed)) {
    if (!isWorkerFeatureId(featureId)) return null;
    const config = parseFeatureConfig(featureId, entry, appEnvironment);
    if (config === null) return null;
    configs[featureId] = config;
  }
  return configs;
}

function createDispatch(
  features: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>>,
  appEnvironment: CloudflareBindings["APP_ENV"] | undefined,
): AiWorkerRuntime["dispatch"] {
  const resolve = (context: LocalSyntheticProviderContext) => {
    if (!isWorkerFeatureId(context.featureId) || features[context.featureId] === undefined) {
      throw new Error("AI_FEATURE_NOT_CONFIGURED");
    }
    const provider = allowedProvider(context.attempt.providerId, appEnvironment);
    if (provider === undefined) throw new Error("AI_PROVIDER_NOT_CONFIGURED");
    const target = { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId };
    return { provider, target };
  };
  return (bindings, maxBatches) =>
    runWorkerAiDispatch({
      database: bindings.DB,
      bucket: bindings.FILES,
      maxBatches,
      provider: (context) => {
        const { provider, target } = resolve(context);
        return provider.createAdapter(target);
      },
      providerCost: (context) => {
        const { provider, target } = resolve(context);
        return provider.quote(target);
      },
    });
}

export function readAiWorkerRuntime(bindings: CloudflareBindings): AiWorkerRuntime | undefined {
  const published = parsePublishedFeatures(bindings.AI_PUBLISHED_FEATURES);
  const configs = parseFeatureConfigs(bindings.AI_FEATURE_CONFIG, bindings.APP_ENV);
  if (published === null || configs === null) return undefined;
  const features: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>> = {};
  for (const featureId of published) {
    const config = configs[featureId];
    if (config === undefined) return undefined;
    features[featureId] = config;
  }
  return {
    featureManifest: publishFeatures(published),
    acceptance: { features },
    dispatch: createDispatch(configs, bindings.APP_ENV),
  };
}
