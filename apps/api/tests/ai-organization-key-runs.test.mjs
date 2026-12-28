import assert from "node:assert/strict";
import test from "node:test";

import { IMAGE_GENERATION_POLICY, ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE } from "@minori/contracts";

import { syntheticGeminiImageFetch } from "../dist/domain/ai/synthetic-gemini-image.js";
import { readAiWorkerRuntime } from "../dist/transport/ai-runs/worker-runtime.js";
import { randomEncryptionKey } from "./helpers/ai-keys-fixture.mjs";
import {
  GEMINI_IMAGE_MAX_COST_JPY_MICROS, IMAGE_FEATURES, TEXT_FEATURES,
  createWorkerFixture, featureConfig, imageConfig, organizationId, runsPathFor, stubFetch,
} from "./helpers/ai-worker-fixture.mjs";
import { insertOrganizationAiKey } from "./helpers/organization-ai-key.mjs";

const OTHER_GARDEN = "garden-worker-ai-other";
const KEYS = { [organizationId]: "AQ.garden-a-marker-key", [OTHER_GARDEN]: "AIzaGardenBMarkerKey" };
const ENVIRONMENT_KEY = "environment-marker-key";
const MODELS_URL = "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1";
const GENERATE_URL = `https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_GENERATION_POLICY.modelId}:generateContent`;
const EXTERNAL_BODY_MARKER = "provider-error-body-marker";

const googleError = (status, code, reason) => Response.json({
  error: {
    code: status, status: code, message: `${EXTERNAL_BODY_MARKER} ${KEYS[organizationId]}`,
    ...(reason === undefined ? {} : { details: [{ "@type": "type.googleapis.com/google.rpc.ErrorInfo", reason }] }),
  },
}, { status });
const modelList = () => Response.json({ models: [{ name: "models/model-g" }] });
const generatedImage = () => syntheticGeminiImageFetch(GENERATE_URL, {});

function captureLogs(t) {
  const lines = [];
  for (const method of ["log", "info", "warn", "error"]) t.mock.method(console, method, (...args) => lines.push(args.map(String).join(" ")));
  return lines;
}

async function createGardens(t, env = {}) {
  const fixture = await createWorkerFixture(t, {
    AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(), GEMINI_API_KEY: ENVIRONMENT_KEY,
    AI_PUBLISHED_FEATURES: "nurie,illust,mail",
    AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini" }), illust: imageConfig({ providerId: "gemini" }), mail: featureConfig() }),
    ...env,
  });
  const { database } = fixture;
  let sequence = 0;
  const nextKey = () => `organization-key-run-${sequence += 1}`;
  const ledger = async (runId) => {
    const { results } = await database.prepare("SELECT provider_id, model_id, pricing_version, fx_version, jpy_cost_micros AS cost FROM usage_ledger WHERE run_id = ? AND kind = 'provider_cost'").bind(runId).all();
    assert.equal(results.length, 1);
    return { ...results[0] };
  };
  return {
    ...fixture,
    ledger,
    addKey: (gardenId, overrides) => insertOrganizationAiKey(database, fixture.env, { organizationId: gardenId, apiKey: KEYS[gardenId], ...overrides }),
    async submit(cookie, { gardenId = organizationId, featureId = "nurie", key = nextKey(), input = { ...IMAGE_FEATURES, ...TEXT_FEATURES }[featureId].input, env: callEnv } = {}) {
      return fixture.call(runsPathFor(gardenId), { cookie, key, body: { feature_id: featureId, input, file_ids: [] } }, callEnv);
    },
    accept: (cookie, gardenId = organizationId, featureId = "nurie") => fixture.acceptWithoutDispatch(featureId, cookie, nextKey(), fixture.env, runsPathFor(gardenId)),
    dispatch: (env) => readAiWorkerRuntime(env).dispatch(env, 1),
    outcome: async (runId) => {
      const { outcome_code: code } = await database.prepare("SELECT outcome_code FROM ai_runs WHERE id = ?").bind(runId).first();
      const { cost } = await ledger(runId);
      const { run, reservation, consumed } = await fixture.runState(runId);
      return { run, code, reservation, consumed, cost };
    },
    credential: async (gardenId = organizationId) => {
      const row = await database.prepare("SELECT status, last_failure_kind AS failure FROM organization_ai_credentials WHERE organization_id = ?").bind(gardenId).first();
      return row === null ? null : { ...row };
    },
    storedText: async () => {
      const { results } = await database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'").all();
      const tables = await Promise.all(results.map(async ({ name }) => (await database.prepare(`SELECT * FROM "${name}"`).all()).results));
      return JSON.stringify(tables);
    },
  };
}

