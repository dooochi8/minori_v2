import assert from "node:assert/strict";
import test from "node:test";
import { imagePng } from "./helpers/png.mjs";

import { ILLUST_FIXTURES, featureAccess, illustInputToWire } from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const fixture = ILLUST_FIXTURES.find((item) => item.id === "niwa-suisa");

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

function imageMock(results) {
  return ai.createCiMockAdapter({ capabilities: ["image"], results });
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

test("イラストのRunはモックのPNGを1枚にし、通信も公開もしない", async () => {
  assert.ok(fixture);
  assert.deepEqual(featureAccess("illust"), { registered: true, runnable: false, allowed: false });
  const mock = imageMock([{
    kind: "succeeded",
    output: fixture.image.pngBase64,
    delivery: "complete",
  }]);
  const watched = spy(mock);
  const { result, calls } = await withoutNetwork(() => ai.executeIllust({
    runId: "run-illust-1",
    body: illustInputToWire(fixture.input),
    provider: watched.provider,
  }));
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { kind: "completed", image: fixture.image });
  assert.equal(watched.calls.length, 1);
  assert.deepEqual(Object.keys(watched.calls[0]).sort(), ["attemptNumber", "input", "maxOutputTokens", "outputSchema", "runId"]);
  assert.equal(watched.calls[0].outputSchema, null);
  assert.equal(watched.calls[0].runId, "run-illust-1");
  assert.equal(watched.calls[0].attemptNumber, 1);
  assert.equal(watched.calls[0].maxOutputTokens, ai.ILLUST_MAX_OUTPUT_TOKENS);
  assert.equal(watched.calls[0].input.includes("イラストを1枚だけ作ります。"), true);
  assert.equal(watched.calls[0].input.includes("作家やキャラクターの忠実な再現は保証しません。"), true);
  assert.equal(watched.calls[0].input.includes("Providerの拒否を突破する迂回には使いません。"), true);
  assert.equal(watched.calls[0].input.includes("児童本人の顔や姿は再現しません。"), true);
  assert.equal(watched.calls[0].input.includes("公開や提出はしません。"), true);
  assert.equal(watched.calls[0].input.includes("白地の線画"), false);
  assert.equal(watched.calls[0].input.includes("BEGIN content"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.content), true);
  assert.equal(watched.calls[0].input.includes("BEGIN style"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.style), true);
  assert.equal(watched.calls[0].input.includes("imageSize"), false);
  assert.equal(watched.calls[0].input.includes("aspectRatio"), false);
  assert.equal(watched.calls[0].input.includes("GPT"), false);
});

test("空の出力、拒否、壊れたPNG、不正な入力を完成と区別する", async () => {
  assert.ok(fixture);
  const cases = [
    {
      body: illustInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: "  ", delivery: "complete" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: illustInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: "not-png", delivery: "complete" }],
      expected: { kind: "failed", code: "schema_invalid" },
      called: 1,
    },
    {
      body: illustInputToWire(fixture.input),
      results: [{ kind: "refused", refusalCode: "policy_refusal" }],
      expected: { kind: "refused", code: "policy_refusal" },
      called: 1,
    },
    {
      body: illustInputToWire(fixture.input),
      results: [{ kind: "repairable_failure", reason: "empty_output" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: { content: "", style: "水彩" },
      results: [{ kind: "succeeded", output: fixture.image.pngBase64, delivery: "complete" }],
      expected: { kind: "failed", code: "invalid_request" },
      called: 0,
    },
  ];
  for (const item of cases) {
    const watched = spy(imageMock(item.results));
    const result = await ai.executeIllust({
      runId: "run-illust-case",
      body: item.body,
      provider: watched.provider,
    });
    assert.deepEqual(result, item.expected);
    assert.equal(watched.calls.length, item.called);
  }
});

