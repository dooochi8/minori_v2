import assert from "node:assert/strict";
import test from "node:test";

import {
  CURRENT_CONSENT_VERSIONS as consents,
  GEKI_FIXTURES,
  ILLUST_FIXTURES,
  IMAGE_GENERATION_POLICY,
  MAIL_REPLY_FIXTURES,
  NURIE_FIXTURES,
  SEISAKU_FIXTURES,
  YOUROKU_FIXTURES,
  gekiInputToWire,
  illustInputToWire,
  mailInputToWire,
  nurieInputToWire,
  seisakuInputToWire,
  yourokuInputToWire,
} from "@minori/contracts";

import worker, { createApp, createWorker } from "../dist/index.js";
import { parseAiWorkerConfig, readAiWorkerRuntime, syntheticAiWorkerVars } from "../dist/transport/ai-runs/worker-runtime.js";
import { syntheticGeminiImageFetch } from "../dist/domain/ai/synthetic-gemini-image.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const origin = "http://minori.test";
const organizationId = "garden-worker-ai";
const password = "local-only-worker-ai-password";

const runsPath = `/api/v1/organizations/${organizationId}/ai-runs`;

const TEXT_FEATURES = {
  mail: { input: mailInputToWire(MAIL_REPLY_FIXTURES[0].input), draft: MAIL_REPLY_FIXTURES[0].draft },
  seisaku: { input: seisakuInputToWire(SEISAKU_FIXTURES[0].input), draft: SEISAKU_FIXTURES[0].draft },
  youroku: { input: yourokuInputToWire(YOUROKU_FIXTURES[0].input), draft: YOUROKU_FIXTURES[0].draft },
  geki: { input: gekiInputToWire(GEKI_FIXTURES[0].input), draft: GEKI_FIXTURES[0].draft },
};

function featureConfig(overrides = {}) {
  return {
    providerId: "synthetic", modelId: "synthetic-text", userCreditUnit: "generation_credit",
    reservedUserCredits: 2, reservedProviderCostJpyMicros: 100,
    userCreditLimit: 100, providerCostJpyMicrosLimit: 100_000,
    ...overrides,
  };
}

const IMAGE_FEATURES = {
  nurie: { input: nurieInputToWire(NURIE_FIXTURES[0].input) },
  illust: { input: illustInputToWire(ILLUST_FIXTURES[0].input) },
};

const IMAGE_CREDIT_UNIT = IMAGE_GENERATION_POLICY.userCreditUnit;
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const GEMINI_KEY = "test-only-gemini-key";
const GEMINI_IMAGE_MAX_COST_JPY_MICROS = 46_694_400;

function stubFetch(t, handler) {
  const requests = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    requests.push({ url: String(url), key: new Headers(init?.headers).get("x-goog-api-key") });
    return handler(url, init);
  };
  t.after(() => { globalThis.fetch = originalFetch; });
  return requests;
}

function imageConfig(overrides = {}) {
  return featureConfig({
    modelId: IMAGE_GENERATION_POLICY.modelId, userCreditUnit: IMAGE_CREDIT_UNIT, reservedUserCredits: IMAGE_GENERATION_POLICY.successImageCredits,
    reservedProviderCostJpyMicros: 50_000_000, providerCostJpyMicrosLimit: 5_000_000_000,
    ...overrides,
  });
}

const IMAGE_CONFIG = JSON.stringify({ nurie: imageConfig(), illust: imageConfig() });
const IMAGE_PUBLISHED = "nurie,illust";
const FEATURE_INPUTS = { ...TEXT_FEATURES, ...IMAGE_FEATURES };

const ALL_CONFIG = JSON.stringify({ mail: featureConfig(), seisaku: featureConfig(), youroku: featureConfig(), geki: featureConfig() });
const ALL_PUBLISHED = "mail,seisaku,youroku,geki";

