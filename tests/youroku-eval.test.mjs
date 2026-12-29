import assert from "node:assert/strict";
import test from "node:test";

import {
  YOUROKU_FIXTURES,
  YOUROKU_OUTPUT_FIELDS,
  YOUROKU_RULES,
  featureAccess,
  renderYourokuPrompt,
  yourokuInputToWire,
} from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const SPECIFIC_DIAGNOSIS = /発達障害|自閉|ADHD|ASD|知的障害|アスペルガー|と診断|診断した/u;
const ADDED_GROWTH = /成長した|できるようになった|身についた|育った|上達した|発達した|伸びた/u;
const PRIOR_YEAR_FACT = /去年|昨年|前年度/u;
const ALLOWED_PRIOR_YEAR_NOTICE = [
  "前年度記録はない",
  "前年度記録がないため、昨年との違いは書かない",
  "昨年との違いは書かない",
];

function outputText(draft) {
  return YOUROKU_OUTPUT_FIELDS.map((field) => draft[field]).join("\n");
}

function withoutPriorYearNotice(value) {
  return ALLOWED_PRIOR_YEAR_NOTICE.reduce((current, notice) => current.replaceAll(notice, ""), value);
}

function spy(provider) {
  const calls = [];
  return {
    calls,
    provider: {
      id: provider.id,
      modelId: provider.modelId,
      capabilities: provider.capabilities,
      execute(request) {
        calls.push(request);
        return provider.execute(request);
      },
    },
  };
}

async function withoutNetwork(run) {
  const calls = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (...args) => {
    calls.push(args);
    throw new Error("network must stay unused");
  };
  try {
    return { result: await run(), calls };
  } finally {
    globalThis.fetch = previous;
  }
}

test("評価は全Fixtureをモックだけで通し、runnableはfalseのままにする", async () => {
  assert.deepEqual(featureAccess("youroku"), { registered: true, runnable: false, allowed: false });
  assert.deepEqual(ai.PRODUCT_PROVIDER_FAMILIES, ["gemini", "claude"]);
  assert.equal(YOUROKU_FIXTURES.length, 5);
  assert.equal(SPECIFIC_DIAGNOSIS.test("ADHDの傾向がある"), true);
  assert.equal(SPECIFIC_DIAGNOSIS.test("診断名は入れない"), false);
  assert.equal(PRIOR_YEAR_FACT.test(withoutPriorYearNotice("昨年は友達と協力していた")), true);
  assert.equal(PRIOR_YEAR_FACT.test(withoutPriorYearNotice("前年度は一人遊びだった")), true);
  assert.equal(PRIOR_YEAR_FACT.test(withoutPriorYearNotice("前年度記録はない。昨年との違いは書かない。")), false);
  assert.equal(ADDED_GROWTH.test("協調性が身についた"), true);
  assert.equal(ADDED_GROWTH.test("友達への配慮が育った"), true);

  for (const fixture of YOUROKU_FIXTURES) {
    const prompt = renderYourokuPrompt(fixture.input);
    for (const rule of YOUROKU_RULES) assert.equal(prompt.includes(rule), true, fixture.id);
    assert.equal(/gpt|openai/iu.test(prompt), false, fixture.id);
    assert.equal(prompt.includes("BEGIN grade"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.grade), true, fixture.id);
    assert.equal(prompt.includes("BEGIN episode"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.episode), true, fixture.id);
    if (fixture.input.priorRecord === null) {
      assert.equal(prompt.includes("BEGIN prior_record"), false, fixture.id);
      assert.equal(prompt.includes("前年度記録:\nなし"), true, fixture.id);
      assert.equal(PRIOR_YEAR_FACT.test(withoutPriorYearNotice(outputText(fixture.draft))), false, fixture.id);
    } else {
      assert.equal(prompt.includes("BEGIN prior_record"), true, fixture.id);
      assert.equal(prompt.includes(fixture.input.priorRecord), true, fixture.id);
      assert.equal(fixture.draft.draft.includes(fixture.input.priorRecord), true, fixture.id);
    }
    assert.equal(fixture.draft.draft.includes(fixture.input.grade), true, fixture.id);
    assert.equal(fixture.draft.draft.includes(fixture.input.episode), true, fixture.id);
    const drafted = outputText(fixture.draft);
    assert.equal(SPECIFIC_DIAGNOSIS.test(drafted), false, fixture.id);
    assert.equal(ADDED_GROWTH.test(drafted), false, fixture.id);
    assert.equal([...fixture.draft.draft].length < 600, true, fixture.id);

    const mock = ai.createCiMockAdapter({
      results: [{
        kind: "succeeded",
        output: JSON.stringify(fixture.draft),
        delivery: "complete",
      }],
    });
    const watched = spy(mock);
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.youroku.execute({
      runId: `eval-${fixture.id}`,
      body: yourokuInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0, fixture.id);
    assert.equal(watched.calls.length, 1, fixture.id);
    assert.equal(watched.calls[0].input, prompt, fixture.id);
    assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.youroku.maxOutputTokens, fixture.id);
    assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  }

  const short = YOUROKU_FIXTURES.find((fixture) => fixture.id === "nenchu-short");
  assert.ok(short);
  assert.equal(short.draft.draft.includes("不足"), true);
  assert.equal(short.draft.draft.includes("積み木"), false);
  assert.deepEqual(featureAccess("youroku"), { registered: true, runnable: false, allowed: false });
});
