import assert from "node:assert/strict";
import test from "node:test";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const request = {
  runId: "run-adapter",
  attemptNumber: 1,
  input: "synthetic input",
  maxOutputTokens: 32,
};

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

test("CIモックは台本の結果だけを返し、通信しない", async () => {
  const provider = ai.createCiMockAdapter({
    capabilities: ["text", "image"],
    results: [
      { kind: "succeeded", output: "synthetic draft", delivery: "complete" },
      { kind: "refused", refusalCode: "policy_refusal" },
    ],
  });
  const { result, calls } = await withoutNetwork(async () => {
    const first = await provider.execute(request);
    const second = await provider.execute({ ...request, attemptNumber: 2 });
    const third = await provider.execute(request);
    return [first, second, third];
  });
  assert.equal(calls.length, 0);
  assert.deepEqual(result[0], {
    kind: "succeeded",
    output: "synthetic draft",
    delivery: "complete",
  });
  assert.deepEqual(result[1], { kind: "refused", refusalCode: "policy_refusal" });
  assert.equal(result[2].kind, "permanent_failure");
  assert.equal(result[2].errorCode, "provider_permanent_failure");
  assert.equal(provider.capabilities.has("image"), true);
  assert.equal(provider.id, "ci-mock");
});

test("GeminiとClaudeは差込口だけで、通信せず恒久失敗で閉じる", async () => {
  const secret = "synthetic-provider-secret";
  const previous = process.env.SYNTHETIC_PROVIDER_SECRET;
  process.env.SYNTHETIC_PROVIDER_SECRET = secret;
  try {
    for (const family of ai.PRODUCT_PROVIDER_FAMILIES) {
      const provider = ai.createProviderAdapter(family, { modelId: "not-a-live-model" });
      const { result, calls } = await withoutNetwork(() => provider.execute(request));
      assert.equal(calls.length, 0);
      assert.equal(provider.capabilities.size, 0);
      assert.equal(result.kind, "permanent_failure");
      assert.equal(result.errorCode, "provider_permanent_failure");
      assert.doesNotMatch(JSON.stringify(result), new RegExp(secret, "u"));
      assert.doesNotMatch(JSON.stringify(result), /not-a-live-model/u);
    }
  } finally {
    if (previous === undefined) delete process.env.SYNTHETIC_PROVIDER_SECRET;
    else process.env.SYNTHETIC_PROVIDER_SECRET = previous;
  }
});

test("CIモックは既存の実行経路に差し替えできる", async () => {
  const provider = ai.createProviderAdapter("mock", {
    results: [{ kind: "succeeded", output: "synthetic draft", delivery: "complete" }],
  });
  const { result, calls } = await withoutNetwork(() => ai.executeAiRun({
    run: ai.createRun({
      id: "run-adapter",
      organizationId: "org-a",
      userId: "user-a",
      featureId: "mail",
    }),
    input: "synthetic input",
    preconditions: { durableAcceptanceConfirmed: true, primaryBudgetReserved: true },
    primary: provider,
    requiredCapabilities: new Set(["text"]),
    limits: { maxAttempts: 1, maxOutputTokens: 32 },
    authorizeFallback: async () => false,
    commitResult: async () => ({ committed: true, resultReference: "artifact-adapter" }),
    confirmSettlement: async () => true,
  }));
  assert.equal(calls.length, 0);
  assert.equal(result.output, "synthetic draft");
  assert.equal(result.run.status, "succeeded");
  assert.equal(result.failureCode, null);
});
