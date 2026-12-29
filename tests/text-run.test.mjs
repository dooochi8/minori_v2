import assert from "node:assert/strict";
import test from "node:test";

import {
  GEKI_FIXTURES,
  KOTOBA_FIXTURES,
  MAIL_REPLY_FIXTURES,
  SEISAKU_FIXTURES,
  TEXT_FEATURE_IDS,
  YOUROKU_FIXTURES,
  gekiInputToWire,
  kotobaInputToWire,
  mailInputToWire,
  seisakuInputToWire,
  yourokuInputToWire,
} from "../packages/contracts/dist/index.js";

const ai = await import("../apps/api/dist/domain/ai/index.js");
const { WORKER_FEATURES } = await import("../apps/api/dist/domain/ai/worker-providers.js");

const OUTPUT_SCHEMA = { type: "string" };
const MAX_OUTPUT_TOKENS = 321;

const greeting = ai.defineTextFeature({
  parseInput: (body) => (typeof body?.name === "string" ? { kind: "accepted", value: { name: body.name } } : { kind: "rejected" }),
  renderPrompt: (input) => `${input.name}さんへのあいさつを書く`,
  outputSchema: OUTPUT_SCHEMA,
  parseOutput: (output) => {
    if (output === "") return { kind: "empty" };
    return output.startsWith("こんにちは") ? { kind: "draft", draft: { text: output } } : { kind: "schema_invalid" };
  },
  satisfiesConstraints: (draft, input) => draft.text.includes(input.name),
  maxOutputTokens: MAX_OUTPUT_TOKENS,
});

const succeeded = (output) => ({ kind: "succeeded", output, delivery: "complete" });

function providerReturning(respond, capabilities = ["text"]) {
  const requests = [];
  return {
    requests,
    provider: {
      id: "ci-mock",
      modelId: "ci-mock",
      capabilities: new Set(capabilities),
      async execute(request) {
        requests.push(request);
        return respond();
      },
    },
  };
}

async function run(feature, body, respond, capabilities) {
  const { provider, requests } = providerReturning(respond, capabilities);
  return { result: await feature.execute({ runId: "run-text", body, provider }), requests };
}

test("定義を1つ渡すと、共通の実行処理が完了・空・拒否・失敗・受付不明を返す", async (t) => {
  const body = { name: "はな" };
  const cases = [
    { name: "完了", respond: () => succeeded("こんにちは、はなさん"), expected: { kind: "completed", draft: { text: "こんにちは、はなさん" } } },
    { name: "空", respond: () => succeeded(""), expected: { kind: "empty" } },
    { name: "拒否", respond: () => ({ kind: "refused", refusalCode: "unsafe_input" }), expected: { kind: "refused", code: "unsafe_input" } },
    { name: "失敗：出力の形が違う", respond: () => succeeded("さようなら"), expected: { kind: "failed", code: "schema_invalid" } },
    { name: "失敗：追加の検査に合わない", respond: () => succeeded("こんにちは、そらさん"), expected: { kind: "failed", code: "constraint_violation" } },
    { name: "受付不明", respond: () => { throw new Error("socket closed"); }, expected: { kind: "acceptance_unknown", code: "provider_execution_state_unknown" } },
  ];
  for (const { name, respond, expected } of cases) {
    await t.test(name, async () => {
      const { result, requests } = await run(greeting, body, respond);
      assert.deepEqual(result, expected);
      assert.deepEqual(requests, [{
        runId: "run-text",
        attemptNumber: 1,
        input: "はなさんへのあいさつを書く",
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        outputSchema: OUTPUT_SCHEMA,
      }]);
    });
  }
});

test("読み取れない入力とテキストを扱えないProviderでは、Providerを呼ばずに失敗を返す", async () => {
  const respond = () => succeeded("こんにちは、はなさん");
  assert.equal(greeting.acceptsInput({ name: "はな" }), true);
  assert.equal(greeting.acceptsInput({}), false);
  assert.deepEqual(await run(greeting, {}, respond), { result: { kind: "failed", code: "invalid_request" }, requests: [] });
  assert.deepEqual(await run(greeting, { name: "はな" }, respond, ["image"]), { result: { kind: "failed", code: "unsupported_model" }, requests: [] });
});

