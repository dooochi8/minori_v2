import assert from "node:assert/strict";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents, GEKI_FIXTURES, gekiInputToWire, parseGekiInput, publishFeatures } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { TEXT_FEATURES } from "../dist/domain/ai/index.js";
import { runLocalAiDispatchWorker } from "../dist/domain/ai/dispatch-worker.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const organizationId = "garden-geki";
const password = "local-only-geki-http-password";
const fixture = GEKI_FIXTURES.find((item) => item.id === "nensho-kabu");
const gekiAcceptance = {
  providerId: "synthetic-text", modelId: "synthetic-text", userCreditUnit: "generation_credit",
  reservedUserCredits: 1, reservedProviderCostJpyMicros: 100,
  userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
  validateInput: (input) => parseGekiInput(input).kind === "accepted",
};
const providerCost = {
  providerId: "synthetic-text", modelId: "synthetic-text", currency: "JPY",
  pricingVersion: "synthetic-not-real-cost", fxVersion: "synthetic-1", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
  usageLines: [{ unitType: "synthetic", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
  nativeCostMicros: 1, jpyCostMicros: 1,
};

const WORKER_DEFAULT_MAX_OUTPUT_TOKENS = 1024;
const mailAcceptance = { ...gekiAcceptance, validateInput: () => true };

async function createGekiFixture(t, featureManifest) {
  const { database, bucket } = await createMigratedLocalStorage(t, "geki-run-http");
  const deliveries = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => deliveries.push(delivery) },
    { featureManifest, aiAcceptance: { features: { geki: gekiAcceptance, mail: mailAcceptance } } },
  );
  const bindings = {
    APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-geki-run-http-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: origin, DB: database, FILES: bucket,
  };
  async function call(path, { body, cookie, key } = {}) {
    const headers = new Headers({ origin, "cf-connecting-ip": nextSourceAddress() });
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (key) headers.set("idempotency-key", key);
    return app.request(new Request(`${origin}${path}`, {
      method: body === undefined ? "GET" : "POST", headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), undefined, bindings);
  }
  async function addOwner(email) {
    assert.equal((await call("/api/auth/sign-up/email", { body: { name: "劇脚本の合成利用者", email, password, consents } })).status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const signedIn = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(signedIn.status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    const now = Date.now();
    const memberId = `${organizationId}-${user.id}`;
    await database.batch([
      database.prepare("INSERT OR IGNORE INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, organizationId, organizationId, now),
      database.prepare("INSERT OR IGNORE INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
      database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, user.id, now),
      database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, user.id, now, now),
      externalAiConsentStatement(database, user.id, now),
    ]);
    return signedIn.headers.getSetCookie()[0].split(";")[0];
  }
  async function dispatch(provider) {
    return runLocalAiDispatchWorker({
      database, provider, now: () => new Date().toISOString(), maxCandidates: 10, leaseDurationMs: 120_000,
      maxOutputTokens: WORKER_DEFAULT_MAX_OUTPUT_TOKENS, consumedUserCredits: 1, providerCost,
      resultRetentionExpiresAt: () => new Date(Date.now() + 86_400_000).toISOString(),
    });
  }
  return { database, call, addOwner, dispatch };
}

function scriptedProvider(outputFor) {
  const requests = [];
  return {
    requests,
    provider: {
      id: "synthetic-text", modelId: "synthetic-text", capabilities: new Set(["text"]),
      async execute(request) {
        requests.push(request);
        return { ...outputFor(request.input), providerRequestId: `geki-${requests.length}` };
      },
    },
  };
}

const succeeded = (draft) => ({ kind: "succeeded", delivery: "complete", output: JSON.stringify(draft) });

test("HTTP経由：gekiのRunを受け付け、モックの構造化結果を返し、empty・schema_invalid・配役の不一致を完成と区別する", async (t) => {
  const app = await createGekiFixture(t, publishFeatures(["geki"]));
  const cookie = await app.addOwner("geki-owner@example.test");
  const input = gekiInputToWire(fixture.input);
  const runsPath = `/api/v1/organizations/${organizationId}/ai-runs`;

  const rejected = await app.call(runsPath, { cookie, key: "geki-http-invalid-0001", body: { feature_id: "geki", input: { ...input, children_count: 0 }, file_ids: [] } });
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).code, "INVALID_FEATURE_INPUT");

  const [first, ...rest] = fixture.draft.cast;
  const blank = { title: "", synopsis: "", cast: [], scenes: [], staging_notes: { props: "", costumes: "", songs: "", movement: "" } };
  const scenarios = {
    completed: succeeded(fixture.draft),
    empty: succeeded(blank),
    schema: succeeded({ title: "題" }),
    mismatch: succeeded({ ...fixture.draft, cast: [{ ...first, count: first.count + 1 }, ...rest] }),
  };
  const runIds = {};
  for (const scenario of Object.keys(scenarios)) {
    const body = { feature_id: "geki", input: { ...input, notes: `scenario-${scenario}` }, file_ids: [] };
    const accepted = await app.call(runsPath, { cookie, key: `geki-http-${scenario}-0001`, body });
    assert.equal(accepted.status, 202, await accepted.clone().text());
    runIds[scenario] = (await accepted.json()).run_id;
    const duplicate = await app.call(runsPath, { cookie, key: `geki-http-${scenario}-0001`, body });
    assert.equal((await duplicate.json()).run_id, runIds[scenario]);
  }

  const scripted = scriptedProvider((prompt) => {
    const scenario = Object.keys(scenarios).find((name) => prompt.includes(`scenario-${name}`));
    if (scenario === undefined) assert.fail("Prompt has no scenario marker");
    return scenarios[scenario];
  });
  await app.dispatch(scripted.provider);
  assert.equal(scripted.requests.length, 4);
  assert.notEqual(TEXT_FEATURES.geki.maxOutputTokens, WORKER_DEFAULT_MAX_OUTPUT_TOKENS);
  for (const request of scripted.requests) assert.equal(request.maxOutputTokens, TEXT_FEATURES.geki.maxOutputTokens);

  const observe = async (runId) => {
    const response = await app.call(`/api/v1/ai-runs/${runId}`, { cookie });
    assert.equal(response.status, 200);
    const run = await response.json();
    assert.equal(run.feature_id, "geki");
    return run;
  };
  const run = await observe(runIds.completed);
  assert.equal(run.status, "succeeded", JSON.stringify(run));
  assert.equal(run.settlement_status, "settled");
  assert.deepEqual(run.outcome, { kind: "completed", code: null });
  assert.deepEqual(JSON.parse(run.result.content), fixture.draft);

  for (const [scenario, outcome] of [
    ["empty", { kind: "empty", code: "empty_output" }],
    ["schema", { kind: "failed", code: "schema_invalid" }],
    ["mismatch", { kind: "failed", code: "constraint_violation" }],
  ]) {
    const failed = await observe(runIds[scenario]);
    assert.equal(failed.status, "failed", JSON.stringify(failed));
    assert.deepEqual(failed.outcome, outcome, scenario);
    assert.equal(failed.result, null, scenario);
    const usage = await app.database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id = ?").bind(runIds[scenario]).first();
    assert.equal(usage.consumed_user_credits, 0, scenario);
  }
});

test("HTTP経由：ほかの機能を公開していても、未公開のgekiは受け付けず、Runを作らない", async (t) => {
  const app = await createGekiFixture(t, publishFeatures(["mail"]));
  const cookie = await app.addOwner("geki-closed@example.test");
  const response = await app.call(`/api/v1/organizations/${organizationId}/ai-runs`, {
    cookie, key: "geki-http-closed-0001", body: { feature_id: "geki", input: gekiInputToWire(fixture.input), file_ids: [] },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  const mail = await app.call(`/api/v1/organizations/${organizationId}/ai-runs`, {
    cookie, key: "geki-http-mail-open-0001", body: { feature_id: "mail", input: { message: "合成の問い合わせ" }, file_ids: [] },
  });
  assert.equal(mail.status, 202, await mail.clone().text());
  const runs = await app.database.prepare("SELECT feature_id FROM ai_runs").all();
  assert.deepEqual(runs.results.map((row) => row.feature_id), ["mail"]);
});

test("HTTP経由：受付後に取り消したgekiのRunは、ディスパッチしてもProviderを呼ばず、クレジットを返す", async (t) => {
  const app = await createGekiFixture(t, publishFeatures(["geki"]));
  const cookie = await app.addOwner("geki-cancel@example.test");
  const accepted = await app.call(`/api/v1/organizations/${organizationId}/ai-runs`, {
    cookie, key: "geki-http-cancel-0001", body: { feature_id: "geki", input: gekiInputToWire(fixture.input), file_ids: [] },
  });
  assert.equal(accepted.status, 202, await accepted.clone().text());
  const { run_id: runId } = await accepted.json();
  const cancelled = await app.call(`/api/v1/ai-runs/${runId}/cancel`, { cookie, key: "geki-http-cancel-request-0001", body: {} });
  assert.equal(cancelled.status, 202, await cancelled.clone().text());
  assert.deepEqual((await cancelled.json()).outcome, { kind: "cancelled", code: null });

  const scripted = scriptedProvider(() => succeeded(fixture.draft));
  await app.dispatch(scripted.provider);
  assert.equal(scripted.requests.length, 0);
  const run = await (await app.call(`/api/v1/ai-runs/${runId}`, { cookie })).json();
  assert.equal(run.feature_id, "geki");
  assert.equal(run.status, "cancelled");
  assert.equal(run.result, null);
  const usage = await app.database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id = ?").bind(runId).first();
  assert.equal(usage.consumed_user_credits, 0);
});
