import { calculateProviderCost, type ProviderCostQuote } from "../usage/index.js";
import { CLAUDE_SEARCH_POLICY } from "./claude-web-search.js";
import type { ProviderSearch, ProviderTokenUsage } from "./provider.js";

interface ClaudeTokenPrice {
  readonly inputUsdMicros: number;
  readonly outputUsdMicros: number;
}

interface ClaudeModelPrice extends ClaudeTokenPrice {
  readonly longPrompt?: ClaudeTokenPrice & { readonly aboveInputTokens: number };
}

export const CLAUDE_USD_PRICING = {
  version: "anthropic-standard-2026-12-30",
  rateDenominatorTokens: 1_000_000,
  regionalRatePercent: 110,
  webSearchUsdMicros: 10_000,
  models: {
    "claude-opus-5-6": { inputUsdMicros: 4_000_000, outputUsdMicros: 20_000_000 },
    "claude-sonnet-5-6": { inputUsdMicros: 2_000_000, outputUsdMicros: 10_000_000 },
    "claude-haiku-5-5": {
      inputUsdMicros: 100_000, outputUsdMicros: 500_000,
      longPrompt: { aboveInputTokens: 100_000, inputUsdMicros: 500_000, outputUsdMicros: 2_500_000 },
    },
  },
} as const satisfies {
  readonly version: string;
  readonly rateDenominatorTokens: number;
  readonly regionalRatePercent: number;
  readonly webSearchUsdMicros: number;
  readonly models: Readonly<Record<string, ClaudeModelPrice>>;
};

export type ClaudeModelId = keyof typeof CLAUDE_USD_PRICING.models;

export const CLAUDE_TEXT_POLICY = {
  maxPromptBytes: 65_536,
  maxInputTokens: 69_632,
  thinkingTokenAllowance: 4_096,
  effort: "low",
} as const;

export interface ProviderFxRate {
  readonly version: string;
  readonly jpyPerUsd: number;
}

export function isClaudeModelId(modelId: string): modelId is ClaudeModelId {
  return Object.hasOwn(CLAUDE_USD_PRICING.models, modelId);
}

export function claudeMaxTokens(maxOutputTokens: number): number {
  return maxOutputTokens + CLAUDE_TEXT_POLICY.thinkingTokenAllowance;
}

function tokenPrice(modelId: ClaudeModelId, inputTokens: number): ClaudeTokenPrice {
  const price: ClaudeModelPrice = CLAUDE_USD_PRICING.models[modelId];
  return price.longPrompt !== undefined && inputTokens > price.longPrompt.aboveInputTokens ? price.longPrompt : price;
}

interface UsageUnits {
  readonly input: string;
  readonly output: string;
  readonly webSearch: string;
}

function claudeCost(modelId: ClaudeModelId, fx: ProviderFxRate, pricing: string, units: UsageUnits, usage: ProviderTokenUsage): ProviderCostQuote {
  const price = tokenPrice(modelId, usage.inputTokens);
  const percent = usage.regionalRate ? CLAUDE_USD_PRICING.regionalRatePercent : 100;
  const line = (unitType: string, quantity: number, usdMicros: number) => ({
    unitType, quantity, rateNumeratorNativeMicros: usdMicros * percent, rateDenominatorUnits: CLAUDE_USD_PRICING.rateDenominatorTokens * 100,
  });
  const { webSearches = 0 } = usage;
  return calculateProviderCost({
    providerId: "claude",
    modelId,
    currency: "USD",
    pricingVersion: pricing,
    fxVersion: fx.version,
    fxNumeratorJpyMicros: fx.jpyPerUsd,
    fxDenominatorNativeMicros: 1,
    usageLines: [
      line(units.input, usage.inputTokens, price.inputUsdMicros),
      line(units.output, usage.outputTokens, price.outputUsdMicros),
      ...(webSearches === 0 ? [] : [{ unitType: units.webSearch, quantity: webSearches, rateNumeratorNativeMicros: CLAUDE_USD_PRICING.webSearchUsdMicros, rateDenominatorUnits: 1 }]),
    ],
  });
}

export function claudeMaxUsage(maxOutputTokens: number, search: ProviderSearch | null): ProviderTokenUsage {
  const outputTokensPerRequest = claudeMaxTokens(maxOutputTokens);
  if (search === null) return { inputTokens: CLAUDE_TEXT_POLICY.maxInputTokens, outputTokens: outputTokensPerRequest, regionalRate: true };
  const { maxSearches } = search;
  const { maxContinuations, maxResultTokensPerSearch, maxToolTokens } = CLAUDE_SEARCH_POLICY;
  const outputTokens = (1 + maxContinuations) * outputTokensPerRequest;
  const rereads = (maxSearches * (maxSearches + 1)) / 2;
  const inputTokens = (maxSearches + 1) * (CLAUDE_TEXT_POLICY.maxInputTokens + maxToolTokens) + rereads * maxResultTokensPerSearch + maxSearches * outputTokens;
  return { inputTokens, outputTokens, regionalRate: true, webSearches: maxSearches };
}

export function claudeMaxCost(modelId: ClaudeModelId, fx: ProviderFxRate, maxOutputTokens: number, search: ProviderSearch | null = null): ProviderCostQuote {
  return claudeCost(modelId, fx, `${CLAUDE_USD_PRICING.version}-max-estimate`, { input: "input_token_max", output: "output_token_max", webSearch: "web_search_max" }, claudeMaxUsage(maxOutputTokens, search));
}

export function claudeMeteredCost(modelId: ClaudeModelId, fx: ProviderFxRate, usage: ProviderTokenUsage): ProviderCostQuote {
  return claudeCost(modelId, fx, CLAUDE_USD_PRICING.version, { input: "input_token", output: "output_token", webSearch: "web_search" }, usage);
}
