import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createAiRunRouter } from "../dist/transport/ai-runs/router.js";
import { createDurableAiRunReadRepository } from "../dist/transport/ai-runs/durable-repository.js";
import {
  createDurableAiRepository,
  DurableAiRepositoryError,
} from "../dist/domain/ai/persistence.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";

const NOW = "2026-09-28T00:10:00.000Z";
const LATER = "2026-09-28T00:11:00.000Z";
const RETENTION = "2027-09-28T00:10:00.000Z";

async function createFixture(t) {
  const name = `ai-completion-${crypto.randomUUID()}`;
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
  for (const file of [
    "0000_audit-logs-base.sql",
    "0001_audit-log-targets.sql",
    "0002_audit-log-constraints.sql",
    "0003_better-auth-organization.sql",
    "0005_quick_wallflower.sql",
    "0006_rich_nehzno.sql",
    "0007_rich_sharon_carter.sql",
    "0009_magenta_adam_destine.sql",
    "0011_goofy_wrecker.sql",
    "0014_easy_ted_forrester.sql",
    "0017_image_artifacts.sql",
    "0018_fair_dexter_bennett.sql",
    "0023_organization-retention-policies.sql",
    "0025_two-factor.sql",
    "0026_platform-operators.sql",
    "0029_organization-applications.sql",
    "0030_organization-feature-suspensions.sql",
    "0035_artifact-usage-events.sql",
    "0036_organization-quota-grants.sql",
  ]) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${file}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
  await database
    .prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-completion', 'Completion User', 'user-completion@example.test', 1, 1, 1)",
    )
    .run();
  await database
    .prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-completion', 'Completion Org', 'org-completion', 1)",
    )
    .run();
  await database
    .prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('org-completion', 'active', 1, 1, 1)",
    )
    .run();
  await database
    .prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-completion', 'org-completion', 'user-completion', 'member', 1)",
    )
    .run();
  await database
    .prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-completion', 'org-completion', 'user-completion', 'active', 1, 1, 1)",
    )
    .run();
  await database
    .prepare(
      "CREATE TABLE IF NOT EXISTS ai_run_results (run_id TEXT PRIMARY KEY NOT NULL REFERENCES ai_runs(id) ON DELETE CASCADE, organization_id TEXT NOT NULL, user_id TEXT NOT NULL, result_reference TEXT NOT NULL, content TEXT NOT NULL, retention_expires_at TEXT NOT NULL, created_at TEXT NOT NULL)",
    )
    .run();
  await database
    .prepare(
      "CREATE INDEX IF NOT EXISTS ai_run_results_organization_retention_idx ON ai_run_results (organization_id, retention_expires_at)",
    )
    .run();
  return { database, repository: createDurableAiRepository(database) };
}

