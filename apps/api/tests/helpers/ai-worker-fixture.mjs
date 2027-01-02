import assert from "node:assert/strict";

import {
  ASOBI_FIXTURES,
  HATTATSU_FIXTURES,
  CURRENT_CONSENT_VERSIONS as consents,
  DENWA_FIXTURES,
  EHON_FIXTURES,
  GEKI_FIXTURES,
  HIYARI_FIXTURES,
  ILLUST_FIXTURES,
  KOTOBA_FIXTURES,
  IMAGE_GENERATION_POLICY,
  MAIL_REPLY_FIXTURES,
  OTAYORI_FIXTURES,
  NURIE_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  asobiInputToWire,
  hattatsuInputToWire,
  ehonInputToWire,
  ehonNote,
  gekiInputToWire,
  hiyariInputToWire,
  illustInputToWire,
  kotobaInputToWire,
  mailInputToWire,
  otayoriInputToWire,
  denwaInputToWire,
  nurieInputToWire,
  seisakuInputToWire,
  yourokuInputToWire,
} from "@minori/contracts";

import worker, { createApp } from "../../dist/index.js";
import { buildAiWorkerRuntime, parseAiWorkerConfig } from "../../dist/transport/ai-runs/worker-runtime.js";
import { externalAiConsentStatement } from "./external-ai-consent.mjs";
import { gardenMemberStatements } from "./garden-member.mjs";
import { createMigratedLocalStorage } from "./local-d1-r2.mjs";
import { nextSourceAddress } from "./source-address.mjs";

export const origin = "http://minori.test";
export const organizationId = "garden-worker-ai";
const password = "local-only-worker-ai-password";

export const runsPathFor = (gardenId) => `/api/v1/organizations/${gardenId}/ai-runs`;
export const runsPath = runsPathFor(organizationId);

export const TEXT_FEATURES = {
  mail: { input: mailInputToWire(MAIL_REPLY_FIXTURES[0].input), draft: MAIL_REPLY_FIXTURES[0].draft },
  seisaku: { input: seisakuInputToWire(SEISAKU_FIXTURES[0].input), draft: SEISAKU_FIXTURES[0].draft },
  youroku: { input: yourokuInputToWire(YOUROKU_FIXTURES[0].input), draft: YOUROKU_FIXTURES[0].draft },
  geki: { input: gekiInputToWire(GEKI_FIXTURES[0].input), draft: GEKI_FIXTURES[0].draft },
  kotoba: { input: kotobaInputToWire(KOTOBA_FIXTURES[0].input), draft: KOTOBA_FIXTURES[0].draft },
  otayori: { input: otayoriInputToWire(OTAYORI_FIXTURES[0].input), draft: OTAYORI_FIXTURES[0].draft },
  denwa: { input: denwaInputToWire(DENWA_FIXTURES[0].input), draft: DENWA_FIXTURES[0].draft },
  hiyari: { input: hiyariInputToWire(HIYARI_FIXTURES[0].input), draft: HIYARI_FIXTURES[0].draft },
  asobi: { input: asobiInputToWire(ASOBI_FIXTURES[0].input), draft: ASOBI_FIXTURES[0].draft },
  hattatsu: { input: hattatsuInputToWire(HATTATSU_FIXTURES[0].input), draft: HATTATSU_FIXTURES[0].draft },
  ehon: { input: ehonInputToWire(EHON_FIXTURES[0].input), draft: { books: EHON_FIXTURES[0].books, note: ehonNote(EHON_FIXTURES[0].books.length) } },
};

export function featureConfig(overrides = {}) {
  return {
    providerId: "synthetic", modelId: "synthetic-text", userCreditUnit: "generation_credit",
    reservedUserCredits: 2, reservedProviderCostJpyMicros: 100,
    userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
    ...overrides,
  };
}

export const IMAGE_FEATURES = {
  nurie: { input: nurieInputToWire(NURIE_FIXTURES[0].input) },
  illust: { input: illustInputToWire(ILLUST_FIXTURES[0].input) },
};

export const IMAGE_CREDIT_UNIT = IMAGE_GENERATION_POLICY.userCreditUnit;
export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
export const GEMINI_IMAGE_MAX_COST_JPY_MICROS = 46_694_400;

export function stubFetch(t, handler) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const headers = new Headers(init?.headers);
    requests.push({ url: String(url), method: init?.method, key: headers.get("x-goog-api-key") ?? headers.get("x-api-key"), body: init?.body });
    return handler(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return requests;
}