async function createWorkerFixture(t, aiVars) {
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

  function request(path, { body, rawBody, cookie, key } = {}) {
    const headers = new Headers({ origin });
    const wireBody = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
    if (wireBody !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (key) headers.set("idempotency-key", key);
    return new Request(`${origin}${path}`, {
      method: wireBody === undefined ? "GET" : "POST", headers,
      ...(wireBody === undefined ? {} : { body: wireBody }),
    });
  }
  const call = (path, init, callEnv = env) => worker.fetch(request(path, init), callEnv, executionContext);
  async function acceptWithoutDispatch(featureId, cookie, key, acceptedEnv = env) {
    const runtime = readAiWorkerRuntime(acceptedEnv);
    assert.notEqual(runtime, undefined);
    const acceptOnly = createApp({}, { featureManifest: runtime.featureManifest, aiAcceptance: runtime.acceptance });
    const accepted = await acceptOnly.request(request(runsPath, { cookie, key, body: { feature_id: featureId, input: FEATURE_INPUTS[featureId].input, file_ids: [] } }), undefined, acceptedEnv);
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
  async function addOwner(email) {
    const signup = (path, body) => signupApp.request(request(path, { body }), undefined, bindings);
    assert.equal((await signup("/api/auth/sign-up/email", { name: "Workerの合成利用者", email, password, consents })).status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await signup("/api/auth/verify-email", { token, returnTo: "/login" })).status, 200);
    const signedIn = await signup("/api/auth/sign-in/email", { email, password });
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

test("deployするWorker：envで受付設定と公開機能を与えると、テキスト4機能を受け付け、受付後にWorkerの中で合成Providerを実行して結果を返す", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: ALL_PUBLISHED, AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-owner@example.test");
  assert.deepEqual(await fixture.available(cookie), ["geki", "mail", "seisaku", "youroku"]);

  for (const [featureId, { input, draft }] of Object.entries(TEXT_FEATURES)) {
    const accepted = await fixture.call(runsPath, { cookie, key: `worker-ai-${featureId}-0001`, body: { feature_id: featureId, input, file_ids: [] } });
    assert.equal(accepted.status, 202, await accepted.clone().text());
    const { run_id: runId } = await accepted.json();
    await fixture.settle();

    const observed = await fixture.call(`/api/v1/ai-runs/${runId}`, { cookie });
    assert.equal(observed.status, 200);
    const run = await observed.json();
    assert.equal(run.status, "succeeded", JSON.stringify(run));
    assert.equal(run.settlement_status, "settled");
    assert.deepEqual(JSON.parse(run.result.content), draft);
    const usage = await fixture.database.prepare("SELECT reserved_user_credits, consumed_user_credits FROM quota_reservations WHERE run_id = ?").bind(runId).first();
    assert.deepEqual({ ...usage }, { reserved_user_credits: 2, consumed_user_credits: 2 });
  }
});

test("deployするWorker：受付後の実行が始まらなかったRunは、定期実行が実行して予約どおりクレジットを消費する", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-cron@example.test");
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-cron-0001");
  assert.deepEqual(await fixture.runState(runId), { run: "queued", reservation: "pending", reserved: 2, consumed: 0 });
  await fixture.scheduled();
  assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 2, consumed: 2 });
});

test("deployするWorker：受付後に予約クレジットの設定を変えても、消費は受付時の予約どおり", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-changed@example.test");
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-changed-0001");
  await fixture.scheduled({ ...fixture.env, AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ reservedUserCredits: 5 }) }) });
  assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 2, consumed: 2 });
});

