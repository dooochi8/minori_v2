import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS, isPublicApiError } from "@minori/contracts";
import { Miniflare } from "miniflare";

import {
  createAiAcceptanceRouter,
} from "../dist/transport/ai-runs/acceptance-router.js";
import { readBoundedJson } from "../dist/transport/request-body.js";

const ORIGIN = "http://minori.test";
const NOW = 1_800_000_000_000;
const ACCEPTED_AT = new Date(NOW).toISOString();


async function applyMigrations(database) {
  const migrations = (await readdir(new URL("../../../packages/db/drizzle/", import.meta.url))).filter((name) => name.endsWith(".sql")).sort();
  for (const name of migrations) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

function serverConfig(overrides = {}) {
  return {
    features: {
      mail: {
        providerId: "provider-mail",
        modelId: "model-mail",
        userCreditUnit: "generation_credit",
        reservedUserCredits: 1,
        reservedProviderCostJpyMicros: 100,
        userCreditLimit: 5,
        providerCostJpyMicrosLimit: 1_000,
        validateInput: (input) => typeof input.subject === "string",
      },
    },
    ...overrides,
  };
}

async function createFixture(t, options = {}) {
  const name = `image-dispatch-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name,
          type: "worker",
          compatibilityDate: "2026-09-21",
          compatibilityFlags: ["nodejs_compat"],
          manifest: {
            mainModule: "index.js",
            modulesRoot: process.cwd(),
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch() { return new Response('ok') } }",
              },
            },
          },
          env: { DB: { type: "d1", name }, FILES: { type: "r2", name } },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  await applyMigrations(database);
  await database.batch([
    database
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-a', 'A先生', 'a@example.test', 1, ?, ?)",
      )
      .bind(NOW, NOW),
    database
      .prepare(
        "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-a', ?, 'secret-session-token', ?, ?, 'user-a')",
      )
      .bind(NOW + 60_000, NOW, NOW),
    database
      .prepare(
        "INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('consent-a-terms', 'user-a', 'terms_privacy', 'terms', ?, ?), ('consent-a-privacy', 'user-a', 'terms_privacy', 'privacy', ?, ?)",
      )
      .bind(CURRENT_CONSENT_VERSIONS.terms, NOW, CURRENT_CONSENT_VERSIONS.privacy, NOW),
    externalAiConsentStatement(database, "user-a", NOW),
    database
      .prepare(
        "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'ひかり園', 'hikari', ?)",
      )
      .bind(NOW),
    database
      .prepare(
        "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-a', 'garden-a', 'user-a', 'owner', ?)",
      )
      .bind(NOW),
    database
      .prepare(
        "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
      )
      .bind(NOW, NOW),
    database
      .prepare(
        "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-a', 'garden-a', 'user-a', 'active', 1, ?, ?)",
      )
      .bind(NOW, NOW),
  ]);

  const bucket = await miniflare.getR2Bucket("FILES");
  const bindings = { DB: database, FILES: bucket };
  const routeOptions = {
    getVerifiedSession: async () =>
      options.session === null
        ? null
        : (options.session ?? { sessionId: "session-a", userId: "user-a" }),
    isTrustedOrigin: (request) =>
      options.trustedOrigin === undefined
        ? request.headers.get("origin") === ORIGIN
        : options.trustedOrigin,
    readJson: async (request) => {
      if (request.headers.get("x-test-bounded") === "reject") {
        throw new Error("body exceeds 4KiB");
      }
      return request.json();
    },
    serverConfig:
      options.serverConfig === undefined ? serverConfig() : options.serverConfig,
    now: () => NOW,
  };
  const router = createAiAcceptanceRouter(routeOptions);
  return { database, bucket, bindings, router, routeOptions, miniflare };
}

function request(
  body,
  { key = "request-key-000001", origin = ORIGIN, headers = {}, rawBody } = {},
) {
  const requestHeaders = new Headers({
    origin,
    "content-type": "application/json",
    "idempotency-key": key,
    ...headers,
  });
  return new Request(`${ORIGIN}/organizations/garden-a/ai-runs`, {
    method: "POST",
    headers: requestHeaders,
    body: rawBody ?? JSON.stringify(body),
  });
}

async function call(fixture, body, options) {
  return fixture.router.request(
    request(body, options),
    undefined,
    fixture.bindings,
  );
}


import { createAiRunRouter } from "../dist/transport/ai-runs/router.js";
import { createDurableAiRunReadRepository } from "../dist/transport/ai-runs/durable-repository.js";
import { createFilesRouter } from "../dist/transport/files/router.js";
import { runLocalAiDispatchWorker } from "../dist/domain/ai/dispatch-worker.js";
import { syntheticPng } from "../../../tests/fixtures/gemini-image.mjs";

const png = syntheticPng();
const retention = new Date(NOW + 86400_000).toISOString();
const imageBody = { feature_id: "nurie", input: { theme: "ぞう", target_age: "1〜2歳" } };
const config = { features: Object.fromEntries(["nurie", "illust"].map((feature) => [feature, {
  providerId: "image-test", modelId: "image-test", userCreditUnit: "image_credit", reservedUserCredits: 1,
  reservedProviderCostJpyMicros: 100, userCreditLimit: 10, providerCostJpyMicrosLimit: 10000, validateInput: () => true,
}])) };
function worker(f, result = { kind: "succeeded", delivery: "complete", output: png, providerRequestId: "image-request" }, overrides = {}) {
  let calls = 0;
  return {
    options: { database: f.database, bucket: f.bucket, now: () => ACCEPTED_AT,
      maxCandidates: 10, leaseDurationMs: 60000, maxOutputTokens: 4096, consumedUserCredits: 99,
      resultRetentionExpiresAt: () => retention,
      provider: { id: "image-test", modelId: "image-test", capabilities: new Set(["image"]), async execute(req) { calls++; assert.equal(req.maxOutputTokens, 4096); assert.equal(req.attemptNumber, 1); return result; } },
      ...overrides,
    }, get calls() { return calls; },
  };
}
async function imageFixture(t) { return createFixture(t, { serverConfig: config }); }
async function accepted(f, body = imageBody, options) {
  const response = await call(f, body, options); assert.equal(response.status, 202, await response.clone().text()); return response.json();
}
async function snapshot(f) { return f.database.prepare("SELECT (SELECT COUNT(*) FROM artifacts) artifacts, (SELECT COUNT(*) FROM private_files) files, (SELECT COUNT(*) FROM ai_run_results) text_results, (SELECT SUM(consumed_user_credits) FROM quota_reservations) credits, (SELECT COUNT(*) FROM usage_ledger WHERE kind = 'user_credit' AND quantity > 0) settlements").first(); }
async function readPublic(f, runId) {
  const router = createAiRunRouter({ repository: createDurableAiRunReadRepository({ database: f.database, now: () => ACCEPTED_AT }), authorizeRunAccess: async () => true });
  const response = await router.request(new Request(`http://minori.test/${runId}`), undefined, f.bindings);
  assert.equal(response.status, 200, await response.clone().text()); return response.json();
}
function filesRouter(f, session = { sessionId: "session-a", userId: "user-a" }, now = NOW) { return createFilesRouter({ getVerifiedSession: async () => session, isTrustedOrigin: () => true, readJson: (req) => req.json(), now: () => now }); }

test("HTTP画像受付→D1 outbox→worker→R2→認可PNG配信、クレジット1だけ精算", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f); const w = worker(f);
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.completed, 1, JSON.stringify(report));
  const run = await readPublic(f, receipt.run_id);
  assert.deepEqual(run.result, { reference: `artifact:${receipt.run_id}`, kind: "image", file_id: `generated:${receipt.run_id}`, content_type: "image/png", width: 1024, height: 1024, byte_length: Buffer.from(png, "base64").length });
  assert.deepEqual(run.artifact_ids, [run.result.reference]); assert.equal(run.settlement_status, "reconciliation_pending");
  assert.equal(JSON.stringify(run).includes(png), false); assert.equal(JSON.stringify(run).includes("private/"), false);
  const content = await filesRouter(f).request(new Request(`http://minori.test/files/${run.result.file_id}/content?download=1`), undefined, f.bindings);
  assert.equal(content.status, 200, await content.clone().text()); assert.equal(content.headers.get("cache-control"), "no-store"); assert.equal(content.headers.get("content-type"), "image/png"); assert.match(content.headers.get("content-disposition"), /^attachment/u); assert.equal(Buffer.from(await content.arrayBuffer()).toString("base64"), png);
  assert.deepEqual(await snapshot(f), { artifacts: 1, files: 1, text_results: 0, credits: 1, settlements: 1 });
  assert.equal((await runLocalAiDispatchWorker(w.options)).candidates, 0); assert.equal(w.calls, 1);
  const repeat = await accepted(f); assert.equal(repeat.run_id, receipt.run_id);
  const regenerated = await accepted(f, { ...imageBody, parent_run_id: receipt.run_id }, { key: "regenerate-key-0001" }); assert.notEqual(regenerated.run_id, receipt.run_id); assert.equal(regenerated.parent_run_id, receipt.run_id);
  assert.equal((await runLocalAiDispatchWorker(w.options)).counts.completed, 1);
  assert.equal((await snapshot(f)).credits, 2); assert.equal(w.calls, 2);
  const alias = await f.router.request(new Request(`${ORIGIN}/ai-runs/${receipt.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": "alias-regenerate-0001" }, body: JSON.stringify({ input_override: { theme: "ねこ", target_age: "1〜2歳" } }) }), undefined, f.bindings);
  assert.equal(alias.status, 202, await alias.clone().text()); assert.equal((await alias.json()).parent_run_id, receipt.run_id);
});

test("illustも同じ永続化経路を通り、親scope/feature/terminalを検査する", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f); const w = worker(f);
  const pendingParent = await call(f, { ...imageBody, parent_run_id: receipt.run_id }, { key: "pending-parent-0001" }); assert.equal(pendingParent.status, 400);
  await runLocalAiDispatchWorker(w.options);
  const wrongFeature = { feature_id: "illust", input: { theme: "ぞう", style: "かわいい" }, parent_run_id: receipt.run_id };
  assert.equal((await call(f, wrongFeature, { key: "wrong-feature-0001" })).status, 400);
  const other = await accepted(f, { feature_id: "illust", input: { content: "ぞう", style: "かわいい" } }, { key: "illust-key-000001" });
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.completed, 1, JSON.stringify(report)); assert.equal((await readPublic(f, other.run_id)).result.kind, "image");
});

for (const [name, result, outcome] of [
  ["refused", { kind: "refused", refusalCode: "provider_refusal" }, "failed"],
  ["empty", { kind: "succeeded", delivery: "complete", output: "" }, "failed"],
  ["invalid", { kind: "succeeded", delivery: "complete", output: "bad-png" }, "failed"],
  ["unknown", { kind: "acceptance_unknown", errorCode: "provider_timeout" }, "unknown"],
]) test(`${name}は画像・消費・再送を作らない`, async (t) => {
  const f = await imageFixture(t); await accepted(f); const w = worker(f, result); const report = await runLocalAiDispatchWorker(w.options);
  assert.equal(report.counts[outcome], 1, JSON.stringify(report)); const state = await snapshot(f); assert.equal(state.artifacts, 0); assert.equal(state.files, 0); assert.equal(state.credits, 0); assert.equal(state.settlements, 0); assert.equal((await runLocalAiDispatchWorker(w.options)).candidates, 0); assert.equal(w.calls, 1);
});

test("R2応答不明はunknownを保持して再送しない", async (t) => {
  const f = await imageFixture(t); await accepted(f); const w = worker(f, undefined, { bucket: { async put() { throw new Error("R2 unavailable"); } } });
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.unknown, 1, JSON.stringify(report)); assert.equal((await snapshot(f)).credits, 0); assert.equal((await runLocalAiDispatchWorker(w.options)).candidates, 0); assert.equal(w.calls, 1);
});

test("保存中の退園は原子guardで公開/精算を拒否、再dispatchもしない", async (t) => {
  const f = await imageFixture(t); await accepted(f);
  const w = worker(f, undefined, { bucket: { async put(...args) { const value = await f.bucket.put(...args); await f.database.prepare("DELETE FROM member WHERE id = 'membership-a'").run(); return value; } } });
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.unknown, 1, JSON.stringify(report)); assert.equal((await snapshot(f)).artifacts, 0); assert.equal((await snapshot(f)).credits, 0); assert.equal((await runLocalAiDispatchWorker(w.options)).candidates, 0);
});

test("D1最終保存失敗で画像も精算も公開せず、他本人/園/退園/期限後配信を拒否", async (t) => {
  const f = await imageFixture(t); await accepted(f); const w = worker(f);
  await f.database.prepare("CREATE TRIGGER fail_artifact BEFORE INSERT ON artifacts BEGIN SELECT RAISE(ABORT, 'test_d1_failure'); END").run();
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.unknown, 1, JSON.stringify(report)); assert.equal((await snapshot(f)).files, 0); assert.equal((await snapshot(f)).credits, 0); assert.equal(w.calls, 1);
  await f.database.prepare("DROP TRIGGER fail_artifact").run();
  const second = await accepted(f, imageBody, { key: "second-run-key-01" }); assert.equal((await runLocalAiDispatchWorker(w.options)).counts.completed, 1);
  const run = await readPublic(f, second.run_id); const url = `http://minori.test/files/${run.result.file_id}/content`;
  assert.equal((await filesRouter(f, { sessionId: "session-a", userId: "another-user" }).request(new Request(url), undefined, f.bindings)).status, 403);
  await f.database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2 WHERE id = 'session-a'").bind(NOW + 86400_001, NOW + 86460_001).run();
  assert.equal((await filesRouter(f, undefined, NOW + 86400_001).request(new Request(url), undefined, f.bindings)).status, 409);
  await f.database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2 WHERE id = 'session-a'").bind(NOW, NOW + 60000).run();
  await f.database.prepare("DELETE FROM member WHERE id = 'membership-a'").run();
  assert.equal((await filesRouter(f).request(new Request(url), undefined, f.bindings)).status, 403);

});


