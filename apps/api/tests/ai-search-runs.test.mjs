import assert from "node:assert/strict";
import test from "node:test";

import { SEARCH_MODES, decodeSearchedOutput, readSearchedDraft } from "@minori/contracts";

import { textRunView } from "../../client/dist/types/app/text-generation/run-view.js";
import { parseAiRunResponse } from "../../client/dist/types/app/ai-results/model.js";
import { TEXT_FEATURES } from "../dist/domain/ai/text-features.js";
import { defineTextFeature } from "../dist/domain/ai/text-run.js";
import { WORKER_FEATURES } from "../dist/domain/ai/worker-providers.js";
import { featureConfig, organizationId, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { OTHER_GARDEN, createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const FEATURE = "kotoba";
const MODEL = "claude-haiku-5-5";
const CLAUDE_KEYS = { [organizationId]: "sk-ant-garden-a", [OTHER_GARDEN]: "sk-ant-garden-b" };
const BOOK = { title: "あめのひのえほん", url: "https://books.example/rain" };
const RUN_COPY = Object.fromEntries(["checking", "running", "empty", "refused", "failed", "cancelled", "draft", "unreadableDraft", "unknownEnding"].map((key) => [key, `画面：${key}`]));

const parseOutput = (output) => {
  let draft;
  try { draft = JSON.parse(output); } catch { return { kind: "schema_invalid" }; }
  return Array.isArray(draft?.books) ? { kind: "draft", draft } : { kind: "schema_invalid" };
};
const reader = {
  parseOutput,
  confirmCited: ({ books }, sourceOf) => books.every(({ url }) => sourceOf(url) !== null) ? { books: books.map((book) => ({ ...book, url: sourceOf(book.url).url })) } : null,
};
const searchFeature = defineTextFeature({
  ...reader,
  parseInput: (body) => (SEARCH_MODES.includes(body?.search_mode) ? { kind: "accepted", value: body } : { kind: "rejected" }),
  renderPrompt: () => "雨の日の絵本を1冊すすめる",
  outputSchema: {
    type: "object", required: ["books"], additionalProperties: false,
    properties: { books: { type: "array", items: { type: "object", required: ["title", "url"], additionalProperties: false, properties: { title: { type: "string" }, url: { type: "string" } } } } },
  },
  satisfiesConstraints: () => true,
  maxOutputTokens: 1024,
  search: { mode: ({ search_mode: mode }) => mode, maxSearches: 3, confirmCited: reader.confirmCited },
});

const search = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "雨の日 絵本" } };
const found = (...hits) => ({ type: "web_search_tool_result", tool_use_id: search.id, content: hits.map(({ url, title }) => ({ type: "web_search_result", url, title, encrypted_content: "ZW5j" })) });
const searchError = (error_code) => ({ type: "web_search_tool_result", tool_use_id: search.id, content: { type: "web_search_tool_result_error", error_code } });
const books = (...list) => ({ type: "text", text: JSON.stringify({ books: list }) });
const message = (content, searches) => Response.json({
  id: "msg_1", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn", content,
  usage: { input_tokens: 10_000, output_tokens: 1_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global", ...(searches === undefined ? {} : { server_tool_use: { web_search_requests: searches } }) },
});
const TOKEN_COST = 225_000;
const ONE_SEARCH_COST = 1_500_000;

async function createSearchGardens(t, config = {}) {
  t.mock.property(TEXT_FEATURES, FEATURE, searchFeature);
  t.mock.property(WORKER_FEATURES, FEATURE, { ...WORKER_FEATURES[FEATURE], validateInput: searchFeature.acceptsInput, maxOutputTokens: searchFeature.maxOutputTokens, search: searchFeature.search });
  const garden = await createGardens(t, {
    AI_PUBLISHED_FEATURES: FEATURE,
    AI_FEATURE_CONFIG: JSON.stringify({ [FEATURE]: featureConfig({ providerId: "claude", modelId: MODEL, reservedProviderCostJpyMicros: 100_000_000, providerCostJpyMicrosLimit: 5_000_000_000, ...config }) }),
  });
  const addOwner = async (email, gardenId = organizationId) => {
    const cookie = await garden.addOwner(email, gardenId);
    await garden.addKey(gardenId, { provider: "anthropic", apiKey: CLAUDE_KEYS[gardenId] });
    return cookie;
  };
  const submit = (cookie, mode, gardenId = organizationId) => garden.submit(cookie, { gardenId, featureId: FEATURE, input: { search_mode: mode } });
  return {
    ...garden, addOwner, submit,
    async run(cookie, mode, gardenId = organizationId) {
      const runId = await runIdOf(await submit(cookie, mode, gardenId));
      await garden.settle();
      const { user_id: userId } = await garden.database.prepare("SELECT user_id FROM ai_runs WHERE id = ?").bind(runId).first();
      const response = await (await garden.call(`/api/v1/ai-runs/${runId}`, { cookie })).json();
      const run = parseAiRunResponse(response, runId, gardenId, userId);
      const readDraft = (content) => {
        const stored = decodeSearchedOutput(content);
        const parsed = stored === null ? null : readSearchedDraft(stored, reader);
        return parsed?.kind === "draft" ? parsed : null;
      };
      return { runId, code: run.outcome.code, stored: response.result === null ? null : decodeSearchedOutput(response.result.content), screen: textRunView({ kind: "ready", run }, { featureId: FEATURE, copy: RUN_COPY, readDraft }) };
    },
    lines: async (runId) => (await garden.database.prepare(`SELECT unit_type, quantity FROM usage_ledger_quantities
      WHERE ledger_entry_id IN (SELECT entry_id FROM usage_ledger WHERE run_id = ?1 AND kind = 'provider_cost') ORDER BY line_index`).bind(runId).all()).results.map(({ unit_type: unit, quantity }) => [unit, quantity]),
  };
}

test("T-SEARCH-01 T-COST-01 ON では検索した URL・タイトル・取得時刻を保存し、画面の出典と一致し、検索の費用を同じ Attempt に記録する", async (t) => {
  const garden = await createSearchGardens(t);
  const cookie = await garden.addOwner("search-on@example.test");
  const requests = stubFetch(t, () => message([search, found(BOOK, { url: "https://other.example/", title: "ほかの本" }), books(BOOK)], 1));
  const startedAt = new Date().toISOString();
  const { runId, stored, screen } = await garden.run(cookie, "on");
  assert.equal(JSON.parse(requests[0].body).tools[0].max_uses, 3);
  assert.match(JSON.parse(requests[0].body).messages[0].content, /必ずウェブを検索し/u);
  assert.deepEqual(stored.sources.map(({ url, title, cited_texts: citedTexts }) => ({ url, title, citedTexts })), [{ ...BOOK, citedTexts: [] }, { url: "https://other.example/", title: "ほかの本", citedTexts: [] }]);
  for (const { retrieved_at: retrievedAt } of stored.sources) assert.ok(retrievedAt >= startedAt && retrievedAt <= new Date().toISOString(), retrievedAt);
  assert.equal(screen.kind, "draft");
  assert.deepEqual(screen.draft, { kind: "draft", draft: { books: [BOOK] }, sources: stored.sources });
  assert.deepEqual(await garden.outcome(runId), { run: "succeeded", code: null, reservation: "settled", consumed: 2, cost: TOKEN_COST + ONE_SEARCH_COST });
  assert.deepEqual(await garden.lines(runId), [["input_token", 10_000], ["output_token", 1_000], ["web_search", 1]]);
});

test("T-SEARCH-01 OFF では検索の道具を渡さず、検索の呼び出しも費用も0回で、出典を出さない", async (t) => {
  const garden = await createSearchGardens(t);
  const cookie = await garden.addOwner("search-off@example.test");
  const requests = stubFetch(t, () => message([books()]));
  const { runId, stored, screen } = await garden.run(cookie, "off");
  assert.equal(requests.length, 1);
  const body = JSON.parse(requests[0].body);
  assert.deepEqual([body.tools, body.messages], [undefined, [{ role: "user", content: "雨の日の絵本を1冊すすめる\n今回はウェブを検索しない。最新の情報だと言い切らず、URLを書かない。" }]]);
  assert.deepEqual([stored.sources, screen.draft.sources], [null, null]);
  assert.deepEqual(await garden.lines(runId), [["input_token", 10_000], ["output_token", 1_000]]);
  assert.equal((await garden.ledger(runId)).cost, TOKEN_COST);
});

test("T-SEARCH-01 自動では検索しなくても完成するが、検索していない本の URL を出典にすると失敗になる", async (t) => {
  const garden = await createSearchGardens(t);
  const cookie = await garden.addOwner("search-auto@example.test");
  let content = [books()];
  const requests = stubFetch(t, () => message(content, 0));
  const plain = await garden.run(cookie, "auto");
  assert.equal(JSON.parse(requests[0].body).tools.length, 1);
  assert.deepEqual([plain.screen.kind, plain.stored.sources], ["draft", null]);
  content = [books(BOOK)];
  const invented = await garden.run(cookie, "auto");
  assert.deepEqual([invented.code, invented.screen, invented.stored], ["missing_citation", { kind: "failed", message: "画面：failed" }, null]);
});

test("T-SEARCH-01 ON で検索できなければ、答えが返っても画面に失敗を出し、本文と出典を残さない", async (t) => {
  const garden = await createSearchGardens(t);
  const cookie = await garden.addOwner("search-failed@example.test");
  const disabled = () => Response.json({ type: "error", error: { type: "invalid_request_error", message: "Web search is not enabled for this organization." } }, { status: 400 });
  let reply;
  stubFetch(t, () => reply());
  for (const [name, answer, code, cost] of [
    ["検索がエラーを返した", () => message([search, searchError("unavailable"), books(BOOK)], 0), "temporary_failure", TOKEN_COST],
    ["AI が検索しなかった", () => message([books()], 0), "missing_citation", TOKEN_COST],
    ["見つからない URL を書いた", () => message([search, found(BOOK), books({ ...BOOK, url: "https://made-up.example/" })], 1), "missing_citation", TOKEN_COST + ONE_SEARCH_COST],
    ["園の管理者が検索を無効にしている", disabled, "forbidden", 0],
  ]) {
    reply = answer;
    const run = await garden.run(cookie, "on");
    assert.deepEqual([run.code, run.screen, run.stored], [code, { kind: "failed", message: "画面：failed" }, null], name);
    assert.deepEqual(await garden.outcome(run.runId), { run: "failed", code, reservation: "released", consumed: 0, cost }, name);
    const { results } = await garden.database.prepare("SELECT content FROM ai_run_results WHERE run_id = ?").bind(run.runId).all();
    assert.deepEqual(results, [], name);
    assert.deepEqual(await garden.credential(), { status: "usable", failure: null }, name);
  }
});

test("T-SEARCH-01 ON でも、利用枠・一時停止・所属・キーの確認を越えて検索しない", async (t) => {
  const garden = await createSearchGardens(t, { userCreditLimit: 2 });
  const cookie = await garden.addOwner("search-limits@example.test");
  const requests = stubFetch(t, () => message([search, found(BOOK), books(BOOK)], 1));
  await garden.run(cookie, "on");
  const refused = async (label, status, code, gardenId) => {
    const response = await garden.submit(cookie, "on", gardenId);
    assert.deepEqual([response.status, (await response.json()).code, requests.length], [status, code, 1], label);
  };
  await refused("利用枠", 429, "QUOTA_EXCEEDED");
  await garden.database.prepare("INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES (?1, ?2, '試験', 'operator', 1)").bind(organizationId, FEATURE).run();
  await refused("一時停止", 403, "AI_FEATURE_SUSPENDED");
  await garden.database.prepare("DELETE FROM organization_feature_suspensions").run();
  await refused("所属していない園", 403, "ORGANIZATION_ACCESS_DENIED", "garden-unknown");
  await garden.database.prepare("DELETE FROM organization_ai_credentials").run();
  await refused("キーのない園", 403, "ORGANIZATION_AI_KEY_UNAVAILABLE");
});

test("T-SEARCH-01 2つの園が同じ入力で検索しても、結果を使い回さず、それぞれのキーで検索して自分の結果だけを保存する", async (t) => {
  const garden = await createSearchGardens(t);
  const cookies = { [organizationId]: await garden.addOwner("search-a@example.test"), [OTHER_GARDEN]: await garden.addOwner("search-b@example.test", OTHER_GARDEN) };
  const requests = stubFetch(t, (_url, init) => {
    const own = { ...BOOK, url: `https://books.example/${new Headers(init.headers).get("x-api-key")}` };
    return message([search, found(own), books(own)], 1);
  });
  for (const [gardenId, cookie] of Object.entries(cookies)) {
    const { stored } = await garden.run(cookie, "on", gardenId);
    assert.deepEqual(stored.sources.map(({ url }) => url), [`https://books.example/${CLAUDE_KEYS[gardenId]}`]);
  }
  assert.deepEqual(requests.map(({ key }) => key), Object.values(CLAUDE_KEYS));
});
