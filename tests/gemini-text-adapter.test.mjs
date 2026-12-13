import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { MAIL_REPLY_FIXTURES, mailInputToWire } from "../packages/contracts/dist/index.js";
import { createGeminiTextAdapter } from "../apps/api/dist/domain/ai/provider-adapter.js";
import { executeMailReply } from "../apps/api/dist/domain/ai/mail-run.js";
import { executeTextFeature } from "../apps/api/dist/domain/ai/text-executor.js";

const network = mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });
const consoleCalls = [];
for (const method of ["log", "info", "warn", "error", "debug"]) {
  mock.method(console, method, (...args) => { consoleCalls.push(args); });
}
after(() => {
  assert.equal(network.mock.callCount(), 0);
  assert.equal(JSON.stringify(consoleCalls.map((args) => args.map(String))).includes(options.apiKey), false);
});

const options = { apiKey: "synthetic-text-secret", modelId: "gemini-text-synthetic", timeoutMs: 30000 };
const request = { runId: "run-text-synthetic", attemptNumber: 1, input: "合成の依頼文", maxOutputTokens: 1024 };
const invalid = { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
const unknown = { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" };
const timeout = { kind: "acceptance_unknown", errorCode: "provider_timeout" };
const empty = { kind: "repairable_failure", reason: "empty_output" };
const refused = { kind: "refused", refusalCode: "provider_refusal" };
const fixture = MAIL_REPLY_FIXTURES.find((item) => item.id === "ja-business");

function textResponse(parts, finishReason = "STOP", extra = {}) {
  return { candidates: [{ content: { role: "model", parts }, finishReason }], ...extra };
}

function adapter(response, config = {}) {
  const calls = [];
  return {
    calls,
    provider: createGeminiTextAdapter({ ...options, ...config, fetch: async (...args) => {
      calls.push(args);
      return typeof response === "function" ? response(...args) : Response.json(response);
    } }),
  };
}

function assertNoSecret(value) {
  assert.equal(JSON.stringify(value).includes(options.apiKey), false);
  assert.equal(JSON.stringify(value).includes(request.input), false);
}

test("注入した通信を1回だけ呼び、思考以外の本文を結合して成功にする", async () => {
  const setup = adapter(textResponse([{ text: "考え中", thought: true }, { text: '{"a":' }, { text: "1}" }], "STOP", { responseId: "resp-1" }));
  assert.equal(setup.calls.length, 0);
  assert.deepEqual(await setup.provider.execute(request), { kind: "succeeded", output: '{"a":1}', delivery: "complete", providerRequestId: "resp-1" });
  assert.equal(setup.calls.length, 1);
  const [url, init] = setup.calls[0];
  assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-text-synthetic:generateContent");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "error");
  assert.equal(init.headers["x-goog-api-key"], options.apiKey);
  assert.deepEqual(JSON.parse(init.body), {
    contents: [{ role: "user", parts: [{ text: request.input }] }],
    generationConfig: { candidateCount: 1, maxOutputTokens: 1024, responseMimeType: "application/json" },
  });
  assert.equal(url.includes(options.apiKey), false);
  assert.equal(init.body.includes(options.apiKey), false);
  assert.equal(init.body.includes(request.runId), false);
  assert.deepEqual([...setup.provider.capabilities].sort(), ["structured_output", "text"]);
  assert.equal(setup.provider.id, "gemini");
  assert.equal(setup.provider.modelId, options.modelId);
});

test("キー未設定なら通信せず、能力なしの閉じたAdapterとして実行を断る", async () => {
  for (const apiKey of [undefined, ""]) {
    const setup = adapter(textResponse([{ text: "{}" }]), { apiKey });
    assert.deepEqual([...setup.provider.capabilities], []);
    assert.deepEqual(await setup.provider.execute(request), { kind: "permanent_failure", errorCode: "provider_permanent_failure" });
    assert.deepEqual(
      await executeMailReply({ runId: "run-mail-closed", body: mailInputToWire(fixture.input), provider: setup.provider }),
      { kind: "failed", code: "unsupported_model" },
    );
    assert.equal(setup.calls.length, 0);
  }
});

test("不正な設定は値を含まない固定エラーで拒否し、通信しない", () => {
  let calls = 0;
  const config = { ...options, fetch: async () => { calls += 1; return Response.json({}); } };
  for (const change of [
    { apiKey: `${options.apiKey}\nheader` }, { apiKey: 42 }, { fetch: undefined },
    { modelId: "" }, { modelId: "../other?key=secret" }, { modelId: "gpt-4o" },
    { timeoutMs: 0 }, { timeoutMs: Infinity }, { timeoutMs: 300001 },
  ]) {
    assert.throws(() => createGeminiTextAdapter({ ...config, ...change }), (error) => {
      assert.equal(error.message, "invalid_gemini_text_configuration");
      assertNoSecret(String(error.stack));
      return true;
    });
  }
  assert.equal(calls, 0);
});

test("空の入力と不正な出力予算を通信前に拒否する", async () => {
  const setup = adapter(textResponse([{ text: "{}" }]));
  for (const change of [
    { input: "" }, { input: " " }, { input: "あ".repeat(400_000) },
    { maxOutputTokens: 0 }, { maxOutputTokens: NaN }, { maxOutputTokens: 1.5 },
  ]) assert.deepEqual(await setup.provider.execute({ ...request, ...change }), { kind: "permanent_failure", errorCode: "invalid_request" });
  assert.equal(setup.calls.length, 0);
});

test("Providerの拒否を区別し、同居した本文を成果にしない", async () => {
  for (const response of [
    { promptFeedback: { blockReason: "SAFETY" } },
    { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } },
    textResponse([{ text: "{}" }], "SAFETY"),
    textResponse([{ text: "{}" }], "RECITATION"),
    textResponse([{ text: "{}" }], "SPII"),
    textResponse([{ text: "{}" }], "BLOCKLIST"),
  ]) assert.deepEqual(await adapter(response).provider.execute(request), refused);
});

test("本文のない正常終了は空、上限打ち切りは修復可能な制約違反にする", async () => {
  for (const response of [
    textResponse([]),
    textResponse([{ text: "  " }]),
    textResponse([{ text: "思考だけ", thought: true }]),
    { candidates: [{ finishReason: "STOP" }] },
  ]) assert.deepEqual(await adapter(response).provider.execute(request), empty);
  assert.deepEqual(
    await adapter(textResponse([{ text: '{"subject":' }], "MAX_TOKENS")).provider.execute(request),
    { kind: "repairable_failure", reason: "constraint_violation" },
  );
});

test("壊れた応答・未知の終了理由・テキスト以外の部品を成功にしない", async () => {
  for (const response of [
    {},
    { error: { message: "synthetic" } },
    { candidates: [] },
    { candidates: [textResponse([{ text: "{}" }]).candidates[0], textResponse([{ text: "{}" }]).candidates[0]] },
    textResponse([{ text: "{}" }], "OTHER"),
    textResponse([{ text: "{}" }], "MALFORMED_FUNCTION_CALL"),
    textResponse([{ text: 1 }]),
    textResponse([{ text: "{}", thought: "yes" }]),
    textResponse([{ inlineData: { mimeType: "image/png", data: "AAAA" } }]),
    textResponse([{ functionCall: { name: "x" } }]),
    textResponse([{ text: "{}" }, { executableCode: { code: "1" } }]),
    { candidates: [{ content: { parts: "text" }, finishReason: "STOP" }] },
    { promptFeedback: { blockReason: "UNKNOWN_REASON" } },
  ]) assert.deepEqual(await adapter(response).provider.execute(request), invalid);
});

test("HTTP失敗を分類し、429は一時失敗、5xxは受理不明にする", async () => {
  for (const [status, expected] of [
    [400, { kind: "permanent_failure", errorCode: "invalid_request" }],
    [401, { kind: "permanent_failure", errorCode: "forbidden" }],
    [403, { kind: "permanent_failure", errorCode: "forbidden" }],
    [404, { kind: "permanent_failure", errorCode: "unsupported_model" }],
    [429, { kind: "repairable_failure", reason: "temporary_failure" }],
    [408, timeout], [504, timeout], [500, unknown], [502, unknown], [503, unknown], [302, unknown],
  ]) {
    const setup = adapter(() => new Response(`${options.apiKey} ${request.input}`, { status }));
    const result = await setup.provider.execute(request);
    assert.deepEqual(result, expected);
    assertNoSecret(result);
    assert.equal(setup.calls.length, 1);
  }
});

test("壊れたJSON・MIME・UTF-8・本文サイズ超過を不正応答にする", async () => {
  for (const response of [
    new Response("{broken", { headers: { "content-type": "application/json" } }),
    new Response("{}", { headers: { "content-type": "text/html" } }),
    new Response(new Uint8Array([0xff]), { headers: { "content-type": "application/json" } }),
    new Response("{}", { headers: { "content-type": "application/json", "content-length": String(1024 * 1024 + 1) } }),
    new Response(" ".repeat(1024 * 1024 + 1), { headers: { "content-type": "application/json" } }),
  ]) assert.deepEqual(await adapter(() => response).provider.execute(request), invalid);
});

test("通信例外は受理不明に保ち、キーと入力を結果へ出さない", async () => {
  for (const failure of [
    () => { throw new Error(`${options.apiKey} ${request.input}`); },
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(options.apiKey)); } }), { headers: { "content-type": "application/json" } }),
  ]) {
    const setup = adapter(failure);
    const result = await setup.provider.execute(request);
    assert.deepEqual(result, unknown);
    assertNoSecret(result);
  }
});

