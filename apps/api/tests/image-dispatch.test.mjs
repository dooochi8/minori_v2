import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createAiAcceptanceRouter,
} from "../dist/transport/ai-runs/acceptance-router.js";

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
  // Fail the publication transaction with a real D1 constraint and verify rollback.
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


test("追加境界: 親Runのterminal状態が受付batch直前に変わると予約・Runを原子rollback", async (t) => {
  const f = await imageFixture(t); const parent = await accepted(f); await runLocalAiDispatchWorker(worker(f).options);
  let acceptancePrepared = false; let changed = false;
  const database = {
    prepare(sql) { if (sql.includes("INSERT INTO ai_runs")) acceptancePrepared = true; return f.database.prepare(sql); },
    async batch(statements) {
      if (acceptancePrepared && !changed) {
        changed = true; acceptancePrepared = false;
        await f.database.prepare("UPDATE ai_runs SET status = 'running', settlement_status = 'not_started', outcome_kind = NULL, outcome_code = NULL, version = version + 1 WHERE id = ?1").bind(parent.run_id).run();
      }
      return f.database.batch(statements);
    },
  };
  const response = await call({ ...f, bindings: { ...f.bindings, DB: database } }, { ...imageBody, parent_run_id: parent.run_id }, { key: "parent-race-key-0001" });
  assert.equal(changed, true); assert.equal(response.status, 503, await response.clone().text());
  assert.deepEqual(await f.database.prepare("SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM quota_reservations) AS reservations").first(), { runs: 1, reservations: 1 });
});
