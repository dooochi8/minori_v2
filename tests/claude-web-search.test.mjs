import assert from "node:assert/strict";
import { after, mock, test } from "node:test";

import { ProviderApiKey } from "../apps/api/dist/domain/ai-keys/encryption.js";
import { createClaudeTextAdapter } from "../apps/api/dist/domain/ai/provider-adapter.js";
import { normalizeProviderResult } from "../apps/api/dist/domain/ai/provider.js";

const network = mock.method(globalThis, "fetch", async () => { throw new Error("real network forbidden"); });
after(() => assert.equal(network.mock.callCount(), 0));

const MODEL = "claude-haiku-5-5";
const RETRIEVED_AT = "2026-12-30T00:15:00.000Z";
const SCHEMA = { type: "object", required: ["url"], properties: { url: { type: "string" } }, additionalProperties: false };
const request = { runId: "run-search", attemptNumber: 1, input: "絵本を探す", maxOutputTokens: 1024, outputSchema: SCHEMA, search: { maxSearches: 3 } };
const USAGE = { input_tokens: 6_000, output_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global", server_tool_use: { web_search_requests: 1 } };
const metered = { inputTokens: 6_000, outputTokens: 900, regionalRate: false, webSearches: 1 };
const invalid = { kind: "acceptance_unknown", errorCode: "provider_result_invalid" };
const searchFailed = { kind: "repairable_failure", reason: "temporary_failure", usage: metered };

const text = (value, citations = null) => ({ type: "text", text: value, citations });
const search = (id = "srvtoolu_1") => ({ type: "server_tool_use", id, name: "web_search", input: { query: "雨の絵本" } });
const hit = (url, title = "絵本の紹介") => ({ type: "web_search_result", url, title, encrypted_content: "ZW5jcnlwdGVk", page_age: null });
const results = (content, id = "srvtoolu_1") => ({ type: "web_search_tool_result", tool_use_id: id, content });
const failure = (error_code, id) => results({ type: "web_search_tool_result_error", error_code }, id);
const cite = (url, cited_text) => ({ type: "web_search_result_location", url, title: "絵本の紹介", encrypted_index: "aW5kZXg", cited_text });
const message = (content, stop_reason = "end_turn", extra = {}) => ({ id: "msg_1", type: "message", role: "assistant", model: MODEL, content, stop_reason, usage: USAGE, ...extra });
const claudeError = (status, type, errorMessage = "synthetic") => Response.json({ type: "error", error: { type, message: errorMessage } }, { status });
const saved = (url, cited_texts = [], title = "絵本の紹介") => ({ url, title, retrieved_at: RETRIEVED_AT, cited_texts });

function adapter(...replies) {
  const bodies = [];
  const connect = (timeoutMs) => createClaudeTextAdapter({
    apiKey: new ProviderApiKey("synthetic-key"), modelId: MODEL, timeoutMs, now: () => RETRIEVED_AT,
    fetch: async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      const reply = replies[Math.min(bodies.length, replies.length) - 1];
      return reply instanceof Response ? reply : typeof reply === "function" ? reply() : Response.json(reply);
    },
  });
  return { bodies, execute: (change = {}, timeoutMs = 30_000) => connect(timeoutMs).execute({ ...request, ...change }) };
}

test("T-SEARCH-01 検索を頼んだときだけ、版と回数の上限を固定した検索の道具を渡す", async () => {
  const setup = adapter(message([text("{}")]));
  await setup.execute({ search: undefined });
  await setup.execute();
  assert.equal(Object.hasOwn(setup.bodies[0], "tools"), false);
  assert.deepEqual(setup.bodies[1].tools, [{ type: "web_search_20250305", name: "web_search", max_uses: 3, user_location: { type: "approximate", timezone: "Asia/Tokyo" } }]);
  assert.equal(Object.hasOwn(setup.bodies[1], "tool_choice"), false);
  assert.deepEqual(setup.bodies[1].output_config.format, { type: "json_schema", schema: SCHEMA });
});