import { createHmac } from "node:crypto";
import { createApp } from "../dist/index.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { createFileLifecycleService } from "../dist/domain/files/lifecycle.js";

function interceptPublication(database, hook) {
  let publicationPrepared = false;
  return {
    prepare(sql) { if (sql.includes("INSERT INTO artifacts")) publicationPrepared = true; return database.prepare(sql); },
    async batch(statements) {
      if (publicationPrepared) { publicationPrepared = false; return hook(statements); }
      return database.batch(statements);
    },
  };
}
function syntheticQuote() {
  return { providerId: "image-test", modelId: "image-test", currency: "JPY", pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx-v1", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }], nativeCostMicros: 1, jpyCostMicros: 1 };
}
async function reconcile(f, runId, now = ACCEPTED_AT) {
  const attempt = await f.database.prepare("SELECT id FROM ai_attempts WHERE run_id = ?1").bind(runId).first();
  return createDurableAiRepository(f.database).reconcileRun({ runId, now, event: { type: "reconcile", organizationId: "garden-a", userId: "user-a", featureId: "nurie", runId, attemptId: attempt.id, providerRequestId: "image-request", sourceEventKey: `reservation:${runId}:reconcile:${attempt.id}`, occurredAt: now, providerCost: syntheticQuote() } });
}

test("追加境界: R2適用後の応答喪失は同一PNGを読み戻し、既存別画像は上書きしない", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f);
  let puts = 0; const w = worker(f, undefined, { bucket: { async put(...args) { puts++; await f.bucket.put(...args); throw new Error("lost_r2_acknowledgement"); }, get: (...args) => f.bucket.get(...args) } });
  const report = await runLocalAiDispatchWorker(w.options); assert.equal(report.counts.completed, 1, JSON.stringify(report)); assert.equal(puts, 1); assert.equal(w.calls, 1); assert.equal((await snapshot(f)).credits, 1); assert.equal((await readPublic(f, receipt.run_id)).result.kind, "image");
  assert.equal((await runLocalAiDispatchWorker(w.options)).candidates, 0);
  const second = await accepted(f, imageBody, { key: "different-object-0001" });
  const key = `private/garden-a/user-a/generated:${second.run_id}.png`;
  const other = syntheticPng(1, 1);
  await f.bucket.put(key, Buffer.from(other, "base64"), { httpMetadata: { contentType: "image/png" } });
  const mismatch = await runLocalAiDispatchWorker(worker(f).options); assert.equal(mismatch.counts.unknown, 1, JSON.stringify(mismatch));
  assert.equal(Buffer.from(await (await f.bucket.get(key)).arrayBuffer()).toString("base64"), other); assert.equal((await snapshot(f)).credits, 1);
});