test("deployするWorker：受付後に機能の設定を消すと、Providerを呼ばずにRunを失敗にして予約を返す", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-removed@example.test");
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-removed-0001");
  await fixture.scheduled({ ...fixture.env, AI_PUBLISHED_FEATURES: "seisaku", AI_FEATURE_CONFIG: JSON.stringify({ seisaku: featureConfig() }) });
  assert.deepEqual(await fixture.runState(runId), { run: "failed", reservation: "released", reserved: 2, consumed: 0 });
  const attempts = await fixture.database.prepare("SELECT provider_request_id FROM ai_attempts WHERE run_id = ?").bind(runId).all();
  assert.deepEqual(attempts.results.map((row) => row.provider_request_id), [null]);
});

test("deployするWorker：設定から外した機能のRunが10件以上たまっても、新しいRunは実行される", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail,seisaku", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-starve@example.test");
  const stale = [];
  for (let index = 0; index < 11; index += 1) {
    stale.push(await fixture.acceptWithoutDispatch("seisaku", cookie, `worker-ai-starve-${String(index).padStart(4, "0")}`));
  }
  const mailOnly = { ...fixture.env, AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig() }) };
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-starve-mail-0001", mailOnly);
  await fixture.scheduled(mailOnly);
  assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 2, consumed: 2 });
  for (const staleRunId of stale) {
    assert.deepEqual(await fixture.runState(staleRunId), { run: "failed", reservation: "released", reserved: 2, consumed: 0 });
  }
});

test("deployするWorker：公開だけを外して設定を残した機能は、受付済みのRunを最後まで実行する", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-unpublish@example.test");
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-unpublish-0001");
  await fixture.scheduled({ ...fixture.env, AI_PUBLISHED_FEATURES: "seisaku" });
  assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 2, consumed: 2 });
});

test("deployするWorker：再生成の受付後もWorkerの中で実行する", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-regenerate@example.test");
  const accepted = await fixture.call(runsPath, { cookie, key: "worker-ai-regen-parent-0001", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } });
  assert.equal(accepted.status, 202);
  const { run_id: parentRunId } = await accepted.json();
  await fixture.settle();
  const regenerated = await fixture.call(`/api/v1/ai-runs/${parentRunId}/regenerations`, { cookie, key: "worker-ai-regen-child-0001", body: {} });
  assert.equal(regenerated.status, 202, await regenerated.clone().text());
  const { run_id: childRunId, parent_run_id: parent } = await regenerated.json();
  assert.equal(parent, parentRunId);
  await fixture.settle();
  assert.deepEqual(await fixture.runState(childRunId), { run: "succeeded", reservation: "settled", reserved: 2, consumed: 2 });
});

test("deployするWorker：再生成に読めない本文を送ると400 INVALID_REQUESTで断り、同じkeyの正しい本文は202", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-regen-invalid@example.test");
  const accepted = await fixture.call(runsPath, { cookie, key: "worker-ai-regen-invalid-0001", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } });
  assert.equal(accepted.status, 202);
  const { run_id: parentRunId } = await accepted.json();
  await fixture.settle();
  const before = await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first("count");
  const path = `/api/v1/ai-runs/${parentRunId}/regenerations`;
  for (const rawBody of ["{", new Uint8Array([0x7b, 0x80, 0x7d]), JSON.stringify({ input_override: { body: "x".repeat(130 * 1024) } })]) {
    const rejected = await fixture.call(path, { cookie, key: "worker-ai-regen-invalid-0002", rawBody });
    assert.equal(rejected.status, 400);
    assert.deepEqual(await rejected.json(), { code: "INVALID_REQUEST", message: "入力内容を確認してください。" });
  }
  assert.equal(await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first("count"), before);
  const regenerated = await fixture.call(path, { cookie, key: "worker-ai-regen-invalid-0002", body: {} });
  assert.equal(regenerated.status, 202, await regenerated.clone().text());
});

