import assert from "node:assert/strict";
import test from "node:test";

import { MAIL_REPLY_FIXTURES, featureAccess, mailInputToWire } from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const fixture = MAIL_REPLY_FIXTURES.find((item) => item.id === "ja-business");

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

test("メールRunはモックのJSONを件名と本文にし、通信も送信もしない", async () => {
  assert.ok(fixture);
  assert.deepEqual(featureAccess("mail"), { registered: true, runnable: false, allowed: false });
  const mock = ai.createCiMockAdapter({
    results: [{
      kind: "succeeded",
      output: JSON.stringify(fixture.draft),
      delivery: "complete",
    }],
  });
  const watched = spy(mock);
  const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.mail.execute({
    runId: "run-mail-1",
    body: mailInputToWire(fixture.input),
    provider: watched.provider,
  }));
  assert.equal(calls.length, 0);
  assert.deepEqual(result, { kind: "completed", draft: fixture.draft });
  assert.equal(watched.calls.length, 1);
  assert.equal(watched.calls[0].runId, "run-mail-1");
  assert.equal(watched.calls[0].attemptNumber, 1);
  assert.equal(watched.calls[0].maxOutputTokens, ai.TEXT_FEATURES.mail.maxOutputTokens);
  assert.equal(watched.calls[0].input.includes("入力にない日程、約束、場所、金額、人数を作らない。"), true);
  assert.equal(watched.calls[0].input.includes("メールは送信しません。"), true);
  assert.equal(watched.calls[0].input.includes(fixture.input.originalEmail), true);
  assert.equal(watched.calls[0].input.includes("言語: 日本語"), true);
  assert.equal(watched.calls[0].input.includes("トーン: ビジネス（敬語）"), true);
});

test("空の出力、拒否、壊れたJSON、不正な入力を完成と区別する", async () => {
  const cases = [
    {
      body: mailInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: '{"subject":" ","body":" "}', delivery: "complete" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: mailInputToWire(fixture.input),
      results: [{ kind: "succeeded", output: '{"subject":"件名"}', delivery: "complete" }],
      expected: { kind: "failed", code: "schema_invalid" },
      called: 1,
    },
    {
      body: mailInputToWire(fixture.input),
      results: [{ kind: "refused", refusalCode: "policy_refusal" }],
      expected: { kind: "refused", code: "policy_refusal" },
      called: 1,
    },
    {
      body: mailInputToWire(fixture.input),
      results: [{ kind: "repairable_failure", reason: "empty_output" }],
      expected: { kind: "empty" },
      called: 1,
    },
    {
      body: { original_email: "" },
      results: [{ kind: "succeeded", output: '{"subject":"件名","body":"本文"}', delivery: "complete" }],
      expected: { kind: "failed", code: "invalid_request" },
      called: 0,
    },
  ];
  for (const item of cases) {
    const watched = spy(ai.createCiMockAdapter({ results: item.results }));
    const result = await ai.TEXT_FEATURES.mail.execute({
      runId: "run-mail-case",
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
    const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.mail.execute({
      runId: "run-mail-closed",
      body: mailInputToWire(fixture.input),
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
  const leaked = await ai.TEXT_FEATURES.mail.execute({
    runId: "run-mail-secret",
    body: mailInputToWire(fixture.input),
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
  const exploded = await ai.TEXT_FEATURES.mail.execute({
    runId: "run-mail-throw",
    body: mailInputToWire(fixture.input),
    provider: exploding.provider,
  });
  assert.deepEqual(exploded, {
    kind: "acceptance_unknown",
    code: "provider_execution_state_unknown",
  });
  assert.equal(JSON.stringify(exploded).includes(secret), false);

  const pending = await ai.TEXT_FEATURES.mail.execute({
    runId: "run-mail-pending",
    body: mailInputToWire(fixture.input),
    provider: ai.createCiMockAdapter({
      results: [{ kind: "acceptance_unknown", errorCode: "provider_timeout" }],
    }),
  });
  assert.deepEqual(pending, { kind: "acceptance_unknown", code: "provider_timeout" });
});


test("全言語・全トーンの既存FixtureをPromptと構造化結果まで一度だけ通す", async (t) => {
  for (const item of MAIL_REPLY_FIXTURES) {
    await t.test(item.id, async () => {
      const watched = spy(ai.createCiMockAdapter({
        results: [{ kind: "succeeded", output: JSON.stringify(item.draft), delivery: "complete" }],
      }));
      const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.mail.execute({
        runId: `mail-fixture-${item.id}`,
        body: mailInputToWire(item.input),
        provider: watched.provider,
      }));
      assert.deepEqual(result, { kind: "completed", draft: item.draft });
      assert.equal(calls.length, 0);
      assert.equal(watched.calls.length, 1);
      const prompt = watched.calls[0].input;
      assert.equal(prompt.includes(item.input.originalEmail), true);
      assert.equal(prompt.includes(item.input.replyPoints), true);
      assert.equal(prompt.includes(`言語: ${item.input.language ?? "日本語（指定なし）"}`), true);
      assert.equal(prompt.includes(`トーン: ${item.input.tone ?? "ビジネス（敬語）（指定なし）"}`), true);
    });
  }
});

test("不完全なProvider応答や受付不明を成功へ変えず、二度目を呼ばない", async (t) => {
  const cases = [
    { name: "deliveryなし", response: { kind: "succeeded", output: JSON.stringify(fixture.draft) }, code: "provider_result_invalid" },
    { name: "partial", response: { kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "partial" }, code: "provider_result_invalid" },
    { name: "未知の応答", response: { kind: "new_provider_state" }, code: "provider_result_invalid" },
    { name: "timeout", response: { kind: "acceptance_unknown", errorCode: "provider_timeout" }, code: "provider_timeout" },
  ];
  for (const item of cases) {
    await t.test(item.name, async () => {
      const watched = spy({
        id: "ci-mock",
        modelId: "ci-mock",
        capabilities: new Set(["text"]),
        async execute() { return item.response; },
      });
      const { result, calls } = await withoutNetwork(() => ai.TEXT_FEATURES.mail.execute({
        runId: "mail-unconfirmed",
        body: mailInputToWire(fixture.input),
        provider: watched.provider,
      }));
      assert.deepEqual(result, { kind: "acceptance_unknown", code: item.code });
      assert.equal(watched.calls.length, 1);
      assert.equal(calls.length, 0);
    });
  }
});