test("Providerの例外の文と知らない失敗コードを、結果に出さない", async () => {
  const secret = "synthetic-provider-secret";
  const responses = [
    () => { throw new Error(secret); },
    () => ({ kind: "permanent_failure", errorCode: secret }),
    () => ({ kind: "refused", refusalCode: secret }),
    () => ({ kind: "repairable_failure", reason: secret }),
    () => ({ kind: "acceptance_unknown", errorCode: secret }),
    () => ({ kind: secret }),
  ];
  for (const respond of responses) {
    const { result } = await run(greeting, { name: "はな" }, respond);
    assert.equal(["failed", "refused", "acceptance_unknown"].includes(result.kind), true, `${respond}`);
    assert.equal(JSON.stringify(result).includes(secret), false, `${respond}`);
  }
});

const REGISTERED = {
  mail: { body: mailInputToWire(MAIL_REPLY_FIXTURES[0].input), maxOutputTokens: 1024 },
  seisaku: { body: seisakuInputToWire(SEISAKU_FIXTURES[0].input), maxOutputTokens: 1024 },
  youroku: { body: yourokuInputToWire(YOUROKU_FIXTURES[0].input), maxOutputTokens: 1024 },
  geki: { body: gekiInputToWire(GEKI_FIXTURES[0].input), maxOutputTokens: 8192 },
  kotoba: { body: kotobaInputToWire(KOTOBA_FIXTURES[0].input), maxOutputTokens: 1024 },
};

test("登録した文章の機能は、Providerのどの失敗コードにも同じ結果を返す", async (t) => {
  assert.deepEqual(Object.keys(ai.TEXT_FEATURES).sort(), [...TEXT_FEATURE_IDS].sort());
  assert.deepEqual(Object.keys(REGISTERED).sort(), [...TEXT_FEATURE_IDS].sort());
  const cases = [
    ...ai.PROVIDER_REFUSAL_CODES.map((code) => ({ code, response: { kind: "refused", refusalCode: code }, expected: { kind: "refused", code } })),
    ...ai.REPAIRABLE_FAILURE_REASONS.map((code) => ({
      code,
      response: { kind: "repairable_failure", reason: code },
      expected: code === "empty_output" ? { kind: "empty" } : { kind: "failed", code },
    })),
    ...ai.PROVIDER_PERMANENT_ERROR_CODES.map((code) => ({ code, response: { kind: "permanent_failure", errorCode: code }, expected: { kind: "failed", code } })),
    ...ai.PROVIDER_ACCEPTANCE_UNKNOWN_CODES.map((code) => ({ code, response: { kind: "acceptance_unknown", errorCode: code }, expected: { kind: "acceptance_unknown", code } })),
  ];
  for (const [featureId, { body }] of Object.entries(REGISTERED)) {
    await t.test(featureId, async () => {
      for (const { code, response, expected } of cases) {
        const { result, requests } = await run(ai.TEXT_FEATURES[featureId], body, () => response);
        assert.deepEqual(result, expected, code);
        assert.equal(requests.length, 1, code);
      }
    });
  }
});

test("Workerの受付は、登録した文章の機能と同じ入力の判定と出力の上限を使う", async (t) => {
  for (const [featureId, { body, maxOutputTokens }] of Object.entries(REGISTERED)) {
    await t.test(featureId, () => {
      assert.equal(WORKER_FEATURES[featureId].validateInput(body), true);
      assert.equal(WORKER_FEATURES[featureId].validateInput({}), false);
      assert.equal(WORKER_FEATURES[featureId].maxOutputTokens, maxOutputTokens);
      assert.equal(ai.TEXT_FEATURES[featureId].maxOutputTokens, maxOutputTokens);
    });
  }
});