test("T-SEARCH-01 検索の回数の上限が正の整数でない依頼は送らない", async () => {
  const setup = adapter(message([text("{}")]));
  for (const maxSearches of [0, -1, 1.5, NaN, "3"]) {
    assert.deepEqual(await setup.execute({ search: { maxSearches } }), { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" });
  }
  assert.equal(setup.bodies.length, 0);
});

test("T-SEARCH-01 検索した URL・タイトル・取得時刻を残し、開けない URL と重なりを除き、最後の本文を結果にする", async () => {
  const long = "あ".repeat(301);
  const setup = adapter(message([
    text("調べます。"), search(), results([hit("https://a.example"), hit("https://a.example/"), hit("javascript:alert(1)"), hit("https://b.example/", "")]),
    text("もう1回調べます。"), search("srvtoolu_2"), results([hit("https://c.example/", ` ${long} `)], "srvtoolu_2"), text("前置き"), text('{"url":"https://a.example/"}'),
  ]));
  const result = await setup.execute();
  assert.deepEqual(result, {
    kind: "succeeded", delivery: "complete", output: '{"url":"https://a.example/"}', usage: metered,
    sources: [saved("https://a.example/"), saved("https://b.example/", [], "https://b.example/"), saved("https://c.example/", [], "あ".repeat(300))],
  });
  assert.deepEqual(normalizeProviderResult(result).sources, result.sources);
});

test("T-SEARCH-01 形を決めない文章では、検索のあとの文をつなぎ、引用した箇所を出典に残す", async () => {
  const setup = adapter(message([
    text("調べます。"), search(), results([hit("https://a.example/"), hit("https://b.example/")]),
    text("この本は"), text("2020年の本です", [cite("https://a.example/", "2020年刊"), cite("https://a.example/", "2020年刊"), cite("https://unknown.example/", "別"), { type: "char_location", cited_text: "別" }, null]), text("。"),
  ]));
  const result = await setup.execute({ outputSchema: null });
  assert.equal(result.output, "この本は2020年の本です。");
  assert.deepEqual(result.sources, [saved("https://a.example/", ["2020年刊"]), saved("https://b.example/")]);
});

test("T-SEARCH-01 検索しなかった・見つからなかった・検索できなかったを取り違えない", async () => {
  const answer = text("{}");
  for (const [name, content, expected] of [
    ["検索しなかった", [answer], { kind: "succeeded", output: "{}", delivery: "complete", usage: metered }],
    ["見つからなかった", [search(), results([]), answer], { kind: "succeeded", output: "{}", delivery: "complete", sources: [], usage: metered }],
    ...["too_many_requests", "invalid_tool_input", "max_uses_exceeded", "query_too_long", "request_too_large", "unavailable", "new_code"].map((code) => [code, [search(), failure(code), answer], searchFailed]),
    ["結果が返らない検索", [search(), answer], searchFailed],
    ["失敗のあとに成功", [search(), failure("unavailable"), search("srvtoolu_2"), results([hit("https://a.example/")], "srvtoolu_2"), answer], { kind: "succeeded", output: "{}", delivery: "complete", sources: [saved("https://a.example/")], usage: metered }],
    ["検索のあとに答えがない", [answer, search(), results([hit("https://a.example/")])], { kind: "repairable_failure", reason: "empty_output", usage: metered }],
    ["呼んでいない検索の結果", [results([hit("https://a.example/")]), answer], invalid],
    ["結果の形が違う", [search(), results("text"), answer], invalid],
    ["結果の中身の形が違う", [search(), results([{ type: "other" }]), answer], invalid],
    ["頼んでいない道具", [{ ...search(), name: "web_fetch" }, answer], invalid],
  ]) assert.deepEqual(await adapter(message(content)).execute(), expected, name);
});

test("T-SEARCH-01 OFF の依頼に検索の部品が返ったら、成功にしない", async () => {
  const setup = adapter(message([search(), results([hit("https://a.example/")]), text("{}")]));
  assert.deepEqual(await setup.execute({ search: undefined }), invalid);
});

test("T-SEARCH-01 園の管理者が検索を無効にしていたら、キーの失敗と混ぜずに失敗にする", async () => {
  const rejected = (errorCode) => ({ kind: "permanent_failure", errorCode, uncharged: "provider_rejected_request" });
  const disabled = () => claudeError(400, "invalid_request_error", "Web search is not enabled for this organization.");
  assert.deepEqual(await adapter(disabled).execute(), rejected("forbidden"));
  assert.deepEqual(await adapter(disabled).execute({ search: undefined }), rejected("invalid_request"));
  assert.deepEqual(await adapter(() => claudeError(400, "invalid_request_error", "tools.0: web_search_20250305 is not supported")).execute(), rejected("invalid_request"));
});

const paused = message([text("調べます。"), search(), results([hit("https://a.example/")])], "pause_turn");
const finished = message([text('{"url":"https://a.example/"}')], "end_turn", { usage: { ...USAGE, server_tool_use: null } });

test("T-SEARCH-01 途中で止まった検索は、受け取った内容をそのまま足して続け、出典と使用量を合わせる", async () => {
  const setup = adapter(paused, finished);
  assert.deepEqual(await setup.execute(), {
    kind: "succeeded", delivery: "complete", output: '{"url":"https://a.example/"}', sources: [saved("https://a.example/")],
    usage: { inputTokens: 12_000, outputTokens: 1_800, regionalRate: false, webSearches: 1 },
  });
  assert.equal(setup.bodies.length, 2);
  assert.deepEqual(setup.bodies[1], { ...setup.bodies[0], messages: [...setup.bodies[0].messages, { role: "assistant", content: paused.content }] });
});

test("T-SEARCH-01 続けても終わらない検索は3回の送信で止め、失敗にして使った分を残す", async () => {
  const setup = adapter(paused);
  assert.deepEqual(await setup.execute(), { kind: "repairable_failure", reason: "temporary_failure", usage: { inputTokens: 18_000, outputTokens: 2_700, regionalRate: false, webSearches: 3 } });
  assert.deepEqual(setup.bodies.map(({ messages }) => messages.length), [1, 2, 3]);
});

test("T-SEARCH-01 続きの送信が断られても、先に使った分を0円にしない", async () => {
  const busy = () => claudeError(429, "rate_limit_error");
  assert.deepEqual(await adapter(paused, busy).execute(), searchFailed);
  assert.deepEqual(await adapter({ ...paused, usage: null }, busy).execute(), { kind: "repairable_failure", reason: "temporary_failure" });
  assert.deepEqual(await adapter(paused, () => claudeError(401, "authentication_error")).execute(), { kind: "permanent_failure", errorCode: "forbidden", keyFailure: "key_rejected", usage: metered });
  assert.deepEqual(await adapter(paused, () => claudeError(500, "api_error")).execute(), { kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" });
  const unreadable = await adapter({ ...paused, usage: null }, finished).execute();
  assert.deepEqual([unreadable.kind, Object.hasOwn(unreadable, "usage")], ["succeeded", false]);
});

test("T-COST-01 途中の送信が割増の場所で動いたら、続きが違っても合計に割増を残す", async () => {
  const regional = { ...paused, usage: { ...USAGE, inference_geo: "us" } };
  assert.equal((await adapter(regional, finished).execute()).usage.regionalRate, true);
});

test("送る前の処理に時間がかかっても、最初の送信は決めた時間いっぱいまで待つ", async (t) => {
  let now = 0;
  t.mock.method(performance, "now", () => (now += 5));
  const { mock: timer } = t.mock.method(globalThis, "setTimeout", () => 0);
  await adapter(message([text("{}")])).execute({}, 30_000);
  assert.equal(timer.calls[0].arguments[1], 30_000);
});

test("T-SEARCH-01 時間の上限は続きの送信を含めて1回分だけにする", async () => {
  const slowly = (reply) => () => new Promise((resolve) => { setTimeout(() => resolve(Response.json(reply)), 60); });
  const setup = adapter(slowly(paused), slowly(paused), slowly(finished));
  assert.deepEqual(await setup.execute({}, 100), { kind: "acceptance_unknown", errorCode: "provider_timeout" });
});

test("T-SEARCH-01 検索した応答は4MiBまで読み、検索しない応答は1MiBで止める", async () => {
  const sized = (bytes) => message([search(), results([{ ...hit("https://a.example/"), encrypted_content: "a".repeat(bytes) }]), text("{}")]);
  const long = (bytes) => message([text("a".repeat(bytes))]);
  assert.equal((await adapter(sized(2 * 1024 * 1024)).execute()).kind, "succeeded");
  assert.deepEqual(await adapter(sized(4 * 1024 * 1024)).execute(), invalid);
  assert.deepEqual(await adapter(long(1024 * 1024)).execute({ search: undefined }), invalid);
});

test("T-COST-01 検索の回数が読めない応答では、使用量を渡さず上限の見積もりにまかせる", async () => {
  const usageOf = async (server_tool_use) => (await adapter(message([text("{}")], "end_turn", { usage: { ...USAGE, server_tool_use } })).execute()).usage;
  assert.equal((await usageOf({ web_search_requests: 2 })).webSearches, 2);
  assert.equal((await usageOf(null)).webSearches, 0);
  assert.equal((await usageOf({})).webSearches, 0);
  for (const broken of [[], "1", { web_search_requests: -1 }, { web_search_requests: "1" }]) assert.equal(await usageOf(broken), undefined);
});

test("T-SEARCH-01 同じ依頼を2回送っても、前の検索結果を使い回さない", async () => {
  const found = (url) => message([search(), results([hit(url)]), text("{}")]);
  const setup = adapter(found("https://first.example/"), found("https://second.example/"));
  const sourcesOf = async () => (await setup.execute()).sources.map(({ url }) => url);
  assert.deepEqual([await sourcesOf(), await sourcesOf()], [["https://first.example/"], ["https://second.example/"]]);
  assert.equal(setup.bodies.length, 2);
});
