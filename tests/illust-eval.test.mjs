import assert from "node:assert/strict";
import test from "node:test";

import {
  ILLUST_FIXTURES,
  ILLUST_PNG_MAX_BYTES,
  ILLUST_RULES,
  featureAccess,
  illustInputToWire,
  renderIllustPrompt,
} from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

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

function block(prompt, label) {
  const begin = `BEGIN ${label}\n`;
  const start = prompt.indexOf(begin);
  const end = prompt.indexOf(`\nEND ${label}`, start);
  return prompt.slice(start + begin.length, end);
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
  assert.deepEqual(featureAccess("illust"), { registered: true, runnable: false, allowed: false });
  assert.equal(ILLUST_FIXTURES.length, 3);
  assert.equal(new Set(ILLUST_FIXTURES.map((fixture) => fixture.image.pngBase64)).size, ILLUST_FIXTURES.length);

  for (const fixture of ILLUST_FIXTURES) {
    const prompt = renderIllustPrompt(fixture.input);
    for (const rule of ILLUST_RULES) assert.equal(prompt.includes(rule), true, fixture.id);
    assert.equal(prompt.includes("JSON"), false, fixture.id);
    assert.equal(prompt.includes("白地の線画"), false, fixture.id);
    assert.equal(block(prompt, "content"), fixture.input.content, fixture.id);
    assert.equal(block(prompt, "style"), fixture.input.style, fixture.id);
    assert.equal(fixture.image.byteLength > 0 && fixture.image.byteLength <= ILLUST_PNG_MAX_BYTES, true, fixture.id);
    assert.equal(fixture.image.width > 0 && fixture.image.height > 0, true, fixture.id);

    const mock = ai.createCiMockAdapter({
      capabilities: ["image"],
      results: [{
        kind: "succeeded",
        output: fixture.image.pngBase64,
        delivery: "complete",
      }],
    });
    const watched = spy(mock);
    const { result, calls } = await withoutNetwork(() => ai.executeIllust({
      runId: `eval-${fixture.id}`,
      body: illustInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0, fixture.id);
    assert.equal(watched.calls.length, 1, fixture.id);
    assert.deepEqual(Object.keys(watched.calls[0]).sort(), ["attemptNumber", "input", "maxOutputTokens", "outputSchema", "runId"]);
    assert.equal(watched.calls[0].outputSchema, null);
    assert.equal(watched.calls[0].input, prompt, fixture.id);
    assert.equal(watched.calls[0].maxOutputTokens, ai.ILLUST_MAX_OUTPUT_TOKENS, fixture.id);
    assert.equal(watched.calls[0].input.includes("imageSize"), false, fixture.id);
    assert.equal(watched.calls[0].input.includes("aspectRatio"), false, fixture.id);
    assert.equal(watched.calls[0].input.includes("GPT"), false, fixture.id);
    assert.deepEqual(result, { kind: "completed", image: fixture.image });
  }

  assert.deepEqual(featureAccess("illust"), { registered: true, runnable: false, allowed: false });
});