async function runIdOf(response) {
  assert.equal(response.status, 202, await response.clone().text());
  return (await response.json()).run_id;
}

async function assertKeyUnavailable(response) {
  assert.equal(response.status, 403, await response.clone().text());
  assert.deepEqual(await response.json(), { code: "ORGANIZATION_AI_KEY_UNAVAILABLE", message: ORGANIZATION_AI_KEY_UNAVAILABLE_MESSAGE });
}

const FAILED_FREE = { run: "failed", reservation: "released", consumed: 0, cost: 0 };

test("T-KEY-01 園ごとの Run はその園のキーだけで送り、保存しない指定を必ず付け、環境変数のキーを使わず、キーをどこにも残さない", async (t) => {
  const logs = captureLogs(t);
  const garden = await createGardens(t);
  const cookies = {
    [organizationId]: await garden.addOwner("key-runs-a@example.test"),
    [OTHER_GARDEN]: await garden.addOwner("key-runs-b@example.test", OTHER_GARDEN),
  };
  for (const gardenId of Object.keys(KEYS)) await garden.addKey(gardenId);
  const requests = stubFetch(t, generatedImage);
  const queued = [];
  for (const [gardenId, featureId] of [[organizationId, "nurie"], [OTHER_GARDEN, "illust"], [OTHER_GARDEN, "nurie"], [organizationId, "illust"]]) {
    queued.push({ gardenId, runId: await garden.accept(cookies[gardenId], gardenId, featureId) });
  }
  await garden.scheduled();

  assert.deepEqual(requests.map(({ key }) => key), queued.map(({ gardenId }) => KEYS[gardenId]));
  for (const { url, body } of requests) {
    assert.equal(url, GENERATE_URL);
    assert.equal(JSON.parse(body).store, false);
  }
  const responses = [];
  for (const { gardenId, runId } of queued) {
    assert.deepEqual(await garden.outcome(runId), { run: "succeeded", code: null, reservation: "settled", consumed: 1, cost: GEMINI_IMAGE_MAX_COST_JPY_MICROS });
    assert.deepEqual(await garden.ledger(runId), {
      provider_id: "gemini", model_id: IMAGE_GENERATION_POLICY.modelId, pricing_version: "google-standard-2026-10-17-max-estimate",
      fx_version: "provisional-150-jpy-per-usd", cost: GEMINI_IMAGE_MAX_COST_JPY_MICROS,
    });
    responses.push(await (await garden.call(`/api/v1/ai-runs/${runId}`, { cookie: cookies[gardenId] })).text());
  }
  const everywhere = [...responses, ...logs, await garden.storedText()].join("\n");
  for (const key of [...Object.values(KEYS), ENVIRONMENT_KEY]) assert.equal(everywhere.includes(key), false);
});

test("T-KEY-01 園の一覧が使えないと伝える機能と、受付がキーを理由に断る機能が一致する", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-list-a@example.test");
  await garden.addOwner("key-list-b@example.test", OTHER_GARDEN);
  await garden.addKey(OTHER_GARDEN);
  stubFetch(t, generatedImage);
  const listed = async () => {
    const { organizations } = await (await garden.call("/api/v1/organizations", { cookie })).json();
    return organizations.find(({ id }) => id === organizationId).aiKeys;
  };
  const refused = async () => {
    const statuses = [];
    for (const featureId of ["illust", "mail", "nurie"]) {
      const response = await garden.submit(cookie, { featureId });
      const { code } = await response.json();
      if (code === "ORGANIZATION_AI_KEY_UNAVAILABLE") statuses.push(featureId);
      else assert.equal(response.status, 202);
    }
    return statuses;
  };
  const setKey = (assignments) => garden.database.prepare(`UPDATE organization_ai_credentials SET ${assignments} WHERE organization_id = ?`).bind(organizationId).run();

  assert.deepEqual(await listed(), { blockedFeatureIds: ["illust", "nurie"], failingProviders: [] });
  assert.deepEqual(await refused(), ["illust", "nurie"]);
  await garden.addKey(organizationId, { status: "needs_check" });
  await setKey("last_failure_kind = 'key_rejected', last_failure_at_ms = 1");
  assert.deepEqual(await listed(), { blockedFeatureIds: ["illust", "nurie"], failingProviders: [] });
  assert.deepEqual(await refused(), ["illust", "nurie"]);
  await setKey("status = 'usable', last_failure_kind = 'billing_blocked'");
  assert.deepEqual(await listed(), { blockedFeatureIds: [], failingProviders: ["google"] });
  assert.deepEqual(await refused(), []);
  await garden.settle();
});

