import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { MAIL_REPLY_FIXTURES, mailInputToWire } from "../packages/contracts/dist/index.js";
import { createGeminiTextAdapter } from "../apps/api/dist/domain/ai/provider-adapter.js";
import { ProviderApiKey } from "../apps/api/dist/domain/ai-keys/encryption.js";
import { executeTextFeature } from "../apps/api/dist/domain/ai/text-executor.js";

const network = mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });
const consoleCalls = [];
for (const method of ["log", "info", "warn", "error", "debug"]) {
  mock.method(console, method, (...args) => { consoleCalls.push(args); });
}
after(() => {
  assert.equal(network.mock.callCount(), 0);
  assert.equal(JSON.stringify(consoleCalls.map((args) => args.map(String))).includes(API_KEY), false);
});

const API_KEY = "synthetic-text-secret";
const options = { apiKey: new ProviderApiKey(API_KEY), modelId: "gemini-text-synthetic", timeoutMs: 30000 };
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
  assert.equal(JSON.stringify(value).includes(API_KEY), false);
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
  assert.equal(init.redirect, "manual");
  assert.equal(init.headers["x-goog-api-key"], API_KEY);
  assert.deepEqual(JSON.parse(init.body), {
    store: false,
    contents: [{ role: "user", parts: [{ text: request.input }] }],
    generationConfig: { candidateCount: 1, maxOutputTokens: 1024, responseMimeType: "application/json" },
  });
  assert.equal(url.includes(API_KEY), false);
  assert.equal(init.body.includes(API_KEY), false);
  assert.equal(init.body.includes(request.runId), false);
  assert.deepEqual([...setup.provider.capabilities], ["text"]);
  assert.equal(setup.provider.id, "gemini");
  assert.equal(setup.provider.modelId, options.modelId);
});

test("不正な設定は値を含まない固定エラーで拒否し、通信しない", () => {
  let calls = 0;
  const config = { ...options, fetch: async () => { calls += 1; return Response.json({}); } };
  for (const change of [
    { fetch: undefined },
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
  ]) assert.deepEqual(await setup.provider.execute({ ...request, ...change }), { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" });
  assert.equal(setup.calls.length, 0);
});

test("Providerの拒否を区別し、同居した本文を成果にしない", async () => {
  for (const response of [
    { promptFeedback: { blockReason: "SAFETY" } },
    { promptFeedback: { blockReason: "PROHIBITED_CONTENT" } },
    textResponse([{ text: "{}" }], "SAFETY"),
    textResponse([{ text: "{}" }], "RECITATION"),
    textResponse([{ text: "{}" }], "SPII"),
    textResponse([{ text: "{}" }], "LANGUAGE"),
    textResponse([{ text: "{}" }], "BLOCKLIST"),
  ]) assert.deepEqual(await adapter(response).provider.execute(request), refused);
});

test("本文のない正常終了は空、上限打ち切りは修復可能な制約違反にする", async () => {
  for (const response of [
    textResponse([]),
    textResponse([{ text: "  " }]),
    textResponse([{ text: "思考だけ", thought: true }]),
    { candidates: [{ finishReason: "STOP" }] },
    { candidates: [{ content: { role: "model" }, finishReason: "STOP" }] },
  ]) assert.deepEqual(await adapter(response).provider.execute(request), empty);
  for (const parts of [[{ text: '{"subject":' }], [{ text: "思考だけ", thought: true }]]) {
    assert.deepEqual(
      await adapter(textResponse(parts, "MAX_TOKENS")).provider.execute(request),
      { kind: "repairable_failure", reason: "constraint_violation" },
    );
  }
});

test("壊れた応答・未知の終了理由・テキスト以外の部品を成功にしない", async () => {
  assert.deepEqual(await adapter(() => new Response("{broken", { headers: { "content-type": "application/json" } })).provider.execute(request), invalid);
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
    [400, { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_rejected_request" }],
    [402, { kind: "permanent_failure", errorCode: "quota_exhausted", uncharged: "provider_rejected_request", keyFailure: "billing_blocked" }],
    [401, { kind: "permanent_failure", errorCode: "forbidden", uncharged: "provider_rejected_request" }],
    [403, { kind: "permanent_failure", errorCode: "forbidden", uncharged: "provider_rejected_request" }],
    [404, { kind: "permanent_failure", errorCode: "unsupported_model", uncharged: "provider_rejected_request" }],
    [429, { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" }],
    [408, timeout], [504, timeout], [500, unknown], [502, unknown], [503, unknown], [302, unknown],
  ]) {
    const setup = adapter(() => new Response(`${API_KEY} ${request.input}`, { status }));
    const result = await setup.provider.execute(request);
    assert.deepEqual(result, expected);
    assertNoSecret(result);
    assert.equal(setup.calls.length, 1);
  }
});

const googleError = (code, status, details) => () => Response.json({ error: { code, status, message: `${API_KEY} ${request.input}`, ...(details === undefined ? {} : { details }) } }, { status: code });
const reason = (value) => [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason: value }];
const rejected = (errorCode, keyFailure) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request", ...(keyFailure === undefined ? {} : { keyFailure }) });

test("断られた理由を決まった項目だけから読み、キー・権限・支払い・モデル・入力の誤りを分ける", async () => {
  for (const [name, response, expected] of [
    ["キー無効の理由コード", googleError(400, "INVALID_ARGUMENT", reason("API_KEY_INVALID")), rejected("forbidden", "key_rejected")],
    ["キーの制限", googleError(403, "PERMISSION_DENIED", reason("API_KEY_SERVICE_BLOCKED")), rejected("forbidden", "key_rejected")],
    ["認証なし", googleError(401, "UNAUTHENTICATED"), rejected("forbidden", "key_rejected")],
    ["権限なし", googleError(403, "PERMISSION_DENIED"), rejected("forbidden", "permission_denied")],
    ["API が無効", googleError(403, "PERMISSION_DENIED", reason("SERVICE_DISABLED")), rejected("forbidden", "permission_denied")],
    ["請求が無効", googleError(403, "PERMISSION_DENIED", reason("BILLING_DISABLED")), rejected("quota_exhausted", "billing_blocked")],
    ["前提の不足", googleError(400, "FAILED_PRECONDITION"), rejected("quota_exhausted", "billing_blocked")],
    ["モデルなし", googleError(404, "NOT_FOUND"), rejected("unsupported_model", "model_unavailable")],
    ["入力の誤り", googleError(400, "INVALID_ARGUMENT", reason("SOMETHING_ELSE")), rejected("invalid_request")],
    ["理由が文字でない", googleError(400, "INVALID_ARGUMENT", [null, "API_KEY_INVALID", { reason: 1 }]), rejected("invalid_request")],
    ["details が配列でない", googleError(400, "INVALID_ARGUMENT", { reason: "API_KEY_INVALID" }), rejected("invalid_request")],
    ["文だけに理由がある", () => Response.json({ error: { message: "API_KEY_INVALID" } }, { status: 400 }), rejected("invalid_request")],
    ["大きすぎる本文", () => new Response(JSON.stringify({ error: { status: "UNAUTHENTICATED", message: "x".repeat(64 * 1024) } }), { status: 401 }), rejected("forbidden")],
    ["途中で切れた本文", () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(API_KEY)); } }), { status: 403 }), rejected("forbidden")],
  ]) {
    const result = await adapter(response).provider.execute(request);
    assert.deepEqual(result, expected, name);
    assertNoSecret(result);
  }
});