test("追加境界: D1保存前失敗はunknown、commit後応答喪失はreceiptとRun結果で成功を再確認", async (t) => {
  const f = await imageFixture(t); await accepted(f);
  const before = worker(f, undefined, { database: interceptPublication(f.database, async () => { throw new Error("before_commit"); }) });
  const failed = await runLocalAiDispatchWorker(before.options); assert.equal(failed.counts.unknown, 1, JSON.stringify(failed)); assert.equal((await snapshot(f)).credits, 0); assert.equal((await snapshot(f)).artifacts, 0); assert.equal(before.calls, 1); assert.equal((await runLocalAiDispatchWorker(before.options)).candidates, 0);
  const receipt = await accepted(f, imageBody, { key: "lost-d1-response-001" }); let committed = 0;
  const after = worker(f, undefined, { database: interceptPublication(f.database, async (statements) => { await f.database.batch(statements); committed++; throw new Error("after_commit_lost_response"); }) });
  const success = await runLocalAiDispatchWorker(after.options); assert.equal(success.counts.completed, 1, JSON.stringify(success)); assert.equal(committed, 1); assert.equal((await snapshot(f)).credits, 1); assert.equal((await readPublic(f, receipt.run_id)).result.kind, "image"); assert.equal((await runLocalAiDispatchWorker(after.options)).candidates, 0); assert.equal(after.calls, 1);
});

