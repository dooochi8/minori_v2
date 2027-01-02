import assert from "node:assert/strict";
import test from "node:test";

import { FEATURE_AI_KEY_PROVIDERS, TEXT_FEATURE_IDS, savedTextDraft } from "@minori/contracts";
import { WORKER_PROVIDER_KEYS } from "../dist/domain/ai/provider-keys.js";
import { claudeMaxCost } from "../dist/domain/ai/claude-models.js";
import { WORKER_FEATURES, WORKER_FEATURE_IDS, createWorkerProviderResolver } from "../dist/domain/ai/worker-providers.js";
import { createWorker } from "../dist/index.js";
import { parseAiWorkerConfig, syntheticAiWorkerVars } from "../dist/transport/ai-runs/worker-runtime.js";
import {
  FEATURE_INPUTS, GEMINI_IMAGE_MAX_COST_JPY_MICROS, IMAGE_CONFIG, IMAGE_CREDIT_UNIT, IMAGE_FEATURES, IMAGE_PUBLISHED, PNG_SIGNATURE, TEXT_FEATURES,
  createWorkerFixture, featureConfig, imageConfig, origin, runsPath, stubFetch,
} from "./helpers/ai-worker-fixture.mjs";
import { withSetTimeoutHeld } from "./helpers/held-set-timeout.mjs";
import { configuredAiWorkerRuntime } from "./helpers/configured-ai-worker.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const ALL_CONFIG = JSON.stringify({ mail: featureConfig(), seisaku: featureConfig(), youroku: featureConfig(), geki: featureConfig(), kotoba: featureConfig(), otayori: featureConfig(), denwa: featureConfig(), hiyari: featureConfig(), asobi: featureConfig(), hattatsu: featureConfig(), ehon: featureConfig() });
const ALL_PUBLISHED = "mail,seisaku,youroku,geki,kotoba,otayori,denwa,hiyari,asobi,hattatsu,ehon";

test("機能ごとに要るキーの事業者は、設定画面とホームが見せる契約の表と同じ", () => {
  const resolve = createWorkerProviderResolver({ appEnvironment: "development", imageStorage: true });
  const keyed = Object.keys(WORKER_PROVIDER_KEYS).flatMap((providerId) => WORKER_FEATURE_IDS.flatMap((featureId) => {
    const keyProvider = resolve(providerId, featureId)?.keyProvider ?? null;
    return keyProvider === null ? [] : [[featureId, keyProvider]];
  }));
  assert.deepEqual(keyed.map(([featureId]) => featureId).sort(), [...WORKER_FEATURE_IDS].sort());
  assert.deepEqual(keyed, keyed.map(([featureId]) => [featureId, FEATURE_AI_KEY_PROVIDERS[featureId]]));
  assert.ok(WORKER_FEATURE_IDS.every((featureId) => FEATURE_AI_KEY_PROVIDERS[featureId] !== null));
});

