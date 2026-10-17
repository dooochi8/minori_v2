import assert from "node:assert/strict";
import test from "node:test";
import {
  CORE6_MANIFEST,
  IMAGE_GENERATION_POLICY,
  IMAGE_GENERATION_USD_PRICING,
  imageGenerationReservationUsdMicros,
} from "../packages/contracts/dist/index.js";

test("画像1枚とtext/thinkingの余裕を含む上限を、全出力が画像単価でも予約できる", () => {
  const { maxOutputTokens, imageOutputTokens } = IMAGE_GENERATION_POLICY;
  assert.ok(maxOutputTokens > imageOutputTokens);
  assert.ok(maxOutputTokens <= 32_768);
  const rate = IMAGE_GENERATION_USD_PRICING;
  const oneImageWithRemainingText = Math.ceil(
    (imageOutputTokens * rate.imageUsdMicros +
      (maxOutputTokens - imageOutputTokens) * rate.textAndThinkingUsdMicros) /
      rate.rateDenominatorTokens,
  );
  assert.ok(imageGenerationReservationUsdMicros() >= oneImageWithRemainingText);
  assert.equal(imageGenerationReservationUsdMicros(), 311_296);
  assert.equal(IMAGE_GENERATION_POLICY.successImageCredits, 1);
});

test("画像の予算方針だけでは本番の受付を公開しない", () => {
  assert.ok(CORE6_MANIFEST.every((feature) => feature.runnable === false));
  assert.ok(CORE6_MANIFEST.every((feature) => feature.providerPolicy.status === "pending"));
});