function acceptance(overrides = {}) {
  return {
    organizationId: "org-completion",
    userId: "user-completion",
    featureId: "mail",
    operation: "completion-test",
    idempotencyKey: `completion-key-${crypto.randomUUID()}`,
    payloadFingerprint: "completion-payload",
    acceptedAt: NOW,
    providerId: "provider-test",
    modelId: "model-test",
    inputJson: '{"feature_id":"mail","input":{"body":"hello"}}',
    inputRetention: { expiresAt: RETENTION, days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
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
    ...overrides,
  };
}

function cost() {
  return {
    providerId: "provider-test",
    modelId: "model-test",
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
  };
}

function settleEvent(accepted, providerRequestId, providerUsage) {
  return {
    type: "settle",
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    featureId: accepted.run.featureId,
    runId: accepted.run.id,
    attemptId: accepted.attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${accepted.run.id}:settle:${accepted.attempt.id}`,
    occurredAt: LATER,
    consumedUserCredits: 1,
    providerUsage,
  };
}

function releaseEvent(accepted, providerRequestId, providerUsage) {
  return {
    type: "release",
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    featureId: accepted.run.featureId,
    runId: accepted.run.id,
    attemptId: accepted.attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${accepted.run.id}:release:${accepted.attempt.id}`,
    occurredAt: LATER,
    reason: "failed",
    providerUsage,
  };
}

function reconcileEvent(accepted, providerRequestId) {
  return {
    type: "reconcile",
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    featureId: accepted.run.featureId,
    runId: accepted.run.id,
    attemptId: accepted.attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${accepted.run.id}:reconcile:${accepted.attempt.id}`,
    occurredAt: LATER,
    providerCost: cost(),
  };
}

async function claimDispatch(repository, accepted) {
  const claimed = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: NOW,
    leaseDurationMs: 120_000,
  });
  assert.ok(claimed);
  return claimed;
}

test("durable completion commits provider result, Usage settlement, and GET/SSE projection once", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  let providerCalls = 0;
  const fakeProvider = {
    async execute() {
      providerCalls += 1;
      return { kind: "succeeded", output: "生成結果", providerRequestId: "provider-request-1" };
    },
  };
  const providerResult = await fakeProvider.execute();
  assert.equal(providerCalls, 1);
  const finalized = await repository.finalizeDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    claimToken: claim.claimToken,
    now: LATER,
    outcome: { kind: "completed", code: null },
    providerRequestId: providerResult.providerRequestId,
    result: {
      reference: `result-${accepted.run.id}`,
      content: providerResult.output,
      retentionExpiresAt: RETENTION,
    },
    usageEvent: settleEvent(accepted, providerResult.providerRequestId, {
      status: "known",
      cost: cost(),
    }),
  });
  assert.equal(finalized, true);
  assert.equal(
    await repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "completed", code: null },
      providerRequestId: providerResult.providerRequestId,
      result: {
        reference: `result-${accepted.run.id}`,
        content: providerResult.output,
        retentionExpiresAt: RETENTION,
      },
      usageEvent: settleEvent(accepted, providerResult.providerRequestId, {
        status: "known",
        cost: cost(),
      }),
    }),
    false,
  );
  assert.equal(providerCalls, 1);

  const run = await repository.getRun(accepted.run.id);
  assert.deepEqual(
    { status: run.status, settlementStatus: run.settlementStatus, resultReference: run.resultReference },
    {
      status: "succeeded",
      settlementStatus: "settled",
      resultReference: `result-${accepted.run.id}`,
    },
  );
  assert.equal((await repository.getDispatch(accepted.dispatch.dispatchKey)).status, "completed");
  assert.deepEqual(await repository.getRunInput(accepted.run.id, {
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    now: NOW,
  }), {
    runId: accepted.run.id,
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    inputJson: '{"feature_id":"mail","input":{"body":"hello"}}',
    retentionExpiresAt: RETENTION,
    createdAt: NOW,
  });
  assert.equal((await database.prepare("SELECT status, consumed_user_credits FROM quota_reservations").first()).status, "settled");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM usage_event_receipts WHERE source_event_key LIKE '%:settle:%'").first()).count, 1);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM ai_run_results").first()).count, 1);
  assert.deepEqual(
    (await database.prepare("SELECT organization_id, artifact_id, event, feature_id, occurred_at_ms FROM artifact_usage_events").all()).results,
    [{ organization_id: "org-completion", artifact_id: `result-${accepted.run.id}`, event: "generated", feature_id: "mail", occurred_at_ms: Date.parse(LATER) }],
    "成功した成果物は本文なしの生成イベントを1件だけ残す",
  );

  const readRepository = createDurableAiRunReadRepository({
    database,
    now: () => LATER,
  });
  const router = createAiRunRouter({
    repository: readRepository,
    authorizeRunAccess: async ({ run: authorizedRun, bindings }) =>
      authorizedRun.organizationId === accepted.run.organizationId && bindings.DB === database,
  });
  const env = { DB: database };
  const response = await router.request(new Request(`https://minori.test/${accepted.run.id}`), undefined, env);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    run_id: accepted.run.id,
    status: "succeeded",
    organization_id: "org-completion",
    user_id: "user-completion",
    feature_id: "mail",
    settlement_status: "settled",
    outcome: { kind: "completed", code: null },
    result: { reference: `result-${accepted.run.id}`, content: "生成結果" },
    artifact_ids: [],
  });
  const sse = await router.request(new Request(`https://minori.test/${accepted.run.id}/events`), undefined, env);
  assert.equal(sse.status, 200);
  const sseBody = await sse.text();
  assert.match(sseBody, /event: accepted/u);
  assert.match(sseBody, /event: completed/u);

  const detailed = await router.request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env);
  assert.equal(detailed.status, 200);
  const detailedBody = await detailed.json();
  assert.equal(detailedBody.updated_at, LATER);
  assert.deepEqual(detailedBody.input, { body: "hello" });
  assert.deepEqual(detailedBody.result, { reference: `result-${accepted.run.id}`, content: "生成結果" });
  for (const query of ["?include=input", "?include=detail&include=detail", "?include="]) {
    const plain = await (await router.request(new Request(`https://minori.test/${accepted.run.id}${query}`), undefined, env)).json();
    assert.equal("input" in plain || "updated_at" in plain, false, query);
  }
  const denied = await createAiRunRouter({ repository: readRepository, authorizeRunAccess: async () => false })
    .request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env);
  assert.equal(denied.status, 403);
  assert.doesNotMatch(await denied.text(), /hello/u);
  const withoutDetail = createAiRunRouter({
    repository: { getRun: (runId, readOptions) => readRepository.getRun(runId, { afterSequence: readOptions.afterSequence, eventLimit: readOptions.eventLimit }) },
    authorizeRunAccess: async () => true,
  });
  assert.equal((await withoutDetail.request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env)).status, 500);
  assert.equal((await withoutDetail.request(new Request(`https://minori.test/${accepted.run.id}`), undefined, env)).status, 200);

  const expiredInput = createAiRunRouter({
    repository: createDurableAiRunReadRepository({ database, now: () => RETENTION }),
    authorizeRunAccess: async () => true,
  });
  const expired = await (await expiredInput.request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env)).json();
  assert.equal(expired.updated_at, LATER);
  assert.equal(expired.input, null);

  await database.prepare("UPDATE ai_run_inputs SET user_id = 'user-other' WHERE run_id = ?1").bind(accepted.run.id).run();
  const foreign = await (await router.request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env)).json();
  assert.equal(foreign.input, null);
  await database.prepare("UPDATE ai_run_inputs SET user_id = ?2, input_json = '[1]' WHERE run_id = ?1").bind(accepted.run.id, accepted.run.userId).run();
  const unreadable = await (await router.request(new Request(`https://minori.test/${accepted.run.id}?include=detail`), undefined, env)).json();
  assert.equal(unreadable.input, null);
});

