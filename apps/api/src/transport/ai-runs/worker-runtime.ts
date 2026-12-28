import { isRecord, publishFeatures, type FeatureManifest } from "@minori/contracts";

import { resolveAiKeyring, type AiKeyringResolution } from "../../domain/ai-keys/encryption.js";
import { createProviderKeyConfirmation } from "../../domain/ai-keys/provider-confirmation.js";
import { openOrganizationAiKey, dispatchWithKeyUse, type OrganizationAiKeyDependencies } from "../../domain/ai-keys/run-key.js";
import type { DispatchBlock, DispatchProviderContext } from "../../domain/ai/dispatch-worker.js";
import {
  runWorkerAiDispatch,
  type WorkerAiDispatchBatches,
  type WorkerAiDispatchSummary,
} from "../../domain/ai/worker-dispatch.js";
import {
  createWorkerProviderResolver,
  isWorkerFeatureId,
  syntheticWorkerFeatureSettings,
  workerFeatureAcceptsCharge,
  WORKER_FEATURE_IDS,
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
import { systemClock } from "../../platform/clock.js";

type WorkerFeatureConfigs = Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>>;

export const AI_WORKER_ENV_NAMES = ["AI_PUBLISHED_FEATURES", "AI_FEATURE_CONFIG"] as const;

export type AiWorkerConfig =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "invalid" }
  | {
      readonly kind: "configured";
      readonly key: string;
      readonly published: readonly WorkerFeatureId[];
      readonly accepted: WorkerFeatureConfigs;
      readonly configs: WorkerFeatureConfigs;
    };

export interface AiWorkerRuntime {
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
    const pricing = provider.pricing({ featureId, providerId: config.providerId, modelId: config.modelId });
    if (pricing === null || pricing.maxCost.jpyCostMicros > config.reservedProviderCostJpyMicros) return null;
    configs[featureId] = config;
  }
  return configs;
}

function configKey(published: readonly WorkerFeatureId[], configs: WorkerFeatureConfigs): string {
  const settings = WORKER_FEATURE_IDS.flatMap((featureId) => {
    const config = configs[featureId];
    return config === undefined ? [] : [[featureId, AI_ACCEPTANCE_FEATURE_SETTING_KEYS.map((key) => config[key])]];
  });
  return JSON.stringify([published, settings]);
}

function providerEnvironment(bindings: CloudflareBindings): WorkerProviderEnvironment {
  return { appEnvironment: bindings.APP_ENV, imageStorage: isRecord(bindings.FILES) };
}

const KEY_NOT_USABLE: DispatchBlock = { kind: "blocked", code: "forbidden", reason: "organization_ai_key_not_usable" };
const KEY_UNDECRYPTABLE: DispatchBlock = { kind: "blocked", code: "provider_permanent_failure", reason: "organization_ai_key_undecryptable" };

function organizationKeyDependencies(bindings: CloudflareBindings): OrganizationAiKeyDependencies {
  let keyring: Promise<AiKeyringResolution> | undefined;
  return {
    database: bindings.DB,
    resolveKeyring: () => (keyring ??= resolveAiKeyring(bindings)),
    confirmProviderApiKey: createProviderKeyConfirmation((url, init) => fetch(url, init)),
    now: systemClock.epochMs,
  };
}

function createDispatch(dispatchableFeatures: WorkerFeatureConfigs): AiWorkerRuntime["dispatch"] {
  return (bindings, maxBatches) => {
    const providers = createWorkerProviderResolver(providerEnvironment(bindings));
    const resolve = (context: DispatchProviderContext) => {
      if (!isWorkerFeatureId(context.featureId) || dispatchableFeatures[context.featureId] === undefined) return undefined;
      const provider = providers(context.attempt.providerId, context.featureId);
      if (provider === undefined) return undefined;
      const target = { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId };
      const pricing = provider.pricing(target);
      return pricing === null ? undefined : { provider, target, pricing };
    };
    const required = (context: DispatchProviderContext) => {
      const resolved = resolve(context);
      if (resolved === undefined) throw new Error("AI_RUN_NOT_RUNNABLE");
      return resolved;
    };
    const keys = organizationKeyDependencies(bindings);
    return runWorkerAiDispatch({
      database: bindings.DB,
      bucket: bindings.FILES,
      maxBatches,
      runnable: (context) => resolve(context) !== undefined,
      provider: async (context) => {
        const { provider, target } = required(context);
        if (provider.keyProvider === null) return provider.createAdapter(target);
        const opened = await openOrganizationAiKey(keys, { organizationId: context.organizationId, provider: provider.keyProvider });
        switch (opened.kind) {
          case "ready": return dispatchWithKeyUse(keys, opened.key, provider.createAdapter(target, opened.key.apiKey));
          case "not_usable": return KEY_NOT_USABLE;
          case "undecryptable": return KEY_UNDECRYPTABLE;
        }
      },
      providerCost: (context, usage) => {
        const { pricing } = required(context);
        return usage === undefined || pricing.meteredCost === undefined ? pricing.maxCost : pricing.meteredCost(usage);
      },
    });
  };
}

export function parseAiWorkerConfig(bindings: CloudflareBindings): AiWorkerConfig {
  if (AI_WORKER_ENV_NAMES.every((name) => bindings[name] === undefined)) return { kind: "unconfigured" };
  const published = parsePublishedFeatures(bindings.AI_PUBLISHED_FEATURES);
  const configs = parseFeatureConfigs(bindings.AI_FEATURE_CONFIG, createWorkerProviderResolver(providerEnvironment(bindings)));
  if (published === null || configs === null) return { kind: "invalid" };
  const accepted: WorkerFeatureConfigs = {};
  for (const featureId of published) {
    const config = configs[featureId];
    if (config === undefined) return { kind: "invalid" };
    accepted[featureId] = config;
  }
  return { kind: "configured", key: configKey(published, configs), published, accepted, configs };
}

export function buildAiWorkerRuntime({ published, accepted, configs }: Extract<AiWorkerConfig, { kind: "configured" }>): AiWorkerRuntime {
  return {
    featureManifest: publishFeatures(published),
    acceptance: { features: accepted },
    dispatch: createDispatch(configs),
  };
}

export function warnInvalidAiWorkerConfig(config: AiWorkerConfig): void {
  if (config.kind === "invalid") console.warn(JSON.stringify({ event: "ai_worker_config_invalid" }));
}

export function readAiWorkerRuntime(bindings: CloudflareBindings): AiWorkerRuntime | undefined {
  const config = parseAiWorkerConfig(bindings);
  return config.kind === "configured" ? buildAiWorkerRuntime(config) : undefined;
}

export function syntheticAiWorkerVars(): Readonly<Record<(typeof AI_WORKER_ENV_NAMES)[number], string>> {
  const settings: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureSettings>> = {};
  for (const featureId of WORKER_FEATURE_IDS) settings[featureId] = syntheticWorkerFeatureSettings(featureId);
  return { AI_PUBLISHED_FEATURES: WORKER_FEATURE_IDS.join(","), AI_FEATURE_CONFIG: JSON.stringify(settings) };
}
