import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { ProviderApiKey } from "../apps/api/dist/domain/ai-keys/encryption.js";
import { claudeOutputSchema } from "../apps/api/dist/domain/ai/claude-output-schema.js";
import { createClaudeTextAdapter } from "../apps/api/dist/domain/ai/provider-adapter.js";
import { executeTextFeature } from "../apps/api/dist/domain/ai/text-executor.js";
import {
  ASOBI_FIXTURES, ASOBI_OUTPUT_SCHEMA, DENWA_FIXTURES, DENWA_OUTPUT_SCHEMA, EHON_OUTPUT_SCHEMA, GEKI_FIXTURES, GEKI_OUTPUT_SCHEMA, HATTATSU_FIXTURES, HATTATSU_OUTPUT_SCHEMA, HIYARI_FIXTURES, HIYARI_OUTPUT_SCHEMA, KOTOBA_FIXTURES, KOTOBA_OUTPUT_SCHEMA, MAIL_OUTPUT_SCHEMA, MAIL_REPLY_FIXTURES, OTAYORI_FIXTURES, OTAYORI_OUTPUT_SCHEMA, SEARCHED_TEXT_FEATURE_IDS, SEISAKU_FIXTURES, SEISAKU_OUTPUT_SCHEMA, TEXT_FEATURE_IDS, YOUROKU_FIXTURES, YOUROKU_OUTPUT_SCHEMA,
  asobiInputToWire, denwaInputToWire, gekiInputToWire, hattatsuInputToWire, hiyariInputToWire, kotobaInputToWire, mailInputToWire, otayoriInputToWire, seisakuInputToWire, yourokuInputToWire,
} from "../packages/contracts/dist/index.js";

const network = mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });
const consoleCalls = [];
for (const method of ["log", "info", "warn", "error", "debug"]) {
  mock.method(console, method, (...args) => { consoleCalls.push(args); });
}
after(() => {
  assert.equal(network.mock.callCount(), 0);
  assertNoSecret(consoleCalls.map((args) => args.map(String)));
});