test("deployするWorker：外部AI送信の許可を取り消すと、再生成も403で受け付けない", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-regen-withdrawn@example.test");
  const accepted = await fixture.call(runsPath, { cookie, key: "worker-ai-regen-withdrawn-0001", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } });
  assert.equal(accepted.status, 202);
  const { run_id: parentRunId } = await accepted.json();
  await fixture.settle();
  await fixture.database.prepare("UPDATE consent_records SET withdrawn_at_ms = ? WHERE purpose = 'external_ai'").bind(Date.now()).run();
  const before = await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first("count");
  const regenerated = await fixture.call(`/api/v1/ai-runs/${parentRunId}/regenerations`, { cookie, key: "worker-ai-regen-withdrawn-0002", body: {} });
  assert.equal(regenerated.status, 403);
  assert.equal((await regenerated.json()).code, "EXTERNAL_AI_CONSENT_REQUIRED");
  assert.equal(await fixture.database.prepare("SELECT COUNT(*) AS count FROM ai_runs").first("count"), before);
});

test("deployするWorker：受付後に設定が不正になると、定期実行は受付済みのRunを実行しない", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-broken@example.test");
  const runId = await fixture.acceptWithoutDispatch("mail", cookie, "worker-ai-broken-0001");
  await fixture.scheduled({ ...fixture.env, AI_FEATURE_CONFIG: "{" });
  assert.deepEqual(await fixture.runState(runId), { run: "queued", reservation: "pending", reserved: 2, consumed: 0 });
});

test("deployするWorker：公開していない機能は、設定があっても受け付けず、Runもクレジットの予約も作らない", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-unpublished@example.test");
  assert.deepEqual(await fixture.available(cookie), ["mail"]);
  for (const featureId of ["seisaku", "youroku", "geki", "nurie"]) {
    const response = await fixture.call(runsPath, { cookie, key: `worker-ai-closed-${featureId}-01`, body: { feature_id: featureId, input: TEXT_FEATURES[featureId]?.input ?? {}, file_ids: [] } });
    assert.equal(response.status, 503, featureId);
    assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  }
  await fixture.settle();
  assert.deepEqual(await fixture.counts(), { runs: 0, reservations: 0 });
});

const closedCases = {
  "設定がない": {},
  "公開機能だけで設定がない": { AI_PUBLISHED_FEATURES: "mail" },
  "設定だけで公開機能がない": { AI_FEATURE_CONFIG: ALL_CONFIG },
  "設定がJSONでない": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: "{mail:" },
  "公開した機能の設定がない": { AI_PUBLISHED_FEATURES: "mail,seisaku", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig() }) },
  "公開機能に対象外の機能がある": { AI_PUBLISHED_FEATURES: "mail,quiz", AI_FEATURE_CONFIG: ALL_CONFIG },
  "公開機能に設定のない機能がある": { AI_PUBLISHED_FEATURES: "mail,nurie", AI_FEATURE_CONFIG: ALL_CONFIG },
  "公開機能が空の": { AI_PUBLISHED_FEATURES: "", AI_FEATURE_CONFIG: ALL_CONFIG },
  "公開機能が重複している": { AI_PUBLISHED_FEATURES: "mail,mail", AI_FEATURE_CONFIG: ALL_CONFIG },
  "設定に対象外の機能がある": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig(), quiz: featureConfig() }) },
  "未知のProviderを指定した": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerId: "unknown-provider" }) }) },
  "テキスト機能に画像クレジットを指定した": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ userCreditUnit: IMAGE_CREDIT_UNIT }) }) },
  "テキスト機能に画像専用のProviderを指定した": { GEMINI_API_KEY: GEMINI_KEY, AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerId: "gemini" }) }) },
  "Providerにオブジェクトの組み込み名を指定した": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerId: "constructor" }) }) },
  "原価上限が予約より小さい": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerCostJpyMicrosLimit: 1 }) }) },
  "クレジットが負の": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ reservedUserCredits: -1 }) }) },
  "未知の項目がある": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: { ...featureConfig(), validateInput: true } }) },
  "項目が足りない": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: { ...featureConfig(), modelId: undefined } }) },
  "合成Providerを開発環境以外で使う": { APP_ENV: "production", AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: ALL_CONFIG },
};