test("T-KEY-01 キーが未登録・要確認の園だけを断り、Run・予約・dispatch を作らず、ほかの園とキーの要らない機能は受け付ける", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-missing-a@example.test");
  const otherCookie = await garden.addOwner("key-missing-b@example.test", OTHER_GARDEN);
  const requests = stubFetch(t, generatedImage);
  await garden.addKey(OTHER_GARDEN);
  await insertOrganizationAiKey(garden.database, garden.env, { organizationId, apiKey: "anthropic-key", provider: "anthropic" });

  await assertKeyUnavailable(await garden.submit(cookie));
  await garden.addKey(organizationId, { status: "needs_check" });
  await assertKeyUnavailable(await garden.submit(cookie));
  await garden.settle();
  assert.deepEqual(await garden.counts(), { runs: 0, reservations: 0 });
  assert.equal(await garden.database.prepare("SELECT COUNT(*) AS n FROM ai_dispatch_outbox").first("n"), 0);
  assert.equal(await garden.database.prepare("SELECT COUNT(*) AS n FROM ai_dispatch_transaction_guards").first("n"), 0);
  assert.deepEqual(requests, []);

  const otherRun = await runIdOf(await garden.submit(otherCookie, { gardenId: OTHER_GARDEN }));
  const mailRun = await runIdOf(await garden.submit(cookie, { featureId: "mail" }));
  await garden.settle();
  assert.equal((await garden.outcome(otherRun)).run, "succeeded");
  assert.equal((await garden.outcome(mailRun)).run, "succeeded");
  assert.deepEqual(requests.map(({ key }) => key), [KEYS[OTHER_GARDEN]]);
});

test("T-KEY-01 受け付けた後にキーを消しても、同じ Idempotency-Key の再送には同じ Run を返し、違う入力は409で断る。暗号化の鍵が無い間だけは再送も503で止める", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-resend@example.test");
  await garden.addKey(organizationId);
  stubFetch(t, generatedImage);
  const key = "organization-key-resend-0001";
  const runId = await runIdOf(await garden.submit(cookie, { key }));
  await garden.settle();
  const { AI_KEY_ENCRYPTION_KEY_V1: _removed, ...withoutKeyring } = garden.env;
  const stopped = await garden.submit(cookie, { key, env: withoutKeyring });
  assert.equal(stopped.status, 503);
  assert.equal((await stopped.json()).code, "AI_UNAVAILABLE");
  await garden.database.prepare("DELETE FROM organization_ai_credentials").run();
  assert.equal(await runIdOf(await garden.submit(cookie, { key })), runId);
  const conflict = await garden.submit(cookie, { key, input: { ...IMAGE_FEATURES.nurie.input, theme: "別の題材" } });
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "IDEMPOTENCY_CONFLICT");
  await assertKeyUnavailable(await garden.submit(cookie));
  await assertKeyUnavailable(await garden.call(`/api/v1/ai-runs/${runId}/regenerations`, { cookie, key: "organization-key-regenerate", body: {} }));
  assert.deepEqual(await garden.counts(), { runs: 1, reservations: 1 });
});

test("T-KEY-01 暗号化の鍵が無い・壊れているときは、キーの要る機能の受付だけを503で止める", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-ring@example.test");
  await garden.addKey(organizationId);
  stubFetch(t, generatedImage);
  for (const encryptionKey of [undefined, "broken"]) {
    const env = { ...garden.env, AI_KEY_ENCRYPTION_KEY_V1: encryptionKey };
    if (encryptionKey === undefined) delete env.AI_KEY_ENCRYPTION_KEY_V1;
    const refused = await garden.submit(cookie, { env });
    assert.equal(refused.status, 503);
    assert.equal((await refused.json()).code, "AI_UNAVAILABLE");
    assert.equal((await garden.submit(cookie, { featureId: "mail", env })).status, 202);
    await garden.settle();
  }
});

