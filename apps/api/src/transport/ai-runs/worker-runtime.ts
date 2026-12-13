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

import {
  runLocalAiDispatchWorker,
  type LocalSyntheticProviderContext,
} from "../../domain/ai/dispatch-worker.js";
import type { ProviderAdapter, ProviderCapability } from "../../domain/ai/provider.js";
import { readConversationRetention } from "../../domain/retention/conversation-retention.js";
import type { ProviderCostQuote } from "../../domain/usage/index.js";
import {
  isAiAcceptanceFeatureConfig,
  type AiAcceptanceFeatureConfig,
  type AiAcceptanceServerConfig,
} from "./acceptance-router.js";

const AI_DISPATCH_BATCH_SIZE = 10;
const AI_DISPATCH_MAX_BATCHES = 5;
const AI_DISPATCH_LEASE_MS = 120_000;
const AI_DISPATCH_MAX_OUTPUT_TOKENS = 1_024;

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
  readonly appEnvironments: readonly string[];
  readonly createAdapter: (context: WorkerProviderContext) => ProviderAdapter;
  readonly quote: (context: WorkerProviderContext) => ProviderCostQuote;
}

const SYNTHETIC_TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text"]);

const WORKER_PROVIDERS: Readonly<Record<string, WorkerProvider>> = {
  synthetic: {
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
  },
};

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
  readonly dispatch: (bindings: CloudflareBindings) => Promise<void>;
}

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

function parseFeatureConfig(
  featureId: WorkerFeatureId,
  value: unknown,
  appEnvironment: string | undefined,
): AiAcceptanceFeatureConfig | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length !== FEATURE_CONFIG_KEYS.length || !FEATURE_CONFIG_KEYS.every((key) => keys.includes(key))) {
    return null;
  }
  const provider = typeof value.providerId === "string" ? WORKER_PROVIDERS[value.providerId] : undefined;
  if (provider === undefined || appEnvironment === undefined || !provider.appEnvironments.includes(appEnvironment)) {
    return null;
  }
  const config = { ...value, validateInput: WORKER_FEATURES[featureId].validateInput };
  return isAiAcceptanceFeatureConfig(config) ? config : null;
}

function parseFeatureConfigs(
  value: string | undefined,
  appEnvironment: string | undefined,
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

function workerProviderContext(context: LocalSyntheticProviderContext): WorkerProviderContext {
  if (!isWorkerFeatureId(context.featureId)) throw new Error("AI_FEATURE_NOT_CONFIGURED");
  return { featureId: context.featureId, providerId: context.attempt.providerId, modelId: context.attempt.modelId };
}

function workerProviderFor(context: WorkerProviderContext): WorkerProvider {
  const provider = WORKER_PROVIDERS[context.providerId];
  if (provider === undefined) throw new Error("AI_PROVIDER_NOT_CONFIGURED");
  return provider;
}

function createDispatch(
  features: Partial<Record<WorkerFeatureId, AiAcceptanceFeatureConfig>>,
): (bindings: CloudflareBindings) => Promise<void> {
  return async (bindings) => {
    for (let batch = 0; batch < AI_DISPATCH_MAX_BATCHES; batch += 1) {
      const report = await runLocalAiDispatchWorker({
        database: bindings.DB,
        now: () => new Date().toISOString(),
        maxCandidates: AI_DISPATCH_BATCH_SIZE,
        leaseDurationMs: AI_DISPATCH_LEASE_MS,
        maxOutputTokens: AI_DISPATCH_MAX_OUTPUT_TOKENS,
        provider: (context) => {
          const provider = workerProviderContext(context);
          return workerProviderFor(provider).createAdapter(provider);
        },
        providerCost: (context) => {
          const provider = workerProviderContext(context);
          return workerProviderFor(provider).quote(provider);
        },
        consumedUserCredits: (context) => {
          const config = isWorkerFeatureId(context.featureId) ? features[context.featureId] : undefined;
          if (config === undefined) throw new Error("AI_FEATURE_NOT_CONFIGURED");
          return config.reservedUserCredits;
        },
        resultRetentionExpiresAt: async (context) =>
          (await readConversationRetention(bindings.DB, context.organizationId, Date.parse(context.now))).expiresAt,
      });
      if (report.candidates < AI_DISPATCH_BATCH_SIZE) return;
    }
  };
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
    dispatch: createDispatch(configs),
  };
}