test("Run read keeps one D1 batch snapshot when finalization follows the snapshot", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  let finalizeCalls = 0;
  const interleavedDatabase = {
    prepare: (...args) => database.prepare(...args),
    async batch(statements) {
      const snapshot = await database.batch(statements);
      if (finalizeCalls === 0) {
        finalizeCalls += 1;
        assert.equal(
          await repository.finalizeDispatch({
            dispatchKey: accepted.dispatch.dispatchKey,
            claimToken: claim.claimToken,
            now: LATER,
            outcome: { kind: "completed", code: null },
            providerRequestId: "provider-request-snapshot",
            result: {
              reference: `result-${accepted.run.id}`,
              content: "snapshot result",
              retentionExpiresAt: RETENTION,
            },
            usageEvent: settleEvent(accepted, "provider-request-snapshot", {
              status: "known",
              cost: cost(),
            }),
          }),
          true,
        );
      }
      return snapshot;
    },
  };
  const readRepository = createDurableAiRunReadRepository({
    database: interleavedDatabase,
    now: () => LATER,
  });

  const snapshot = await readRepository.getRun(accepted.run.id, {
    afterSequence: 0,
    eventLimit: 100,
  });
  assert.ok(snapshot);
  assert.equal(finalizeCalls, 1);
  assert.equal(snapshot.run.status, "running");
  assert.equal(snapshot.latestSequence, 1);
  assert.deepEqual(snapshot.events.map((event) => event.type), ["accepted"]);
  assert.equal(snapshot.result, null);

  const afterFinalization = await readRepository.getRun(accepted.run.id, {
    afterSequence: 0,
    eventLimit: 0,
  });
  assert.ok(afterFinalization);
  assert.equal(afterFinalization.run.status, "succeeded");
  assert.equal(afterFinalization.latestSequence, 2);
  assert.deepEqual(afterFinalization.events, []);
  assert.deepEqual(afterFinalization.result, {
    reference: `result-${accepted.run.id}`,
    content: "snapshot result",
  });
});

