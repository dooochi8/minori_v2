import { calculateProviderCost, type ProviderCostQuote } from "../usage/index.js";
import type { ProviderTokenUsage } from "./provider.js";

interface ClaudeModelPrice {
  readonly inputUsdMicros: number;
  readonly outputUsdMicros: number;
}

export const CLAUDE_USD_PRICING = {
  version: "anthropic-standard-2026-12-28",
  rateDenominatorTokens: 1_000_000,
  regionalRatePercent: 110,
  models: {
    "claude-opus-5-6": { inputUsdMicros: 4_000_000, outputUsdMicros: 20_000_000 },
    "claude-sonnet-5-6": { inputUsdMicros: 2_000_000, outputUsdMicros: 10_000_000 },
    "claude-haiku-5-5": { inputUsdMicros: 100_000, outputUsdMicros: 500_000 },
  },
} as const satisfies {
  readonly version: string;
  readonly rateDenominatorTokens: number;
  readonly regionalRatePercent: number;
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

function claudeCost(modelId: ClaudeModelId, fx: ProviderFxRate, pricing: string, units: { readonly input: string; readonly output: string }, usage: ProviderTokenUsage): ProviderCostQuote {
  const price = CLAUDE_USD_PRICING.models[modelId];
  const percent = usage.regionalRate ? CLAUDE_USD_PRICING.regionalRatePercent : 100;
  const line = (unitType: string, quantity: number, usdMicros: number) => ({
    unitType, quantity, rateNumeratorNativeMicros: usdMicros * percent, rateDenominatorUnits: CLAUDE_USD_PRICING.rateDenominatorTokens * 100,
  });
  return calculateProviderCost({
    providerId: "claude",
    modelId,
    currency: "USD",
    pricingVersion: pricing,
    fxVersion: fx.version,
    fxNumeratorJpyMicros: fx.jpyPerUsd,
    fxDenominatorNativeMicros: 1,
    usageLines: [line(units.input, usage.inputTokens, price.inputUsdMicros), line(units.output, usage.outputTokens, price.outputUsdMicros)],
  });
}

export function claudeMaxCost(modelId: ClaudeModelId, fx: ProviderFxRate, maxOutputTokens: number): ProviderCostQuote {
  return claudeCost(modelId, fx, `${CLAUDE_USD_PRICING.version}-max-estimate`, { input: "input_token_max", output: "output_token_max" }, {
    inputTokens: CLAUDE_TEXT_POLICY.maxInputTokens, outputTokens: claudeMaxTokens(maxOutputTokens), regionalRate: true,
  });
}

export function claudeMeteredCost(modelId: ClaudeModelId, fx: ProviderFxRate, usage: ProviderTokenUsage): ProviderCostQuote {
  return claudeCost(modelId, fx, CLAUDE_USD_PRICING.version, { input: "input_token", output: "output_token" }, usage);
}
