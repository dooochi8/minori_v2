import assert from "node:assert/strict";
import test from "node:test";

import { EHON_FIXTURES, savedTextDraft } from "@minori/contracts";

import { TEXT_FEATURES, featureConfig, imageConfig, organizationId, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { ENVIRONMENT_KEY, OTHER_GARDEN, captureLogs, createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const MESSAGES_URL = "https://api.anthropic.com/v1/messages";
const MODELS_URL = "https://api.anthropic.com/v1/models?limit=1";
const MODEL = "claude-sonnet-5-6";
const CLAUDE_KEYS = { [organizationId]: "sk-ant-garden-a-marker", [OTHER_GARDEN]: "sk-ant-garden-b-marker" };
const GOOGLE_KEY = "AQ.garden-a-google-marker";
const EXTERNAL_BODY_MARKER = "provider-error-body-marker";
const FEATURE_IDS = Object.keys(TEXT_FEATURES);
const MAIL_MAX_COST_JPY_MICROS = 31_426_650;
const GEKI_MAX_COST_JPY_MICROS = 43_253_850;
const METERED_COST_JPY_MICROS = 1_410_000;
const MAX_ESTIMATE = "anthropic-standard-2026-12-30-max-estimate";
const METERED = "anthropic-standard-2026-12-30";

const claudeConfig = (overrides = {}) => featureConfig({
  providerId: "claude", modelId: MODEL, reservedProviderCostJpyMicros: 50_000_000, providerCostJpyMicrosLimit: 50_000_000_000, userCreditLimit: 1_000, ...overrides,
});
const SEARCHED = { ehon: { reservedProviderCostJpyMicros: 200_000_000, pages: EHON_FIXTURES[0].pages, answer: { books: EHON_FIXTURES[0].books } } };
const ONE_SEARCH_COST_JPY_MICROS = 1_500_000;
const claudeEnv = () => ({
  AI_PUBLISHED_FEATURES: FEATURE_IDS.join(","),
  AI_FEATURE_CONFIG: JSON.stringify(Object.fromEntries(FEATURE_IDS.map((featureId) => {
    const searched = SEARCHED[featureId];
    return [featureId, claudeConfig(searched === undefined ? {} : { reservedProviderCostJpyMicros: searched.reservedProviderCostJpyMicros })];
  }))),
});
const usage = { input_tokens: 1200, output_tokens: 700, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global" };
const message = (content, extra = {}) => Response.json({
  id: "msg_synthetic", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn",
  content: [{ type: "text", text: content }], usage, ...extra,
}, { headers: { "request-id": "req_synthetic" } });
const claudeError = (status, type, extra = {}) => Response.json({ type: "error", error: { type, message: EXTERNAL_BODY_MARKER, ...extra } }, { status });
const draftOf = (featureId) => JSON.stringify(TEXT_FEATURES[featureId].draft);
const meteredCostOf = (featureId) => METERED_COST_JPY_MICROS + (SEARCHED[featureId] === undefined ? 0 : ONE_SEARCH_COST_JPY_MICROS);
function replyOf(featureId) {
  const searched = SEARCHED[featureId];
  if (searched === undefined) return message(draftOf(featureId));
  const search = { type: "server_tool_use", id: "srvtoolu_1", name: "web_search", input: { query: "絵本" } };
  const found = { type: "web_search_tool_result", tool_use_id: search.id, content: searched.pages.map(({ url, title }) => ({ type: "web_search_result", url, title, encrypted_content: "ZW5j" })) };
  return message("", { content: [search, found, { type: "text", text: JSON.stringify(searched.answer) }], usage: { ...usage, server_tool_use: { web_search_requests: 1 } } });
}
const addClaudeKey = (garden, gardenId = organizationId, overrides = {}) => garden.addKey(gardenId, { provider: "anthropic", apiKey: CLAUDE_KEYS[gardenId], ...overrides });
const usable = (failure) => ({ status: "usable", failure });
const needsCheck = { status: "needs_check", failure: "key_rejected" };

test("T-KEY-01 T-AI-01 文章の全機能は、その園の Claude のキーだけで送り、実際の使用量で精算し、キーをどこにも残さない", async (t) => {
  const logs = captureLogs(t);
  const garden = await createGardens(t, { ...claudeEnv(), ANTHROPIC_API_KEY: ENVIRONMENT_KEY });
  const cookies = {
    [organizationId]: await garden.addOwner("claude-runs-a@example.test"),
    [OTHER_GARDEN]: await garden.addOwner("claude-runs-b@example.test", OTHER_GARDEN),
  };
  for (const gardenId of Object.keys(CLAUDE_KEYS)) await addClaudeKey(garden, gardenId);
  await garden.addKey(organizationId, { provider: "google", apiKey: GOOGLE_KEY });
  let featureId;
  const requests = stubFetch(t, () => replyOf(featureId));
  const responses = [];
  for (const gardenId of Object.keys(CLAUDE_KEYS)) {
    for (featureId of FEATURE_IDS) {
      const runId = await runIdOf(await garden.submit(cookies[gardenId], { gardenId, featureId }));
      await garden.settle();
      assert.deepEqual(await garden.outcome(runId), { run: "succeeded", code: null, reservation: "settled", consumed: 2, cost: meteredCostOf(featureId) }, featureId);
      assert.deepEqual(await garden.ledger(runId), {
        provider_id: "claude", model_id: MODEL, pricing_version: METERED, fx_version: "provisional-150-jpy-per-usd", cost: meteredCostOf(featureId),
      });
      const response = await garden.call(`/api/v1/ai-runs/${runId}`, { cookie: cookies[gardenId] });
      const body = await response.text();
      assert.deepEqual(JSON.parse(savedTextDraft(featureId, JSON.parse(body).result.content)), TEXT_FEATURES[featureId].draft);
      responses.push(body);
    }
  }
  assert.deepEqual(requests.map(({ url, key }) => [url, key]), Object.values(CLAUDE_KEYS).flatMap((key) => FEATURE_IDS.map(() => [MESSAGES_URL, key])));
  const everywhere = [...responses, ...logs, await garden.storedText()].join("\n");
  for (const key of [...Object.values(CLAUDE_KEYS), GOOGLE_KEY, ENVIRONMENT_KEY]) assert.equal(everywhere.includes(key), false);
});

test("T-KEY-01 Google のキーだけの園は、Claude を使う文章の機能を受け付けず、送信もしない", async (t) => {
  const garden = await createGardens(t, claudeEnv());
  const cookie = await garden.addOwner("claude-google-only@example.test");
  await garden.addKey(organizationId, { provider: "google", apiKey: GOOGLE_KEY });
  const requests = stubFetch(t, () => message("{}"));
  for (const featureId of FEATURE_IDS) {
    const response = await garden.submit(cookie, { featureId });
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "ORGANIZATION_AI_KEY_UNAVAILABLE");
  }
  assert.deepEqual(await garden.counts(), { runs: 0, reservations: 0 });
  assert.deepEqual(requests, []);
});

const FAILED = { run: "failed", reservation: "released", consumed: 0 };
const CLAUDE_REPLIES = [
  { name: "キーが無効", reply: () => claudeError(401, "authentication_error"), code: "forbidden", cost: 0, credential: needsCheck },
  { name: "残高切れ", reply: () => claudeError(402, "billing_error"), code: "quota_exhausted", cost: 0, credential: usable("billing_blocked") },
  { name: "園が決めた支出の上限", reply: () => claudeError(400, "invalid_request_error", { message: "You have reached your specified API usage limits. You will regain access on 2027-01-01." }), code: "quota_exhausted", cost: 0, credential: usable("billing_blocked") },
  { name: "月の利用枠の上限", reply: () => claudeError(429, "rate_limit_error", { details: { error_code: "enforced_spend_limit_reached" } }), code: "quota_exhausted", cost: 0, credential: usable("billing_blocked") },
  { name: "権限がなく、確かめ直しは通る", reply: () => claudeError(403, "permission_error"), models: () => Response.json({ data: [{ type: "model", id: MODEL }], has_more: false }), code: "forbidden", cost: 0, credential: usable("permission_denied") },
  { name: "モデルが使えない", reply: () => claudeError(404, "not_found_error"), code: "unsupported_model", cost: 0, credential: usable("model_unavailable") },
  { name: "混雑", reply: () => claudeError(429, "rate_limit_error"), code: "temporary_failure", cost: 0, credential: usable(null) },
  { name: "事業者全体の混雑", reply: () => claudeError(529, "overloaded_error"), code: "temporary_failure", cost: 0, credential: usable(null) },
  { name: "入力の誤り", reply: () => claudeError(400, "invalid_request_error"), code: "invalid_request", cost: 0, credential: usable(null) },
  { name: "出力の打ち切り", reply: () => message('{"subject":', { stop_reason: "max_tokens" }), code: "constraint_violation", cost: METERED_COST_JPY_MICROS, credential: usable(null) },
  { name: "決まった形を守れない", reply: () => message("{", { stop_reason: "schema_enforcement_failed" }), code: "schema_invalid", cost: METERED_COST_JPY_MICROS, credential: usable(null) },
  { name: "形は正しいが契約に合わない", reply: () => message('{"subject":"件名だけ"}'), code: "schema_invalid", cost: METERED_COST_JPY_MICROS, credential: usable(null) },
  { name: "拒否", reply: () => message("途中の本文", { stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: EXTERNAL_BODY_MARKER } }), code: "provider_refusal", cost: METERED_COST_JPY_MICROS, credential: usable(null) },
  { name: "使用量の無い打ち切り", reply: () => message("{", { stop_reason: "max_tokens", usage: null }), code: "constraint_violation", cost: MAIL_MAX_COST_JPY_MICROS, credential: usable(null) },
];

test("T-RETRY-01 T-KEY-01 Claude の失敗ごとに、理由・クレジット・原価・キーの状態が ADR-054 の表どおりになり、本文をどこにも残さない", async (t) => {
  const logs = captureLogs(t);
  const garden = await createGardens(t, claudeEnv());
  const cookie = await garden.addOwner("claude-failures@example.test");
  let current;
  const requests = stubFetch(t, (url) => String(url) === MODELS_URL ? current.models() : current.reply());
  for (const scenario of CLAUDE_REPLIES) {
    current = scenario;
    await addClaudeKey(garden);
    requests.length = 0;
    const runId = await runIdOf(await garden.submit(cookie, { featureId: "mail" }));
    await garden.settle();
    assert.deepEqual(await garden.outcome(runId), { ...FAILED, code: scenario.code, cost: scenario.cost }, scenario.name);
    assert.deepEqual(await garden.credential(), scenario.credential, scenario.name);
    assert.deepEqual(requests.map(({ url }) => url), scenario.models === undefined ? [MESSAGES_URL] : [MESSAGES_URL, MODELS_URL], scenario.name);
    await garden.database.prepare("DELETE FROM organization_ai_credentials").run();
  }
  assert.equal([...logs, await garden.storedText()].join("\n").includes(EXTERNAL_BODY_MARKER), false);
});

test("T-RETRY-01 Claude の障害・時間切れ・壊れた応答は受付が不明のまま残し、再送せず、キーの状態を変えない", async (t) => {
  const garden = await createGardens(t, claudeEnv());
  const cookie = await garden.addOwner("claude-outage@example.test");
  await addClaudeKey(garden);
  const replies = [
    () => claudeError(500, "api_error"), () => claudeError(504, "timeout_error"), () => new Response(null, { status: 529 }),
    () => message("{}", { stop_reason: "tool_use" }), () => { throw new TypeError("network"); },
  ];
  const requests = stubFetch(t, () => replies[requests.length - 1]());
  for (const _reply of replies) {
    const runId = await runIdOf(await garden.submit(cookie, { featureId: "mail" }));
    await garden.settle();
    await garden.scheduled();
    assert.deepEqual(await garden.runState(runId), { run: "running", reservation: "reconcile", reserved: 2, consumed: 0 });
  }
  assert.equal(requests.length, replies.length);
  assert.deepEqual(await garden.credential(), usable(null));
});

test("T-COST-01 使用量を返さない成功は、機能ごとの上限の見積もりで記録する", async (t) => {
  const garden = await createGardens(t, claudeEnv());
  const cookie = await garden.addOwner("claude-no-usage@example.test");
  await addClaudeKey(garden);
  let featureId;
  stubFetch(t, () => message(draftOf(featureId), { usage: null }));
  for (const [id, cost] of [["mail", MAIL_MAX_COST_JPY_MICROS], ["geki", GEKI_MAX_COST_JPY_MICROS]]) {
    featureId = id;
    const runId = await runIdOf(await garden.submit(cookie, { featureId }));
    await garden.settle();
    const { pricing_version: pricingVersion, cost: recorded } = await garden.ledger(runId);
    assert.deepEqual([pricingVersion, recorded], [MAX_ESTIMATE, cost]);
  }
});

test("T-COST-01 実際の原価が予約額を超えて返っても、Run を止めず、超えた額をそのまま記録する", async (t) => {
  const garden = await createGardens(t, claudeEnv());
  const cookie = await garden.addOwner("claude-over-estimate@example.test");
  await addClaudeKey(garden);
  stubFetch(t, () => message(draftOf("mail"), { usage: { ...usage, input_tokens: 200_000, output_tokens: 10_000 } }));
  const runId = await runIdOf(await garden.submit(cookie, { featureId: "mail" }));
  await garden.settle();
  assert.deepEqual(await garden.outcome(runId), { run: "succeeded", code: null, reservation: "settled", consumed: 2, cost: 75_000_000 });
});

const mailOnly = (config, env = {}) => ({ AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: config }), ...env });