const API_KEY = "synthetic-claude-secret";
const MODEL = "claude-sonnet-5-6";
const options = { apiKey: new ProviderApiKey(API_KEY), modelId: MODEL, timeoutMs: 30_000 };
const request = { runId: "run-claude-synthetic", attemptNumber: 1, input: "合成の依頼文", maxOutputTokens: 1024, outputSchema: null };
const USAGE = {
  input_tokens: 120, output_tokens: 45, cache_creation: null, cache_creation_input_tokens: 0, cache_read_input_tokens: 0,
  inference_geo: "global", output_tokens_details: { thinking_tokens: 20 }, server_tool_use: null, service_tier: "standard",
};
const metered = { inputTokens: 120, outputTokens: 45, regionalRate: false };
const invalid = { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
const unknown = { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" };
const timeout = { kind: "acceptance_unknown", errorCode: "provider_timeout" };
const busy = { kind: "repairable_failure", reason: "temporary_failure", uncharged: "provider_rejected_request" };
const rejected = (errorCode, keyFailure) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request", ...(keyFailure === undefined ? {} : { keyFailure }) });
const spendBlocked = rejected("quota_exhausted", "billing_blocked");

const text = (value) => ({ type: "text", text: value, citations: null });
const thinking = { type: "thinking", thinking: "", signature: "c3ludGhldGlj" };
const message = (content, stopReason = "end_turn", extra = {}) => ({
  id: "msg_synthetic", type: "message", role: "assistant", model: MODEL, content,
  stop_reason: stopReason, stop_sequence: null, stop_details: null, container: null, usage: USAGE, ...extra,
});
const claudeError = (status, type, extra = {}) => () => Response.json(
  { type: "error", request_id: "req_body", error: { type, message: `${API_KEY} ${request.input}`, ...extra } }, { status },
);

function adapter(response, config = {}) {
  const calls = [];
  return {
    calls,
    provider: createClaudeTextAdapter({ ...options, ...config, fetch: async (...args) => {
      calls.push(args);
      return typeof response === "function" ? response(...args) : Response.json(response);
    } }),
  };
}

function assertNoSecret(value) {
  assert.equal(JSON.stringify(value).includes(API_KEY), false);
  assert.equal(JSON.stringify(value).includes(request.input), false);
}

test("T-AI-01 決まった宛先と版へ1回だけ送り、思考を除いた本文と実際の使用量を返す", async () => {
  const setup = adapter(() => Response.json(message([thinking, text('{"a":1}')]), { headers: { "request-id": "req_synthetic" } }));
  assert.equal(setup.calls.length, 0);
  assert.deepEqual(await setup.provider.execute({ ...request, outputSchema: { type: "object", required: ["a"], properties: { a: { type: "string", maxLength: 3 } }, additionalProperties: false } }), {
    kind: "succeeded", output: '{"a":1}', delivery: "complete", usage: metered, providerRequestId: "req_synthetic",
  });
  assert.equal(setup.calls.length, 1);
  const [url, init] = setup.calls[0];
  assert.equal(url, "https://api.anthropic.com/v1/messages");
  assert.equal(init.method, "POST");
  assert.equal(init.redirect, "manual");
  assert.deepEqual(init.headers, { "content-type": "application/json", "x-api-key": API_KEY, "anthropic-version": "2026-10-21" });
  assert.deepEqual(JSON.parse(init.body), {
    model: MODEL,
    max_tokens: 1024 + 4096,
    service_tier: "standard_only",
    output_config: {
      effort: "low",
      format: { type: "json_schema", schema: { type: "object", required: ["a"], properties: { a: { type: "string" } }, additionalProperties: false } },
    },
    messages: [{ role: "user", content: request.input }],
  });
  assert.equal(init.body.includes(API_KEY), false);
  assert.equal(init.body.includes(request.runId), false);
  assert.deepEqual([setup.provider.id, setup.provider.modelId, [...setup.provider.capabilities]], ["claude", MODEL, ["text", "structured_output", "search"]]);
});

test("T-AI-01 出力の形を渡さない依頼では、形の指定を付けない", async () => {
  const setup = adapter(message([text("本文")]));
  assert.equal((await setup.provider.execute(request)).output, "本文");
  assert.deepEqual(JSON.parse(setup.calls[0][1].body).output_config, { effort: "low" });
});

test("T-AI-01 価格表に無いモデルと不正な設定は、値を含まない固定エラーで拒否し、通信しない", () => {
  let calls = 0;
  const config = { ...options, fetch: async () => { calls += 1; return Response.json({}); } };
  for (const change of [
    { fetch: undefined }, { modelId: "" }, { modelId: "claude-unknown" }, { modelId: "claude-sonnet-5-6?key=secret" }, { modelId: "toString" }, { modelId: "gemini-text" },
    { timeoutMs: 0 }, { timeoutMs: Infinity }, { timeoutMs: 300_001 },
  ]) {
    assert.throws(() => createClaudeTextAdapter({ ...config, ...change }), (error) => {
      assert.equal(error.message, "invalid_claude_text_configuration");
      assertNoSecret(String(error.stack));
      return true;
    });
  }
  assert.equal(calls, 0);
});

test("T-AI-01 空の入力・上限を超える入力・不正な出力予算を通信前に拒否する", async () => {
  const setup = adapter(message([text("{}")]));
  for (const change of [
    { input: "" }, { input: " " }, { input: "a".repeat(65_537) }, { input: "あ".repeat(21_846) },
    { maxOutputTokens: 0 }, { maxOutputTokens: NaN }, { maxOutputTokens: 1.5 },
  ]) assert.deepEqual(await setup.provider.execute({ ...request, ...change }), { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" });
  assert.equal(setup.calls.length, 0);
  assert.equal((await setup.provider.execute({ ...request, input: "a".repeat(65_536) })).kind, "succeeded");
});

test("T-AI-01 終了理由ごとに、完成・打ち切り・形の不一致・拒否・空を分け、課金された使用量を必ず残す", async () => {
  for (const [name, response, expected] of [
    ["完成", message([text("{}")]), { kind: "succeeded", output: "{}", delivery: "complete" }],
    ["複数の本文は最後だけ", message([text("前置き"), thinking, text("{}")]), { kind: "succeeded", output: "{}", delivery: "complete" }],
    ["伏せられた思考", message([{ type: "redacted_thinking", data: "x" }, text("{}")]), { kind: "succeeded", output: "{}", delivery: "complete" }],
    ["出力の上限で打ち切り", message([text('{"subject":')], "max_tokens"), { kind: "repairable_failure", reason: "constraint_violation" }],
    ["思考だけで上限", message([thinking], "max_tokens"), { kind: "repairable_failure", reason: "constraint_violation" }],
    ["文脈の上限で打ち切り", message([text("{")], "model_context_window_exceeded"), { kind: "repairable_failure", reason: "constraint_violation" }],
    ["決まった形を守れない", message([text("{")], "schema_enforcement_failed"), { kind: "repairable_failure", reason: "schema_invalid" }],
    ["拒否", message([], "refusal", { stop_details: { type: "refusal", category: null, explanation: request.input } }), { kind: "refused", refusalCode: "provider_refusal" }],
    ["本文が同居した拒否", message([text("{}")], "refusal"), { kind: "refused", refusalCode: "provider_refusal" }],
    ["本文なし", message([]), { kind: "repairable_failure", reason: "empty_output" }],
    ["思考だけ", message([thinking]), { kind: "repairable_failure", reason: "empty_output" }],
    ["空白だけ", message([text(" \n")]), { kind: "repairable_failure", reason: "empty_output" }],
  ]) {
    const result = await adapter(response).provider.execute(request);
    assert.deepEqual(result, { ...expected, usage: metered }, name);
    assertNoSecret(result);
  }
});

test("T-AI-01 壊れた応答・未知の終了理由・使っていない機能の部品を成功にしない", async () => {
  assert.deepEqual(await adapter(() => new Response("{broken", { headers: { "content-type": "application/json" } })).provider.execute(request), invalid);
  assert.deepEqual(await adapter(() => new Response("<html>", { headers: { "content-type": "text/html" } })).provider.execute(request), invalid);
  assert.deepEqual(await adapter(() => Response.json(message([text("x".repeat(1024 * 1024))]))).provider.execute(request), invalid);
  for (const response of [
    {}, [], null,
    { type: "error", error: { type: "api_error" } },
    message([text("{}")], "tool_use"), message([text("{}")], "pause_turn"), message([text("{}")], "stop_sequence"), message([text("{}")], null), message([text("{}")], "new_reason"),
    message([text("{}")], "end_turn", { role: "user" }), message([text("{}")], "end_turn", { type: "completion" }), message("text"),
    message([{ type: "text", text: 1 }]), message([null]), message([{ text: "{}" }]),
    message([{ type: "tool_use", id: "x", name: "x", input: {} }]), message([text("{}"), { type: "server_tool_use" }]),
  ]) assert.deepEqual(await adapter(response).provider.execute(request), invalid);
});

test("T-AI-01 使用量は数え切れるときだけ渡し、読めない・別の単価が混じるときは渡さない", async () => {
  const usageOf = async (usage) => (await adapter(message([text("{}")], "end_turn", { usage })).provider.execute(request)).usage;
  assert.deepEqual(await usageOf(USAGE), metered);
  assert.deepEqual(await usageOf({ input_tokens: 0, output_tokens: 0, inference_geo: "global" }), { inputTokens: 0, outputTokens: 0, regionalRate: false });
  for (const inferenceGeo of ["us", null, undefined, "eu"]) assert.deepEqual(await usageOf({ ...USAGE, inference_geo: inferenceGeo }), { ...metered, regionalRate: true });
  for (const usage of [
    undefined, null, [], {}, { ...USAGE, input_tokens: -1 }, { ...USAGE, output_tokens: 1.5 }, { ...USAGE, input_tokens: "120" }, { ...USAGE, output_tokens: undefined },
    { ...USAGE, cache_creation_input_tokens: 1 }, { ...USAGE, cache_read_input_tokens: 1 }, { ...USAGE, cache_read_input_tokens: "0" },
  ]) assert.equal(await usageOf(usage), undefined);
});

test("T-RETRY-01 T-KEY-01 失敗ごとに、キー・権限・支払い・モデル・混雑・受理不明を分け、本文を結果へ出さない", async () => {
  const limit = (message) => claudeError(400, "invalid_request_error", { message });
  const code = (error_code) => ({ details: { error_code } });
  for (const [name, response, expected] of [
    ["入力の誤り", claudeError(400, "invalid_request_error"), rejected("invalid_request")],
    ["園が決めた支出の上限", limit("You have reached your specified API usage limits. You will regain access on 2027-01-01 at 00:00 UTC."), spendBlocked],
    ["ワークスペースの支出の上限", limit("You have reached your specified workspace API usage limits. You will regain access on 2027-01-01."), spendBlocked],
    ["入力の文に上限の文が混じる", limit("messages.0: You have reached your specified API usage limits"), rejected("invalid_request")],
    ["別の種類の400", claudeError(400, "api_error", { message: "You have reached your specified API usage limits" }), rejected("invalid_request")],
    ["キーが無効", claudeError(401, "authentication_error"), rejected("forbidden", "key_rejected")],
    ["別の種類を名乗る401", claudeError(401, "api_error"), rejected("forbidden")],
    ["別の種類を名乗る403", claudeError(403, "api_error"), rejected("forbidden")],
    ["別の種類を名乗る404", claudeError(404, "api_error"), rejected("unsupported_model")],
    ["形の違う401", () => new Response("<html>", { status: 401 }), rejected("forbidden")],
    ["残高切れ", claudeError(402, "billing_error"), spendBlocked],
    ["本文の無い402", () => new Response(null, { status: 402 }), spendBlocked],
    ["権限なし", claudeError(403, "permission_error"), rejected("forbidden", "permission_denied")],
    ["形の違う403", () => new Response("denied", { status: 403 }), rejected("forbidden")],
    ["モデルなし", claudeError(404, "not_found_error"), rejected("unsupported_model", "model_unavailable")],
    ["形の違う404", () => Response.json([], { status: 404 }), rejected("unsupported_model")],
    ["月の利用枠の上限", claudeError(429, "rate_limit_error", code("enforced_spend_limit_reached")), spendBlocked],
    ["契約の支出の上限", claudeError(429, "rate_limit_error", code("contract_spend_limit_reached")), spendBlocked],
    ["混雑", claudeError(429, "rate_limit_error"), busy],
    ["急な増加の上限", claudeError(429, "rate_limit_error", code("ramp_limit_exceeded")), busy],
    ["形の準備の上限", claudeError(429, "rate_limit_error", code("schema_compilation_rate_limit_exceeded")), busy],
    ["本文の無い429", () => new Response(null, { status: 429 }), busy],
    ["事業者全体の混雑", claudeError(529, "overloaded_error"), busy],
    ["形の違う529", () => new Response(null, { status: 529 }), unknown],
    ["事業者の時間切れ", claudeError(504, "timeout_error"), timeout], ["408", () => new Response(null, { status: 408 }), timeout],
    ["事業者の障害", claudeError(500, "api_error"), unknown], ["503", claudeError(503, "api_error"), unknown],
    ["大きすぎる要求", claudeError(413, "request_too_large"), unknown],
    ["転送", () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }), unknown],
  ]) {
    const setup = adapter(response);
    const result = await setup.provider.execute(request);
    assert.deepEqual(result, expected, name);
    assertNoSecret(result);
    assert.equal(setup.calls.length, 1, name);
  }
});

test("T-RETRY-01 失敗の結果にも、事業者へ問い合わせるための要求の番号を残す", async () => {
  const headers = { "request-id": "req_failed" };
  assert.deepEqual(await adapter(() => new Response(null, { status: 500, headers })).provider.execute(request), { ...unknown, providerRequestId: "req_failed" });
  assert.deepEqual(await adapter(() => new Response(null, { status: 402, headers })).provider.execute(request), { ...spendBlocked, providerRequestId: "req_failed" });
  assert.deepEqual(await adapter(() => new Response(null, { status: 500, headers: { "request-id": "bad id" } })).provider.execute(request), unknown);
});

test("T-RETRY-01 通信の例外・時間切れ・中断は受理不明に保ち、再送しない", async () => {
  const broken = adapter(() => { throw new Error(`${API_KEY} ${request.input}`); });
  assert.deepEqual(await broken.provider.execute(request), unknown);
  const pending = adapter(() => new Promise(() => {}), { timeoutMs: 10 });
  assert.deepEqual(await pending.provider.execute(request), timeout);
  assert.equal(pending.calls[0][1].signal.aborted, true);
  const controller = new AbortController();
  const aborted = adapter(() => { controller.abort(); return new Promise(() => {}); });
  assert.deepEqual(await aborted.provider.execute(request, controller.signal), unknown);
  assert.deepEqual([broken.calls.length, pending.calls.length, aborted.calls.length], [1, 1, 1]);
});

test("T-KEY-01 始める前に中断された依頼では、キーを取り出さず、送らない", async (t) => {
  const reveal = t.mock.method(ProviderApiKey.prototype, "revealForProviderRequest");
  const setup = adapter(message([text("{}")]));
  assert.deepEqual(await setup.provider.execute(request, AbortSignal.abort()), unknown);
  assert.deepEqual([setup.calls.length, reveal.mock.callCount()], [0, 0]);
  await setup.provider.execute(request);
  assert.deepEqual([setup.calls.length, reveal.mock.callCount()], [1, 1]);
});

test("T-RETRY-01 番号だけで分ける残高切れでは、読まない本文を閉じる", async () => {
  let cancelled = false;
  const setup = adapter(() => new Response(new ReadableStream({ cancel() { cancelled = true; } }), { status: 402 }));
  assert.deepEqual(await setup.provider.execute(request), spendBlocked);
  assert.equal(cancelled, true);
});

const SCHEMAS = { mail: MAIL_OUTPUT_SCHEMA, seisaku: SEISAKU_OUTPUT_SCHEMA, youroku: YOUROKU_OUTPUT_SCHEMA, geki: GEKI_OUTPUT_SCHEMA, kotoba: KOTOBA_OUTPUT_SCHEMA, otayori: OTAYORI_OUTPUT_SCHEMA, denwa: DENWA_OUTPUT_SCHEMA, hiyari: HIYARI_OUTPUT_SCHEMA, asobi: ASOBI_OUTPUT_SCHEMA, hattatsu: HATTATSU_OUTPUT_SCHEMA, ehon: EHON_OUTPUT_SCHEMA };
const SUPPORTED_KEYWORDS = new Set(["type", "enum", "required", "additionalProperties", "properties", "items", "minItems"]);

function assertSameShape(converted, source, path) {
  assert.deepEqual(Object.keys(converted).filter((keyword) => !SUPPORTED_KEYWORDS.has(keyword)), [], path);
  for (const keyword of ["type", "enum", "required", "additionalProperties"]) assert.deepEqual(converted[keyword], source[keyword], `${path}.${keyword}`);
  assert.ok(converted.minItems === undefined || converted.minItems === 0 || converted.minItems === 1, path);
  if (source.type === "object") {
    assert.equal(converted.additionalProperties, false, path);
    assert.deepEqual(Object.keys(converted.properties), Object.keys(source.properties), path);
    for (const [name, property] of Object.entries(source.properties)) assertSameShape(converted.properties[name], property, `${path}.${name}`);
  }
  if (source.type === "array") assertSameShape(converted.items, source.items, `${path}[]`);
}

test("T-AI-01 文章の全機能の出力の形は、項目を1つも落とさず、Claude が受け付ける指定だけになる", () => {
  assert.deepEqual(Object.keys(SCHEMAS).sort(), [...TEXT_FEATURE_IDS].sort());
  for (const [featureId, schema] of Object.entries(SCHEMAS)) assertSameShape(claudeOutputSchema(schema), schema, featureId);
  assert.deepEqual(claudeOutputSchema({ type: "array", minItems: 3, maxItems: 5, items: { type: "integer", minimum: 1, maximum: 9 } }), { type: "array", minItems: 1, items: { type: "integer" } });
  assert.deepEqual(claudeOutputSchema({ type: "array", minItems: 0, items: { type: "string" } }), { type: "array", minItems: 0, items: { type: "string" } });
});

test("T-AI-01 知らない指定が出力の形に増えたら、黙って落とさず、送らずに失敗にする", async () => {
  for (const schema of [{ type: "string", pattern: "^a" }, { type: "object", properties: { a: { anyOf: [] } } }, { type: "array", items: { $ref: "#" } }, null, []]) {
    assert.equal(claudeOutputSchema(schema), null);
  }
  const setup = adapter(message([text("{}")]));
  assert.deepEqual(await setup.provider.execute({ ...request, outputSchema: { type: "string", pattern: "^a" } }), { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" });
  assert.equal(setup.calls.length, 0);
});

const FEATURES = [
  ["mail", mailInputToWire, MAIL_REPLY_FIXTURES], ["seisaku", seisakuInputToWire, SEISAKU_FIXTURES],
  ["youroku", yourokuInputToWire, YOUROKU_FIXTURES], ["geki", gekiInputToWire, GEKI_FIXTURES],
  ["kotoba", kotobaInputToWire, KOTOBA_FIXTURES],
  ["otayori", otayoriInputToWire, OTAYORI_FIXTURES],
  ["denwa", denwaInputToWire, DENWA_FIXTURES],
  ["hiyari", hiyariInputToWire, HIYARI_FIXTURES],
  ["asobi", asobiInputToWire, ASOBI_FIXTURES],
  ["hattatsu", hattatsuInputToWire, HATTATSU_FIXTURES],
];

test("T-AI-01 検索しない文章の全機能は、自分の出力の形を付けて送り、返った JSON を完成として返す", async () => {
  assert.deepEqual([...FEATURES.map(([featureId]) => featureId), ...SEARCHED_TEXT_FEATURE_IDS].sort(), [...TEXT_FEATURE_IDS].sort());
  for (const [featureId, toWire, [fixture]] of FEATURES) {
    const setup = adapter(message([text(JSON.stringify(fixture.draft))]));
    const result = await executeTextFeature({ featureId, runId: `run-${featureId}`, body: toWire(fixture.input), provider: setup.provider, attemptNumber: 1 });
    assert.deepEqual(result, { kind: "succeeded", output: JSON.stringify(fixture.draft), delivery: "complete" }, featureId);
    assert.equal(setup.calls.length, 1);
    assert.deepEqual(JSON.parse(setup.calls[0][1].body).output_config.format, { type: "json_schema", schema: claudeOutputSchema(SCHEMAS[featureId]) });
  }
});

test("T-AI-01 送る形から外した長さや件数の制約は、受け取った後に機能の側で必ず調べる", async () => {
  const [fixture] = MAIL_REPLY_FIXTURES;
  const tooLong = { ...fixture.draft, subject: "あ".repeat(MAIL_OUTPUT_SCHEMA.properties.subject.maxLength + 1) };
  const setup = adapter(message([text(JSON.stringify(tooLong))]));
  const result = await executeTextFeature({ featureId: "mail", runId: "run-too-long", body: mailInputToWire(fixture.input), provider: setup.provider, attemptNumber: 1 });
  assert.equal(result.kind, "repairable_failure");
});
