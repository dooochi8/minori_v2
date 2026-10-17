export const IMAGE_GENERATION_POLICY = {
  providerId: "gemini",
  modelId: "gemini-3.1-flash-image",
  maxInputTokens: 131_072,
  maxOutputTokens: 4_096,
  maxPromptBytes: 65_536,
  imageOutputTokens: 1_120,
  successImageCredits: 1,
} as const;

export const IMAGE_GENERATION_USD_PRICING = {
  version: "google-standard-2026-10-17",
  rateDenominatorTokens: 1_000_000,
  inputUsdMicros: 500_000,
  textAndThinkingUsdMicros: 3_000_000,
  imageUsdMicros: 60_000_000,
} as const;

export function imageGenerationReservationUsdMicros(): number {
  const policy = IMAGE_GENERATION_POLICY;
  const pricing = IMAGE_GENERATION_USD_PRICING;
  return (
    Math.ceil(
      (policy.maxInputTokens * pricing.inputUsdMicros) /
        pricing.rateDenominatorTokens,
    ) +
    Math.ceil(
      (policy.maxOutputTokens * pricing.imageUsdMicros) /
        pricing.rateDenominatorTokens,
    )
  );
}