const BEFORE_DISPATCH = [
  { name: "キーが消えた", change: (garden) => garden.database.prepare("DELETE FROM organization_ai_credentials").run(), code: "forbidden", credential: null },
  {
    name: "キーが要確認になった", code: "forbidden", credential: { status: "needs_check", failure: null },
    change: (garden) => garden.database.prepare("UPDATE organization_ai_credentials SET status = 'needs_check'").run(),
  },
  {
    name: "別の園の暗号文が入った", code: "provider_permanent_failure", credential: { status: "usable", failure: null }, cause: "credential",
    change: async (garden) => {
      await garden.database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, ?1, ?1, 1)").bind(OTHER_GARDEN).run();
      await garden.addKey(OTHER_GARDEN);
      await garden.database.prepare(`UPDATE organization_ai_credentials SET (ciphertext, iv) =
        (SELECT ciphertext, iv FROM organization_ai_credentials WHERE organization_id = ?1) WHERE organization_id = ?2`).bind(OTHER_GARDEN, organizationId).run();
    },
  },
  {
    name: "暗号化の鍵が外れた", code: "provider_permanent_failure", credential: { status: "usable", failure: null }, cause: "keyring",
    env: ({ AI_KEY_ENCRYPTION_KEY_V1: _removed, ...env }) => env,
  },
];

for (const { name, change, code, credential, cause, env = (current) => current } of BEFORE_DISPATCH) {
  test(`T-KEY-01 受付の後に${name}ときは、事業者を呼ばずに Run を失敗にし、クレジットを返し、園のキーの状態を変えない`, async (t) => {
    const garden = await createGardens(t);
    const cookie = await garden.addOwner("key-changed@example.test");
    await garden.addKey(organizationId);
    const requests = stubFetch(t, generatedImage);
    const runId = await garden.accept(cookie);
    await change?.(garden);
    const logs = captureLogs(t);
    await garden.dispatch(env(garden.env));
    assert.deepEqual(await garden.outcome(runId), { ...FAILED_FREE, code });
    assert.deepEqual(requests, []);
    assert.deepEqual(await garden.credential(), credential);
    assert.deepEqual(logs.filter((line) => line.includes("ai_keys.undecryptable")), cause === undefined ? [] : [JSON.stringify({ event: "ai_keys.undecryptable", provider: "google", cause })]);
  });
}

test("T-KEY-01 受付の後にキーを差し替えたら、新しいキーで送る", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-replaced@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, generatedImage);
  const runId = await garden.accept(cookie);
  await garden.database.prepare("DELETE FROM organization_ai_credentials").run();
  await garden.addKey(organizationId, { apiKey: "AQ.replacement-key" });
  await garden.scheduled();
  assert.equal((await garden.outcome(runId)).run, "succeeded");
  assert.deepEqual(requests.map(({ key }) => key), ["AQ.replacement-key"]);
});