test("deployするWorker：envで受付設定と公開機能を与えると、テキストの全機能を受け付け、受付後にWorkerの中で合成Providerを実行して結果を返す", async (t) => {
  const fixture = await createWorkerFixture(t, { AI_PUBLISHED_FEATURES: ALL_PUBLISHED, AI_FEATURE_CONFIG: ALL_CONFIG });
  const cookie = await fixture.addOwner("worker-ai-owner@example.test");
  assert.deepEqual(await fixture.available(cookie), ["asobi", "denwa", "ehon", "geki", "hattatsu", "hiyari", "kotoba", "mail", "otayori", "seisaku", "youroku"]);
  assert.deepEqual(Object.keys(TEXT_FEATURES).sort(), [...TEXT_FEATURE_IDS].sort());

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
    assert.deepEqual(JSON.parse(savedTextDraft(featureId, run.result.content)), draft);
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
  for (const featureId of ["seisaku", "youroku", "geki", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "nurie"]) {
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
  "テキスト機能に画像専用のProviderを指定した": { AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: JSON.stringify({ mail: featureConfig({ providerId: "gemini" }) }) },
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
  "Geminiの予約原価が上限見積もりより小さい": { AI_FEATURE_CONFIG: JSON.stringify({ nurie: imageConfig({ providerId: "gemini", reservedProviderCostJpyMicros: GEMINI_IMAGE_MAX_COST_JPY_MICROS - 1 }) }) },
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
  const development = configuredAiWorkerRuntime({ APP_ENV: "development", FILES: {}, ...vars });
  assert.deepEqual(development.featureManifest.filter(({ runnable }) => runnable).map(({ featureId }) => featureId).sort(), ["asobi", "denwa", "ehon", "geki", "hattatsu", "hiyari", "illust", "kotoba", "mail", "nurie", "otayori", "seisaku", "youroku"]);
  assert.deepEqual(new Set(Object.values(JSON.parse(vars.AI_FEATURE_CONFIG)).map(({ providerId }) => providerId)), new Set(["synthetic"]));
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "production", FILES: {}, ...vars }), { kind: "invalid" });
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", ...vars }), { kind: "invalid" });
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

test("T-COST-01 検索する機能は、検索の料金を含む上限の見積もりより少ない予約では受付を開かない", (t) => {
  const search = { maxSearches: 3 };
  t.mock.property(WORKER_FEATURES, "kotoba", { ...WORKER_FEATURES.kotoba, search });
  const { jpyCostMicros } = claudeMaxCost("claude-haiku-5-5", { version: "test-150", jpyPerUsd: 150 }, WORKER_FEATURES.kotoba.maxOutputTokens, search);
  const opens = (reservedProviderCostJpyMicros) => parseAiWorkerConfig({
    APP_ENV: "development", FILES: {}, AI_PUBLISHED_FEATURES: "kotoba",
    AI_FEATURE_CONFIG: JSON.stringify({ kotoba: featureConfig({ providerId: "claude", modelId: "claude-haiku-5-5", reservedProviderCostJpyMicros, providerCostJpyMicrosLimit: 5_000_000_000 }) }),
  }).kind;
  assert.deepEqual([opens(jpyCostMicros), opens(jpyCostMicros - 1)], ["configured", "invalid"]);
});

test("Worker：AIのenvがなければ未設定、あって解析できなければ不正、と区別する", () => {
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {} }), { kind: "unconfigured" });
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {}, AI_FEATURE_CONFIG: ALL_CONFIG }), { kind: "invalid" });
  assert.deepEqual(parseAiWorkerConfig({ APP_ENV: "development", FILES: {}, AI_PUBLISHED_FEATURES: "mail" }), { kind: "invalid" });
});

test("合成モードのenvそのままで、Workerが全機能を受け付けて合成Providerで完了し、予約どおりクレジットを消費する", async (t) => {
  const fixture = await createWorkerFixture(t, syntheticAiWorkerVars());
  const cookie = await fixture.addOwner("worker-ai-synthetic@example.test");
  assert.deepEqual(await fixture.available(cookie), ["asobi", "denwa", "ehon", "geki", "hattatsu", "hiyari", "illust", "kotoba", "mail", "nurie", "otayori", "seisaku", "youroku"]);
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
  const { database, bucket } = await createMigratedLocalStorage(t, "ai-worker-config-warning");
  const handler = createWorker({ plain: { auth: {} } }, () => "plain");
  const env = { APP_ENV: "development", DB: database, FILES: bucket, AI_PUBLISHED_FEATURES: "mail", AI_FEATURE_CONFIG: "{" };
  const context = { waitUntil: () => {}, passThroughOnException: () => {}, props: {} };
  for (let index = 0; index < 3; index += 1) {
    const response = await withSetTimeoutHeld(t, () => handler.fetch(new Request(`${origin}/api/health`), env, context));
    assert.equal(response.status, 200);
  }
  assert.deepEqual(warnings, [JSON.stringify({ event: "ai_worker_config_invalid" })]);
});
