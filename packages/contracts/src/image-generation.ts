export const IMAGE_GENERATION_POLICY = {
  providerId: "gemini",
  modelId: "gemini-3.1-flash-image",
  maxInputTokens: 131_072,
  maxOutputTokens: 4_096,
  maxPromptBytes: 65_536,
  imageOutputTokens: 1_120,
  successImageCredits: 1,
  userCreditUnit: "image_credit",
} as const;

export const IMAGE_GENERATION_USD_PRICING = {
  version: "google-standard-2026-10-17",
  rateDenominatorTokens: 1_000_000,
  inputUsdMicros: 500_000,
  textAndThinkingUsdMicros: 3_000_000,
  imageUsdMicros: 60_000_000,
} as const;

export const IMAGE_GENERATION_PROVISIONAL_FX = {
  version: "provisional-150-jpy-per-usd",
  jpyPerUsd: 150,
} as const;

export interface ImageGenerationUsageLine {
  readonly unitType: string;
  readonly quantity: number;
  readonly rateNumeratorNativeMicros: number;
  readonly rateDenominatorUnits: number;
}

export function imageGenerationMaxUsageLines(): readonly ImageGenerationUsageLine[] {
  const policy = IMAGE_GENERATION_POLICY;
  const pricing = IMAGE_GENERATION_USD_PRICING;
  return [
    { unitType: "input_token_max", quantity: policy.maxInputTokens, rateNumeratorNativeMicros: pricing.inputUsdMicros, rateDenominatorUnits: pricing.rateDenominatorTokens },
    { unitType: "image_output_token_max", quantity: policy.maxOutputTokens, rateNumeratorNativeMicros: pricing.imageUsdMicros, rateDenominatorUnits: pricing.rateDenominatorTokens },
  ];
}

export function imageGenerationReservationUsdMicros(): number {
  return imageGenerationMaxUsageLines().reduce(
    (total, line) => total + Math.ceil((line.quantity * line.rateNumeratorNativeMicros) / line.rateDenominatorUnits),
    0,
  );
}