for (const [name, aiVars] of Object.entries(closedCases)) {
  test(`deployするWorker：${name}ときは受付が閉じたままで、準備中を返し、Runもクレジットの予約も作らない`, async (t) => {
    const fixture = await createWorkerFixture(t, aiVars);
    const cookie = await fixture.addOwner("worker-ai-closed@example.test");
    assert.deepEqual(await fixture.available(cookie), []);
    const response = await fixture.call(runsPath, { cookie, key: "worker-ai-closed-mail-0001", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "AI_UNAVAILABLE");
    await fixture.settle();
    assert.deepEqual(await fixture.counts(), { runs: 0, reservations: 0 });
  });
}

test("deployするWorker：合成のGemini応答で、ぬりえ・イラストを受け付け、R2へ保存した画像を表示・ダウンロードでき、成功1回で画像クレジットを1つ消費する", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: IMAGE_PUBLISHED, AI_FEATURE_CONFIG: IMAGE_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-image@example.test");
  assert.deepEqual(await fixture.available(cookie), ["illust", "nurie"]);

  for (const [featureId, { input }] of Object.entries(IMAGE_FEATURES)) {
    const accepted = await fixture.call(runsPath, { cookie, key: `worker-ai-${featureId}-0001`, body: { feature_id: featureId, input, file_ids: [] } });
    assert.equal(accepted.status, 202, await accepted.clone().text());
    const { run_id: runId } = await accepted.json();
    await fixture.settle();

    const run = await (await fixture.call(`/api/v1/ai-runs/${runId}`, { cookie })).json();
    assert.equal(run.status, "succeeded", JSON.stringify(run));
    assert.equal(run.settlement_status, "settled");
    assert.equal(run.result.kind, "image");
    assert.deepEqual({ width: run.result.width, height: run.result.height, type: run.result.content_type }, { width: 1024, height: 1024, type: "image/png" });

    const shown = await fixture.call(`/api/v1/files/${run.result.file_id}/content`, { cookie });
    assert.equal(shown.status, 200);
    assert.equal(shown.headers.get("content-type"), "image/png");
    const bytes = new Uint8Array(await shown.arrayBuffer());
    assert.equal(bytes.byteLength, run.result.byte_length);
    assert.deepEqual([...bytes.subarray(0, 8)], PNG_SIGNATURE);
    const downloaded = await fixture.call(`/api/v1/files/${run.result.file_id}/content?download=1`, { cookie });
    assert.equal(downloaded.status, 200);
    assert.match(downloaded.headers.get("content-disposition"), /^attachment; filename=".+\.png"$/u);

    assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 1, consumed: 1 });
    const unit = await fixture.database.prepare("SELECT user_credit_unit FROM quota_reservations WHERE run_id = ?").bind(runId).first();
    assert.equal(unit.user_credit_unit, IMAGE_CREDIT_UNIT);
  }
});

test("deployするWorker：ぬりえの再生成は別のRunになり、元の画像を残したまま、成功ごとに画像クレジットを1つ消費する", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: IMAGE_PUBLISHED, AI_FEATURE_CONFIG: IMAGE_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-image-regenerate@example.test");
  const accepted = await fixture.call(runsPath, { cookie, key: "worker-ai-nurie-parent-0001", body: { feature_id: "nurie", input: IMAGE_FEATURES.nurie.input, file_ids: [] } });
  assert.equal(accepted.status, 202);
  const { run_id: parentRunId } = await accepted.json();
  await fixture.settle();
  const regenerated = await fixture.call(`/api/v1/ai-runs/${parentRunId}/regenerations`, { cookie, key: "worker-ai-nurie-child-0001", body: {} });
  assert.equal(regenerated.status, 202, await regenerated.clone().text());
  const { run_id: childRunId, parent_run_id: parent } = await regenerated.json();
  assert.equal(parent, parentRunId);
  assert.notEqual(childRunId, parentRunId);
  await fixture.settle();

  for (const runId of [parentRunId, childRunId]) {
    assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 1, consumed: 1 });
  }
  const files = await fixture.database.prepare("SELECT run_id, file_id FROM artifacts WHERE run_id IN (?, ?) ORDER BY created_at").bind(parentRunId, childRunId).all();
  assert.deepEqual(files.results.map((row) => row.run_id), [parentRunId, childRunId]);
  assert.equal(new Set(files.results.map((row) => row.file_id)).size, 2);
});