test("failed completion releases known Usage and does not create a result", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  assert.equal(
    await repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "failed", code: "temporary_failure" },
      providerRequestId: "provider-request-failed",
      usageEvent: releaseEvent(accepted, "provider-request-failed", {
        status: "known",
        cost: cost(),
      }),
    }),
    true,
  );
  const run = await repository.getRun(accepted.run.id);
  assert.equal(run.status, "failed");
  assert.equal(run.settlementStatus, "settled");
  assert.equal(run.resultReference, null);
  assert.equal((await database.prepare("SELECT status, held_user_credits FROM quota_reservations").first()).status, "released");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM ai_run_results").first()).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM artifact_usage_events").first()).count, 0, "失敗した Run は生成イベントを残さない");
});

test("stored outcome rejects partial and a mismatched kind and code", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  await assert.rejects(
    database.prepare(
      "UPDATE ai_runs SET outcome_kind = 'partial', outcome_code = NULL WHERE id = ?1",
    ).bind(accepted.run.id).run(),
    /ai_runs_outcome/u,
  );
  await assert.rejects(
    database.prepare(
      "UPDATE ai_runs SET outcome_kind = 'refused', outcome_code = 'empty_output' WHERE id = ?1",
    ).bind(accepted.run.id).run(),
    /ai_runs_outcome/u,
  );
  await assert.rejects(
    database.prepare(
      "UPDATE ai_runs SET outcome_kind = 'refused', outcome_code = NULL WHERE id = ?1",
    ).bind(accepted.run.id).run(),
    /ai_runs_outcome/u,
  );
  await assert.rejects(
    database.prepare(
      "UPDATE ai_runs SET outcome_kind = NULL, outcome_code = 'policy_refusal' WHERE id = ?1",
    ).bind(accepted.run.id).run(),
    /ai_runs_outcome/u,
  );
  await assert.rejects(
    database.prepare(
      `INSERT INTO ai_runs (
        id, organization_id, user_id, feature_id, parent_run_id, operation, idempotency_key,
        payload_fingerprint, status, settlement_status, result_reference, outcome_kind, outcome_code,
        created_at, updated_at, version
      )
      SELECT 'half-null-insert', organization_id, user_id, feature_id, parent_run_id, operation,
        'half-null-key', payload_fingerprint, status, settlement_status, result_reference,
        'failed', NULL, created_at, updated_at, version
      FROM ai_runs WHERE id = ?1`,
    ).bind(accepted.run.id).run(),
    /ai_runs_outcome/u,
  );
  assert.equal(
    await database.prepare(
      "UPDATE ai_runs SET outcome_kind = NULL, outcome_code = NULL WHERE id = ?1",
    ).bind(accepted.run.id).run().then(() => true),
    true,
  );
  assert.equal((await repository.getRun(accepted.run.id)).outcome, null);
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM ai_runs WHERE id = 'half-null-insert'").first()).count,
    0,
  );
});

test("refusal and empty output stay failed, release the user credit, and keep SSE at failed", async (t) => {
  const { database, repository } = await createFixture(t);
  for (const outcome of [
    { kind: "refused", code: "policy_refusal" },
    { kind: "empty", code: "empty_output" },
  ]) {
    const accepted = await repository.acceptRun(acceptance());
    const claim = await claimDispatch(repository, accepted);
    const reason = outcome.kind === "refused" ? "refused" : "failed";
    assert.equal(
      await repository.finalizeDispatch({
        dispatchKey: accepted.dispatch.dispatchKey,
        claimToken: claim.claimToken,
        now: LATER,
        outcome,
        providerRequestId: `provider-${outcome.kind}`,
        usageEvent: {
          ...releaseEvent(accepted, `provider-${outcome.kind}`, {
            status: "known",
            cost: cost(),
          }),
          reason,
        },
      }),
      true,
    );
    const run = await repository.getRun(accepted.run.id);
    assert.equal(run.status, "failed");
    assert.deepEqual(run.outcome, outcome);
    assert.equal(run.resultReference, null);
    const reservation = await database.prepare(
      "SELECT status, held_user_credits, consumed_user_credits FROM quota_reservations WHERE run_id = ?1",
    ).bind(accepted.run.id).first();
    assert.equal(reservation.status, "released");
    assert.equal(reservation.held_user_credits, 0);
    assert.equal(reservation.consumed_user_credits, 0);
    assert.deepEqual(
      (await database.prepare("SELECT type FROM ai_run_events WHERE run_id = ?1 ORDER BY sequence").bind(accepted.run.id).all()).results.map((row) => row.type),
      ["accepted", "failed"],
    );
  }
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM ai_run_results").first()).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM artifact_usage_events").first()).count, 0, "失敗した Run は生成イベントを残さない");
});

