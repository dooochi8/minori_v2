import {
  ASOBI_FIXTURES,
  DENWA_FIXTURES,
  EHON_FIXTURES,
  GEKI_FIXTURES,
  HATTATSU_FIXTURES,
  HIYARI_FIXTURES,
  IMAGE_GENERATION_POLICY,
  IMAGE_GENERATION_PROVISIONAL_FX,
  IMAGE_GENERATION_USD_PRICING,
  KOTOBA_FIXTURES,
  MAIL_REPLY_FIXTURES,
  OTAYORI_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  imageGenerationMaxUsageLines,
  parseIllustInput,
  parseNurieInput,
  type AiKeyProvider,
  type Core6FeatureId,
  type SearchedTextFeatureId,
  type TextDraftByFeature,
  type TextFeatureId,
  type WebSource,
} from "@minori/contracts";

import { systemClock } from "../../platform/clock.js";
import { ProviderApiKey } from "../ai-keys/encryption.js";
import { calculateProviderCost, type ProviderCostQuote } from "../usage/index.js";
import { claudeMaxCost, claudeMeteredCost, isClaudeModelId, type ProviderFxRate } from "./claude-models.js";
import { createClaudeTextAdapter } from "./claude-text-adapter.js";
import { createGeminiImageAdapter, type GeminiImageAdapterOptions } from "./gemini-image-adapter.js";
import type { ProviderAdapter, ProviderCapability, ProviderSearch, ProviderTokenUsage } from "./provider.js";
import { isWorkerProviderId, type WORKER_PROVIDER_KEYS, type WorkerProviderId } from "./provider-keys.js";
import { syntheticGeminiImageFetch } from "./synthetic-gemini-image.js";
import { TEXT_FEATURES } from "./text-features.js";

export interface WorkerFeatureCharge {
  readonly modelId: string;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: number;
}

const IMAGE_CHARGE: WorkerFeatureCharge = {
  modelId: IMAGE_GENERATION_POLICY.modelId,
  userCreditUnit: IMAGE_GENERATION_POLICY.userCreditUnit,
  reservedUserCredits: IMAGE_GENERATION_POLICY.successImageCredits,
};

interface WorkerFeatureInput {
  readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean;
}

interface TextWorkerFeature extends WorkerFeatureInput {
  readonly capability: "text";
  readonly maxOutputTokens: number;
  readonly search: ProviderSearch | null;
  readonly syntheticOutput: unknown;
  readonly syntheticPages?: readonly Pick<WebSource, "url" | "title">[];
}

interface ImageWorkerFeature extends WorkerFeatureInput {
  readonly capability: "image";
  readonly charge: WorkerFeatureCharge;
}

type WorkerFeature = TextWorkerFeature | ImageWorkerFeature;

function textWorkerFeature<Id extends TextFeatureId>(featureId: Id, syntheticOutput: TextDraftByFeature[Id]): TextWorkerFeature {
  const { acceptsInput, maxOutputTokens, search } = TEXT_FEATURES[featureId];
  return { capability: "text", validateInput: acceptsInput, maxOutputTokens, search, syntheticOutput };
}

function searchedTextWorkerFeature(
  featureId: SearchedTextFeatureId,
  syntheticOutput: Readonly<Record<string, unknown>>,
  syntheticPages: readonly Pick<WebSource, "url" | "title">[],
): TextWorkerFeature {
  const { acceptsInput, maxOutputTokens, search } = TEXT_FEATURES[featureId];
  return { capability: "text", validateInput: acceptsInput, maxOutputTokens, search, syntheticOutput, syntheticPages };
}

const TEXT_WORKER_FEATURES: { readonly [Id in TextFeatureId]: TextWorkerFeature } = {
  mail: textWorkerFeature("mail", MAIL_REPLY_FIXTURES[0].draft),
  seisaku: textWorkerFeature("seisaku", SEISAKU_FIXTURES[0].draft),
  youroku: textWorkerFeature("youroku", YOUROKU_FIXTURES[0].draft),
  geki: textWorkerFeature("geki", GEKI_FIXTURES[0].draft),
  kotoba: textWorkerFeature("kotoba", KOTOBA_FIXTURES[0].draft),
  otayori: textWorkerFeature("otayori", OTAYORI_FIXTURES[0].draft),
  denwa: textWorkerFeature("denwa", DENWA_FIXTURES[0].draft),
  hiyari: textWorkerFeature("hiyari", HIYARI_FIXTURES[0].draft),
  asobi: textWorkerFeature("asobi", ASOBI_FIXTURES[0].draft),
  hattatsu: textWorkerFeature("hattatsu", HATTATSU_FIXTURES[0].draft),
  ehon: searchedTextWorkerFeature("ehon", { books: EHON_FIXTURES[0].books }, EHON_FIXTURES[0].pages),
};