export function imageConfig(overrides = {}) {
  return featureConfig({
    modelId: IMAGE_GENERATION_POLICY.modelId, userCreditUnit: IMAGE_CREDIT_UNIT, reservedUserCredits: IMAGE_GENERATION_POLICY.successImageCredits,
    reservedProviderCostJpyMicros: 50_000_000, providerCostJpyMicrosLimit: 5_000_000_000,
    ...overrides,
  });
}

export const IMAGE_CONFIG = JSON.stringify({ nurie: imageConfig(), illust: imageConfig() });
export const IMAGE_PUBLISHED = "nurie,illust";
export const FEATURE_INPUTS = { ...TEXT_FEATURES, ...IMAGE_FEATURES };

export function configuredAiWorkerRuntime(env) {
  const config = parseAiWorkerConfig(env);
  assert.equal(config.kind, "configured");
  return buildAiWorkerRuntime(config);
}

export async function createWorkerFixture(t, aiVars) {
  const { database, bucket } = await createMigratedLocalStorage(t, "ai-worker-runtime");
  const deliveries = [];
  const signupApp = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-worker-ai-runtime-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: origin, DB: database, FILES: bucket,
  };
  const env = { ...bindings, ...aiVars };
  const pending = [];
  const executionContext = { waitUntil: (promise) => pending.push(promise), passThroughOnException: () => {}, props: {} };

  function request(path, { method, body, rawBody, cookie, key, gardenId } = {}) {
    const headers = new Headers({ origin, "cf-connecting-ip": nextSourceAddress() });
    const wireBody = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    if (wireBody !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (key) headers.set("idempotency-key", key);
    if (gardenId) headers.set("x-minori-organization-id", gardenId);
    return new Request(`${origin}${path}`, {
      method: method ?? (wireBody === undefined ? "GET" : "POST"), headers,
      ...(wireBody === undefined ? {} : { body: wireBody }),
    });
  }
  const call = (path, init, callEnv = env) => worker.fetch(request(path, init), callEnv, executionContext);
  async function acceptWithoutDispatch(featureId, cookie, key, acceptedEnv = env, path = runsPath) {
    const runtime = configuredAiWorkerRuntime(acceptedEnv);
    const acceptOnly = createApp({}, { featureManifest: runtime.featureManifest, aiAcceptance: runtime.acceptance });
    const accepted = await acceptOnly.request(request(path, { cookie, key, body: { feature_id: featureId, input: FEATURE_INPUTS[featureId].input, file_ids: [] } }), undefined, acceptedEnv);
    assert.equal(accepted.status, 202, await accepted.clone().text());
    return (await accepted.json()).run_id;
  }
  async function scheduled(scheduledEnv = env) {
    worker.scheduled({ scheduledTime: Date.now(), cron: "0 * * * *", noRetry: () => {} }, scheduledEnv, executionContext);
    await settle();
  }
  async function runState(runId) {
    const run = await database.prepare("SELECT status FROM ai_runs WHERE id = ?").bind(runId).first();
    const usage = await database.prepare("SELECT status, reserved_user_credits, consumed_user_credits FROM quota_reservations WHERE run_id = ?").bind(runId).first();
    return { run: run.status, reservation: usage.status, reserved: usage.reserved_user_credits, consumed: usage.consumed_user_credits };
  }
  async function settle() {
    while (pending.length > 0) await Promise.all(pending.splice(0));
  }
  async function addOwner(email, gardenId = organizationId) {
    const signup = (path, body) => signupApp.request(request(path, { body }), undefined, bindings);
    assert.equal((await signup("/api/auth/sign-up/email", { name: "Workerの合成利用者", email, password, consents })).status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await signup("/api/auth/verify-email", { token, returnTo: "/login" })).status, 200);
    const signedIn = await signup("/api/auth/sign-in/email", { email, password });
    assert.equal(signedIn.status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    const now = Date.now();
    await database.batch([
      ...gardenMemberStatements(database, { organizationId: gardenId, userId: user.id, role: "owner", now }),
      externalAiConsentStatement(database, user.id, now),
    ]);
    return signedIn.headers.getSetCookie()[0].split(";")[0];
  }
  async function available(cookie) {
    const response = await call("/api/v1/features", { cookie });
    assert.equal(response.status, 200);
    return (await response.json()).filter((feature) => feature.available).map((feature) => feature.id).sort();
  }
  async function counts() {
    const runs = await database.prepare("SELECT COUNT(*) AS n FROM ai_runs").first();
    const reservations = await database.prepare("SELECT COUNT(*) AS n FROM quota_reservations").first();
    return { runs: runs.n, reservations: reservations.n };
  }
  return { database, env, executionContext, call, settle, addOwner, available, counts, acceptWithoutDispatch, scheduled, runState };
}