test("unknown Usage commits the result without redispatch; reconciliation settles the same Run once", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  assert.equal(
    await repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "completed", code: null },
      providerRequestId: "provider-request-unknown",
      result: {
        reference: `result-${accepted.run.id}`,
        content: "再取得可能な結果",
        retentionExpiresAt: RETENTION,
      },
      usageEvent: settleEvent(accepted, "provider-request-unknown", { status: "unknown" }),
    }),
    true,
  );
  const pending = await repository.getRun(accepted.run.id);
  assert.equal(pending.status, "succeeded");
  assert.equal(pending.settlementStatus, "reconciliation_pending");
  assert.deepEqual(pending.outcome, { kind: "completed", code: null });
  const readRepository = createDurableAiRunReadRepository({
    database,
    now: () => LATER,
  });
  const visible = await readRepository.getRun(accepted.run.id, {
    afterSequence: 0,
    eventLimit: 0,
  });
  assert.deepEqual(visible.result, {
    reference: `result-${accepted.run.id}`,
    content: "再取得可能な結果",
  });
  assert.deepEqual(
    (await database.prepare("SELECT type FROM ai_run_events WHERE run_id = ?1 ORDER BY sequence").bind(accepted.run.id).all()).results.map((row) => row.type),
    ["accepted", "completed"],
  );
  assert.equal(await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: LATER,
    leaseDurationMs: 60_000,
  }), null);
  const reconciled = await repository.reconcileRun({
    runId: accepted.run.id,
    now: LATER,
    event: reconcileEvent(accepted, "provider-request-unknown"),
  });
  assert.equal(reconciled, true);
  const settled = await repository.getRun(accepted.run.id);
  assert.equal(settled.status, "succeeded");
  assert.equal(settled.settlementStatus, "settled");
  assert.deepEqual(settled.outcome, { kind: "completed", code: null });
  assert.deepEqual(
    (await database.prepare("SELECT type FROM ai_run_events WHERE run_id = ?1 ORDER BY sequence").bind(accepted.run.id).all()).results.map((row) => row.type),
    ["accepted", "completed"],
  );
  assert.equal(await repository.reconcileRun({
    runId: accepted.run.id,
    now: LATER,
    event: reconcileEvent(accepted, "provider-request-unknown"),
  }), false);
});

test("照合で初めて成功になった Run は、照合の時刻で生成イベントを1件だけ残す", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  assert.equal(await repository.finalizeDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    claimToken: claim.claimToken,
    now: LATER,
    outcome: { kind: "completed", code: null },
    providerRequestId: "provider-request-reconcile-first",
    result: { reference: `result-${accepted.run.id}`, content: "照合で確定する結果", retentionExpiresAt: RETENTION },
    usageEvent: settleEvent(accepted, "provider-request-reconcile-first", { status: "unknown" }),
  }), true);
  await database.batch([
    database.prepare("DELETE FROM artifact_usage_events WHERE artifact_id = ?1").bind(`result-${accepted.run.id}`),
    database.prepare("UPDATE ai_runs SET status = 'running' WHERE id = ?1").bind(accepted.run.id),
  ]);
  const reconciledAt = new Date(Date.parse(LATER) + 3_600_000).toISOString();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await repository.reconcileRun({ runId: accepted.run.id, now: reconciledAt, event: reconcileEvent(accepted, "provider-request-reconcile-first") });
  }
  assert.equal((await repository.getRun(accepted.run.id)).status, "succeeded");
  assert.deepEqual(
    (await database.prepare("SELECT event, occurred_at_ms FROM artifact_usage_events").all()).results,
    [{ event: "generated", occurred_at_ms: Date.parse(reconciledAt) }],
  );
});

