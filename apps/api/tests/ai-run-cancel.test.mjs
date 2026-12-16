import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

import { CURRENT_CONSENT_VERSIONS } from "@minori/contracts";
import { Miniflare } from "miniflare";

import {
  createDurableAiRepository,
  runLocalAiDispatchWorker,
} from "../dist/domain/ai/index.js";
import { createDurableRunCancellation } from "../dist/domain/ai/run-cancellation.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import {
  createAiRunCancelRouter,
  createAiRunRouter,
} from "../dist/transport/ai-runs/router.js";
import { createDurableAiRunReadRepository } from "../dist/transport/ai-runs/durable-repository.js";
import { createApp } from "../dist/index.js";

const NOW = "2026-09-28T00:10:00.000Z";
const FUTURE = "2027-09-28T00:10:00.000Z";
const ORIGIN = "https://app.minori.test";
const OWNER = "user-cancel";
const OTHER = "user-cancel-other";
const ORGANIZATION = "org-cancel";

async function createFixture(t) {
  const name = `ai-run-cancel-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name,
          type: "worker",
          compatibilityDate: "2026-09-21",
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
          env: { DB: { type: "d1", name } },
        },
      },
    ],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const migrations = (await readdir(new URL("../../../packages/db/drizzle/", import.meta.url)))
    .filter((file) => file.endsWith(".sql"))
    .sort();
  for (const file of migrations) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${file}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
  for (const userId of [OWNER, OTHER]) {
    await database
      .prepare(
        "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'Cancel User', ?2, 1, 1, 1)",
      )
      .bind(userId, `${userId}@example.test`)
      .run();
    await externalAiConsentStatement(database, userId).run();
  }
  await database
    .prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'Cancel Org', ?1, 1)")
    .bind(ORGANIZATION)
    .run();
  await database
    .prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?1, 'active', 1, 1, 1)",
    )
    .bind(ORGANIZATION)
    .run();
  await database
    .prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-cancel', ?1, ?2, 'member', 1)",
    )
    .bind(ORGANIZATION, OWNER)
    .run();
  await database
    .prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-cancel', ?1, ?2, 'active', 1, 1, 1)",
    )
    .bind(ORGANIZATION, OWNER)
    .run();

  const members = new Set([`${ORGANIZATION}:${OWNER}`]);
  const repository = createDurableAiRepository(database);
  const readRepository = createDurableAiRunReadRepository({ database, now: () => NOW });
  const cancelRouter = createAiRunCancelRouter({
    repository: readRepository,
    cancellation: createDurableRunCancellation(database),
    getVerifiedSession: async (request) => {
      const userId = request.headers.get("x-test-user");
      return userId === null ? null : { sessionId: `session-${userId}`, userId };
    },
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    authorizeOrganizationAccess: async ({ userId, organizationId }) =>
      members.has(`${organizationId}:${userId}`),
    now: () => NOW,
  });
  const readRouter = createAiRunRouter({
    repository: readRepository,
    authorizeRunAccess: async ({ request, run }) =>
      request.headers.get("x-test-user") === run.userId,
  });
  return { database, repository, cancelRouter, readRouter, members };
}

function acceptance(key = crypto.randomUUID()) {
  return {
    organizationId: ORGANIZATION,
    userId: OWNER,
    featureId: "mail-reply",
    operation: "cancel-test",
    idempotencyKey: `cancel-test-${key}`,
    payloadFingerprint: `payload-${key}`,
    acceptedAt: NOW,
    providerId: "provider-pending",
    modelId: "model-pending",
    inputJson: '{"feature_id":"mail-reply","input":{"body":"hello"}}',
    inputRetention: { expiresAt: FUTURE, days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
    usage: {
      userCreditLimit: 10,
      providerCostJpyMicrosLimit: 1_000,
      reservation: {
        period: createJstMonthlyPeriod(2026, 9),
        userCreditUnit: "generation_credit",
        reservedUserCredits: 2,
        reservedProviderCostJpyMicros: 100,
      },
    },
  };
}

function workerOptions(database, execute) {
  return {
    database,
    now: () => NOW,
    maxCandidates: 10,
    leaseDurationMs: 60_000,
    maxOutputTokens: 256,
    consumedUserCredits: 1,
    resultRetentionExpiresAt: ({ now }) =>
      new Date(Date.parse(now) + 86_400_000).toISOString(),
    providerCost: {
      providerId: "provider-pending",
      modelId: "model-pending",
      currency: "JPY",
      pricingVersion: "test-v1",
      fxVersion: "test-fx",
      fxNumeratorJpyMicros: 1,
      fxDenominatorNativeMicros: 1,
      usageLines: [
        {
          unitType: "output_token",
          quantity: 1,
          rateNumeratorNativeMicros: 100,
          rateDenominatorUnits: 1,
        },
      ],
      nativeCostMicros: 100,
      jpyCostMicros: 100,
    },
    provider: {
      id: "provider-pending",
      modelId: "model-pending",
      capabilities: new Set(["text"]),
      execute,
    },
  };
}

function cancel(router, runId, { user = OWNER, key = `cancel-key-${crypto.randomUUID()}`, origin = ORIGIN } = {}) {
  const headers = new Headers();
  if (user !== null) headers.set("x-test-user", user);
  if (key !== null) headers.set("idempotency-key", key);
  if (origin !== null) headers.set("origin", origin);
  return router.request(`/${runId}/cancel`, { method: "POST", headers });
}

function awaitingDatabase(database, pending) {
  function wrapStatement(statement) {
    return new Proxy(statement, {
      get(target, property, receiver) {
        if (property === "bind") {
          return (...args) => wrapStatement(target.bind(...args));
        }
        const value = Reflect.get(target, property, receiver);
        if (typeof value !== "function") return value;
        if (property === "first" || property === "all" || property === "run" || property === "raw") {
          return async (...args) => {
            await pending();
            return value.apply(target, args);
          };
        }
        return value.bind(target);
      },
    });
  }
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === "prepare") {
        return (sql) => wrapStatement(target.prepare(sql));
      }
      const value = Reflect.get(target, property, receiver);
      if (property === "batch") {
        return async (statements) => {
          await pending();
          return value.call(target, statements);
        };
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

async function runState(database, runId) {
  return database
    .prepare(
      "SELECT r.status AS run_status, r.settlement_status, r.outcome_kind, (SELECT status FROM quota_reservations WHERE id = ?2) AS reservation_status, (SELECT held_user_credits FROM quota_reservations WHERE id = ?2) AS held_user_credits, (SELECT COUNT(*) FROM ai_run_results WHERE run_id = ?1) AS results FROM ai_runs r WHERE r.id = ?1",
    )
    .bind(runId, `reservation:${runId}`)
    .first();
}

async function eventTypes(database, runId) {
  const { results } = await database
    .prepare("SELECT type FROM ai_run_events WHERE run_id = ?1 ORDER BY sequence")
    .bind(runId)
    .all();
  return results.map((row) => row.type);
}

async function sseEventNames(router, runId) {
  const response = await router.request(`/${runId}/events`, {
    headers: { "x-test-user": OWNER },
  });
  assert.equal(response.status, 200);
  const text = await response.text();
  return [...text.matchAll(/^event: (.+)$/gmu)].map((match) => match[1]);
}

test("owner cancels a queued run, the worker releases the credit reservation, and SSE ends with cancelled", async (t) => {
  const { database, repository, cancelRouter, readRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;

  const response = await cancel(cancelRouter, runId);
  assert.equal(response.status, 202);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const body = await response.json();
  assert.equal(body.run_id, runId);
  assert.equal(body.status, "cancelled");
  assert.deepEqual(body.outcome, { kind: "cancelled", code: null });
  assert.equal(body.result, null);
  assert.deepEqual(await sseEventNames(readRouter, runId), ["accepted", "cancelled"]);

  let providerCalls = 0;
  const report = await runLocalAiDispatchWorker(
    workerOptions(database, async () => {
      providerCalls += 1;
      return { kind: "succeeded", delivery: "complete", output: "must-not-run" };
    }),
  );
  assert.equal(providerCalls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.deepEqual(await runState(database, runId), {
    run_status: "cancelled",
    settlement_status: "settled",
    outcome_kind: "cancelled",
    reservation_status: "released",
    held_user_credits: 0,
    results: 0,
  });
  assert.deepEqual(await eventTypes(database, runId), ["accepted", "cancelled"]);
  assert.deepEqual(await sseEventNames(readRouter, runId), ["accepted", "cancelled"]);
});

test("another user, a non-member, and an unknown run all get 404 and nothing changes", async (t) => {
  const { database, repository, cancelRouter, members } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  const before = await runState(database, runId);

  const other = await cancel(cancelRouter, runId, { user: OTHER });
  assert.equal(other.status, 404);
  assert.equal((await other.json()).code, "RUN_NOT_FOUND");

  members.delete(`${ORGANIZATION}:${OWNER}`);
  const formerMember = await cancel(cancelRouter, runId);
  assert.equal(formerMember.status, 404);
  assert.equal((await formerMember.json()).code, "RUN_NOT_FOUND");

  const unknown = await cancel(cancelRouter, "run-does-not-exist");
  assert.equal(unknown.status, 404);

  assert.deepEqual(await runState(database, runId), before);
  assert.deepEqual(await eventTypes(database, runId), ["accepted"]);
  const records = await database
    .prepare("SELECT COUNT(*) AS count FROM ai_idempotency_records WHERE operation = 'cancel-run'")
    .first();
  assert.equal(records.count, 0);
});

test("requests without a trusted origin, a session, or a valid Idempotency-Key are rejected before any change", async (t) => {
  const { database, repository, cancelRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;

  assert.equal((await cancel(cancelRouter, runId, { origin: null })).status, 403);
  assert.equal((await cancel(cancelRouter, runId, { origin: "https://evil.test" })).status, 403);
  assert.equal((await cancel(cancelRouter, runId, { user: null })).status, 401);
  assert.equal((await cancel(cancelRouter, runId, { key: null })).status, 400);
  assert.equal((await cancel(cancelRouter, runId, { key: "too-short" })).status, 400);
  assert.equal((await cancel(cancelRouter, "bad run id")).status, 400);
  assert.equal((await runState(database, runId)).run_status, "queued");
});

test("a terminal run is returned as it is and never changes to cancelled", async (t) => {
  const { database, repository, cancelRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  await runLocalAiDispatchWorker(
    workerOptions(database, async () => ({
      kind: "succeeded",
      delivery: "complete",
      output: "完成した下書き",
      providerRequestId: "provider-request-terminal",
    })),
  );
  const before = await runState(database, runId);
  const eventsBefore = await eventTypes(database, runId);
  assert.equal(before.run_status, "succeeded");

  const response = await cancel(cancelRouter, runId);
  assert.equal(response.status, 202);
  const body = await response.json();
  assert.equal(body.status, "succeeded");
  assert.deepEqual(body.outcome, { kind: "completed", code: null });
  assert.equal(body.result.content, "完成した下書き");
  assert.deepEqual(await runState(database, runId), before);
  assert.deepEqual(await eventTypes(database, runId), eventsBefore);
  assert.equal(eventsBefore.at(-1), "completed");
});

test("a resent request with the same Idempotency-Key gets the same answer, and reusing the key for another run is a conflict", async (t) => {
  const { database, repository, cancelRouter } = await createFixture(t);
  const first = await repository.acceptRun(acceptance());
  const second = await repository.acceptRun(acceptance());
  const key = `cancel-key-${crypto.randomUUID()}`;

  const original = await cancel(cancelRouter, first.run.id, { key });
  const resent = await cancel(cancelRouter, first.run.id, { key });
  assert.equal(original.status, 202);
  assert.equal(resent.status, 202);
  assert.deepEqual(await resent.json(), await original.json());
  assert.deepEqual(await eventTypes(database, first.run.id), ["accepted", "cancelled"]);

  const reused = await cancel(cancelRouter, second.run.id, { key });
  assert.equal(reused.status, 409);
  assert.equal((await reused.json()).code, "IDEMPOTENCY_CONFLICT");
  assert.equal((await runState(database, second.run.id)).run_status, "queued");

  const anotherKey = await cancel(cancelRouter, first.run.id);
  assert.equal(anotherKey.status, 202);
  assert.equal((await anotherKey.json()).status, "cancelled");
  assert.deepEqual(await eventTypes(database, first.run.id), ["accepted", "cancelled"]);

  await runLocalAiDispatchWorker(
    workerOptions(database, async () => ({ kind: "succeeded", delivery: "complete", output: "must-not-run" })),
  );
  const resentAfterSettlement = await cancel(cancelRouter, first.run.id, { key });
  assert.equal(resentAfterSettlement.status, 202);
  const settledBody = await resentAfterSettlement.json();
  assert.equal(settledBody.status, "cancelled");
  assert.deepEqual(settledBody.outcome, { kind: "cancelled", code: null });
  assert.equal(settledBody.settlement_status, "settled");
});

test("a Provider result that arrives after cancellation does not move the run back to running or publish it", async (t) => {
  const { database, repository, cancelRouter, readRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  let cancelStatus = null;

  const report = await runLocalAiDispatchWorker(
    workerOptions(database, async () => {
      const response = await cancel(cancelRouter, runId);
      cancelStatus = response.status;
      const body = await response.json();
      assert.equal(body.status, "cancelled");
      return {
        kind: "succeeded",
        delivery: "complete",
        output: "遅れて届いた結果",
        providerRequestId: "provider-request-late",
      };
    }),
  );

  assert.equal(cancelStatus, 202);
  assert.equal(report.records[0].outcome, "unknown");
  assert.match(report.records[0].reason, /run_scope_changed_after_provider/u);
  assert.deepEqual(await runState(database, runId), {
    run_status: "cancelled",
    settlement_status: "reconciliation_pending",
    outcome_kind: "cancelled",
    reservation_status: "reconcile",
    held_user_credits: 0,
    results: 0,
  });
  const events = await eventTypes(database, runId);
  assert.equal(events.at(-1), "cancelled");
  assert.equal(events.filter((type) => type === "cancelled").length, 1);
  assert.equal((await sseEventNames(readRouter, runId)).at(-1), "cancelled");

  const read = await readRouter.request(`/${runId}`, { headers: { "x-test-user": OWNER } });
  const body = await read.json();
  assert.equal(body.status, "cancelled");
  assert.equal(body.result, null);

  const attempt = await database
    .prepare("SELECT id FROM ai_attempts WHERE run_id = ?1")
    .bind(runId)
    .first();
  const reconciled = await repository.reconcileRun({
    runId,
    now: NOW,
    event: {
      type: "reconcile",
      organizationId: ORGANIZATION,
      userId: OWNER,
      featureId: "mail-reply",
      runId,
      attemptId: attempt.id,
      providerRequestId: "provider-request-late",
      sourceEventKey: `reservation:${runId}:reconcile:${attempt.id}`,
      occurredAt: NOW,
      providerCost: workerOptions(database).providerCost,
    },
  });
  assert.equal(reconciled, true);
  assert.deepEqual(await runState(database, runId), {
    run_status: "cancelled",
    settlement_status: "settled",
    outcome_kind: "cancelled",
    reservation_status: "released",
    held_user_credits: 0,
    results: 0,
  });
  const provider = await database
    .prepare("SELECT consumed_user_credits, provider_usage_state FROM quota_reservations WHERE id = ?1")
    .bind(`reservation:${runId}`)
    .first();
  assert.deepEqual(provider, { consumed_user_credits: 0, provider_usage_state: "confirmed" });
  assert.equal((await eventTypes(database, runId)).filter((type) => type === "cancelled").length, 1);
});

test("a run whose Provider outcome is being reconciled cannot be cancelled and stays as it is", async (t) => {
  const { database, repository, cancelRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  await runLocalAiDispatchWorker(
    workerOptions(database, async () => ({
      kind: "acceptance_unknown",
      errorCode: "provider_timeout",
      providerRequestId: "provider-request-unknown",
    })),
  );
  const before = await runState(database, runId);
  assert.equal(before.run_status, "running");
  assert.equal(before.settlement_status, "reconciliation_pending");

  const response = await cancel(cancelRouter, runId);
  assert.equal(response.status, 409);
  assert.equal((await response.json()).code, "RUN_SETTLEMENT_IN_PROGRESS");
  assert.deepEqual(await runState(database, runId), before);
});

test("a cancellation observed after the worker claims the run releases the reservation with exactly one cancelled event", async (t) => {
  const { database, repository, cancelRouter } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  const cancellation = createDurableRunCancellation(database);
  let providerCalls = 0;
  const options = workerOptions(database, async () => {
    providerCalls += 1;
    return { kind: "succeeded", delivery: "complete", output: "must-not-run" };
  });
  const adapter = options.provider;

  let pendingCancellation = Promise.resolve();
  const report = await runLocalAiDispatchWorker({
    ...options,
    database: awaitingDatabase(database, () => pendingCancellation),
    provider: () => {
      pendingCancellation = cancellation.cancel({
        runId,
        organizationId: ORGANIZATION,
        userId: OWNER,
        idempotencyKey: `cancel-key-${crypto.randomUUID()}`,
        now: NOW,
      });
      return adapter;
    },
  });

  assert.equal(providerCalls, 0);
  assert.equal(report.records[0].outcome, "released");
  assert.equal(report.records[0].reason, "run_cancelled_before_provider");
  assert.deepEqual(await runState(database, runId), {
    run_status: "cancelled",
    settlement_status: "settled",
    outcome_kind: "cancelled",
    reservation_status: "released",
    held_user_credits: 0,
    results: 0,
  });
  const events = await eventTypes(database, runId);
  assert.equal(events.at(-1), "cancelled");
  assert.equal(events.filter((type) => type === "cancelled").length, 1);

  const resent = await cancel(cancelRouter, runId);
  assert.equal(resent.status, 202);
  assert.equal((await resent.json()).status, "cancelled");
  assert.equal((await eventTypes(database, runId)).length, events.length);
});

test("the mounted app route checks the origin and the signed-in session before cancelling", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const runId = accepted.run.id;
  const nowMs = Date.now();
  const secret = "local-cancel-test-secret-over-thirty-two-characters";
  const token = "cancel-session-token";
  await database.batch([
    database
      .prepare(
        "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-cancel', ?1, ?2, ?3, ?3, ?4)",
      )
      .bind(nowMs + 60_000, token, nowMs, OWNER),
    database
      .prepare(
        "INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('consent-cancel-terms', ?1, 'terms_privacy', 'terms', ?2, ?4), ('consent-cancel-privacy', ?1, 'terms_privacy', 'privacy', ?3, ?4)",
      )
      .bind(OWNER, CURRENT_CONSENT_VERSIONS.terms, CURRENT_CONSENT_VERSIONS.privacy, nowMs),
  ]);
  const signed = encodeURIComponent(`${token}.${createHmac("sha256", secret).update(token).digest("base64")}`);
  const app = createApp();
  const bindings = {
    DB: database,
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: secret,
    AUTH_TRUSTED_ORIGIN: ORIGIN,
  };
  const request = (headers) =>
    app.request(
      new Request(`${ORIGIN}/api/v1/ai-runs/${runId}/cancel`, { method: "POST", headers }),
      undefined,
      bindings,
    );

  const untrusted = await request({
    origin: "https://evil.test",
    cookie: `better-auth.session_token=${signed}`,
    "idempotency-key": "app-cancel-key-0001",
  });
  assert.equal(untrusted.status, 403);
  const anonymous = await request({ origin: ORIGIN, "idempotency-key": "app-cancel-key-0001" });
  assert.equal(anonymous.status, 401);
  assert.equal((await runState(database, runId)).run_status, "queued");

  const response = await request({
    origin: ORIGIN,
    cookie: `better-auth.session_token=${signed}`,
    "idempotency-key": "app-cancel-key-0001",
  });
  assert.equal(response.status, 202);
  const body = await response.json();
  assert.equal(body.status, "cancelled");
  assert.equal((await runState(database, runId)).run_status, "cancelled");
});
