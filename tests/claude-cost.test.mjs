import assert from "node:assert/strict";
import test from "node:test";

import { CLAUDE_TEXT_POLICY, CLAUDE_USD_PRICING, claudeMaxCost, claudeMeteredCost, isClaudeModelId } from "../apps/api/dist/domain/ai/claude-models.js";
import { WORKER_FEATURES } from "../apps/api/dist/domain/ai/worker-providers.js";
import * as contracts from "../packages/contracts/dist/index.js";

const FX = { version: "test-150", jpyPerUsd: 150 };
const usage = { inputTokens: 1200, outputTokens: 700, regionalRate: false };
const TEXT_LIMITS = Object.entries(WORKER_FEATURES).filter(([, feature]) => feature.capability === "text");

test("T-COST-01 実際の使用量から計算した原価は、公式の単価の手計算と一致する", () => {
  for (const [modelId, jpyCostMicros] of [["claude-opus-5-6", 2_820_000], ["claude-sonnet-5-6", 1_410_000], ["claude-haiku-5-5", 70_500]]) {
    const quote = claudeMeteredCost(modelId, FX, usage);
    assert.equal(quote.jpyCostMicros, jpyCostMicros, modelId);
    assert.deepEqual([quote.providerId, quote.modelId, quote.currency, quote.pricingVersion, quote.fxVersion], ["claude", modelId, "USD", CLAUDE_USD_PRICING.version, "test-150"]);
    assert.deepEqual(quote.usageLines.map(({ unitType, quantity }) => [unitType, quantity]), [["input_token", 1200], ["output_token", 700]]);
  }
  assert.equal(claudeMeteredCost("claude-sonnet-5-6", FX, { ...usage, regionalRate: true }).jpyCostMicros, 1_551_000);
  assert.equal(claudeMeteredCost("claude-sonnet-5-6", FX, { inputTokens: 0, outputTokens: 0, regionalRate: false }).jpyCostMicros, 0);
});

test("T-COST-01 予約に使う上限の見積もりは、送れる最大の入力と出力の実際の原価を下回らない", () => {
  for (const modelId of Object.keys(CLAUDE_USD_PRICING.models)) {
    for (const [featureId, { maxOutputTokens }] of TEXT_LIMITS) {
      const max = claudeMaxCost(modelId, FX, maxOutputTokens);
      assert.equal(max.pricingVersion, `${CLAUDE_USD_PRICING.version}-max-estimate`);
      for (const regionalRate of [false, true]) {
        const actual = claudeMeteredCost(modelId, FX, { inputTokens: CLAUDE_TEXT_POLICY.maxInputTokens, outputTokens: maxOutputTokens + CLAUDE_TEXT_POLICY.thinkingTokenAllowance, regionalRate });
        assert.ok(max.jpyCostMicros >= actual.jpyCostMicros, `${modelId} ${featureId}`);
      }
    }
  }
});

test("T-COST-01 単価を持たないモデルの名前は、組み込みの名前を含めて使えるモデルとみなさない", () => {
  assert.deepEqual(["claude-opus-5-6", "claude-sonnet-5-6", "claude-haiku-5-5"].map(isClaudeModelId), [true, true, true]);
  assert.deepEqual(["claude-opus-5-5", "toString", "__proto__", ""].map(isClaudeModelId), [false, false, false, false]);
});

const widest = (length) => "\u{1F98A}".repeat(length);
const LARGEST_INPUTS = [
  ["mail", contracts.parseMailInput, contracts.renderMailPrompt, (length) => contracts.MAIL_LANGUAGES.flatMap((language) => contracts.MAIL_TONES.map((tone) => ({ original_email: widest(length), reply_points: widest(length), tone, language }))), contracts.MAIL_TEXT_MAX_LENGTH],
  ["seisaku", contracts.parseSeisakuInput, contracts.renderSeisakuPrompt, (length) => [{ source_materials: widest(length), target_age: widest(length), season: widest(length) }], contracts.SEISAKU_TEXT_MAX_LENGTH],
  ["youroku", contracts.parseYourokuInput, contracts.renderYourokuPrompt, (length) => contracts.YOUROKU_GRADES.map((grade) => ({ grade, episode: widest(length), prior_record: widest(length) })), contracts.YOUROKU_TEXT_MAX_LENGTH],
  ["geki", contracts.parseGekiInput, contracts.renderGekiPrompt, (length) => contracts.GEKI_GRADES.flatMap((grade) => contracts.GEKI_SCRIPT_LENGTHS.map((script_length) => ({ grade, theme: widest(length), children_count: 20, script_length, cast_request: widest(length), notes: widest(length) }))), contracts.GEKI_TEXT_MAX_LENGTH],
  ["kotoba", contracts.parseKotobaInput, contracts.renderKotobaPrompt, (length) => [{ situation: widest(length), age: widest(length) }], contracts.KOTOBA_TEXT_MAX_LENGTH],
];

test("T-COST-01 受付が通す最大の入力は、文章のどの機能も Claude へ送れる大きさに収まる", () => {
  assert.deepEqual(LARGEST_INPUTS.map(([featureId]) => featureId), TEXT_LIMITS.map(([featureId]) => featureId));
  for (const [featureId, parse, render, inputs, maxLength] of LARGEST_INPUTS) {
    assert.ok(inputs(maxLength + 1).every((input) => parse(input).kind !== "accepted"), featureId);
    for (const input of inputs(maxLength)) {
      const parsed = parse(input);
      assert.equal(parsed.kind, "accepted", featureId);
      assert.ok(Buffer.byteLength(render(parsed.value)) <= CLAUDE_TEXT_POLICY.maxPromptBytes, featureId);
    }
  }
});

test("T-COST-01 送れる最大の入力は、Haiku の単価が上がる10万トークンに届かない", () => {
  assert.ok(CLAUDE_TEXT_POLICY.maxPromptBytes < CLAUDE_TEXT_POLICY.maxInputTokens);
  assert.ok(CLAUDE_TEXT_POLICY.maxInputTokens <= 100_000);
});