test("断られた理由の本文が途中で止まっても、5秒で読むのをやめて番号だけで分ける", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let cancelled = false;
  let reading;
  const started = new Promise((resolve) => { reading = resolve; });
  const stalled = adapter(() => new Response(new ReadableStream({
    pull(controller) { controller.enqueue(new TextEncoder().encode('{"error":{"status":"UNAUTHENTICATED"')); reading(); return new Promise(() => {}); },
    cancel() { cancelled = true; },
  }), { status: 401 }), { timeoutMs: 30_000 });
  let result;
  void stalled.provider.execute(request).then((value) => { result = value; });
  await started;
  t.mock.timers.tick(4_999);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(result, undefined);
  t.mock.timers.tick(1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(result, rejected("forbidden"));
  assert.equal(cancelled, true);
});

test("通信例外は受理不明に保ち、キーと入力を結果へ出さない", async () => {
  for (const failure of [
    () => { throw new Error(`${API_KEY} ${request.input}`); },
    () => new Response(new ReadableStream({ start(controller) { controller.error(new Error(API_KEY)); } }), { headers: { "content-type": "application/json" } }),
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

test("受領した応答IDは拒否や失敗の結果にも残す", async () => {
  assert.deepEqual(
    await adapter(textResponse([{ text: "{}" }], "SAFETY", { responseId: "resp-refused" })).provider.execute(request),
    { ...refused, providerRequestId: "resp-refused" },
  );
  assert.deepEqual(
    await adapter(textResponse([], "STOP", { responseId: "bad id with spaces" })).provider.execute(request),
    empty,
  );
});

test("注入した通信は関数として呼び、Adapter自身をthisにしない", async () => {
  const seen = [];
  const provider = createGeminiTextAdapter({ ...options, fetch: function strictFetch() {
    "use strict";
    seen.push(this);
    return Promise.resolve(Response.json(textResponse([{ text: "{}" }])));
  } });
  assert.equal((await provider.execute(request)).kind, "succeeded");
  assert.deepEqual(seen, [undefined]);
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
