import assert from "node:assert/strict";
import test from "node:test";

import { YOUROKU_FIXTURES, featureAccess, yourokuInputToWire } from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const fixture = YOUROKU_FIXTURES.find((item) => item.id === "nenchu-short");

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

test("指導要録のRunはモックのJSONを文案と校正にし、通信も公開もしない", async () => {
  assert.ok(fixture);
  assert.deepEqual(featureAccess("youroku"), { registered: true, runnable: false, allowed: false });
  assert.deepEqual(ai.PRODUCT_PROVIDER_FAMILIES, ["gemini", "claude"]);
  const mock = ai.createCiMockAdapter({
    results: [{
      kind: "succeeded",
      output: JSON.stringify(fixture.draft),
      delivery: "complete",
    }],
  });
  const watched = spy(mock);
  const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.youroku.execute({
    runId: "run-youroku-1",
    body: yourokuInputToWire(fixture.input),
    provider: watched.provider,
  }));
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  assert.equal(watched.calls.length, 1);
  assert.equal(watched.calls[0].runId, "run-youroku-1");
  assert.equal(watched.calls[0].attemptNumber, 1);
  assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.youroku.maxOutputTokens);
  assert.equal(watched.calls[0].input.includes("入力にない成長や診断を加えない。"), true);
  assert.equal(watched.calls[0].input.includes("存在しない事実で文字数を埋めない。"), true);
  assert.equal(watched.calls[0].input.includes("文字数要件は使わない。"), true);
  assert.equal(watched.calls[0].input.includes("人の確認前に完成や提出済みにはしません。"), true);
  assert.equal(watched.calls[0].input.includes("文案と校正結果を1回で返す。"), true);
  assert.equal(/gpt|openai/iu.test(watched.calls[0].input), false);
  assert.equal(watched.calls[0].input.includes("BEGIN episode"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.episode), true);
  assert.equal(watched.calls[0].input.includes("前年度記録:\nなし"), true);
});

test("空の出力、拒否、壊れたJSON、不正な入力を完成と区別する", async () => {
  const blank = { draft: " ", cautions: " ", revision_candidates: " " };
  const cases = [
    {
      body: yourokuInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: JSON.stringify(blank), delivery: "complete" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: yourokuInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: JSON.stringify({ draft: "文" }), delivery: "complete" }],
      expected: { kind: "failed", code: "schema_invalid" },
      called: 1,
    },
    {
      body: yourokuInputToWire(fixture.input),
      results: [{ kind: "refused", refusalCode: "policy_refusal" }],
      expected: { kind: "refused", code: "policy_refusal" },
      called: 1,
    },
    {
      body: yourokuInputToWire(fixture.input),
      results: [{ kind: "repairable_failure", reason: "empty_output" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: { grade: "年少以上", episode: "元気だった。" },
      results: [{ kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "complete" }],
      expected: { kind: "failed", code: "invalid_request" },
      called: 0,
    },
  ];
  for (const item of cases) {
    const watched = spy(ai.createCiMockAdapter({ results: item.results }));
    const result = await ai.TEXT_FEATURES.youroku.execute({
      runId: "run-youroku-case",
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
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.youroku.execute({
      runId: "run-youroku-closed",
      body: yourokuInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0);
    assert.equal(watched.calls.length, 0);
    assert.deepEqual(result, { kind: "failed", code: "unsupported_model" });
    assert.equal(family === "gpt", false);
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
  const leaked = await ai.TEXT_FEATURES.youroku.execute({
    runId: "run-youroku-secret",
    body: yourokuInputToWire(fixture.input),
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
  const exploded = await ai.TEXT_FEATURES.youroku.execute({
    runId: "run-youroku-throw",
    body: yourokuInputToWire(fixture.input),
    provider: exploding.provider,
  });
  assert.deepEqual(exploded, {
    kind: "acceptance_unknown",
    code: "provider_execution_state_unknown",
  });
  assert.equal(JSON.stringify(exploded).includes(secret), false);

  const pending = await ai.TEXT_FEATURES.youroku.execute({
    runId: "run-youroku-pending",
    body: yourokuInputToWire(fixture.input),
    provider: ai.createCiMockAdapter({
      results: [{ kind: "acceptance_unknown", errorCode: "provider_timeout" }],
    }),
  });
  assert.deepEqual(pending, { kind: "acceptance_unknown", code: "provider_timeout" });
});