test("追加境界: 同時dispatchはProvider1回・不変object1個・消費1に収束", async (t) => {
  const f = await imageFixture(t); await accepted(f); const w = worker(f);
  const reports = await Promise.all([runLocalAiDispatchWorker(w.options), runLocalAiDispatchWorker(w.options)]);
  assert.equal(reports.reduce((sum, report) => sum + report.counts.completed, 0), 1, JSON.stringify(reports)); assert.equal(w.calls, 1); assert.equal((await snapshot(f)).credits, 1); assert.equal((await f.bucket.list()).objects.length, 1);
});

test("追加境界: result TTL後とfile物理DELETE後も原価を照合でき、画像再表示も再消費もしない", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  const expiredNow = new Date(NOW + 86400_001).toISOString();
  const repository = createDurableAiRunReadRepository({ database: f.database, now: () => expiredNow });
  const expired = await repository.getRun(receipt.run_id, { afterSequence: 0, eventLimit: 0 }); assert.equal(expired.result, null); assert.equal(expired.resultExpired, true);
  assert.equal(await reconcile(f, receipt.run_id, expiredNow), true); assert.equal((await snapshot(f)).credits, 1);
  const second = await accepted(f, imageBody, { key: "purge-image-key-0001" }); await runLocalAiDispatchWorker(worker(f).options);
  const fileId = `generated:${second.run_id}`;
  const lifecycle = createFileLifecycleService({ database: f.database, bucket: f.bucket });
  const deletion = await lifecycle.requestDeletion({ sessionId: "session-a", actorUserId: "user-a", organizationId: "garden-a", fileId, nowEpochMs: NOW });
  const purge = await lifecycle.purge({ nowEpochMs: deletion.purgeAtMs + 1, limit: 10 }); assert.equal(purge.purged, 1, JSON.stringify(purge));
  const artifact = await f.database.prepare("SELECT file_id FROM artifacts WHERE run_id = ?1").bind(second.run_id).first(); assert.deepEqual(artifact, { file_id: null });
  const removed = await createDurableAiRunReadRepository({ database: f.database, now: () => ACCEPTED_AT }).getRun(second.run_id, { afterSequence: 0, eventLimit: 0 }); assert.equal(removed.result, null); assert.equal(removed.resultExpired, true);
  assert.equal(await reconcile(f, second.run_id, new Date(deletion.purgeAtMs + 1).toISOString()), true); assert.equal((await snapshot(f)).credits, 2); assert.equal((await runLocalAiDispatchWorker(worker(f).options)).candidates, 0);
});

async function insertForeignParent(f, id, userId, organizationId) {
  await f.database.prepare("INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, outcome_kind, outcome_code, created_at, updated_at, version) VALUES (?1, ?2, ?3, 'nurie', 'foreign-parent-fixture', ?1, 'fixture', 'failed', 'settled', 'failed', 'provider_permanent_failure', ?4, ?4, 1)").bind(id, organizationId, userId, ACCEPTED_AT).run();
}

