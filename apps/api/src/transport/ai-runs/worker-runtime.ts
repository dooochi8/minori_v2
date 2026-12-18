import { isRecord, publishFeatures, type FeatureManifest } from "@minori/contracts";

import type { DispatchProviderContext } from "../../domain/ai/dispatch-worker.js";
import {
  runWorkerAiDispatch,
  type WorkerAiDispatchBatches,
  type WorkerAiDispatchSummary,
} from "../../domain/ai/worker-dispatch.js";
import {
  createWorkerProviderResolver,
  isWorkerFeatureId,
  SYNTHETIC_PROVIDER_ID,
  syntheticWorkerFeatureCharge,
  workerFeatureAcceptsCharge,
  WORKER_FEATURES,
  type WorkerFeatureId,
  type WorkerProviderEnvironment,
  type WorkerProviderResolver,
} from "../../domain/ai/worker-providers.js";
import {
  AI_ACCEPTANCE_FEATURE_SETTING_KEYS,
  parseAiAcceptanceFeatureConfig,
  type AiAcceptanceFeatureConfig,
  type AiAcceptanceFeatureSettings,
  type AiAcceptanceServerConfig,
} from "./acceptance-router.js";

type WorkerFeatureConfigs = Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>>;

export interface AiWorkerRuntime {
  readonly key: string;
  readonly featureManifest: readonly FeatureManifest[];
  readonly acceptance: AiAcceptanceServerConfig;
  readonly dispatch: (bindings: CloudflareBindings, maxBatches: WorkerAiDispatchBatches) => Promise<WorkerAiDispatchSummary>;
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

function parseFeatureConfigs(value: string | undefined, providers: WorkerProviderResolver): WorkerFeatureConfigs | null {
  if (value === undefined) return null;
  const parsed = parseJson(value);
  if (!isRecord(parsed)) return null;
  const configs: WorkerFeatureConfigs = {};
  for (const [featureId, entry] of Object.entries(parsed)) {
    if (!isWorkerFeatureId(featureId)) return null;
    const config = parseAiAcceptanceFeatureConfig(entry, WORKER_FEATURES[featureId].validateInput);
    if (config === null || !workerFeatureAcceptsCharge(featureId, config)) return null;
    const provider = providers(config.providerId, featureId);
    if (provider === undefined) return null;
    const quote = provider.quote({ featureId, providerId: config.providerId, modelId: config.modelId });
    if (quote.jpyCostMicros > config.reservedProviderCostJpyMicros) return null;
    configs[featureId] = config;
  }
  return configs;
}

const WORKER_FEATURE_IDS = Object.keys(WORKER_FEATURES).filter(isWorkerFeatureId);

function runtimeKey(published: readonly WorkerFeatureId[], configs: WorkerFeatureConfigs): string {
  const settings = WORKER_FEATURE_IDS.flatMap((featureId) => {
    const config = configs[featureId];
    return config === undefined ? [] : [[featureId, AI_ACCEPTANCE_FEATURE_SETTING_KEYS.map((key) => config[key])]];
  });
  return JSON.stringify([published, settings]);
}

function providerEnvironment(bindings: CloudflareBindings): WorkerProviderEnvironment {
  return { appEnvironment: bindings.APP_ENV, geminiApiKey: bindings.GEMINI_API_KEY, imageStorage: isRecord(bindings.FILES) };
}

function createDispatch(dispatchableFeatures: WorkerFeatureConfigs): AiWorkerRuntime["dispatch"] {
  return (bindings, maxBatches) => {
    const providers = createWorkerProviderResolver(providerEnvironment(bindings));
    const resolve = (context: DispatchProviderContext) => {
      if (!isWorkerFeatureId(context.featureId) || dispatchableFeatures[context.featureId] === undefined) return undefined;
      const provider = providers(context.attempt.providerId, context.featureId);
      if (provider === undefined) return undefined;
      return { provider, target: { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId } };
    };
    const required = (context: DispatchProviderContext) => {
      const resolved = resolve(context);
      if (resolved === undefined) throw new Error("AI_RUN_NOT_RUNNABLE");
      return resolved;
    };
    return runWorkerAiDispatch({
      database: bindings.DB,
      bucket: bindings.FILES,
      maxBatches,
      runnable: (context) => resolve(context) !== undefined,
      provider: (context) => {
        const { provider, target } = required(context);
        return provider.createAdapter(target);
      },
      providerCost: (context) => {
        const { provider, target } = required(context);
        return provider.quote(target);
      },
    });
  };
}

export function readAiWorkerRuntime(bindings: CloudflareBindings): AiWorkerRuntime | undefined {
  const published = parsePublishedFeatures(bindings.AI_PUBLISHED_FEATURES);
  const configs = parseFeatureConfigs(bindings.AI_FEATURE_CONFIG, createWorkerProviderResolver(providerEnvironment(bindings)));
  if (published === null || configs === null) return undefined;
  const acceptedFeatures: WorkerFeatureConfigs = {};
  for (const featureId of published) {
    const config = configs[featureId];
    if (config === undefined) return undefined;
    acceptedFeatures[featureId] = config;
  }
  return {
    key: runtimeKey(published, configs),
    featureManifest: publishFeatures(published),
    acceptance: { features: acceptedFeatures },
    dispatch: createDispatch(configs),
  };
}

const SYNTHETIC_FEATURE_LIMITS = {
  reservedProviderCostJpyMicros: 100,
  userCreditLimit: 1_000,
  providerCostJpyMicrosLimit: 100_000,
} as const;

export function syntheticAiWorkerVars(): Readonly<Record<"AI_PUBLISHED_FEATURES" | "AI_FEATURE_CONFIG", string>> {
  const settings: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureSettings>> = {};
  for (const featureId of WORKER_FEATURE_IDS) {
    settings[featureId] = { providerId: SYNTHETIC_PROVIDER_ID, ...syntheticWorkerFeatureCharge(featureId), ...SYNTHETIC_FEATURE_LIMITS };
  }
  return { AI_PUBLISHED_FEATURES: WORKER_FEATURE_IDS.join(","), AI_FEATURE_CONFIG: JSON.stringify(settings) };
}