test("deployするWorker：GeminiのキーがあるときだけGemini Providerで受け付け、キーは要求の見出しにだけ渡し、成功で画像クレジット1と上限見積もりの原価を記録する", async (t) => {
  const geminiConfig = JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }), illust: imageConfig({ providerId: "gemini" }) });
  const fixture = await createWorkerFixture(t, { GEMINI_API_KEY: GEMINI_KEY, AI_PUBLISHED_FEATURES: IMAGE_PUBLISHED, AI_FEATURE_CONFIG: geminiConfig });
  const cookie = await fixture.addOwner("worker-ai-gemini@example.test");
  assert.deepEqual(await fixture.available(cookie), ["illust", "nurie"]);
  const requests = stubFetch(t, (url, init) => syntheticGeminiImageFetch(String(url), init));

  for (const featureId of Object.keys(IMAGE_FEATURES)) {
    const accepted = await fixture.call(runsPath, { cookie, key: `worker-ai-gemini-${featureId}-01`, body: { feature_id: featureId, input: IMAGE_FEATURES[featureId].input, file_ids: [] } });
    assert.equal(accepted.status, 202, await accepted.clone().text());
    const { run_id: runId } = await accepted.json();
    await fixture.settle();
    const run = await (await fixture.call(`/api/v1/ai-runs/${runId}`, { cookie })).json();
    assert.ok(!JSON.stringify(run).includes(GEMINI_KEY), JSON.stringify(run));
    assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 1, consumed: 1 });
    const cost = await fixture.database.prepare("SELECT provider_id, model_id, pricing_version, fx_version, jpy_cost_micros FROM usage_ledger WHERE run_id = ? AND kind = 'provider_cost'").bind(runId).first();
    assert.deepEqual({ ...cost }, {
      provider_id: "gemini", model_id: IMAGE_GENERATION_POLICY.modelId, pricing_version: "google-standard-2026-10-17-max-estimate",
      fx_version: "provisional-150-jpy-per-usd", jpy_cost_micros: GEMINI_IMAGE_MAX_COST_JPY_MICROS,
    });
  }
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_GENERATION_POLICY.modelId}:generateContent`;
  assert.deepEqual(requests, [{ url: endpoint, key: GEMINI_KEY }, { url: endpoint, key: GEMINI_KEY }]);
});

test("deployするWorker：Geminiが失敗を返したぬりえは、画像クレジットを消費しない", async (t) => {
  const fixture = await createWorkerFixture(t, { GEMINI_API_KEY: GEMINI_KEY, AI_PUBLISHED_FEATURES: "nurie", AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }) }) });
  const cookie = await fixture.addOwner("worker-ai-gemini-failed@example.test");
  stubFetch(t, () => new Response("synthetic invalid request", { status: 400 }));
  const accepted = await fixture.call(runsPath, { cookie, key: "worker-ai-gemini-failed-01", body: { feature_id: "nurie", input: IMAGE_FEATURES.nurie.input, file_ids: [] } });
  assert.equal(accepted.status, 202);
  const { run_id: runId } = await accepted.json();
  await fixture.settle();
  const state = await fixture.runState(runId);
  assert.equal(state.run, "failed");
  assert.equal(state.consumed, 0);
});

test("deployするWorker：受付後に画像の保存先（R2）がなくなると、受付済みのぬりえを実行せず、クレジットも消費しない", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "nurie", AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig() }) });
  const cookie = await fixture.addOwner("worker-ai-image-no-r2@example.test");
  const runId = await fixture.acceptWithoutDispatch("nurie", cookie, "worker-ai-image-no-r2-0001");
  await fixture.scheduled({ ...fixture.env, FILES: undefined });
  assert.deepEqual(await fixture.runState(runId), { run: "queued", reservation: "pending", reserved: 1, consumed: 0 });
  const artifacts = await fixture.database.prepare("SELECT COUNT(*) AS n FROM artifacts WHERE run_id = ?").bind(runId).first();
  assert.equal(artifacts.n, 0);
});

test("deployするWorker：画像の保存先（R2）がないWorkerに画像の機能を設定すると、テキストの機能も含めて受付が閉じる", async (t) => {
  const fixture = await createWorkerFixture(t, {
    FILES: undefined, AI_PUBLISHED_FEATURES: "mail,nurie",
    AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig(), nurie: imageConfig() }),
  });
  const cookie = await fixture.addOwner("worker-ai-image-no-r2-all@example.test");
  assert.deepEqual(await fixture.available(cookie), []);
  const response = await fixture.call(runsPath, { cookie, key: "worker-ai-image-no-r2-mail-01", body: { feature_id: "mail", input: TEXT_FEATURES.mail.input, file_ids: [] } });
  assert.equal(response.status, 503);
  assert.deepEqual(await fixture.counts(), { runs: 0, reservations: 0 });
});

const imageClosedCases = {
  "Geminiのキーが未設定の": { AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }) }) },
  "Geminiの予約原価が上限見積もりより小さい": { GEMINI_API_KEY: GEMINI_KEY, AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini", reservedProviderCostJpyMicros: GEMINI_IMAGE_MAX_COST_JPY_MICROS - 1 }) }) },
  "Geminiのキーが空の": { GEMINI_API_KEY: "", AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }) }) },
  "Geminiのキーの形が不正な": { GEMINI_API_KEY: "bad key!", AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }) }) },
  "画像の保存先（R2）がない": { FILES: undefined, AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig() }) },
  "画像機能のクレジット単位が画像クレジットでない": { AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ userCreditUnit: "generation_credit" }) }) },
  "画像機能の予約クレジットが1でない": { AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ reservedUserCredits: 2 }) }) },
  "画像機能のモデルが画像生成の方針と違う": { AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ modelId: "gemini-3-pro-image" }) }) },
};

for (const [name, aiVars] of Object.entries(imageClosedCases)) {
  test(`deployするWorker：${name}ときは、ぬりえの受付が閉じたままで、Providerを呼ばず、Runもクレジットの予約も作らない`, async (t) => {
    const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: "nurie", ...aiVars });
    const cookie = await fixture.addOwner("worker-ai-image-closed@example.test");
    const requests = stubFetch(t, () => new Response("unexpected", { status: 500 }));
    assert.deepEqual(await fixture.available(cookie), []);
    const response = await fixture.call(runsPath, { cookie, key: "worker-ai-image-closed-0001", body: { feature_id: "nurie", input: IMAGE_FEATURES.nurie.input, file_ids: [] } });
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "AI_UNAVAILABLE");
    await fixture.settle();
    assert.deepEqual(requests, []);
    assert.deepEqual(await fixture.counts(), { runs: 0, reservations: 0 });
  });
}

test("合成モードのenv（drive の --synthetic）：Workerが受け付ける全機能を合成Providerで公開し、開発環境以外では閉じる", () => {
  const vars = syntheticAiWorkerVars();
  const development = readAiWorkerRuntime({ APP_ENV: "development", FILES: {}, ...vars });
  assert.notEqual(development, undefined);
  assert.deepEqual(development.featureManifest.filter(({ runnable }) => runnable).map(({ featureId }) => featureId).sort(), ["geki", "illust", "mail", "nurie", "seisaku", "youroku"]);
  assert.deepEqual(new Set(Object.values(JSON.parse(vars.AI_FEATURE_CONFIG)).map(({ providerId }) => providerId)), new Set(["synthetic"]));
  assert.equal(readAiWorkerRuntime({ APP_ENV: "production", FILES: {}, ...vars }), undefined);
  assert.equal(readAiWorkerRuntime({ APP_ENV: "development", ...vars }), undefined);
});

test("Worker用アプリのキーは解析した設定から作り、空白や項目の順だけが違うenvは同じキー、設定値が違えば別のキーになる", () => {
  const base = { APP_ENV: "development", FILES: {} };
  const key = (aiVars) => {
    const config = parseAiWorkerConfig({ ...base, ...aiVars });
    assert.equal(config.kind, "configured");
    return config.key;
  };
  const config = featureConfig();
  const reordered = Object.fromEntries(Object.entries(config).reverse());
  const original = key({ AI_PUBLISHED_FEATURES: "mail,seisaku", AI_FEATURE_CONFIG: JSON.stringify({ mail: config, seisaku: config }) });
  assert.equal(key({ AI_PUBLISHED_FEATURES: " mail , seisaku ", AI_FEATURE_CONFIG: JSON.stringify({ seisaku: reordered, mail: config }, null, 2) }), original);
  assert.notEqual(key({ AI_PUBLISHED_FEATURES: "mail,seisaku", AI_FEATURE_CONFIG: JSON.stringify({ mail: config, seisaku: featureConfig({ reservedUserCredits: 3 }) }) }), original);
  assert.notEqual(key({ AI_PUBLISHED_FEATURES: "seisaku,mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: config, seisaku: config }) }), original);
});

test("Worker：AIのenvがなければ未設定、あって解析できなければ不正、と区別する", () => {
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {} }), { kind: "unconfigured" });
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {}, AI_FEATURE_CONFIG: ALL_CONFIG }), { kind: "invalid" });
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {}, AI_PUBLISHED_FEATURES: "mail" }), { kind: "invalid" });
});

test("合成モードのenvそのままで、Workerが6機能すべてを受け付けて合成Providerで完了し、予約どおりクレジットを消費する", async (t) => {
  const fixture = await createWorkerFixture(t, syntheticAiWorkerVars());
  const cookie = await fixture.addOwner("worker-ai-synthetic@example.test");
  assert.deepEqual(await fixture.available(cookie), ["geki", "illust", "mail", "nurie", "seisaku", "youroku"]);
  for (const [featureId, { input }] of Object.entries(FEATURE_INPUTS)) {
    const accepted = await fixture.call(runsPath, { cookie, key: `worker-ai-synthetic-${featureId}-01`, body: { feature_id: featureId, input, file_ids: [] } });
    assert.equal(accepted.status, 202, `${featureId}: ${await accepted.clone().text()}`);
    const { run_id: runId } = await accepted.json();
    await fixture.settle();
    assert.deepEqual(await fixture.runState(runId), { run: "succeeded", reservation: "settled", reserved: 1, consumed: 1 }, featureId);
  }
});

test("Worker（fetch）：不正なAI設定の警告は同じ設定で1回だけ出し、要求ごとには繰り返さない", async (t) => {
  const warnings = [];
  t.mock.method(console, "warn", (line) => warnings.push(line));
  const handler = createWorker({ plain: { auth: {} } }, () => "plain");
  const env = { APP_ENV: "development", AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: "{" };
  const context = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
  for (let index = 0; index < 3; index += 1) {
    const response = await handler.fetch(new Request(`${origin}/api/health`), env, context);
    assert.equal(response.status, 200);
  }
  assert.deepEqual(warnings, [JSON.stringify({ event: "ai_worker_config_invalid" })]);
});