export const WORKER_FEATURES = {
  ...TEXT_WORKER_FEATURES,
  nurie: {
    capability: "image",
    validateInput: (input) => parseNurieInput(input).kind === "accepted",
    charge: IMAGE_CHARGE,
  },
  illust: {
    capability: "image",
    validateInput: (input) => parseIllustInput(input).kind === "accepted",
    charge: IMAGE_CHARGE,
  },
} as const satisfies Partial<Record<Core6FeatureId, WorkerFeature>>;

export type WorkerFeatureId = keyof typeof WORKER_FEATURES;

export function isWorkerFeatureId(value: string): value is WorkerFeatureId {
  return Object.hasOwn(WORKER_FEATURES, value);
}

export const WORKER_FEATURE_IDS: readonly WorkerFeatureId[] = Object.keys(WORKER_FEATURES).filter(isWorkerFeatureId);

export function workerFeatureAcceptsCharge(featureId: WorkerFeatureId, charge: WorkerFeatureCharge): boolean {
  const feature: WorkerFeature = WORKER_FEATURES[featureId];
  if (feature.capability === "text") return charge.userCreditUnit !== IMAGE_CHARGE.userCreditUnit;
  return (
    charge.modelId === feature.charge.modelId &&
    charge.userCreditUnit === feature.charge.userCreditUnit &&
    charge.reservedUserCredits === feature.charge.reservedUserCredits
  );
}

export interface WorkerProviderTarget {
  readonly featureId: WorkerFeatureId;
  readonly providerId: string;
  readonly modelId: string;
}

export interface WorkerProviderEnvironment {
  readonly appEnvironment: string;
  readonly imageStorage: boolean;
}

export interface ProviderPricing {
  readonly maxCost: ProviderCostQuote;
  readonly meteredCost?: (usage: ProviderTokenUsage) => ProviderCostQuote;
}

interface PricedProvider {
  readonly pricing: (target: WorkerProviderTarget) => ProviderPricing | null;
}

interface KeylessWorkerProvider extends PricedProvider {
  readonly keyProvider: null;
  readonly createAdapter: (target: WorkerProviderTarget) => ProviderAdapter;
}

interface KeyedWorkerProvider<Key extends AiKeyProvider = AiKeyProvider> extends PricedProvider {
  readonly keyProvider: Key;
  readonly createAdapter: (target: WorkerProviderTarget, apiKey: ProviderApiKey) => ProviderAdapter;
}

export type WorkerProvider = KeylessWorkerProvider | KeyedWorkerProvider;

type WorkerProviderFor<Key extends AiKeyProvider | null> = Key extends AiKeyProvider ? KeyedWorkerProvider<Key> : KeylessWorkerProvider;

interface WorkerProviderDefinition<Provider extends WorkerProvider = WorkerProvider> {
  readonly appEnvironments: readonly string[];
  readonly configure: (environment: WorkerProviderEnvironment) => Partial<Record<ProviderCapability, Provider>>;
}

const GEMINI_IMAGE_TIMEOUT_MS = 90_000;
const CLAUDE_TEXT_TIMEOUT_MS = 100_000;
const SYNTHETIC_TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text", "search"]);

function geminiImageAdapter({ providerId, modelId }: WorkerProviderTarget, apiKey: ProviderApiKey, send: GeminiImageAdapterOptions["fetch"]): ProviderAdapter {
  return createGeminiImageAdapter({ providerId, apiKey, modelId, fetch: send, timeoutMs: GEMINI_IMAGE_TIMEOUT_MS });
}

function syntheticQuote({ providerId, modelId }: WorkerProviderTarget): ProviderCostQuote {
  return {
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
  };
}

function geminiImageMaxQuote({ providerId, modelId }: WorkerProviderTarget): ProviderCostQuote {
  return calculateProviderCost({
    providerId,
    modelId,
    currency: "USD",
    pricingVersion: `${IMAGE_GENERATION_USD_PRICING.version}-max-estimate`,
    fxVersion: IMAGE_GENERATION_PROVISIONAL_FX.version,
    fxNumeratorJpyMicros: IMAGE_GENERATION_PROVISIONAL_FX.jpyPerUsd,
    fxDenominatorNativeMicros: 1,
    usageLines: imageGenerationMaxUsageLines(),
  });
}

function syntheticSources(pages: readonly Pick<WebSource, "url" | "title">[]): readonly WebSource[] {
  const retrievedAt = systemClock.isoString();
  return pages.map(({ url, title }) => ({ url, title, retrieved_at: retrievedAt, cited_texts: [] }));
}

const SYNTHETIC_TEXT: KeylessWorkerProvider = {
  keyProvider: null,
  createAdapter: ({ featureId, providerId, modelId }) => ({
    id: providerId,
    modelId,
    capabilities: SYNTHETIC_TEXT_CAPABILITIES,
    async execute(request) {
      const feature: WorkerFeature = WORKER_FEATURES[featureId];
      if (feature.capability !== "text") return { kind: "permanent_failure", errorCode: "invalid_request" };
      return {
        kind: "succeeded",
        delivery: "complete",
        output: JSON.stringify(feature.syntheticOutput),
        ...(request.search === undefined || feature.syntheticPages === undefined ? {} : { sources: syntheticSources(feature.syntheticPages) }),
        providerRequestId: `synthetic:${request.runId}:${request.attemptNumber}`,
      };
    },
  }),
  pricing: (target) => ({ maxCost: syntheticQuote(target) }),
};

