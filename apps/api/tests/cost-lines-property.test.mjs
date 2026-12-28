import assert from "node:assert/strict";
import test from "node:test";

import { IMAGE_GENERATION_POLICY } from "@minori/contracts";
import fc from "fast-check";

import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { syntheticGeminiImageFetch } from "../dist/domain/ai/synthetic-gemini-image.js";
import { currentJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { GEMINI_IMAGE_MAX_COST_JPY_MICROS, TEXT_FEATURES, featureConfig, imageConfig, stubFetch } from "./helpers/ai-worker-fixture.mjs";
import { gardenMemberStatements } from "./helpers/garden-member.mjs";
import { createGardens, runIdOf } from "./helpers/organization-key-gardens.mjs";

const YEN = 1_000_000;
const RESERVED = 50 * YEN;
const MAIL_COST = 75 * YEN;
const MAIL_MODEL = "claude-sonnet-5-6";
const GENERATE_URL = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_GENERATION_POLICY.modelId}:generateContent`;
const FEATURES = ["illust", "nurie"];

const IMAGE_REPLIES = {
  succeeded: { cost: GEMINI_IMAGE_MAX_COST_JPY_MICROS, reply: () => syntheticGeminiImageFetch(GENERATE_URL, {}) },
  uncharged: { cost: 0, reply: () => Response.json({ error: { code: 400, status: "INVALID_ARGUMENT", message: "synthetic" } }, { status: 400 }) },
  unknown: { cost: RESERVED, reply: () => { throw new TypeError("synthetic network failure"); } },
};
const mailReply = () => Response.json({
  id: "msg_synthetic", type: "message", role: "assistant", model: MAIL_MODEL, stop_reason: "end_turn",
  content: [{ type: "text", text: JSON.stringify(TEXT_FEATURES.mail.draft) }],
  usage: { input_tokens: 200_000, output_tokens: 10_000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, inference_geo: "global" },
});

const side = fc.constantFrom("first", "second");
const operation = fc.oneof(
  { weight: 5, arbitrary: fc.record({ kind: fc.constant("images"), side, features: fc.array(fc.constantFrom(...FEATURES), { minLength: 1, maxLength: 3 }), reply: fc.constantFrom(...Object.keys(IMAGE_REPLIES)) }) },
  { weight: 1, arbitrary: fc.record({ kind: fc.constant("mail"), side }) },
  { weight: 3, arbitrary: fc.record({ kind: fc.constant("lines"), side, warningJpy: fc.integer({ min: 1, max: 200 }), aboveWarningJpy: fc.integer({ min: 0, max: 200 }), stale: fc.boolean() }) },
);

function gate() {
  let open;
  const opened = new Promise((resolve) => { open = resolve; });
  return { open, opened };
}

function expectedAttention({ totalJpyMicros, warningJpy, stopJpy }) {
  const stoppedFeatureIds = totalJpyMicros + RESERVED > stopJpy * YEN ? FEATURES : [];
  const reached = stoppedFeatureIds.length > 0 ? "stop" : totalJpyMicros >= warningJpy * YEN ? "warning" : null;
  return { reached, stoppedFeatureIds, stopLineBelowOneImage: RESERVED > stopJpy * YEN };
}

async function createEnvironment(t) {
  const garden = await createGardens(t, {
    AI_FEATURE_CONFIG: JSON.stringify({
      nurie: imageConfig({ providerId: "gemini" }), illust: imageConfig({ providerId: "gemini" }),
      mail: featureConfig({ providerId: "claude", modelId: MAIL_MODEL, reservedProviderCostJpyMicros: RESERVED, providerCostJpyMicrosLimit: 50_000_000_000 }),
    }),
  });
  const cookie = await garden.addOwner("cost-property@example.test");
  const { id: userId } = await garden.database.prepare("SELECT id FROM user").first();
  const provider = { reply: mailReply, opened: Promise.resolve() };
  stubFetch(t, async () => {
    const { reply, opened } = provider;
    await opened;
    return reply();
  });
  return { ...garden, cookie, userId, provider };
}

async function createGarden(environment, id) {
  await environment.database.batch(gardenMemberStatements(environment.database, { organizationId: id, userId: environment.userId, role: "owner", now: Date.now() }));
  for (const provider of ["google", "anthropic"]) await environment.addKey(id, { provider, apiKey: `${provider}-synthetic-key` });
  return { id, warningJpy: 1_000, stopJpy: 3_000, version: 0, totalJpyMicros: 0 };
}

const OPERATIONS = {
  async images(environment, garden, { features, reply }, reached) {
    const { open, opened } = gate();
    environment.provider.reply = IMAGE_REPLIES[reply].reply;
    environment.provider.opened = opened;
    const responses = await Promise.all(features.map((featureId) => environment.submit(environment.cookie, { gardenId: garden.id, featureId })));
    const room = Math.max(0, Math.floor((garden.stopJpy * YEN - garden.totalJpyMicros) / RESERVED));
    const accepted = Math.min(room, features.length);
    assert.deepEqual(responses.map(({ status }) => status).sort(), [...Array(accepted).fill(202), ...Array(features.length - accepted).fill(429)]);
    for (const response of responses.filter(({ status }) => status === 429)) assert.equal((await response.json()).code, "ORGANIZATION_COST_STOPPED");
    garden.totalJpyMicros += accepted * RESERVED;
    await assertState(environment, garden);
    open();
    await environment.settle();
    garden.totalJpyMicros += accepted * (IMAGE_REPLIES[reply].cost - RESERVED);
    if (accepted > 0) reached.add(reply);
    if (accepted > 0 && accepted < features.length) reached.add("partly refused");
  },
  async mail(environment, garden, _operation, reached) {
    environment.provider.reply = mailReply;
    environment.provider.opened = Promise.resolve();
    await runIdOf(await environment.submit(environment.cookie, { gardenId: garden.id, featureId: "mail" }));
    await environment.settle();
    if (expectedAttention(garden).stoppedFeatureIds.length > 0) reached.add("mail while stopped");
    garden.totalJpyMicros += MAIL_COST;
  },
  async lines(environment, garden, { warningJpy, aboveWarningJpy, stale }, reached) {
    const stopJpy = warningJpy + aboveWarningJpy;
    const response = await environment.call(`/api/v1/organizations/${garden.id}/cost-lines`, {
      method: "PUT", cookie: environment.cookie, body: { warning_jpy: warningJpy, stop_jpy: stopJpy, expected_version: garden.version + (stale ? 1 : 0) },
    });
    assert.equal(response.status, stale ? 409 : 200, await response.clone().text());
    if (stale) return;
    if (stopJpy > garden.stopJpy && expectedAttention(garden).stoppedFeatureIds.length > 0 && expectedAttention({ ...garden, stopJpy }).stoppedFeatureIds.length === 0) reached.add("reopened");
    Object.assign(garden, { warningJpy, stopJpy, version: garden.version + 1 });
  },
};

async function assertState(environment, garden) {
  const { organizations } = await (await environment.call("/api/v1/organizations", { cookie: environment.cookie })).json();
  const attention = expectedAttention(garden);
  assert.deepEqual(organizations.find(({ id }) => id === garden.id).aiCost, attention);
  const usage = await (await environment.call(`/api/v1/organizations/${garden.id}/usage`, { cookie: environment.cookie })).json();
  assert.deepEqual(usage.cost_lines, { warning_jpy: garden.warningJpy, stop_jpy: garden.stopJpy, version: garden.version, reached: attention.reached, image_reservation_jpy: Math.ceil(RESERVED / YEN) });
  const total = await environment.database.prepare(`SELECT COALESCE(SUM(held_amount + consumed_amount), 0) AS total FROM quota_balances
    WHERE organization_id = ? AND period_key = ? AND unit = 'provider_cost_jpy_micros'`).bind(garden.id, currentJstMonthlyPeriod(Date.now()).key).first("total");
  assert.equal(total, garden.totalJpyMicros);
}

const options = fuzzOptions({
  numRuns: 6,
  examples: [
    [[{ kind: "lines", side: "first", warningJpy: 60, aboveWarningJpy: 60, stale: false }, { kind: "images", side: "first", features: ["nurie", "illust", "nurie"], reply: "unknown" }, { kind: "mail", side: "first" },
      { kind: "images", side: "second", features: ["nurie"], reply: "succeeded" }, { kind: "lines", side: "first", warningJpy: 200, aboveWarningJpy: 200, stale: false }, { kind: "images", side: "first", features: ["illust"], reply: "uncharged" }]],
  ],
});

test("T-COST-02 受付・精算・結果不明・額の変更をどの順で重ねても、画像は止める額に収まる分だけ通り、画面の段階と合計が参照モデルと一致する", { timeout: options.numRuns * 20_000 }, async (t) => {
  const environment = await createEnvironment(t);
  const reached = new Set();
  let sequence = 0;
  await fc.assert(fc.asyncProperty(fc.array(operation, { minLength: 1, maxLength: 6 }), async (operations) => {
    sequence += 1;
    const gardens = { first: await createGarden(environment, `cost-${sequence}-first`), second: await createGarden(environment, `cost-${sequence}-second`) };
    for (const step of operations) {
      await OPERATIONS[step.kind](environment, gardens[step.side], step, reached);
      await assertState(environment, gardens[step.side]);
    }
    for (const garden of Object.values(gardens)) await assertState(environment, garden);
  }), options);
  assert.deepEqual([...reached].sort(), ["mail while stopped", "partly refused", "reopened", "succeeded", "uncharged", "unknown"]);
});