const usable = (failure) => ({ status: "usable", failure });
const PROVIDER_REPLIES = [
  { name: "キーが無効（理由コード）", reply: () => googleError(400, "INVALID_ARGUMENT", "API_KEY_INVALID"), code: "forbidden", credential: { status: "needs_check", failure: "key_rejected" } },
  { name: "キーが無効（401）", reply: () => googleError(401, "UNAUTHENTICATED"), code: "forbidden", credential: { status: "needs_check", failure: "key_rejected" } },
  { name: "権限がなく、確かめ直しは通る", reply: () => googleError(403, "PERMISSION_DENIED"), models: modelList, code: "forbidden", credential: usable("permission_denied") },
  { name: "権限がなく、確かめ直しも拒否", reply: () => googleError(403, "PERMISSION_DENIED"), models: () => googleError(403, "PERMISSION_DENIED"), code: "forbidden", credential: { status: "needs_check", failure: "key_rejected" } },
  { name: "権限がなく、確かめ直せない", reply: () => googleError(403, "PERMISSION_DENIED"), models: () => new Response(null, { status: 500 }), code: "forbidden", credential: usable("permission_denied") },
  { name: "モデルが使えない", reply: () => googleError(404, "NOT_FOUND"), code: "unsupported_model", credential: usable("model_unavailable") },
  { name: "請求が無効（理由コード）", reply: () => googleError(403, "PERMISSION_DENIED", "BILLING_DISABLED"), code: "quota_exhausted", credential: usable("billing_blocked") },
  { name: "請求先の設定が要る", reply: () => googleError(400, "FAILED_PRECONDITION"), code: "quota_exhausted", credential: usable("billing_blocked") },
  { name: "残高切れ", reply: () => googleError(402, "RESOURCE_EXHAUSTED"), code: "quota_exhausted", credential: usable("billing_blocked") },
  { name: "入力の誤り", reply: () => googleError(400, "INVALID_ARGUMENT"), code: "invalid_request", credential: usable(null) },
  { name: "本文の無い400", reply: () => new Response(null, { status: 400 }), code: "invalid_request", credential: usable(null) },
  { name: "形の違う403", reply: () => new Response("<html>", { status: 403 }), code: "forbidden", credential: usable(null) },
  { name: "形の違う401", reply: () => new Response("{", { status: 401 }), code: "forbidden", credential: usable(null) },
  { name: "形の違う404", reply: () => Response.json([], { status: 404 }), code: "unsupported_model", credential: usable(null) },
  { name: "混雑", reply: () => googleError(429, "RESOURCE_EXHAUSTED"), code: "temporary_failure", credential: usable(null) },
];

test("T-KEY-01 事業者の失敗ごとに、Run の理由・クレジット・原価・キーの状態が ADR-054 の表どおりになり、本文をどこにも残さない", async (t) => {
  const logs = captureLogs(t);
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-failures@example.test");
  let replies;
  const requests = stubFetch(t, (url) => String(url) === MODELS_URL ? replies.models() : replies.reply());
  for (const scenario of PROVIDER_REPLIES) {
    const { name, reply, models, code, credential } = scenario;
    replies = { models, reply };
    await garden.addKey(organizationId);
    requests.length = 0;
    const runId = await runIdOf(await garden.submit(cookie));
    await garden.settle();
    assert.deepEqual(await garden.outcome(runId), { ...FAILED_FREE, code }, name);
    assert.deepEqual(await garden.credential(), credential, name);
    assert.deepEqual(requests.map(({ url }) => url), models === undefined ? [GENERATE_URL] : [GENERATE_URL, MODELS_URL], name);
    assert.deepEqual([...new Set(requests.map(({ key }) => key))], [KEYS[organizationId]], name);
    await garden.database.prepare("DELETE FROM organization_ai_credentials").run();
  }
  const everywhere = [...logs, await garden.storedText()].join("\n");
  assert.equal(everywhere.includes(EXTERNAL_BODY_MARKER), false);
  assert.equal(everywhere.includes(KEYS[organizationId]), false);
});

test("T-KEY-01 事業者の障害・時間切れ・リダイレクトでは、受付が不明のまま残し、再送せず、キーの状態を変えない", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-outage@example.test");
  await garden.addKey(organizationId);
  const replies = [
    () => new Response(null, { status: 500 }), () => new Response(null, { status: 503 }), () => new Response(null, { status: 504 }),
    () => new Response(null, { status: 302, headers: { location: "https://elsewhere.example/" } }), () => { throw new TypeError("network"); },
  ];
  const requests = stubFetch(t, () => replies[requests.length - 1]());
  for (const _reply of replies) {
    const runId = await runIdOf(await garden.submit(cookie));
    await garden.settle();
    await garden.scheduled();
    assert.deepEqual(await garden.runState(runId), { run: "running", reservation: "reconcile", reserved: 1, consumed: 0 });
  }
  assert.equal(requests.length, replies.length);
  assert.deepEqual(await garden.credential(), usable(null));
});