const SYNTHETIC_API_KEY = new ProviderApiKey("synthetic");
const SYNTHETIC_IMAGE: KeylessWorkerProvider = {
  keyProvider: null,
  createAdapter: (target) => geminiImageAdapter(target, SYNTHETIC_API_KEY, syntheticGeminiImageFetch),
  pricing: (target) => ({ maxCost: syntheticQuote(target) }),
};

const GEMINI_IMAGE: KeyedWorkerProvider<"google"> = {
  keyProvider: "google",
  createAdapter: (target, apiKey) => geminiImageAdapter(target, apiKey, (url, init) => fetch(url, init)),
  pricing: (target) => ({ maxCost: geminiImageMaxQuote(target) }),
};

const PROVISIONAL_FX: ProviderFxRate = IMAGE_GENERATION_PROVISIONAL_FX;

const CLAUDE_TEXT: KeyedWorkerProvider<"anthropic"> = {
  keyProvider: "anthropic",
  createAdapter: ({ modelId }, apiKey) => createClaudeTextAdapter({ apiKey, modelId, fetch: (url, init) => fetch(url, init), timeoutMs: CLAUDE_TEXT_TIMEOUT_MS }),
  pricing: ({ featureId, modelId }) => {
    const feature: WorkerFeature = WORKER_FEATURES[featureId];
    if (feature.capability !== "text" || !isClaudeModelId(modelId)) return null;
    return {
      maxCost: claudeMaxCost(modelId, PROVISIONAL_FX, feature.maxOutputTokens, feature.search),
      meteredCost: (usage) => claudeMeteredCost(modelId, PROVISIONAL_FX, usage),
    };
  },
};

export const SYNTHETIC_PROVIDER_ID = "synthetic";

const SYNTHETIC_TEXT_CHARGE: WorkerFeatureCharge = {
  modelId: "synthetic-text",
  userCreditUnit: "generation_credit",
  reservedUserCredits: 1,
};

const SYNTHETIC_LIMIT_MULTIPLIER = 1_000;

export interface SyntheticWorkerFeatureSettings extends WorkerFeatureCharge {
  readonly providerId: typeof SYNTHETIC_PROVIDER_ID;
  readonly reservedProviderCostJpyMicros: number;
  readonly userCreditLimit: number;
  readonly providerCostJpyMicrosLimit: number;
}

export function syntheticWorkerFeatureSettings(featureId: WorkerFeatureId): SyntheticWorkerFeatureSettings {
  const feature: WorkerFeature = WORKER_FEATURES[featureId];
  const charge = feature.capability === "text" ? SYNTHETIC_TEXT_CHARGE : feature.charge;
  const { jpyCostMicros } = syntheticQuote({ featureId, providerId: SYNTHETIC_PROVIDER_ID, modelId: charge.modelId });
  return {
    providerId: SYNTHETIC_PROVIDER_ID,
    ...charge,
    reservedProviderCostJpyMicros: jpyCostMicros,
    userCreditLimit: charge.reservedUserCredits * SYNTHETIC_LIMIT_MULTIPLIER,
    providerCostJpyMicrosLimit: jpyCostMicros * SYNTHETIC_LIMIT_MULTIPLIER,
  };
}

const WORKER_PROVIDERS: { readonly [Id in WorkerProviderId]: WorkerProviderDefinition<WorkerProviderFor<(typeof WORKER_PROVIDER_KEYS)[Id]>> } = {
  synthetic: {
    appEnvironments: ["development"],
    configure: ({ imageStorage }) => (imageStorage ? { text: SYNTHETIC_TEXT, image: SYNTHETIC_IMAGE } : { text: SYNTHETIC_TEXT }),
  },
  claude: {
    appEnvironments: ["development"],
    configure: () => ({ text: CLAUDE_TEXT }),
  },
  gemini: {
    appEnvironments: ["development"],
    configure: ({ imageStorage }) => (imageStorage ? { image: GEMINI_IMAGE } : {}),
  },
};

export type WorkerProviderResolver = (providerId: unknown, featureId: WorkerFeatureId) => WorkerProvider | undefined;

export function createWorkerProviderResolver(environment: WorkerProviderEnvironment): WorkerProviderResolver {
  return (providerId, featureId) => {
    if (!isWorkerProviderId(providerId)) return undefined;
    const definition: WorkerProviderDefinition = WORKER_PROVIDERS[providerId];
    return definition.appEnvironments.includes(environment.appEnvironment)
      ? definition.configure(environment)[WORKER_FEATURES[featureId].capability]
      : undefined;
  };
}