test("期限は通信と本文読取を覆い、無応答でも終了する", async () => {
  const pending = adapter(() => new Promise(() => {}), { timeoutMs: 10 });
  assert.deepEqual(await pending.provider.execute(request), timeout);
  assert.equal(pending.calls[0][1].signal.aborted, true);
  let cancelled = false;
  const stream = adapter(() => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { headers: { "content-type": "application/json" } }), { timeoutMs: 10 });
  assert.deepEqual(await stream.provider.execute(request), timeout);
  assert.equal(cancelled, true);
});

test("中断は期限切れと区別し、送信前の中断では通信しない", async () => {
  const before = new AbortController();
  before.abort();
  const setup = adapter(() => new Promise(() => {}));
  assert.deepEqual(await setup.provider.execute(request, before.signal), unknown);
  assert.equal(setup.calls.length, 0);
  const during = new AbortController();
  const running = setup.provider.execute(request, during.signal);
  during.abort();
  assert.deepEqual(await running, unknown);
  assert.equal(setup.calls[0][1].signal.aborted, true);
});

test("既存のテキスト実行へ注入すると、メール返信のJSONを完成として返す", async () => {
  const setup = adapter(textResponse([{ text: JSON.stringify(fixture.draft) }]));
  const result = await executeTextFeature({
    featureId: "mail", runId: "run-mail-gemini", body: mailInputToWire(fixture.input), provider: setup.provider, attemptNumber: 1,
  });
  assert.deepEqual(result, { kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "complete" });
  assert.equal(setup.calls.length, 1);
  assert.equal(JSON.parse(setup.calls[0][1].body).generationConfig.maxOutputTokens, 1024);
});
