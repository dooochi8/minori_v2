import { publishFeatures, type FeatureManifest } from "@minori/contracts";

import type { LocalSyntheticProviderContext } from "../../domain/ai/dispatch-worker.js";
import {
  runWorkerAiDispatch,
  type WorkerAiDispatchBatches,
  type WorkerAiDispatchSummary,
} from "../../domain/ai/worker-dispatch.js";
import { isUsableGeminiApiKey } from "../../domain/ai/gemini-image-adapter.js";
import {
  createWorkerProviderResolver,
  isWorkerFeatureId,
  workerFeatureAcceptsCharge,
  WORKER_FEATURES,
  type WorkerFeatureId,
  type WorkerProviderEnvironment,
  type WorkerProviderResolver,
} from "../../domain/ai/worker-providers.js";
import {
  parseAiAcceptanceFeatureConfig,
  type AiAcceptanceFeatureConfig,
  type AiAcceptanceServerConfig,
} from "./acceptance-router.js";

type WorkerFeatureConfigs = Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>>;

export interface AiWorkerRuntime {
  readonly featureManifest: readonly FeatureManifest[];
  readonly acceptance: AiAcceptanceServerConfig;
  readonly dispatch: (bindings: CloudflareBindings, maxBatches: WorkerAiDispatchBatches) => Promise<WorkerAiDispatchSummary>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function providerEnvironment(bindings: CloudflareBindings): WorkerProviderEnvironment {
  return { appEnvironment: bindings.APP_ENV, geminiApiKey: bindings.GEMINI_API_KEY, imageStorage: isRecord(bindings.FILES) };
}

function createDispatch(dispatchableFeatures: WorkerFeatureConfigs): AiWorkerRuntime["dispatch"] {
  return (bindings, maxBatches) => {
    const providers = createWorkerProviderResolver(providerEnvironment(bindings));
    const resolve = (context: LocalSyntheticProviderContext) => {
      if (!isWorkerFeatureId(context.featureId) || dispatchableFeatures[context.featureId] === undefined) return undefined;
      const provider = providers(context.attempt.providerId, context.featureId);
      if (provider === undefined) return undefined;
      return { provider, target: { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId } };
    };
    const required = (context: LocalSyntheticProviderContext) => {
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

export function aiWorkerRuntimeKey(bindings: CloudflareBindings): string {
  const { appEnvironment, geminiApiKey, imageStorage } = providerEnvironment(bindings);
  return JSON.stringify([
    appEnvironment,
    bindings.AI_PUBLISHED_FEATURES ?? null,
    bindings.AI_FEATURE_CONFIG ?? null,
    isUsableGeminiApiKey(geminiApiKey),
    imageStorage,
  ]);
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
    featureManifest: publishFeatures(published),
    acceptance: { features: acceptedFeatures },
    dispatch: createDispatch(configs),
  };
}
