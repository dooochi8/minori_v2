import assert from "node:assert/strict";
import test from "node:test";

import { CLAUDE_TEXT_POLICY, CLAUDE_USD_PRICING, claudeMaxCost, claudeMaxUsage, claudeMeteredCost, isClaudeModelId } from "../apps/api/dist/domain/ai/claude-models.js";
import { CLAUDE_SEARCH_POLICY } from "../apps/api/dist/domain/ai/claude-web-search.js";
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

test("T-COST-01 検索の料金は1回0.01ドルで、トークンとは別の行に残し、推論の場所の割増をかけない", () => {
  for (const regionalRate of [false, true]) {
    const without = claudeMeteredCost("claude-haiku-5-5", FX, { ...usage, regionalRate });
    const searched = claudeMeteredCost("claude-haiku-5-5", FX, { ...usage, regionalRate, webSearches: 3 });
    assert.equal(searched.jpyCostMicros - without.jpyCostMicros, 3 * 1_500_000);
    assert.deepEqual(searched.usageLines.at(-1), { unitType: "web_search", quantity: 3, rateNumeratorNativeMicros: 10_000, rateDenominatorUnits: 1 });
    assert.deepEqual(claudeMeteredCost("claude-haiku-5-5", FX, { ...usage, regionalRate, webSearches: 0 }), without);
  }
});

test("T-COST-01 Haiku は、入力が10万トークンを超えたときだけ高い単価で計算する", () => {
  const cost = (modelId, inputTokens) => claudeMeteredCost(modelId, FX, { inputTokens, outputTokens: 1_000, regionalRate: false }).jpyCostMicros;
  assert.equal(cost("claude-haiku-5-5", 100_000), 1_575_000);
  assert.equal(cost("claude-haiku-5-5", 100_001), 7_875_150);
  assert.equal(cost("claude-sonnet-5-6", 100_001), 31_500_300);
});

function longestTurn({ maxOutputTokens, maxSearches }) {
  const requests = 1 + CLAUDE_SEARCH_POLICY.maxContinuations;
  const perRequest = maxOutputTokens + CLAUDE_TEXT_POLICY.thinkingTokenAllowance;
  const turn = { context: CLAUDE_TEXT_POLICY.maxInputTokens + CLAUDE_SEARCH_POLICY.maxToolTokens, inputTokens: 0, outputTokens: 0 };
  for (let reading = 0; reading <= maxSearches; reading += 1) {
    turn.inputTokens += turn.context;
    const written = reading < maxSearches ? Math.min(requests, reading + 1) * perRequest - turn.outputTokens : requests * perRequest - turn.outputTokens;
    turn.outputTokens += Math.max(0, written);
    turn.context += Math.max(0, written) + CLAUDE_SEARCH_POLICY.maxResultTokensPerSearch;
  }
  return { inputTokens: turn.inputTokens, outputTokens: turn.outputTokens, webSearches: maxSearches, regionalRate: true };
}

test("T-COST-01 検索する依頼の上限の見積もりは、毎回の読み直し、続きの送信の出力、検索の料金を足した額を下回らない", () => {
  const maxOutputTokens = 1_024;
  assert.deepEqual(claudeMaxUsage(maxOutputTokens, null), { inputTokens: CLAUDE_TEXT_POLICY.maxInputTokens, outputTokens: maxOutputTokens + CLAUDE_TEXT_POLICY.thinkingTokenAllowance, regionalRate: true });
  for (const maxSearches of [1, 2, 3, 5]) {
    const longest = longestTurn({ maxOutputTokens, maxSearches });
    const max = claudeMaxUsage(maxOutputTokens, { maxSearches });
    assert.ok(max.inputTokens >= longest.inputTokens && max.outputTokens >= longest.outputTokens, String(maxSearches));
    for (const modelId of Object.keys(CLAUDE_USD_PRICING.models)) {
      const quote = claudeMaxCost(modelId, FX, maxOutputTokens, { maxSearches });
      assert.deepEqual([quote.usageLines.at(-1).unitType, quote.usageLines.at(-1).quantity], ["web_search_max", maxSearches]);
      assert.ok(quote.jpyCostMicros >= claudeMeteredCost(modelId, FX, longest).jpyCostMicros, modelId);
    }
  }
});

