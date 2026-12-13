import {
  IMAGE_GENERATION_POLICY,
  IMAGE_GENERATION_USD_PRICING,
  MAIL_REPLY_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  parseIllustInput,
  parseMailInput,
  parseNurieInput,
  parseSeisakuInput,
  parseYourokuInput,
  type Core6FeatureId,
} from "@minori/contracts";

import { calculateProviderCost, type ProviderCostQuote } from "../usage/index.js";
import { createGeminiImageAdapter, type GeminiImageAdapterOptions } from "./gemini-image-adapter.js";
import type { ProviderAdapter, ProviderCapability } from "./provider.js";
import { syntheticGeminiImageFetch } from "./synthetic-gemini-image.js";

type WorkerFeature =
  | { readonly capability: "text"; readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean; readonly syntheticOutput: unknown }
  | { readonly capability: "image"; readonly validateInput: (input: Readonly<Record<string, unknown>>) => boolean };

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
  nurie: {
    capability: "image",
    validateInput: (input) => parseNurieInput(input).kind === "accepted",
  },
  illust: {
    capability: "image",
    validateInput: (input) => parseIllustInput(input).kind === "accepted",
  },
} as const satisfies Partial<Record<Core6FeatureId, WorkerFeature>>;

export type WorkerFeatureId = keyof typeof WORKER_FEATURES;

export function isWorkerFeatureId(value: string): value is WorkerFeatureId {
  return Object.hasOwn(WORKER_FEATURES, value);
}

export const IMAGE_CREDIT_UNIT = "image_credit";

export interface WorkerFeatureCharge {
  readonly modelId: string;
  readonly userCreditUnit: string;
  readonly reservedUserCredits: number;
}

export function workerFeatureAcceptsCharge(featureId: WorkerFeatureId, charge: WorkerFeatureCharge): boolean {
  if (WORKER_FEATURES[featureId].capability === "text") return true;
  return (
    charge.modelId === IMAGE_GENERATION_POLICY.modelId &&
    charge.userCreditUnit === IMAGE_CREDIT_UNIT &&
    charge.reservedUserCredits === IMAGE_GENERATION_POLICY.successImageCredits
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
}

export interface WorkerProvider {
  readonly createAdapter: (target: WorkerProviderTarget) => ProviderAdapter;
  readonly quote: (target: WorkerProviderTarget) => ProviderCostQuote;
}

interface WorkerProviderDefinition {
  readonly appEnvironments: readonly string[];
  readonly capabilities: ReadonlySet<ProviderCapability>;
  readonly configure: (environment: WorkerProviderEnvironment) => WorkerProvider | undefined;
}

const GEMINI_IMAGE_TIMEOUT_MS = 90_000;
const GEMINI_API_KEY_PATTERN = /^[A-Za-z0-9_-]{1,256}$/u;
const SYNTHETIC_TEXT_CAPABILITIES: ReadonlySet<ProviderCapability> = new Set(["text"]);

export function isUsableGeminiApiKey(value: string | undefined): value is string {
  return value !== undefined && GEMINI_API_KEY_PATTERN.test(value);
}

function geminiImageAdapter(providerId: string, modelId: string, apiKey: string, send: GeminiImageAdapterOptions["fetch"]): ProviderAdapter {
  return { ...createGeminiImageAdapter({ apiKey, modelId, fetch: send, timeoutMs: GEMINI_IMAGE_TIMEOUT_MS }), id: providerId };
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

const PROVISIONAL_JPY_PER_USD = { version: "provisional-150-jpy-per-usd", jpyPerUsd: 150 } as const;

function geminiImageQuote({ providerId, modelId }: WorkerProviderTarget): ProviderCostQuote {
  const pricing = IMAGE_GENERATION_USD_PRICING;
  return calculateProviderCost({
    providerId,
    modelId,
    currency: "USD",
    pricingVersion: pricing.version,
    fxVersion: PROVISIONAL_JPY_PER_USD.version,
    fxNumeratorJpyMicros: PROVISIONAL_JPY_PER_USD.jpyPerUsd,
    fxDenominatorNativeMicros: 1,
    usageLines: [
      { unitType: "input_token_max", quantity: IMAGE_GENERATION_POLICY.maxInputTokens, rateNumeratorNativeMicros: pricing.inputUsdMicros, rateDenominatorUnits: pricing.rateDenominatorTokens },
      { unitType: "image_output_token_max", quantity: IMAGE_GENERATION_POLICY.maxOutputTokens, rateNumeratorNativeMicros: pricing.imageUsdMicros, rateDenominatorUnits: pricing.rateDenominatorTokens },
    ],
  });
}

const WORKER_PROVIDERS: ReadonlyMap<string, WorkerProviderDefinition> = new Map([
  ["synthetic", {
    appEnvironments: ["development"],
    capabilities: new Set<ProviderCapability>(["text", "image"]),
    configure: () => ({
      createAdapter: ({ featureId, providerId, modelId }) => {
        const feature = WORKER_FEATURES[featureId];
        if (feature.capability === "image") return geminiImageAdapter(providerId, modelId, "synthetic", syntheticGeminiImageFetch);
        return {
          id: providerId,
          modelId,
          capabilities: SYNTHETIC_TEXT_CAPABILITIES,
          async execute(request) {
            return {
              kind: "succeeded",
              delivery: "complete",
              output: JSON.stringify(feature.syntheticOutput),
              providerRequestId: `synthetic:${request.runId}:${request.attemptNumber}`,
            };
          },
        };
      },
      quote: syntheticQuote,
    }),
  }],
  ["gemini", {
    appEnvironments: ["development"],
    capabilities: new Set<ProviderCapability>(["image"]),
    configure: ({ geminiApiKey }) => {
      if (!isUsableGeminiApiKey(geminiApiKey)) return undefined;
      return {
        createAdapter: ({ providerId, modelId }) => geminiImageAdapter(providerId, modelId, geminiApiKey, (url, init) => fetch(url, init)),
        quote: geminiImageQuote,
      };
    },
  }],
]);

export function workerProviderFor(
  providerId: unknown,
  featureId: WorkerFeatureId,
  environment: WorkerProviderEnvironment,
): WorkerProvider | undefined {
  const definition = typeof providerId === "string" ? WORKER_PROVIDERS.get(providerId) : undefined;
  if (definition === undefined || !definition.appEnvironments.includes(environment.appEnvironment)) return undefined;
  if (!definition.capabilities.has(WORKER_FEATURES[featureId].capability)) return undefined;
  return definition.configure(environment);
}
