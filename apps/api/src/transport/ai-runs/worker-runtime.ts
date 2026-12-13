import { publishFeatures, type FeatureManifest } from "@minori/contracts";

import type { LocalSyntheticProviderContext } from "../../domain/ai/dispatch-worker.js";
import {
  runWorkerAiDispatch,
  type WorkerAiDispatchBatches,
  type WorkerAiDispatchSummary,
} from "../../domain/ai/worker-dispatch.js";
import {
  isUsableGeminiApiKey,
  isWorkerFeatureId,
  workerFeatureAcceptsCharge,
  workerProviderFor,
  WORKER_FEATURES,
  type WorkerFeatureId,
  type WorkerProviderEnvironment,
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

function parseFeatureConfigs(
  value: string | undefined,
  environment: WorkerProviderEnvironment,
  imageStorage: boolean,
): WorkerFeatureConfigs | null {
  if (value === undefined) return null;
  const parsed = parseJson(value);
  if (!isRecord(parsed)) return null;
  const configs: WorkerFeatureConfigs = {};
  for (const [featureId, entry] of Object.entries(parsed)) {
    if (!isWorkerFeatureId(featureId)) return null;
    const config = parseAiAcceptanceFeatureConfig(entry, WORKER_FEATURES[featureId].validateInput);
    if (config === null || !workerFeatureAcceptsCharge(featureId, config)) return null;
    if (WORKER_FEATURES[featureId].capability === "image" && !imageStorage) return null;
    if (workerProviderFor(config.providerId, featureId, environment) === undefined) return null;
    configs[featureId] = config;
  }
  return configs;
}

function createDispatch(dispatchableFeatures: WorkerFeatureConfigs, environment: WorkerProviderEnvironment): AiWorkerRuntime["dispatch"] {
  const resolve = (context: LocalSyntheticProviderContext) => {
    if (!isWorkerFeatureId(context.featureId) || dispatchableFeatures[context.featureId] === undefined) return undefined;
    const provider = workerProviderFor(context.attempt.providerId, context.featureId, environment);
    if (provider === undefined) return undefined;
    return { provider, target: { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId } };
  };
  const required = (context: LocalSyntheticProviderContext) => {
    const resolved = resolve(context);
    if (resolved === undefined) throw new Error("AI_RUN_NOT_RUNNABLE");
    return resolved;
  };
  return (bindings, maxBatches) =>
    runWorkerAiDispatch({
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
}

function hasImageStorage(bindings: CloudflareBindings): boolean {
  return isRecord(bindings.FILES);
}

export function aiWorkerRuntimeKey(bindings: CloudflareBindings): string {
  return JSON.stringify([
    bindings.APP_ENV,
    bindings.AI_PUBLISHED_FEATURES ?? null,
    bindings.AI_FEATURE_CONFIG ?? null,
    isUsableGeminiApiKey(bindings.GEMINI_API_KEY),
    hasImageStorage(bindings),
  ]);
}

export function readAiWorkerRuntime(bindings: CloudflareBindings): AiWorkerRuntime | undefined {
  const environment: WorkerProviderEnvironment = { appEnvironment: bindings.APP_ENV, geminiApiKey: bindings.GEMINI_API_KEY };
  const published = parsePublishedFeatures(bindings.AI_PUBLISHED_FEATURES);
  const configs = parseFeatureConfigs(bindings.AI_FEATURE_CONFIG, environment, hasImageStorage(bindings));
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
    dispatch: createDispatch(configs, environment),
  };
}