test("追加境界: 親Run別本人/別園と退園を拒否、通常createAppは画像受付503を維持", async (t) => {
  const f = await imageFixture(t);
  await insertForeignParent(f, "foreign-user-parent", "user-b", "garden-a"); await insertForeignParent(f, "foreign-garden-parent", "user-a", "garden-b");
  for (const parent of ["foreign-user-parent", "foreign-garden-parent"]) {
    assert.equal((await call(f, { ...imageBody, parent_run_id: parent }, { key: `scope-${parent}-0001` })).status, 400);
    const alias = await f.router.request(new Request(`${ORIGIN}/ai-runs/${parent}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": `alias-${parent}-0001` }, body: JSON.stringify({ input_override: imageBody.input }) }), undefined, f.bindings);
    assert.equal(alias.status, parent === "foreign-user-parent" ? 404 : 403);
  }
  const now = Date.now(); const secret = "local-image-test-secret-over-thirty-two-characters";
  await f.database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2 WHERE id = 'session-a'").bind(now, now + 60000).run();
  const token = "secret-session-token"; const signed = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
  const app = createApp(); const bindings = { ...f.bindings, APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable", AUTH_SECRET: secret, AUTH_TRUSTED_ORIGIN: ORIGIN };
  const response = await app.request(new Request(`${ORIGIN}/api/v1/organizations/garden-a/ai-runs`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": "default-app-image-0001", cookie: `better-auth.session_token=${signed}` }, body: JSON.stringify(imageBody) }), undefined, bindings);
  assert.equal(response.status, 503, await response.clone().text()); assert.equal((await response.json()).code, "AI_UNAVAILABLE");
  assert.equal((await f.database.prepare("SELECT COUNT(*) AS count FROM ai_dispatch_outbox").first()).count, 0);
});


test("未確定親は通常POSTとaliasで拒否", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f);
  for (const [status, settlement, outcome, code] of [
    ["cancelled", "reconciliation_pending", "cancelled", null],
    ["failed", "reconciliation_pending", "failed", "provider_permanent_failure"],
    ["cancelled", "not_started", null, null],
    ["failed", "settled", null, null],
    ["succeeded", "reconciliation_pending", null, null],
  ]) await t.test(`${status}/${settlement}/${outcome}`, async () => {
    await f.database.prepare("UPDATE ai_runs SET status = ?2, settlement_status = ?3, outcome_kind = ?4, outcome_code = ?5 WHERE id = ?1").bind(parent.run_id, status, settlement, outcome, code).run();
    const before = await f.database.prepare("SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations, (SELECT COUNT(*) FROM ai_dispatch_outbox) AS outbox").first();
    const direct = await call(f, { ...imageBody, parent_run_id: parent.run_id }, { key: "unsettled-direct-0001" });
    const alias = await f.router.request(new Request(`${ORIGIN}/ai-runs/${parent.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": "unsettled-alias-0001" }, body: JSON.stringify({ input_override: imageBody.input }) }), undefined, f.bindings);
    assert.deepEqual([direct.status, alias.status], [400, 400]);
    assert.deepEqual(await f.database.prepare("SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations, (SELECT COUNT(*) FROM ai_dispatch_outbox) AS outbox").first(), before);
  });
});

test("追加境界: 親Runが受付batch直前に未確定へ変わると予約・Run・outboxを原子rollback", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  for (const [status, settlement, outcome, code] of [
    ["running", "not_started", null, null],
    ["cancelled", "reconciliation_pending", "cancelled", null],
    ["failed", "settled", null, null],
  ]) await t.test(`${status}/${settlement}/${outcome}`, async () => {
    await f.database.prepare("UPDATE ai_runs SET status = 'succeeded', settlement_status = 'reconciliation_pending', outcome_kind = 'completed', outcome_code = NULL WHERE id = ?1").bind(parent.run_id).run();
    let acceptancePrepared = false; let changed = false;
    const database = {
      prepare(sql) { if (sql.includes("INSERT INTO ai_runs")) acceptancePrepared = true; return f.database.prepare(sql); },
      async batch(statements) {
        if (acceptancePrepared && !changed) {
          changed = true; acceptancePrepared = false;
          await f.database.prepare("UPDATE ai_runs SET status = ?2, settlement_status = ?3, outcome_kind = ?4, outcome_code = ?5, version = version + 1 WHERE id = ?1").bind(parent.run_id, status, settlement, outcome, code).run();
        }
        return f.database.batch(statements);
      },
    };
    const response = await call({ ...f, bindings: { ...f.bindings, DB: database } }, { ...imageBody, parent_run_id: parent.run_id }, { key: "parent-race-key-0001" });
    const arrivedLater = await call(f, { ...imageBody, parent_run_id: parent.run_id }, { key: "parent-later-key-001" });
    assert.equal(changed, true); assert.equal(response.status, 400, await response.clone().text());
    assert.deepEqual([response.status, await response.json()], [arrivedLater.status, await arrivedLater.json()]);
    assert.deepEqual(await f.database.prepare("SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations, (SELECT COUNT(*) FROM ai_dispatch_outbox) AS outbox").first(), { runs: 1, reservations: 1, outbox: 1 });
  });
});

import { createServer } from "node:http";

import { createFileMaintenanceService } from "../dist/domain/files/maintenance.js";
import { CORE6_MANIFEST, parseNurieInput, parseIllustInput } from "@minori/contracts";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";

const cleanupNow = new Date(NOW + 86400_001).toISOString();
function maintenance(f, overrides = {}) { return createFileMaintenanceService({ database: f.database, bucket: f.bucket, ...overrides }); }
async function staging(f, runId) { return f.database.prepare("SELECT * FROM ai_generated_image_staging WHERE run_id = ?1").bind(runId).first(); }

test("staging: 公開D1 rollback後もkey/hash/期限が残り、期限後の明示maintenanceだけが回収する", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f);
  await f.database.prepare("CREATE TRIGGER fail_artifact BEFORE INSERT ON artifacts BEGIN SELECT RAISE(ABORT, 'test_d1_failure'); END").run();
  assert.equal((await runLocalAiDispatchWorker(worker(f).options)).counts.unknown, 1);
  const row = await staging(f, receipt.run_id); assert.equal(row.status, "staging"); assert.match(row.sha256, /^[a-f0-9]{64}$/u); assert.equal(row.retention_expires_at, retention);
  assert.notEqual(await f.bucket.head(row.object_key), null); assert.equal((await snapshot(f)).files, 0);
  const completed = await filesRouter(f).request(new Request(`${ORIGIN}/files/generated:${receipt.run_id}/complete`, { method: "POST", headers: { origin: ORIGIN, "idempotency-key": "no-publish-staging-01" } }), undefined, f.bindings);
  assert.equal(completed.status, 403); assert.equal((await snapshot(f)).files, 0);
  assert.equal((await maintenance(f).cleanupGeneratedImages({ now: ACCEPTED_AT })).scanned, 0);
  const cleaned = await maintenance(f).cleanupGeneratedImages({ now: cleanupNow, limit: 1 }); assert.equal(cleaned.cleaned, 1, JSON.stringify(cleaned)); assert.notEqual(cleaned.nextCursor, null);
  assert.equal(await f.bucket.head(row.object_key), null); assert.equal((await staging(f, receipt.run_id)).status, "purged"); assert.equal((await snapshot(f)).credits, 0);
  assert.equal((await maintenance(f).cleanupGeneratedImages({ now: cleanupNow, cursor: cleaned.nextCursor })).scanned, 0);
});