const widest = (length) => "\u{1F98A}".repeat(length);
const LARGEST_INPUTS = [
  ["mail", contracts.parseMailInput, contracts.renderMailPrompt, (length) => contracts.MAIL_LANGUAGES.flatMap((language) => contracts.MAIL_TONES.map((tone) => ({ original_email: widest(length), reply_points: widest(length), tone, language }))), contracts.MAIL_TEXT_MAX_LENGTH],
  ["seisaku", contracts.parseSeisakuInput, contracts.renderSeisakuPrompt, (length) => [{ source_materials: widest(length), target_age: widest(length), season: widest(length) }], contracts.SEISAKU_TEXT_MAX_LENGTH],
  ["youroku", contracts.parseYourokuInput, contracts.renderYourokuPrompt, (length) => contracts.YOUROKU_GRADES.map((grade) => ({ grade, episode: widest(length), prior_record: widest(length) })), contracts.YOUROKU_TEXT_MAX_LENGTH],
  ["geki", contracts.parseGekiInput, contracts.renderGekiPrompt, (length) => contracts.GEKI_GRADES.flatMap((grade) => contracts.GEKI_SCRIPT_LENGTHS.map((script_length) => ({ grade, theme: widest(length), children_count: 20, script_length, cast_request: widest(length), notes: widest(length) }))), contracts.GEKI_TEXT_MAX_LENGTH],
  ["kotoba", contracts.parseKotobaInput, contracts.renderKotobaPrompt, (length) => [{ situation: widest(length), age: widest(length) }], contracts.KOTOBA_TEXT_MAX_LENGTH],
  ["otayori", contracts.parseOtayoriInput, contracts.renderOtayoriPrompt, (length) => { const detail = widest(contracts.OTAYORI_DETAIL_MAX_LENGTH); return contracts.OTAYORI_AUDIENCES.map((audience) => ({ letter_type: contracts.OTAYORI_NOTICE, message: widest(length), audience, season: detail, date_time: detail, place: detail, belongings: detail })); }, contracts.OTAYORI_TEXT_MAX_LENGTH],
  ["denwa", contracts.parseDenwaInput, contracts.renderDenwaPrompt, (length) => { const detail = widest(contracts.DENWA_DETAIL_MAX_LENGTH); return contracts.DENWA_PARENT_STATES.map((parent_state) => ({ purpose: detail, facts: widest(length), parent_state, avoid: detail })); }, contracts.DENWA_TEXT_MAX_LENGTH],
  ["hiyari", contracts.parseHiyariInput, contracts.renderHiyariPrompt, (length) => { const detail = widest(contracts.HIYARI_DETAIL_MAX_LENGTH); return contracts.HIYARI_INJURIES.map((injury) => ({ occurred_at: detail, place: detail, situation: widest(length), injury, children: detail, response: detail })); }, contracts.HIYARI_TEXT_MAX_LENGTH],
  ["asobi", contracts.parseAsobiInput, contracts.renderAsobiPrompt, (length) => { const detail = widest(length); return [{ age: detail, place: detail, group_size: detail, tools: detail, aim: detail }]; }, contracts.ASOBI_DETAIL_MAX_LENGTH],
  ["hattatsu", contracts.parseHattatsuInput, contracts.renderHattatsuPrompt, (length) => { const detail = widest(contracts.HATTATSU_DETAIL_MAX_LENGTH); return [{ age: detail, scene: widest(length), usual: detail, tried: detail }]; }, contracts.HATTATSU_TEXT_MAX_LENGTH],
  ["ehon", contracts.parseEhonInput, contracts.renderEhonPrompt, (length) => { const detail = widest(contracts.EHON_DETAIL_MAX_LENGTH); return [{ looking_for: widest(length), age: detail, scene: detail }]; }, contracts.EHON_LOOKING_FOR_MAX_LENGTH],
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

test("T-COST-01 検索しない依頼で送れる最大の入力は、Haiku の単価が上がる10万トークンに届かない", () => {
  assert.ok(CLAUDE_TEXT_POLICY.maxPromptBytes < CLAUDE_TEXT_POLICY.maxInputTokens);
  assert.ok(CLAUDE_TEXT_POLICY.maxInputTokens <= 100_000);
});