test("T-COST-01 Claude の予約額は、上限の見積もりと同じ額なら受け付け、1円の100万分の1でも足りなければ閉じる", async (t) => {
  const exact = await createGardens(t, mailOnly(claudeConfig({ reservedProviderCostJpyMicros: MAIL_MAX_COST_JPY_MICROS })));
  assert.deepEqual(await exact.available(await exact.addOwner("claude-exact@example.test")), ["mail"]);
});

for (const [name, env] of Object.entries({
  "予約額が上限の見積もりより小さい": mailOnly(claudeConfig({ reservedProviderCostJpyMicros: MAIL_MAX_COST_JPY_MICROS - 1 })),
  "価格表に無いモデルを指定した": mailOnly(claudeConfig({ modelId: "claude-opus-5-5" })),
  "本番の環境で Claude を指定した": mailOnly(claudeConfig(), { APP_ENV: "production" }),
  "画像の機能に Claude を指定した": { AI_PUBLISHED_FEATURES: "nurie", AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "claude" }) }) },
})) {
  test(`T-KEY-01 ${name}ときは受付が閉じたままで、Claude を呼ばず、Run も予約も作らない`, async (t) => {
    const garden = await createGardens(t, env);
    const cookie = await garden.addOwner("claude-closed@example.test");
    await addClaudeKey(garden);
    const requests = stubFetch(t, () => message("{}"));
    const response = await garden.submit(cookie, { featureId: env.AI_PUBLISHED_FEATURES });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "AI_UNAVAILABLE");
    await garden.settle();
    assert.deepEqual(await garden.counts(), { runs: 0, reservations: 0 });
    assert.deepEqual(requests, []);
  });
}