test("staging: 退園guard失敗後の生成物を回収し、公開済ArtifactとR2不一致objectは消さない", async (t) => {
  const f = await imageFixture(t); const published = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  const publishedRow = await staging(f, published.run_id); assert.equal(publishedRow.status, "published");
  await f.database.prepare("UPDATE ai_generated_image_staging SET status = 'staging' WHERE run_id = ?1").bind(published.run_id).run();
  const preserved = await maintenance(f).cleanupGeneratedImages({ now: cleanupNow }); assert.equal(preserved.published, 1); assert.notEqual(await f.bucket.head(publishedRow.object_key), null);
  const orphan = await accepted(f, imageBody, { key: "staging-retirement-01" });
  const w = worker(f, undefined, { bucket: { async put(...args) { const stored = await f.bucket.put(...args); await f.database.prepare("DELETE FROM member WHERE id = 'membership-a'").run(); return stored; } } });
  assert.equal((await runLocalAiDispatchWorker(w.options)).counts.unknown, 1);
  const orphanRow = await staging(f, orphan.run_id);
  await f.bucket.delete(orphanRow.object_key); await f.bucket.put(orphanRow.object_key, Buffer.from(syntheticPng(1, 1), "base64"), { httpMetadata: { contentType: "image/png" } });
  const mismatch = await maintenance(f).cleanupGeneratedImages({ now: cleanupNow }); assert.equal(mismatch.cleaned, 0); assert.equal(mismatch.skipped, 1); assert.notEqual(await f.bucket.head(orphanRow.object_key), null);
  await f.bucket.delete(orphanRow.object_key); await f.bucket.put(orphanRow.object_key, Buffer.from(png, "base64"), { httpMetadata: { contentType: "image/png" } });
  assert.equal((await maintenance(f).cleanupGeneratedImages({ now: new Date(Date.parse(cleanupNow) + 60001).toISOString() })).cleaned, 1);
  assert.notEqual(await f.bucket.head(publishedRow.object_key), null);
});

test("staging: R2削除適用後/D1完了記録後の応答喪失と遅いobject再出現をreceiptで再試行する", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f);
  await f.database.prepare("CREATE TRIGGER fail_artifact BEFORE INSERT ON artifacts BEGIN SELECT RAISE(ABORT, 'test_d1_failure'); END").run();
  await runLocalAiDispatchWorker(worker(f).options); const row = await staging(f, receipt.run_id);
  const lostDelete = maintenance(f, { bucket: { get: (...args) => f.bucket.get(...args), async delete(...args) { await f.bucket.delete(...args); throw new Error("lost_delete_ack"); } } });
  assert.equal((await lostDelete.cleanupGeneratedImages({ now: cleanupNow })).failed, 1); assert.equal((await staging(f, receipt.run_id)).status, "purging");
  const later = new Date(Date.parse(cleanupNow) + 60001).toISOString();
  const database = { prepare(sql) { const statement = f.database.prepare(sql); if (!sql.includes("SET status = 'purged'")) return statement; return { bind(...args) { const bound = statement.bind(...args); return { async run() { await bound.run(); throw new Error("lost_cleanup_d1_ack"); } }; } }; } };
  assert.equal((await maintenance(f, { database }).cleanupGeneratedImages({ now: later })).failed, 1); assert.equal((await staging(f, receipt.run_id)).status, "purged");
  await f.bucket.put(row.object_key, Buffer.from(png, "base64"), { httpMetadata: { contentType: "image/png" } });
  assert.equal((await maintenance(f).cleanupGeneratedImages({ now: new Date(Date.parse(later) + 1).toISOString() })).cleaned, 1); assert.equal(await f.bucket.head(row.object_key), null);
});

test("staging: maintenanceの回収claimが公開より先に確定したら公開batchは全rollbackする", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f); let cleanup;
  const bucket = { async put(...args) {
    const object = await f.bucket.put(...args);
    cleanup = await maintenance(f).cleanupGeneratedImages({ now: cleanupNow });
    return object;
  } };
  assert.equal((await runLocalAiDispatchWorker(worker(f, undefined, { bucket }).options)).counts.unknown, 1);
  assert.equal(cleanup.cleaned, 1, JSON.stringify(cleanup));
  assert.equal((await staging(f, receipt.run_id)).status, "purged");
  assert.equal((await snapshot(f)).artifacts, 0); assert.equal((await snapshot(f)).files, 0); assert.equal((await snapshot(f)).credits, 0);
});

