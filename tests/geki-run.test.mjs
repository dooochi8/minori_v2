import assert from "node:assert/strict";
import test from "node:test";

import { GEKI_FIXTURES, GEKI_RULES, featureAccess, gekiInputToWire, renderGekiPrompt } from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");
const { executeTextFeature, isTextRunFeatureId } = await import("../apps/api/dist/domain/ai/text-executor.js");

const fixture = GEKI_FIXTURES.find((item) => item.id === "nensho-kabu");
const body = gekiInputToWire(fixture.input);
const succeeded = (draft) => ({ kind: "succeeded", output: JSON.stringify(draft), delivery: "complete" });

function spy(provider) {
  const calls = [];
  return {
    calls,
    provider: {
      id: provider.id,
      modelId: provider.modelId,
      capabilities: provider.capabilities,
      execute(request, signal) {
        calls.push(request);
        return provider.execute(request, signal);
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

test("実行関数：劇脚本のRunはモックのJSONを構造化した台本にし、通信も公開もしない", async () => {
  assert.ok(fixture);
  assert.deepEqual(featureAccess("geki"), { registered: true, runnable: false, allowed: false });
  const watched = spy(ai.createCiMockAdapter({ results: [succeeded(fixture.draft)] }));
  const { result, calls } = await withoutNetwork(() => ai.executeGeki({ runId: "run-geki-1", body, provider: watched.provider }));
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  assert.equal(watched.calls.length, 1);
  assert.equal(watched.calls[0].runId, "run-geki-1");
  assert.equal(watched.calls[0].attemptNumber, 1);
  assert.equal(watched.calls[0].maxOutputTokens, ai.GEKI_MAX_OUTPUT_TOKENS);
  assert.equal(watched.calls[0].input, renderGekiPrompt(fixture.input));
  for (const rule of GEKI_RULES) assert.equal(watched.calls[0].input.includes(rule), true, rule);
  assert.equal(/gpt|openai/iu.test(watched.calls[0].input), false);
});

test("実行関数：empty・schema_invalid・配役の不一致・拒否・入力拒否を完成と区別する", async () => {
  const blank = {
    title: " ", synopsis: " ", cast: [], scenes: [],
    staging_notes: { props: " ", costumes: " ", songs: " ", movement: " " },
  };
  const [first, ...rest] = fixture.draft.cast;
  const cases = [
    { label: "空の出力", results: [succeeded(blank)], expected: { kind: "empty" }, called: 1 },
    { label: "Providerの空出力", results: [{ kind: "repairable_failure", reason: "empty_output" }], expected: { kind: "empty" }, called: 1 },
    { label: "項目の欠けたJSON", results: [succeeded({ title: "題" })], expected: { kind: "failed", code: "schema_invalid" }, called: 1 },
    { label: "JSONでない出力", results: [{ kind: "succeeded", output: "台本です", delivery: "complete" }], expected: { kind: "failed", code: "schema_invalid" }, called: 1 },
    {
      label: "配役の合計が人数と違う",
      results: [succeeded({ ...fixture.draft, cast: [{ ...first, count: first.count + 1 }, ...rest] })],
      expected: { kind: "failed", code: "constraint_violation" }, called: 1,
    },
    {
      label: "セリフのない役",
      results: [succeeded({ ...fixture.draft, scenes: fixture.draft.scenes.map((scene) => ({ ...scene, lines: scene.lines.filter((line) => line.role !== first.role) })).filter((scene) => scene.lines.length > 0) })],
      expected: { kind: "failed", code: "constraint_violation" }, called: 1,
    },
    { label: "拒否", results: [{ kind: "refused", refusalCode: "policy_refusal" }], expected: { kind: "refused", code: "policy_refusal" }, called: 1 },
    { label: "人数が範囲外", body: { ...body, children_count: 41 }, results: [succeeded(fixture.draft)], expected: { kind: "failed", code: "invalid_request" }, called: 0 },
    { label: "学年が候補外", body: { ...body, grade: "年長" }, results: [succeeded(fixture.draft)], expected: { kind: "failed", code: "invalid_request" }, called: 0 },
  ];
  for (const item of cases) {
    const watched = spy(ai.createCiMockAdapter({ results: item.results }));
    const result = await ai.executeGeki({ runId: "run-geki-case", body: item.body ?? body, provider: watched.provider });
    assert.deepEqual(result, item.expected, item.label);
    assert.equal(watched.calls.length, item.called, item.label);
  }
});

test("実行関数：Providerの失敗は秘密を漏らさず失敗か受付不明にし、テキストCapabilityが無い差込口は呼ばない", async () => {
  for (const family of ai.PRODUCT_PROVIDER_FAMILIES) {
    const watched = spy(ai.createProviderAdapter(family));
    const { result, calls } = await withoutNetwork(() => ai.executeGeki({ runId: "run-geki-closed", body, provider: watched.provider }));
    assert.equal(calls.length, 0);
    assert.equal(watched.calls.length, 0);
    assert.deepEqual(result, { kind: "failed", code: "unsupported_model" });
  }
  const secret = "synthetic-provider-secret";
  const leaked = await ai.executeGeki({
    runId: "run-geki-secret", body,
    provider: { id: "ci-mock", modelId: "ci-mock", capabilities: new Set(["text"]), async execute() { return { kind: "permanent_failure", errorCode: secret }; } },
  });
  assert.deepEqual(leaked, { kind: "failed", code: "provider_permanent_failure" });
  assert.equal(JSON.stringify(leaked).includes(secret), false);
  const exploded = await ai.executeGeki({
    runId: "run-geki-throw", body,
    provider: { id: "ci-mock", modelId: "ci-mock", capabilities: new Set(["text"]), async execute() { throw new Error(secret); } },
  });
  assert.deepEqual(exploded, { kind: "acceptance_unknown", code: "provider_execution_state_unknown" });
  assert.equal(JSON.stringify(exploded).includes(secret), false);
  const pending = await ai.executeGeki({
    runId: "run-geki-pending", body,
    provider: ai.createCiMockAdapter({ results: [{ kind: "acceptance_unknown", errorCode: "provider_timeout" }] }),
  });
  assert.deepEqual(pending, { kind: "acceptance_unknown", code: "provider_timeout" });
});

test("ディスパッチの実行口：gekiをテキストRunとして扱い、配役の不一致は失敗（constraint_violation）、中断済みのsignalではProviderを呼ばない", async () => {
  assert.equal(isTextRunFeatureId("geki"), true);
  assert.equal(isTextRunFeatureId("nurie"), false);
  const watched = spy(ai.createCiMockAdapter({ results: [{ ...succeeded(fixture.draft), providerRequestId: "geki-request-1" }] }));
  const completed = await executeTextFeature({ featureId: "geki", runId: "run-geki-dispatch", body, provider: watched.provider, attemptNumber: 2 });
  assert.equal(completed.kind, "succeeded");
  assert.equal(completed.delivery, "complete");
  assert.deepEqual(JSON.parse(completed.output), fixture.draft);
  assert.equal(watched.calls[0].attemptNumber, 2);
  assert.equal(watched.calls[0].maxOutputTokens, ai.GEKI_MAX_OUTPUT_TOKENS);

  const [first, ...rest] = fixture.draft.cast;
  const mismatch = await executeTextFeature({
    featureId: "geki", runId: "run-geki-mismatch", body, attemptNumber: 1,
    provider: ai.createCiMockAdapter({ results: [{ ...succeeded({ ...fixture.draft, cast: [{ ...first, count: first.count + 1 }, ...rest] }), providerRequestId: "geki-request-2" }] }),
  });
  assert.deepEqual(mismatch, { kind: "repairable_failure", reason: "constraint_violation", providerRequestId: "geki-request-2" });

  const controller = new AbortController();
  controller.abort();
  const cancelled = spy(ai.createCiMockAdapter({ results: [succeeded(fixture.draft)] }));
  const aborted = await executeTextFeature({ featureId: "geki", runId: "run-geki-cancelled", body, provider: cancelled.provider, attemptNumber: 1, signal: controller.signal });
  assert.deepEqual(aborted, { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" });
  assert.equal(cancelled.calls.length, 0);
});
