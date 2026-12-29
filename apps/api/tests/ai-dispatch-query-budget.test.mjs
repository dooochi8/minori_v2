import assert from "node:assert/strict";
import test from "node:test";

import { featureConfig, organizationId, stubFetch, TEXT_FEATURES } from "./helpers/ai-worker-fixture.mjs";
import { countQueries, QUERY_BUDGET_PER_INVOCATION } from "./helpers/count-queries.mjs";
import { createGardens } from "./helpers/organization-key-gardens.mjs";

const MODEL = "claude-sonnet-5-6";

test("園のキーで Claude の Run を1つ実行する間の D1 の問い合わせは、1回の起動で50回に収まる", async (t) => {
  const garden = await createGardens(t, {
    AI_PUBLISHED_FEATURES: "mail",
    AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerId: "claude", modelId: MODEL, reservedProviderCostJpyMicros: 50_000_000, providerCostJpyMicrosLimit: 50_000_000_000 }) }),
  });
  const cookie = await garden.addOwner("dispatch-budget@example.test");
  await garden.addKey(organizationId, { provider: "anthropic", apiKey: "sk-ant-budget-marker" });
  const runId = await garden.accept(cookie, organizationId, "mail");
  stubFetch(t, () => Response.json({
    id: "msg_synthetic", type: "message", role: "assistant", model: MODEL, stop_reason: "end_turn",
    content: [{ type: "text", text: JSON.stringify(TEXT_FEATURES.mail.draft) }],
    usage: { input_tokens: 1200, output_tokens: 700, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global" },
  }));
  const counted = countQueries(garden.database);
  await garden.dispatch({ ...garden.env, DB: counted.database });
  assert.equal((await garden.outcome(runId)).run, "succeeded");
  t.diagnostic(`D1 の問い合わせ ${counted.counter.queries} 回`);
  assert.ok(counted.counter.queries > 0 && counted.counter.queries <= QUERY_BUDGET_PER_INVOCATION, `D1 の問い合わせが ${counted.counter.queries} 回`);
});
