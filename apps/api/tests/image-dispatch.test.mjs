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
  const w = worker(f, undefined, { bucket: { async put(...args) { const value = await f.bucket.put(...args); await f.database.prepare("UPDATE membership_states SET status = 'left', version = version + 1 WHERE member_id = 'membership-a'").run(); return value; } } });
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
  await f.database.prepare("UPDATE membership_states SET status = 'left', version = version + 1 WHERE member_id = 'membership-a'").run();
  assert.equal((await filesRouter(f).request(new Request(url), undefined, f.bindings)).status, 403);
  await f.database.prepare("UPDATE membership_states SET status = 'active', version = version + 1 WHERE member_id = 'membership-a'").run();
  assert.equal((await filesRouter(f, undefined, NOW + 86400_001).request(new Request(url), undefined, f.bindings)).status, 403);
});
