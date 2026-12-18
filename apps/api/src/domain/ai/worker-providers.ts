import {
  GEKI_FIXTURES,
  IMAGE_GENERATION_POLICY,
  IMAGE_GENERATION_PROVISIONAL_FX,
  IMAGE_GENERATION_USD_PRICING,
  MAIL_REPLY_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  imageGenerationMaxUsageLines,
  parseGekiInput,
  parseIllustInput,
  parseMailInput,
  parseNurieInput,
  parseSeisakuInput,
  parseYourokuInput,
  type Core6FeatureId,
} from "@minori/contracts";

import { calculateProviderCost, type ProviderCostQuote } from "../usage/index.js";
import { createGeminiImageAdapter, isUsableGeminiApiKey, type GeminiImageAdapterOptions } from "./gemini-image-adapter.js";
import type { ProviderAdapter, ProviderCapability } from "./provider.js";
import { syntheticGeminiImageFetch } from "./synthetic-gemini-image.js";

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

type WorkerFeature = { readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean } & (
  | { readonly capability: "text"; readonly syntheticOutput: unknown }
  | { readonly capability: "image"; readonly charge: WorkerFeatureCharge }
);

export const WORKER_FEATURES = {
  mail: {
    capability: "text",
    validateInput: (input) => parseMailInput(input).kind === "accepted",
    syntheticOutput: MAIL_REPLY_FIXTURES[0].draft,
  },
  seisaku: {
    capability: "text",
    validateInput: (input) => parseSeisakuInput(input).kind === "accepted",
    syntheticOutput: SEISAKU_FIXTURES[0].draft,
  },
  youroku: {
    capability: "text",
    validateInput: (input) => parseYourokuInput(input).kind === "accepted",
    syntheticOutput: YOUROKU_FIXTURES[0].draft,
  },
  geki: {
    capability: "text",
    validateInput: (input) => parseGekiInput(input).kind === "accepted",
    syntheticOutput: GEKI_FIXTURES[0].draft,
  },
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
  readonly geminiApiKey: string | undefined;
  readonly imageStorage: boolean;
}

export interface WorkerProvider {
  readonly createAdapter: (target: WorkerProviderTarget) => ProviderAdapter;
  readonly quote: (target: WorkerProviderTarget) => ProviderCostQuote;
}

type WorkerProvidersByCapability = Partial<Record<ProviderCapability, WorkerProvider>>;

interface WorkerProviderDefinition {
  readonly appEnvironments: readonly string[];
  readonly configure: (environment: WorkerProviderEnvironment) => WorkerProvidersByCapability;
}

const GEMINI_IMAGE_TIMEOUT_MS = 90_000;
const SYNTHETIC_TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text"]);

function geminiImageProvider(apiKey: string, send: GeminiImageAdapterOptions["fetch"], quote: WorkerProvider["quote"]): WorkerProvider {
  return {
    createAdapter: ({ providerId, modelId }) =>
      createGeminiImageAdapter({ providerId, apiKey, modelId, fetch: send, timeoutMs: GEMINI_IMAGE_TIMEOUT_MS }),
    quote,
  };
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

const SYNTHETIC_TEXT: WorkerProvider = {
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
        providerRequestId: `synthetic:${request.runId}:${request.attemptNumber}`,
      };
    },
  }),
  quote: syntheticQuote,
};

const SYNTHETIC_GEMINI_API_KEY = "synthetic";
const SYNTHETIC_IMAGE = geminiImageProvider(SYNTHETIC_GEMINI_API_KEY, syntheticGeminiImageFetch, syntheticQuote);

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

const WORKER_PROVIDERS: ReadonlyMap<string, WorkerProviderDefinition> = new Map([
  [SYNTHETIC_PROVIDER_ID, {
    appEnvironments: ["development"],
    configure: ({ imageStorage }) => (imageStorage ? { text: SYNTHETIC_TEXT, image: SYNTHETIC_IMAGE } : { text: SYNTHETIC_TEXT }),
  }],
  ["gemini", {
    appEnvironments: ["development"],
    configure: ({ geminiApiKey, imageStorage }) =>
      imageStorage && isUsableGeminiApiKey(geminiApiKey)
        ? { image: geminiImageProvider(geminiApiKey, (url, init) => fetch(url, init), geminiImageMaxQuote) }
        : {},
  }],
]);

export type WorkerProviderResolver = (providerId: unknown, featureId: WorkerFeatureId) => WorkerProvider | undefined;

export function createWorkerProviderResolver(environment: WorkerProviderEnvironment): WorkerProviderResolver {
  const configured = new Map<string, WorkerProvidersByCapability>();
  for (const [providerId, definition] of WORKER_PROVIDERS) {
    if (definition.appEnvironments.includes(environment.appEnvironment)) configured.set(providerId, definition.configure(environment));
  }
  return (providerId, featureId) =>
    typeof providerId === "string" ? configured.get(providerId)?.[WORKER_FEATURES[featureId].capability] : undefined;
}