test("T-KEY-01 権限なしが続いても、キーの確かめ直しは間隔を空け、園の確かめ直しの回数に数えない", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-permission@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, (url) => String(url) === MODELS_URL ? modelList() : googleError(403, "PERMISSION_DENIED"));
  const checks = () => requests.filter(({ url }) => url === MODELS_URL).length;
  for (let index = 0; index < 3; index += 1) {
    await runIdOf(await garden.submit(cookie));
    await garden.settle();
  }
  assert.equal(checks(), 1);
  await garden.database.prepare("UPDATE organization_ai_credentials SET permission_checked_at_ms = permission_checked_at_ms - ?").bind(10 * 60 * 1_000).run();
  await runIdOf(await garden.submit(cookie));
  await garden.settle();
  assert.equal(checks(), 2);
  assert.equal(await garden.database.prepare("SELECT COUNT(*) AS n FROM ai_key_attempt_limits").first("n"), 0);
});

test("T-KEY-01 成功やほかの失敗を挟んでも確かめ直しの間隔は変わらず、表示は最後の失敗に合わせる", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-interleaved@example.test");
  await garden.addKey(organizationId);
  let reply;
  const requests = stubFetch(t, (url) => String(url) === MODELS_URL ? modelList() : reply());
  const denied = () => googleError(403, "PERMISSION_DENIED");
  for (const [next, failure] of [
    [denied, "permission_denied"], [generatedImage, null], [denied, "permission_denied"], [() => googleError(404, "NOT_FOUND"), "model_unavailable"], [denied, "permission_denied"],
  ]) {
    reply = next;
    await runIdOf(await garden.submit(cookie));
    await garden.settle();
    assert.deepEqual(await garden.credential(), usable(failure));
  }
  assert.equal(requests.filter(({ url }) => url === MODELS_URL).length, 1);
});

test("T-KEY-01 権限なしの確かめ直しを始める時には、Run の失敗とクレジットの返却が済んでいる", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-finalized-first@example.test");
  await garden.addKey(organizationId);
  let seenByCheck;
  stubFetch(t, async (url) => {
    if (String(url) !== MODELS_URL) return googleError(403, "PERMISSION_DENIED");
    seenByCheck = await garden.outcome(await garden.database.prepare("SELECT id FROM ai_runs").first("id"));
    return modelList();
  });
  await runIdOf(await garden.submit(cookie));
  await garden.settle();
  assert.deepEqual(seenByCheck, { ...FAILED_FREE, code: "forbidden" });
});

test("T-KEY-01 権限なしの確かめ直しは、同じ回のほかの園の Run を送り終えてから行う", async (t) => {
  const garden = await createGardens(t);
  const cookies = { [organizationId]: await garden.addOwner("key-queue-a@example.test"), [OTHER_GARDEN]: await garden.addOwner("key-queue-b@example.test", OTHER_GARDEN) };
  for (const gardenId of Object.keys(KEYS)) await garden.addKey(gardenId);
  const requests = stubFetch(t, (url, init) => {
    if (String(url) === MODELS_URL) return modelList();
    return new Headers(init.headers).get("x-goog-api-key") === KEYS[organizationId] ? googleError(403, "PERMISSION_DENIED") : generatedImage();
  });
  const denied = await garden.accept(cookies[organizationId]);
  const waiting = await garden.accept(cookies[OTHER_GARDEN], OTHER_GARDEN);
  await garden.dispatch(garden.env);
  assert.deepEqual(requests.map(({ url, key }) => [url, key]), [[GENERATE_URL, KEYS[organizationId]], [GENERATE_URL, KEYS[OTHER_GARDEN]], [MODELS_URL, KEYS[organizationId]]]);
  assert.deepEqual([(await garden.outcome(denied)).run, (await garden.outcome(waiting)).run], ["failed", "succeeded"]);
});

test("T-KEY-01 送信中に Run が取り消されて結果が不明になっても、分かったキー無効は記録する", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-cancelled@example.test");
  await garden.addKey(organizationId);
  const runId = await garden.accept(cookie);
  stubFetch(t, async () => {
    const cancelled = await garden.call(`/api/v1/ai-runs/${runId}/cancel`, { cookie, key: "organization-key-cancel", body: {} });
    assert.equal(cancelled.status, 202, await cancelled.clone().text());
    return googleError(401, "UNAUTHENTICATED");
  });
  await garden.dispatch(garden.env);
  assert.deepEqual(await garden.runState(runId), { run: "cancelled", reservation: "reconcile", reserved: 1, consumed: 0 });
  assert.deepEqual(await garden.credential(), { status: "needs_check", failure: "key_rejected" });
});

