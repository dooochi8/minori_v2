import assert from "node:assert/strict";
import test from "node:test";

import { SEISAKU_FIXTURES, featureAccess, seisakuInputToWire } from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const fixture = SEISAKU_FIXTURES.find((item) => item.id === "fuyu-scissors");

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

test("製作レシピのRunはモックのJSONを9項目にし、通信も公開もしない", async () => {
  assert.ok(fixture);
  assert.deepEqual(featureAccess("seisaku"), { registered: true, runnable: false, allowed: false });
  const mock = ai.createCiMockAdapter({
    results: [{
      kind: "succeeded",
      output: JSON.stringify(fixture.draft),
      delivery: "complete",
    }],
  });
  const watched = spy(mock);
  const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.seisaku.execute({
    runId: "run-seisaku-1",
    body: seisakuInputToWire(fixture.input),
    provider: watched.provider,
  }));
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  assert.equal(watched.calls.length, 1);
  assert.equal(watched.calls[0].runId, "run-seisaku-1");
  assert.equal(watched.calls[0].attemptNumber, 1);
  assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.seisaku.maxOutputTokens);
  assert.equal(watched.calls[0].input.includes("年齢と素材の前提を守る。入力にない材料、年齢、季節を作らない。"), true);
  assert.equal(watched.calls[0].input.includes("小物、刃物、誤飲などのリスクは安全注意に分け、手順だけに書かない。"), true);
  assert.equal(watched.calls[0].input.includes("公開や提出はしません。"), true);
  assert.equal(watched.calls[0].input.includes("BEGIN source_materials"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.sourceMaterials), true);
  assert.equal(watched.calls[0].input.includes("BEGIN target_age"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.targetAge), true);
  assert.equal(watched.calls[0].input.includes("BEGIN season"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.season), true);
});

test("空の出力、拒否、壊れたJSON、不正な入力を完成と区別する", async () => {
  const blank = {
    title: " ",
    materials: " ",
    preparation: " ",
    steps: " ",
    duration: " ",
    aim: " ",
    safety_notes: " ",
    how_to_play: " ",
    arrangement: " ",
  };
  const cases = [
    {
      body: seisakuInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: JSON.stringify(blank), delivery: "complete" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: seisakuInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: JSON.stringify({ title: "題" }), delivery: "complete" }],
      expected: { kind: "failed", code: "schema_invalid" },
      called: 1,
    },
    {
      body: seisakuInputToWire(fixture.input),
      results: [{ kind: "refused", refusalCode: "policy_refusal" }],
      expected: { kind: "refused", code: "policy_refusal" },
      called: 1,
    },
    {
      body: seisakuInputToWire(fixture.input),
      results: [{ kind: "repairable_failure", reason: "empty_output" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: { source_materials: "" },
      results: [{ kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "complete" }],
      expected: { kind: "failed", code: "invalid_request" },
      called: 0,
    },
  ];
  for (const item of cases) {
    const watched = spy(ai.createCiMockAdapter({ results: item.results }));
    const result = await ai.TEXT_FEATURES.seisaku.execute({
      runId: "run-seisaku-case",
      body: item.body,
      provider: watched.provider,
    });
    assert.deepEqual(result, item.expected);
    assert.equal(watched.calls.length, item.called);
  }
});

test("テキストCapabilityが無い差込口は呼ばず、受付不明は失敗に潰さない", async () => {
  for (const family of ai.PRODUCT_PROVIDER_FAMILIES) {
    const watched = spy(ai.createProviderAdapter(family));
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.seisaku.execute({
      runId: "run-seisaku-closed",
      body: seisakuInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0);
    assert.equal(watched.calls.length, 0);
    assert.deepEqual(result, { kind: "failed", code: "unsupported_model" });
  }

  const secret = "synthetic-provider-secret";
  const leaking = spy({
    id: "ci-mock",
    modelId: "ci-mock",
    capabilities: new Set(["text"]),
    async execute() {
      return { kind: "permanent_failure", errorCode: secret };
    },
  });
  const leaked = await ai.TEXT_FEATURES.seisaku.execute({
    runId: "run-seisaku-secret",
    body: seisakuInputToWire(fixture.input),
    provider: leaking.provider,
  });
  assert.deepEqual(leaked, { kind: "failed", code: "provider_permanent_failure" });
  assert.equal(JSON.stringify(leaked).includes(secret), false);

  const exploding = spy({
    id: "ci-mock",
    modelId: "ci-mock",
    capabilities: new Set(["text"]),
    async execute() {
      throw new Error(secret);
    },
  });
  const exploded = await ai.TEXT_FEATURES.seisaku.execute({
    runId: "run-seisaku-throw",
    body: seisakuInputToWire(fixture.input),
    provider: exploding.provider,
  });
  assert.deepEqual(exploded, {
    kind: "acceptance_unknown",
    code: "provider_execution_state_unknown",
  });
  assert.equal(JSON.stringify(exploded).includes(secret), false);

  const pending = await ai.TEXT_FEATURES.seisaku.execute({
    runId: "run-seisaku-pending",
    body: seisakuInputToWire(fixture.input),
    provider: ai.createCiMockAdapter({
      results: [{ kind: "acceptance_unknown", errorCode: "provider_timeout" }],
    }),
  });
  assert.deepEqual(pending, { kind: "acceptance_unknown", code: "provider_timeout" });
});
