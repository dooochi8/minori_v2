import assert from "node:assert/strict";
import test from "node:test";

import {
  GEKI_FIXTURES,
  GEKI_RULES,
  featureAccess,
  gekiCastingIssues,
  gekiInputToWire,
  renderGekiPrompt,
} from "../packages/contracts/dist/index.js";
import { FEATURES } from "../scripts/core6-eval/harness.mjs";

const ai = await import("../apps/api/dist/domain/ai/index.js");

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

test("評価は劇脚本の全Fixtureをモックだけで通し、runnableはfalseのままにする", async () => {
  assert.deepEqual(FEATURES.geki, { test_id: "T-FEAT-07", media: "text", active: true });
  assert.deepEqual(featureAccess("geki"), { registered: true, runnable: false, allowed: false });
  assert.deepEqual(GEKI_FIXTURES.map((fixture) => fixture.id), ["nensho-kabu", "nenchu-mori", "nencho-copyright-theme", "nencho-yuki-long"]);
  for (const fixture of GEKI_FIXTURES) {
    const prompt = renderGekiPrompt(fixture.input);
    for (const rule of GEKI_RULES) assert.equal(prompt.includes(rule), true, fixture.id);
    assert.equal(/gpt|openai/iu.test(prompt), false, fixture.id);
    assert.deepEqual(gekiCastingIssues(fixture.draft, fixture.input), [], fixture.id);
    const requests = [];
    const mock = ai.createCiMockAdapter({ results: [{ kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "complete" }] });
    const provider = { ...mock, execute(request) { requests.push(request); return mock.execute(request); } };
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.geki.execute({ runId: `eval-${fixture.id}`, body: gekiInputToWire(fixture.input), provider }));
    assert.equal(calls.length, 0, fixture.id);
    assert.equal(requests.length, 1, fixture.id);
    assert.equal(requests[0].input, prompt, fixture.id);
    assert.equal(requests[0].maxOutputTokens, ai.TEXT_FEATURES.geki.maxOutputTokens, fixture.id);
    assert.deepEqual(result, { kind: "completed", draft: fixture.draft }, fixture.id);
  }
});