test("T-KEY-01 キーを読めない障害では、事業者を呼ばずに Run を待ちへ戻し、直れば同じ Run を1回だけ送る", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-unreadable@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, generatedImage);
  const runId = await garden.accept(cookie);
  await garden.database.prepare("ALTER TABLE organization_ai_credentials RENAME TO unavailable_credentials").run();
  const logs = captureLogs(t);
  assert.equal((await garden.dispatch(garden.env)).counts.released, 1);
  assert.deepEqual(logs.filter((line) => line.includes("ai_keys.")), [JSON.stringify({ event: "ai_keys.unreadable", provider: "google" })]);
  assert.deepEqual(requests, []);
  assert.deepEqual(await garden.runState(runId), { run: "running", reservation: "pending", reserved: 1, consumed: 0 });
  await garden.database.prepare("ALTER TABLE unavailable_credentials RENAME TO organization_ai_credentials").run();
  await garden.scheduled();
  assert.equal((await garden.outcome(runId)).run, "succeeded");
  assert.equal(requests.length, 1);
});

test("T-KEY-01 保存した入力が今の形に合わないときは、事業者を呼ばずに失敗にし、原価を0円、キーの状態をそのままにする", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-stale-input@example.test");
  await garden.addKey(organizationId);
  const requests = stubFetch(t, generatedImage);
  const runId = await garden.accept(cookie);
  await garden.database.prepare("UPDATE ai_run_inputs SET input_json = ?").bind(JSON.stringify({ feature_id: "nurie", input: {}, file_ids: [] })).run();
  await garden.scheduled();
  assert.deepEqual(await garden.outcome(runId), { ...FAILED_FREE, code: "invalid_request" });
  assert.equal((await garden.ledger(runId)).pricing_version, "local-provider-not-called-v1");
  assert.deepEqual(requests, []);
  assert.deepEqual(await garden.credential(), usable(null));
});

test("T-KEY-01 成功は、送信より前の失敗だけを消す。送信中に付いた失敗と要確認は残す", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-success@example.test");
  await garden.addKey(organizationId);
  const fail = (atMs, status = "usable") => garden.database.prepare("UPDATE organization_ai_credentials SET last_failure_kind = 'billing_blocked', last_failure_at_ms = ?, status = ?").bind(atMs, status).run();
  let duringRequest = async () => {};
  stubFetch(t, async () => { await duringRequest(); return generatedImage(); });
  const generate = async () => {
    const runId = await runIdOf(await garden.submit(cookie));
    await garden.settle();
    assert.equal((await garden.outcome(runId)).run, "succeeded");
  };

  await fail(Date.now() - 1);
  await generate();
  assert.deepEqual(await garden.credential(), usable(null));

  duringRequest = () => fail(Date.now() + 1);
  await generate();
  assert.deepEqual(await garden.credential(), usable("billing_blocked"));

  duringRequest = () => fail(1, "needs_check");
  await generate();
  assert.deepEqual(await garden.credential(), { status: "needs_check", failure: "billing_blocked" });
});

test("T-KEY-01 キーの状態を記録できなくても、事業者の結果を失わない", async (t) => {
  const garden = await createGardens(t);
  const cookie = await garden.addOwner("key-unrecorded@example.test");
  await garden.addKey(organizationId);
  await garden.database.prepare("UPDATE organization_ai_credentials SET last_failure_kind = 'billing_blocked', last_failure_at_ms = 1").run();
  await garden.database.prepare("CREATE TRIGGER refuse_key_updates BEFORE UPDATE ON organization_ai_credentials BEGIN SELECT RAISE(ABORT, 'refused'); END").run();
  const logs = captureLogs(t);
  const replies = [generatedImage, () => googleError(401, "UNAUTHENTICATED")];
  const requests = stubFetch(t, () => replies[requests.length - 1]());
  const outcomes = [];
  for (const _reply of replies) {
    const runId = await runIdOf(await garden.submit(cookie));
    await garden.settle();
    outcomes.push(await garden.outcome(runId));
  }
  assert.deepEqual(outcomes.map(({ run, code }) => [run, code]), [["succeeded", null], ["failed", "forbidden"]]);
  assert.deepEqual(logs.filter((line) => line.includes("use_unrecorded")), ["succeeded", "key_rejected"].map((use) => JSON.stringify({ event: "ai_keys.use_unrecorded", provider: "google", use })));
});
