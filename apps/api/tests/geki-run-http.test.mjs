import assert from "node:assert/strict";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS as consents, GEKI_FIXTURES, gekiInputToWire, parseGekiInput, publishFeatures } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { runLocalAiDispatchWorker } from "../dist/domain/ai/dispatch-worker.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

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

async function createGekiFixture(t, featureManifest) {
  const { database, bucket } = await createMigratedLocalStorage(t, "geki-run-http");
  const deliveries = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => deliveries.push(delivery) },
    { featureManifest, aiAcceptance: { features: { geki: gekiAcceptance } } },
  );
  const bindings = {
    APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-geki-run-http-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: origin, DB: database, FILES: bucket,
  };
  async function call(path, { body, cookie, key } = {}) {
    const headers = new Headers({ origin });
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
    ]);
    return signedIn.headers.getSetCookie()[0].split(";")[0];
  }
  async function dispatch(provider) {
    return runLocalAiDispatchWorker({
      database, provider, now: () => new Date().toISOString(), maxCandidates: 10, leaseDurationMs: 120_000,
      maxOutputTokens: 1024, consumedUserCredits: 1, providerCost,
      resultRetentionExpiresAt: () => new Date(Date.now() + 86_400_000).toISOString(),
    });
  }
  return { database, call, addOwner, dispatch };
}

function scriptedProvider(outputs) {
  const requests = [];
  return {
    requests,
    provider: {
      id: "synthetic-text", modelId: "synthetic-text", capabilities: new Set(["text"]),
      async execute(request) {
        requests.push(request);
        const draft = outputs[requests.length - 1];
        return { kind: "succeeded", delivery: "complete", output: JSON.stringify(draft), providerRequestId: `geki-${requests.length}` };
      },
    },
  };
}

test("HTTP経由：gekiのRunを受け付け、モックの構造化結果を返し、配役の不一致は失敗にする", async (t) => {
  const app = await createGekiFixture(t, publishFeatures(["geki"]));
  const cookie = await app.addOwner("geki-owner@example.test");
  const input = gekiInputToWire(fixture.input);
  const runsPath = `/api/v1/organizations/${organizationId}/ai-runs`;

  const rejected = await app.call(runsPath, { cookie, key: "geki-http-invalid-0001", body: { feature_id: "geki", input: { ...input, children_count: 0 }, file_ids: [] } });
  assert.equal(rejected.status, 400);
  assert.equal((await rejected.json()).code, "INVALID_FEATURE_INPUT");

  const accepted = await app.call(runsPath, { cookie, key: "geki-http-success-0001", body: { feature_id: "geki", input, file_ids: [] } });
  assert.equal(accepted.status, 202, await accepted.clone().text());
  const { run_id: runId } = await accepted.json();
  const duplicate = await app.call(runsPath, { cookie, key: "geki-http-success-0001", body: { feature_id: "geki", input, file_ids: [] } });
  assert.equal((await duplicate.json()).run_id, runId);

  const [first, ...rest] = fixture.draft.cast;
  const mismatched = { ...fixture.draft, cast: [{ ...first, count: first.count + 1 }, ...rest] };
  const mismatchAccepted = await app.call(runsPath, { cookie, key: "geki-http-mismatch-0001", body: { feature_id: "geki", input: { ...input, notes: "別の補足" }, file_ids: [] } });
  assert.equal(mismatchAccepted.status, 202);
  const { run_id: mismatchRunId } = await mismatchAccepted.json();

  const scripted = scriptedProvider([fixture.draft, mismatched]);
  await app.dispatch(scripted.provider);
  assert.equal(scripted.requests.length, 2);
  for (const request of scripted.requests) assert.equal(request.input.includes("BEGIN theme"), true);

  const observed = await app.call(`/api/v1/ai-runs/${runId}`, { cookie });
  assert.equal(observed.status, 200);
  const run = await observed.json();
  assert.equal(run.feature_id, "geki");
  assert.equal(run.status, "succeeded", JSON.stringify(run));
  assert.equal(run.settlement_status, "settled");
  assert.deepEqual(run.outcome, { kind: "completed", code: null });
  assert.deepEqual(JSON.parse(run.result.content), fixture.draft);

  const failedRun = await (await app.call(`/api/v1/ai-runs/${mismatchRunId}`, { cookie })).json();
  assert.equal(failedRun.status, "failed", JSON.stringify(failedRun));
  assert.deepEqual(failedRun.outcome, { kind: "failed", code: "constraint_violation" });
  assert.equal(failedRun.result, null);
  const usage = await app.database.prepare("SELECT consumed_user_credits FROM quota_reservations WHERE run_id = ?").bind(mismatchRunId).first();
  assert.equal(usage.consumed_user_credits, 0);
});

test("HTTP経由：未公開のgekiは受け付けず、Providerも呼ばない", async (t) => {
  const app = await createGekiFixture(t, publishFeatures([]));
  const cookie = await app.addOwner("geki-closed@example.test");
  const response = await app.call(`/api/v1/organizations/${organizationId}/ai-runs`, {
    cookie, key: "geki-http-closed-0001", body: { feature_id: "geki", input: gekiInputToWire(fixture.input), file_ids: [] },
  });
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  const scripted = scriptedProvider([fixture.draft]);
  await app.dispatch(scripted.provider);
  assert.equal(scripted.requests.length, 0);
});