test("画像Capabilityが無い差込口は呼ばず、受付不明は失敗に潰さない", async () => {
  assert.ok(fixture);
  const textOnly = spy(ai.createCiMockAdapter());
  const { result: textResult, calls: textCalls } = await withoutNetwork(() => ai.executeIllust({
    runId: "run-illust-text",
    body: illustInputToWire(fixture.input),
    provider: textOnly.provider,
  }));
  assert.equal(textCalls.length, 0);
  assert.equal(textOnly.calls.length, 0);
  assert.deepEqual(textResult, { kind: "failed", code: "unsupported_model" });

  for (const family of ai.PRODUCT_PROVIDER_FAMILIES) {
    const watched = spy(ai.createProviderAdapter(family));
    const { result, calls } = await withoutNetwork(() => ai.executeIllust({
      runId: "run-illust-closed",
      body: illustInputToWire(fixture.input),
      provider: watched.provider,
    }));
    assert.equal(calls.length, 0);
    assert.equal(watched.calls.length, 0);
    assert.deepEqual(result, { kind: "failed", code: "unsupported_model" });
  }
  assert.deepEqual([...ai.PRODUCT_PROVIDER_FAMILIES], ["gemini", "claude"]);

  const secret = "synthetic-provider-secret";
  const leaking = spy({
    id: "ci-mock",
    modelId: "ci-mock",
    capabilities: new Set(["image"]),
    async execute() {
      return { kind: "permanent_failure", errorCode: secret };
    },
  });
  const leaked = await ai.executeIllust({
    runId: "run-illust-secret",
    body: illustInputToWire(fixture.input),
    provider: leaking.provider,
  });
  assert.deepEqual(leaked, { kind: "failed", code: "provider_permanent_failure" });
  assert.equal(JSON.stringify(leaked).includes(secret), false);

  const exploding = spy({
    id: "ci-mock",
    modelId: "ci-mock",
    capabilities: new Set(["image"]),
    async execute() {
      throw new Error(secret);
    },
  });
  const exploded = await ai.executeIllust({
    runId: "run-illust-throw",
    body: illustInputToWire(fixture.input),
    provider: exploding.provider,
  });
  assert.deepEqual(exploded, {
    kind: "acceptance_unknown",
    code: "provider_execution_state_unknown",
  });
  assert.equal(JSON.stringify(exploded).includes(secret), false);

  const pending = await ai.executeIllust({
    runId: "run-illust-pending",
    body: illustInputToWire(fixture.input),
    provider: imageMock([{ kind: "acceptance_unknown", errorCode: "provider_timeout" }]),
  });
  assert.deepEqual(pending, { kind: "acceptance_unknown", code: "provider_timeout" });
});

test("壊れたIDATはfailed/schema_invalidにし、通信も公開もしない", async () => {
  const { result, calls } = await withoutNetwork(() => ai.executeIllust({
    runId: "run-illust-corrupt-idat",
    body: illustInputToWire(fixture.input),
    provider: imageMock([{ kind: "succeeded", output: imagePng({ compressed: Buffer.from([1, 2, 3]) }), delivery: "complete" }]),
  }));
  assert.deepEqual(result, { kind: "failed", code: "schema_invalid" });
  assert.equal(calls.length, 0);
  assert.deepEqual(featureAccess("illust"), { registered: true, runnable: false, allowed: false });
});


test("Provider request ID・attempt番号・AbortSignalを画像Run境界で維持する", async () => {
  const controller = new AbortController();
  let calls = 0;
  const provider = { id: "image-test", modelId: "image-test", capabilities: new Set(["image"]), async execute(request, signal) {
    calls++; assert.equal(request.attemptNumber, 2); assert.equal(signal, controller.signal); assert.equal(request.maxOutputTokens, 4096);
    return { kind: "refused", refusalCode: "provider_refusal", providerRequestId: "preserved-request-id" };
  } };
  const result = await ai.executeIllust({ runId: "image-preserve", body: illustInputToWire(fixture.input), provider, attemptNumber: 2, signal: controller.signal });
  assert.deepEqual(result, { kind: "refused", code: "provider_refusal", providerRequestId: "preserved-request-id" });
  controller.abort();
  assert.deepEqual(await ai.executeIllust({ runId: "image-aborted", body: illustInputToWire(fixture.input), provider, signal: controller.signal }), { kind: "acceptance_unknown", code: "provider_execution_state_unknown" });
  assert.equal(calls, 1);
});