test("再生成: 親入力TTL後も{}+同keyの202receiptを回復し、新keyだけ410、別payloadは409", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  let now = NOW; const router = createAiAcceptanceRouter({ ...f.routeOptions, now: () => now });
  const regenerate = (key, body = {}) => router.request(new Request(`${ORIGIN}/ai-runs/${parent.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": key }, body: JSON.stringify(body) }), undefined, f.bindings);
  const first = await regenerate("regen-ttl-receipt-01"); assert.equal(first.status, 202, await first.clone().text()); const firstBody = await first.json(); assert.equal(firstBody.parent_run_id, parent.run_id);
  await f.database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ?2 WHERE run_id = ?1").bind(parent.run_id, new Date(NOW + 1).toISOString()).run(); now += 2;
  const repeated = await regenerate("regen-ttl-receipt-01"); assert.equal(repeated.status, 202); assert.deepEqual(await repeated.json(), firstBody);
  await f.database.prepare("DELETE FROM ai_run_inputs WHERE run_id = ?1").bind(parent.run_id).run();
  assert.equal((await regenerate("regen-ttl-receipt-01")).status, 202);
  const expired = await regenerate("regen-ttl-newkey-01"); assert.equal(expired.status, 410); assert.equal((await expired.json()).code, "RUN_INPUT_EXPIRED");
  assert.equal((await regenerate("regen-ttl-receipt-01", { input_override: imageBody.input })).status, 409);
  assert.equal((await regenerate("regen-ttl-override-01", { input_override: imageBody.input })).status, 202);
  assert.equal((await regenerate("regen-ttl-override-01")).status, 409);
  const disabled = createAiAcceptanceRouter({ ...f.routeOptions, serverConfig: { features: {} }, now: () => now });
  const unavailable = await disabled.request(new Request(`${ORIGIN}/ai-runs/${parent.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": "regen-ttl-receipt-01" }, body: "{}" }), undefined, f.bindings); assert.equal(unavailable.status, 503);
  await f.database.prepare("DELETE FROM member WHERE id = 'membership-a'").run(); assert.equal((await regenerate("regen-ttl-receipt-01")).status, 403);
});

test("再生成: 本文なし・空・不正なJSON・不正なUTF-8・上限超過は受付せず400 INVALID_REQUESTを返し、同じkeyの正しい本文は202", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  const router = createAiAcceptanceRouter({ ...f.routeOptions, readJson: (request) => readBoundedJson(request, 4096) });
  const regenerate = (key, body) => router.request(new Request(`${ORIGIN}/ai-runs/${parent.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": key }, body }), undefined, f.bindings);
  const runCount = async () => (await f.database.prepare("SELECT COUNT(*) count FROM ai_runs").first()).count;
  const before = await runCount();
  const key = "regen-unreadable-body-01";
  for (const [name, body] of [["本文なし", undefined], ["空", ""], ["不正なJSON", "{"], ["不正なUTF-8", new Uint8Array([0x7b, 0x80, 0x7d])], ["上限超過", JSON.stringify({ input_override: { theme: "x".repeat(5000) } })]]) {
    const rejected = await regenerate(key, body);
    assert.equal(rejected.status, 400, name);
    const payload = await rejected.json();
    assert.ok(isPublicApiError(payload), `${name}: ${JSON.stringify(payload)}`);
    assert.deepEqual(payload, { code: "INVALID_REQUEST", message: "入力内容を確認してください。" }, name);
  }
  assert.equal(await runCount(), before);
  const valid = await regenerate(key, "{}");
  assert.equal(valid.status, 202, await valid.clone().text());
  assert.equal((await valid.json()).parent_run_id, parent.run_id);
  assert.equal(await runCount(), before + 1);
});

test("再生成: readJsonが同期的に投げても503でなく400 INVALID_REQUESTを返す", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  const router = createAiAcceptanceRouter({ ...f.routeOptions, readJson: () => { throw new Error("AUTH_BODY_INVALID"); } });
  const rejected = await router.request(new Request(`${ORIGIN}/ai-runs/${parent.run_id}/regenerations`, { method: "POST", headers: { origin: ORIGIN, "content-type": "application/json", "idempotency-key": "regen-sync-throw-0001" }, body: "{}" }), undefined, f.bindings);
  assert.equal(rejected.status, 400);
  assert.deepEqual(await rejected.json(), { code: "INVALID_REQUEST", message: "入力内容を確認してください。" });
});

test("実HTTP: Nurie4096コードポイントの日本語/emojiを受け、文字超過・wire超過を拒否、認証4KiBを維持", async (t) => {
  const f = await imageFixture(t); const now = Date.now(); const secret = "local-image-http-secret-over-thirty-two-characters";
  await f.database.prepare("UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?2 WHERE id = 'session-a'").bind(now, now + 60000).run();
  const token = "secret-session-token"; const signed = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
  const app = createApp({}, { aiAcceptance: { ...config, features: { nurie: { ...config.features.nurie, validateInput: (input) => parseNurieInput(input).kind === "accepted" }, illust: { ...config.features.illust, validateInput: (input) => parseIllustInput(input).kind === "accepted" } } }, featureManifest: CORE6_MANIFEST.map((entry) => ["nurie", "illust"].includes(entry.featureId) ? { ...entry, runnable: true } : entry) });
  const bindings = { ...f.bindings, APP_ENV: "development", AUTH_EMAIL_DELIVERY: "unavailable", AUTH_SECRET: secret, AUTH_TRUSTED_ORIGIN: ORIGIN };
  const headers = { origin: ORIGIN, "content-type": "application/json", cookie: `better-auth.session_token=${signed}` };
  const server = createServer(async (incoming, outgoing) => {
    const chunks = []; for await (const chunk of incoming) chunks.push(chunk);
    const result = await app.fetch(new Request(`${ORIGIN}${incoming.url}`, { method: incoming.method, headers: incoming.headers, body: Buffer.concat(chunks) }), bindings);
    outgoing.writeHead(result.status, Object.fromEntries(result.headers)); outgoing.end(Buffer.from(await result.arrayBuffer()));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); });
  const address = `http://127.0.0.1:${server.address().port}`;
  const send = (path, body, key) => fetch(`${address}${path}`, { method: "POST", headers: { ...headers, ...(key ? { "idempotency-key": key } : {}) }, body });
  for (const [i, theme] of ["あ".repeat(4096), "😀".repeat(4096), "あ".repeat(4097), "😀".repeat(4097)].entries()) {
    const response = await send("/api/v1/organizations/garden-a/ai-runs", JSON.stringify({ ...imageBody, input: { ...imageBody.input, theme } }), `http-codepoint-key-${i}`);
    assert.equal(response.status, i < 2 ? 202 : 400, await response.clone().text());
  }
  const escaped = JSON.stringify({ feature_id: "illust", input: { content: "😀".repeat(4096), style: "😀".repeat(4096) } }).replace(/[\u007f-\uffff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`);
  assert.ok(Buffer.byteLength(escaped) > 98_304);
  const escapedResponse = await send("/api/v1/organizations/garden-a/ai-runs", escaped, "http-escaped-illust-01"); assert.equal(escapedResponse.status, 202, await escapedResponse.clone().text());
  const escapedReceipt = await escapedResponse.json(); const durableInput = await createDurableAiRepository(f.database).getRunInput(escapedReceipt.run_id, { organizationId: "garden-a", userId: "user-a", now: new Date().toISOString() }); assert.ok(Buffer.byteLength(durableInput.inputJson) > 32_768);
  const oversized = await send("/api/v1/organizations/garden-a/ai-runs", " ".repeat(128 * 1024 + 1) + JSON.stringify(imageBody), "http-wire-oversize-01"); assert.equal(oversized.status, 400);
  const exactBody = JSON.stringify(imageBody);
  const exact = await send("/api/v1/organizations/garden-a/ai-runs", " ".repeat(128 * 1024 - Buffer.byteLength(exactBody)) + exactBody, "http-wire-exact-0001"); assert.equal(exact.status, 202, await exact.clone().text());
  const chunked = await fetch(`${address}/api/v1/organizations/garden-a/ai-runs`, { method: "POST", headers: { ...headers, "idempotency-key": "http-chunked-large-01" }, body: new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(" ".repeat(128 * 1024 + 1) + exactBody)); controller.close(); } }), duplex: "half" }); assert.equal(chunked.status, 400);
  const auth = await send("/api/auth/sign-in/email", " ".repeat(4097) + JSON.stringify({ email: "a@example.test", password: "Valid-password1" })); assert.equal(auth.status, 400);
  assert.equal((await f.database.prepare("SELECT COUNT(*) AS count FROM ai_dispatch_outbox").first()).count, 4);
});

function interceptD1Run(database, matches, run) {
  return {
    prepare(sql) {
      const statement = database.prepare(sql);
      if (!matches(sql)) return statement;
      return { bind(...args) { const bound = statement.bind(...args); return { run: () => run(bound) }; } };
    },
    batch: (...args) => database.batch(...args),
  };
}

test("staging: receipt保存前失敗ならR2を呼ばず、receipt適用後の応答喪失は読み戻して継続する", async (t) => {
  const f = await imageFixture(t); const first = await accepted(f); let puts = 0;
  const bucket = { async put(...args) { puts++; return f.bucket.put(...args); } };
  const before = interceptD1Run(f.database, (sql) => sql.includes("INSERT INTO ai_generated_image_staging"), async () => { throw new Error("stage_before_commit"); });
  assert.equal((await runLocalAiDispatchWorker(worker(f, undefined, { database: before, bucket }).options)).counts.unknown, 1);
  assert.equal(puts, 0); assert.equal(await staging(f, first.run_id), null);
  const second = await accepted(f, imageBody, { key: "stage-lost-receipt-01" });
  const after = interceptD1Run(f.database, (sql) => sql.includes("INSERT INTO ai_generated_image_staging"), async (statement) => { await statement.run(); throw new Error("stage_after_commit_lost_ack"); });
  assert.equal((await runLocalAiDispatchWorker(worker(f, undefined, { database: after, bucket }).options)).counts.completed, 1);
  assert.equal(puts, 1); assert.equal((await staging(f, second.run_id)).status, "published"); assert.equal((await snapshot(f)).credits, 1);
});

test("staging: active leaseと回収claimの応答喪失は削除せず、期限後の再実行で同じreceiptを回収する", async (t) => {
  const f = await imageFixture(t); const receipt = await accepted(f);
  await f.database.prepare("CREATE TRIGGER fail_artifact BEFORE INSERT ON artifacts BEGIN SELECT RAISE(ABORT, 'test_d1_failure'); END").run();
  await runLocalAiDispatchWorker(worker(f).options); const row = await staging(f, receipt.run_id);
  await f.database.prepare("UPDATE ai_dispatch_outbox SET status = 'leased', lease_token = 'protected-lease', lease_expires_at = ?2 WHERE run_id = ?1").bind(receipt.run_id, new Date(Date.parse(cleanupNow) + 60000).toISOString()).run();
  assert.equal((await maintenance(f).cleanupGeneratedImages({ now: cleanupNow })).skipped, 1); assert.notEqual(await f.bucket.head(row.object_key), null);
  await f.database.prepare("UPDATE ai_dispatch_outbox SET status = 'unknown', lease_token = NULL, lease_expires_at = NULL WHERE run_id = ?1").bind(receipt.run_id).run();
  let deletes = 0;
  const bucket = { get: (...args) => f.bucket.get(...args), async delete(...args) { deletes++; await f.bucket.delete(...args); } };
  const database = interceptD1Run(f.database, (sql) => sql.includes("SET status = 'purging'"), async (statement) => { await statement.run(); throw new Error("cleanup_claim_ack_lost"); });
  assert.equal((await maintenance(f, { database, bucket }).cleanupGeneratedImages({ now: cleanupNow })).failed, 1); assert.equal(deletes, 0); assert.equal((await staging(f, receipt.run_id)).status, "purging");
  assert.equal((await maintenance(f, { bucket }).cleanupGeneratedImages({ now: cleanupNow })).skipped, 1); assert.equal(deletes, 0);
  assert.equal((await maintenance(f, { bucket }).cleanupGeneratedImages({ now: new Date(Date.parse(cleanupNow) + 60001).toISOString() })).cleaned, 1); assert.equal(deletes, 1); assert.equal((await staging(f, receipt.run_id)).status, "purged");
});
