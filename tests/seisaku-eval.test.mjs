import assert from "node:assert/strict";
import test from "node:test";

import {
  SEISAKU_FIXTURES,
  SEISAKU_OUTPUT_FIELDS,
  SEISAKU_RULES,
  featureAccess,
  renderSeisakuPrompt,
  seisakuInputToWire,
} from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const AGE = /年少以前|年少|年中|年長|\d+〜\d+歳|\d+歳/gu;
const SEASON = /春|夏|秋|冬/gu;
const RISK = /はさみ|ハサミ|カッター|針|ビーズ|ボタン|磁石|誤飲|刃物/gu;

function tokens(pattern, value) {
  return new Set(value.match(pattern) ?? []);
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
  assert.deepEqual(featureAccess("seisaku"), { registered: true, runnable: false, allowed: false });
  assert.equal(SEISAKU_FIXTURES.length > 0, true);

  for (const fixture of SEISAKU_FIXTURES) {
    const prompt = renderSeisakuPrompt(fixture.input);
    for (const rule of SEISAKU_RULES) assert.equal(prompt.includes(rule), true, fixture.id);
    assert.equal(prompt.includes("BEGIN target_age"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.targetAge), true, fixture.id);
    assert.equal(prompt.includes("BEGIN season"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.season), true, fixture.id);
    assert.equal(prompt.includes("BEGIN source_materials"), true, fixture.id);
    assert.equal(prompt.includes(fixture.input.sourceMaterials), true, fixture.id);

    const source = `${fixture.input.sourceMaterials}\n${fixture.input.targetAge}\n${fixture.input.season}`;
    const drafted = SEISAKU_OUTPUT_FIELDS.map((field) => fixture.draft[field]).join("\n");
    for (const token of tokens(AGE, drafted)) {
      assert.equal(tokens(AGE, source).has(token), true, `${fixture.id}:${token}`);
    }
    for (const token of tokens(SEASON, drafted)) {
      assert.equal(tokens(SEASON, source).has(token), true, `${fixture.id}:${token}`);
    }
    for (const item of fixture.draft.materials.split("、")) {
      assert.equal(fixture.input.sourceMaterials.includes(item), true, `${fixture.id}:${item}`);
    }
    const outsideSafety = SEISAKU_OUTPUT_FIELDS
      .filter((field) => field !== "safety_notes")
      .map((field) => fixture.draft[field])
      .join("\n");
    for (const token of tokens(RISK, outsideSafety)) {
      assert.equal(fixture.draft.safety_notes.includes(token), true, `${fixture.id}:${token}`);
    }
    for (const token of tokens(RISK, fixture.input.sourceMaterials)) {
      assert.equal(fixture.draft.safety_notes.includes(token), true, `${fixture.id}:${token}`);
    }

    const mock = ai.createCiMockAdapter({
      results: [{
        kind: "succeeded",
        output: JSON.stringify(fixture.draft),
        delivery: "complete",
      }],
    });
    const watched = spy(mock);
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.seisaku.execute({
      runId: `eval-${fixture.id}`,
      body: seisakuInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0, fixture.id);
    assert.equal(watched.calls.length, 1, fixture.id);
    assert.equal(watched.calls[0].input, prompt, fixture.id);
    assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.seisaku.maxOutputTokens, fixture.id);
    assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  }

  assert.deepEqual(featureAccess("seisaku"), { registered: true, runnable: false, allowed: false });
});