test("expired result stays nullable while reconciliation settles Usage after retention", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  const retentionExpiresAt = "2026-09-28T00:11:00.001Z";
  assert.equal(
    await repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "completed", code: null },
      providerRequestId: "provider-request-expired",
      result: {
        reference: `result-${accepted.run.id}`,
        content: "本文は保持期限後に返さない",
        retentionExpiresAt,
      },
      usageEvent: settleEvent(accepted, "provider-request-expired", {
        status: "unknown",
      }),
    }),
    true,
  );

  assert.equal(
    await repository.reconcileRun({
      runId: accepted.run.id,
      now: "2026-09-28T00:12:00.000Z",
      event: reconcileEvent(accepted, "provider-request-expired"),
    }),
    true,
  );
  const settled = await repository.getRun(accepted.run.id);
  assert.equal(settled.status, "succeeded");
  assert.equal(settled.settlementStatus, "settled");
  assert.deepEqual(
    (await database.prepare("SELECT event, occurred_at_ms FROM artifact_usage_events").all()).results,
    [{ event: "generated", occurred_at_ms: Date.parse(LATER) }],
    "照合で settled になっても生成イベントは確定時の1件のまま",
  );

  const readRepository = createDurableAiRunReadRepository({
    database,
    now: () => "2026-09-28T00:12:00.000Z",
  });
  const expired = await readRepository.getRun(accepted.run.id, {
    afterSequence: 0,
    eventLimit: 0,
  });
  assert.ok(expired);
  assert.equal(expired.result, null);
  assert.equal(expired.resultExpired, true);
  assert.equal(
    (await database.prepare("SELECT content FROM ai_run_results WHERE run_id = ?1").bind(accepted.run.id).first()).content,
    "本文は保持期限後に返さない",
  );
});

test("finalization cannot commit after lease expiry", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: NOW,
    leaseDurationMs: 1,
  });
  assert.ok(claim);
  assert.equal(
    await repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "failed", code: "temporary_failure" },
      usageEvent: releaseEvent(accepted, null, { status: "unknown" }),
    }),
    false,
  );
  assert.equal((await database.prepare("SELECT status FROM quota_reservations").first()).status, "pending");
  assert.equal((await repository.getRun(accepted.run.id)).status, "running");
});

test("result and Usage are rolled back when result persistence fails", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  await database
    .prepare(
      "CREATE TRIGGER fail_ai_run_result BEFORE INSERT ON ai_run_results BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_RESULT_FAILURE'); END",
    )
    .run();
  await assert.rejects(
    repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "completed", code: null },
      providerRequestId: "provider-request-rollback",
      result: {
        reference: `result-${accepted.run.id}`,
        content: "rollback",
        retentionExpiresAt: RETENTION,
      },
      usageEvent: settleEvent(accepted, "provider-request-rollback", {
        status: "known",
        cost: cost(),
      }),
    }),
    /SYNTHETIC_RESULT_FAILURE/u,
  );
  assert.equal((await database.prepare("SELECT status FROM quota_reservations").first()).status, "pending");
  assert.equal((await database.prepare("SELECT status FROM ai_dispatch_outbox").first()).status, "leased");
  assert.equal((await repository.getRun(accepted.run.id)).status, "running");
});

test("completion rejects mismatched Usage scope before side effects", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await claimDispatch(repository, accepted);
  await assert.rejects(
    repository.finalizeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: LATER,
      outcome: { kind: "failed", code: "temporary_failure" },
      usageEvent: {
        ...releaseEvent(accepted, null, { status: "unknown" }),
        userId: "other-user",
      },
    }),
    (error) => error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
  );
  assert.equal((await database.prepare("SELECT status FROM quota_reservations").first()).status, "pending");
});
