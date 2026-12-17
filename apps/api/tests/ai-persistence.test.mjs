import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createDurableAiRepository,
  DurableAiRepositoryError,
} from "../dist/domain/ai/persistence.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";

async function createFixture(t) {
  const miniflare = new Miniflare({
    workers: [
      {
        config: {
          name: "ai-persistence-test",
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
          env: { DB: { type: "d1", name: "ai-persistence-test" } },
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
    "0006_rich_nehzno.sql",
    "0009_magenta_adam_destine.sql",
    "0011_goofy_wrecker.sql",
    "0014_easy_ted_forrester.sql",
    "0018_fair_dexter_bennett.sql",
    "0023_organization-retention-policies.sql",
    "0026_platform-operators.sql",
    "0029_organization-applications.sql",
    "0030_organization-feature-suspensions.sql",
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
  return { database, repository: createDurableAiRepository(database) };
}

function acceptance(overrides = {}) {
  return {
    organizationId: "org-ai-synthetic-1",
    userId: "user-ai-synthetic-1",
    featureId: "mail-reply",
    operation: "form-run",
    idempotencyKey: "operation-key-1",
    payloadFingerprint: "payload-hash-1",
    acceptedAt: "2026-09-28T00:00:00.000Z",
    providerId: "provider-pending",
    modelId: "model-pending",
    usage: {
      userCreditLimit: 5,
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

function unknownReleaseEvent(accepted, attempt, occurredAt, suffix) {
  return {
    type: "release",
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    featureId: accepted.run.featureId,
    runId: accepted.run.id,
    attemptId: attempt.id,
    providerRequestId: `provider-${suffix}`,
    sourceEventKey: `reservation:${accepted.run.id}:unknown:${suffix}`,
    occurredAt,
    reason: "failed",
    providerUsage: { status: "unknown" },
  };
}

function unknownSettleEvent(accepted, attempt, occurredAt, suffix) {
  return {
    type: "settle",
    organizationId: accepted.run.organizationId,
    userId: accepted.run.userId,
    featureId: accepted.run.featureId,
    runId: accepted.run.id,
    attemptId: attempt.id,
    providerRequestId: `provider-${suffix}`,
    sourceEventKey: `reservation:${accepted.run.id}:unknown-settle:${suffix}`,
    occurredAt,
    consumedUserCredits: 1,
    providerUsage: { status: "unknown" },
  };
}

async function counts(database) {
  return database
    .prepare(
      "SELECT (SELECT COUNT(*) FROM ai_runs) AS runs, (SELECT COUNT(*) FROM ai_attempts) AS attempts, (SELECT COUNT(*) FROM ai_run_events) AS events, (SELECT COUNT(*) FROM ai_dispatch_outbox) AS outbox, (SELECT COUNT(*) FROM ai_idempotency_records) AS idempotency, (SELECT COUNT(*) FROM quota_reservations) AS reservations",
    )
    .first();
}

test("acceptance atomically stores Run, Attempt, event, outbox and Usage; a recreated repository replays one Run", async (t) => {
  const { database, repository } = await createFixture(t);
  const input = acceptance();

  const first = await repository.acceptRun(input);
  assert.equal(first.duplicate, false);
  assert.equal(first.run.status, "queued");
  assert.equal(first.attempt.status, "queued");
  assert.equal(first.dispatch.status, "pending");
  assert.equal(first.reservation.status, "pending");
  assert.equal(first.dispatch.runId, first.run.id);
  assert.equal(first.dispatch.attemptId, first.attempt.id);
  assert.deepEqual(await counts(database), {
    runs: 1,
    attempts: 1,
    events: 1,
    outbox: 1,
    idempotency: 1,
    reservations: 1,
  });

  const recreated = createDurableAiRepository(database);
  const duplicate = await recreated.acceptRun(input);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.run.id, first.run.id);
  assert.equal(duplicate.attempt.id, first.attempt.id);
  assert.equal(duplicate.dispatch.id, first.dispatch.id);
  assert.equal(duplicate.reservation.reservationId, first.reservation.reservationId);
  assert.deepEqual(await counts(database), {
    runs: 1,
    attempts: 1,
    events: 1,
    outbox: 1,
    idempotency: 1,
    reservations: 1,
  });
});

test("accepted input is durable and remains private to the Run receipt", async (t) => {
  const { database, repository } = await createFixture(t);
  const input = acceptance({
    inputJson: '{"feature_id":"mail","file_ids":[],"input":{"body":"hello"}}',
    inputRetention: { expiresAt: "2027-09-28T00:00:00.000Z", days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
  });

  const accepted = await repository.acceptRun(input);
  const stored = await repository.getRunInput(accepted.run.id, {
    organizationId: input.organizationId,
    userId: input.userId,
    now: input.acceptedAt,
  });
  assert.deepEqual(stored, {
    runId: accepted.run.id,
    organizationId: input.organizationId,
    userId: input.userId,
    inputJson: input.inputJson,
    retentionExpiresAt: input.inputRetention.expiresAt,
    createdAt: input.acceptedAt,
  });
  assert.equal(
    (
      await database
        .prepare("SELECT payload_json FROM ai_run_events WHERE run_id = ?1")
        .bind(accepted.run.id)
        .first()
    ).payload_json,
    "{}",
  );

  const recreated = createDurableAiRepository(database);
  const duplicate = await recreated.acceptRun(input);
  assert.equal(duplicate.duplicate, true);
  assert.equal(
    (
      await recreated.getRunInput(accepted.run.id, {
        organizationId: input.organizationId,
        userId: input.userId,
        now: input.acceptedAt,
      })
    ).inputJson,
    input.inputJson,
  );
  assert.equal(
    (
      await database
        .prepare("SELECT COUNT(*) AS count FROM ai_run_inputs")
        .first()
    ).count,
    1,
  );
  assert.equal(
    await repository.getRunInput(accepted.run.id, {
      organizationId: "other-organization",
      userId: input.userId,
      now: input.acceptedAt,
    }),
    null,
  );
  assert.equal(
    await repository.getRunInput(accepted.run.id, {
      organizationId: input.organizationId,
      userId: input.userId,
      now: input.inputRetention.expiresAt,
    }),
    null,
  );
});

test("durable input retention and body must be supplied together", async (t) => {
  const { repository } = await createFixture(t);
  await assert.rejects(
    repository.acceptRun(
      acceptance({ inputJson: '{"body":"hello"}' }),
    ),
    (error) =>
      error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
  );
  await assert.rejects(
    repository.acceptRun(
      acceptance({ inputRetention: { expiresAt: "2027-09-28T00:00:00.000Z", days: 365, decidedAt: "2027-01-01T00:00:00.000Z" } }),
    ),
    (error) =>
      error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
  );
});

test("durable input is not accepted when the effective retention differs from the one its expiry was chosen with", async (t) => {
  const { database, repository } = await createFixture(t);
  const input = acceptance({
    inputJson: '{"feature_id":"mail","file_ids":[],"input":{"body":"hello"}}',
    inputRetention: { expiresAt: "2027-09-28T00:00:00.000Z", days: 30, decidedAt: "2027-01-01T00:00:00.000Z" },
  });
  await assert.rejects(repository.acceptRun(input), /ai_dispatch_transaction_guards/u);
  assert.deepEqual(await counts(database), {
    runs: 0,
    attempts: 0,
    events: 0,
    outbox: 0,
    idempotency: 0,
    reservations: 0,
  });
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM ai_run_inputs").first()).count, 0);
});

test("same principal rejects a different payload while another principal gets its own Run", async (t) => {
  const { repository } = await createFixture(t);
  const input = acceptance();
  const first = await repository.acceptRun(input);

  await assert.rejects(
    repository.acceptRun({ ...input, payloadFingerprint: "payload-hash-other" }),
    (error) =>
      error instanceof DurableAiRepositoryError &&
      error.code === "IDEMPOTENCY_PAYLOAD_CONFLICT",
  );
  const otherPrincipal = await repository.acceptRun({
    ...input,
    userId: "user-ai-synthetic-other",
  });
  assert.equal(otherPrincipal.duplicate, false);
  assert.notEqual(otherPrincipal.run.id, first.run.id);
});

test("quota rejection leaves no Run, outbox, or reservation", async (t) => {
  const { database, repository } = await createFixture(t);
  await assert.rejects(
    repository.acceptRun(
      acceptance({
        usage: {
          userCreditLimit: 1,
          providerCostJpyMicrosLimit: 1_000,
          reservation: {
            ...acceptance().usage.reservation,
          },
        },
      }),
    ),
    /quota reservation exceeds its limit/u,
  );
  assert.deepEqual(await counts(database), {
    runs: 0,
    attempts: 0,
    events: 0,
    outbox: 0,
    idempotency: 0,
    reservations: 0,
  });
});

test("a later outbox failure rolls back the Usage reservation and every AI row", async (t) => {
  const { database, repository } = await createFixture(t);
  await database
    .prepare(
      "CREATE TRIGGER fail_ai_outbox BEFORE INSERT ON ai_dispatch_outbox BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_AI_OUTBOX_FAILURE'); END",
    )
    .run();

  await assert.rejects(repository.acceptRun(acceptance()), /SYNTHETIC_AI_OUTBOX_FAILURE/u);
  assert.deepEqual(await counts(database), {
    runs: 0,
    attempts: 0,
    events: 0,
    outbox: 0,
    idempotency: 0,
    reservations: 0,
  });
});

test("concurrent acceptance returns one durable Run and one duplicate response", async (t) => {
  const { database, repository } = await createFixture(t);
  const results = await Promise.allSettled([
    repository.acceptRun(acceptance()),
    repository.acceptRun(acceptance()),
  ]);
  const fulfilled = results.filter(({ status }) => status === "fulfilled");
  assert.equal(fulfilled.length, 2);
  const values = fulfilled.map(({ value }) => value);
  assert.deepEqual(
    values.map(({ duplicate }) => duplicate).sort(),
    [false, true],
  );
  assert.equal(values[0].run.id, values[1].run.id);
  assert.deepEqual(await counts(database), {
    runs: 1,
    attempts: 1,
    events: 1,
    outbox: 1,
    idempotency: 1,
    reservations: 1,
  });
});

test("dispatch claim is single-owner, safe retry is explicit, and unknown acceptance is never re-run", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claimResults = await Promise.allSettled([
    repository.claimDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:01:00.000Z",
      leaseDurationMs: 30_000,
    }),
    repository.claimDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:01:00.000Z",
      leaseDurationMs: 30_000,
    }),
  ]);
  assert.equal(claimResults.filter(({ status }) => status === "fulfilled").length, 2);
  const claims = claimResults.map(({ value }) => value);
  assert.equal(claims.filter((claim) => claim !== null).length, 1);
  const claim = claims.find((value) => value !== null);
  assert.ok(claim);
  assert.equal(claim.attempt.id, accepted.attempt.id);
  assert.equal(claim.attempt.status, "running");
  assert.equal(
    await repository.claimDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:01:01.000Z",
      leaseDurationMs: 30_000,
    }),
    null,
  );

  assert.equal(
    await repository.releaseDispatch(
      {
        dispatchKey: accepted.dispatch.dispatchKey,
        claimToken: claim.claimToken,
        now: "2026-09-28T00:01:02.000Z",
      },
      "provider_not_called",
    ),
    true,
  );
  const retry = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:01:03.000Z",
    leaseDurationMs: 30_000,
  });
  assert.ok(retry);
  assert.equal(retry.attempt.id, accepted.attempt.id);
  assert.equal(retry.dispatch.attemptCount, 2);

  assert.equal(
    await repository.markDispatchUnknown({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: retry.claimToken,
      now: "2026-09-28T00:01:04.000Z",
      usageEvent: unknownReleaseEvent(
        accepted,
        retry.attempt,
        "2026-09-28T00:01:04.000Z",
        "active",
      ),
    }),
    true,
  );
  assert.equal(
    await repository.claimDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:01:05.000Z",
      leaseDurationMs: 30_000,
    }),
    null,
  );
  const state = await repository.getDispatch(accepted.dispatch.dispatchKey);
  assert.equal(state.status, "unknown");
  const run = await repository.getRun(accepted.run.id);
  assert.equal(run.settlementStatus, "reconciliation_pending");
  const reservation = await database
    .prepare(
      "SELECT status, intended_disposition, pending_reconciliation_attempt_id, pending_provider_request_id FROM quota_reservations WHERE id = ?1",
    )
    .bind(`reservation:${accepted.run.id}`)
    .first();
  assert.deepEqual(reservation, {
    status: "reconcile",
    intended_disposition: "released",
    pending_reconciliation_attempt_id: accepted.attempt.id,
    pending_provider_request_id: "provider-active",
  });
});

test("release requires an active lease and expired leases become unknown at the boundary", async (t) => {
  const { repository } = await createFixture(t);

  const justBeforeExpiry = await repository.acceptRun(
    acceptance({
      userId: "user-ai-synthetic-before-expiry",
      idempotencyKey: "operation-key-before-expiry",
    }),
  );
  const justBeforeClaim = await repository.claimDispatch({
    dispatchKey: justBeforeExpiry.dispatch.dispatchKey,
    now: "2026-09-28T00:04:00.000Z",
    leaseDurationMs: 1_000,
  });
  assert.ok(justBeforeClaim);
  assert.equal(
    await repository.releaseDispatch(
      {
        dispatchKey: justBeforeExpiry.dispatch.dispatchKey,
        claimToken: justBeforeClaim.claimToken,
        now: "2026-09-28T00:04:00.999Z",
      },
      "provider_not_called",
    ),
    true,
  );

  const atExpiry = await repository.acceptRun(
    acceptance({
      userId: "user-ai-synthetic-at-expiry",
      idempotencyKey: "operation-key-at-expiry",
    }),
  );
  const atExpiryClaim = await repository.claimDispatch({
    dispatchKey: atExpiry.dispatch.dispatchKey,
    now: "2026-09-28T00:05:00.000Z",
    leaseDurationMs: 1_000,
  });
  assert.ok(atExpiryClaim);
  assert.equal(
    await repository.releaseDispatch(
      {
        dispatchKey: atExpiry.dispatch.dispatchKey,
        claimToken: atExpiryClaim.claimToken,
        now: "2026-09-28T00:05:01.000Z",
      },
      "provider_not_called",
    ),
    false,
  );
  assert.equal(
    await repository.markExpiredDispatchUnknown({
      dispatchKey: atExpiry.dispatch.dispatchKey,
      now: "2026-09-28T00:05:01.000Z",
      usageEvent: unknownReleaseEvent(
        atExpiry,
        atExpiryClaim.attempt,
        "2026-09-28T00:05:01.000Z",
        "at-expiry",
      ),
    }),
    true,
  );
  assert.equal(
    await repository.claimDispatch({
      dispatchKey: atExpiry.dispatch.dispatchKey,
      now: "2026-09-28T00:05:01.001Z",
      leaseDurationMs: 30_000,
    }),
    null,
  );

  const afterExpiry = await repository.acceptRun(
    acceptance({
      userId: "user-ai-synthetic-after-expiry",
      idempotencyKey: "operation-key-after-expiry",
    }),
  );
  const afterExpiryClaim = await repository.claimDispatch({
    dispatchKey: afterExpiry.dispatch.dispatchKey,
    now: "2026-09-28T00:06:00.000Z",
    leaseDurationMs: 1_000,
  });
  assert.ok(afterExpiryClaim);
  assert.equal(
    await repository.releaseDispatch(
      {
        dispatchKey: afterExpiry.dispatch.dispatchKey,
        claimToken: afterExpiryClaim.claimToken,
        now: "2026-09-28T00:06:01.001Z",
      },
      "provider_not_called",
    ),
    false,
  );
  assert.equal(
    await repository.markExpiredDispatchUnknown({
      dispatchKey: afterExpiry.dispatch.dispatchKey,
      now: "2026-09-28T00:06:01.001Z",
      usageEvent: unknownReleaseEvent(
        afterExpiry,
        afterExpiryClaim.attempt,
        "2026-09-28T00:06:01.001Z",
        "after-expiry",
      ),
    }),
    true,
  );
  assert.equal(
    await repository.claimDispatch({
      dispatchKey: afterExpiry.dispatch.dispatchKey,
      now: "2026-09-28T00:06:01.002Z",
      leaseDurationMs: 30_000,
    }),
    null,
  );
});

test("active dispatch unknown requires a lease token at runtime", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({ dispatchKey: accepted.dispatch.dispatchKey, now: "2026-09-28T00:09:30.000Z", leaseDurationMs: 30_000 });
  const query = "SELECT (SELECT status FROM ai_dispatch_outbox) AS dispatch_status, (SELECT status FROM ai_runs) AS run_status, (SELECT status FROM quota_reservations) AS reservation_status, (SELECT COUNT(*) FROM usage_event_receipts) AS receipts";
  const before = await database.prepare(query).first();
  for (const claimToken of [undefined, null, "", 123]) {
    await assert.rejects(repository.markDispatchUnknown({
      dispatchKey: accepted.dispatch.dispatchKey, claimToken, now: "2026-09-28T00:09:31.000Z",
      usageEvent: unknownReleaseEvent(accepted, claim.attempt, "2026-09-28T00:09:31.000Z", "missing-lease"),
    }), (error) => error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT");
    assert.deepEqual(await database.prepare(query).first(), before);
  }
});

test("dispatch unknown rejects settle+unknown before any side effect", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:09:30.000Z",
    leaseDurationMs: 30_000,
  });
  assert.ok(claim);

  await assert.rejects(
    repository.markDispatchUnknown({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: "2026-09-28T00:09:31.000Z",
      usageEvent: unknownSettleEvent(
        accepted,
        claim.attempt,
        "2026-09-28T00:09:31.000Z",
        "settle-rejected",
      ),
    }),
    (error) =>
      error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
  );

  assert.deepEqual(
    await database
      .prepare(
        "SELECT (SELECT status FROM ai_dispatch_outbox) AS dispatch_status, (SELECT status FROM ai_attempts) AS attempt_status, (SELECT status FROM ai_runs) AS run_status, (SELECT settlement_status FROM ai_runs) AS settlement_status, (SELECT status FROM quota_reservations) AS reservation_status, (SELECT COUNT(*) AS count FROM usage_event_receipts) AS receipt_count",
      )
      .first(),
    {
      dispatch_status: "leased",
      attempt_status: "running",
      run_status: "running",
      settlement_status: "not_started",
      reservation_status: "pending",
      receipt_count: 1,
    },
  );
});

test("unknown dispatch and Usage transition roll back together on an AI write failure", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:09:00.000Z",
    leaseDurationMs: 30_000,
  });
  assert.ok(claim);
  await database
    .prepare(
      "CREATE TRIGGER fail_unknown_dispatch BEFORE UPDATE OF status ON ai_dispatch_outbox WHEN NEW.status = 'unknown' BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_UNKNOWN_FAILURE'); END",
    )
    .run();

  assert.equal(
    await repository.markDispatchUnknown({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: "2026-09-28T00:09:01.000Z",
      usageEvent: unknownReleaseEvent(
        accepted,
        claim.attempt,
        "2026-09-28T00:09:01.000Z",
        "rollback",
      ),
    }),
    false,
  );
  assert.equal(
    (await database.prepare("SELECT status FROM ai_dispatch_outbox").first()).status,
    "leased",
  );
  assert.equal((await database.prepare("SELECT status FROM ai_runs").first()).status, "running");
  assert.equal(
    (await database.prepare("SELECT status FROM quota_reservations").first()).status,
    "pending",
  );
  assert.equal(
    (await database.prepare("SELECT COUNT(*) AS count FROM usage_event_receipts").first()).count,
    1,
  );
});

test("AI persistence accepts only canonical UTC timestamps", async (t) => {
  const { repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());

  const invalidTimestamps = [
    "2026-09-28T00:07:00.0000Z",
    "2026-09-28T00:07:00.000+00:00",
    "2026-02-30T00:07:00.000Z",
  ];
  for (const now of invalidTimestamps) {
    await assert.rejects(
      repository.claimDispatch({
        dispatchKey: accepted.dispatch.dispatchKey,
        now,
        leaseDurationMs: 30_000,
      }),
      (error) =>
        error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
    );
  }

  const canonical = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:07:00.000Z",
    leaseDurationMs: 30_000,
  });
  assert.ok(canonical);
});

test("a pending outbox cannot claim a terminal Run", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  for (const status of ["failed", "cancelled"]) {
    await database
      .prepare("UPDATE ai_runs SET status = ?1 WHERE id = ?2")
      .bind(status, accepted.run.id)
      .run();
    assert.equal(
      await repository.claimDispatch({
        dispatchKey: accepted.dispatch.dispatchKey,
        now: "2026-09-28T00:02:00.000Z",
        leaseDurationMs: 30_000,
      }),
      null,
    );
  }
});

test("retired completeDispatch refuses to close a lease without Usage settlement", async (t) => {
  const { database, repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:08:00.000Z",
    leaseDurationMs: 30_000,
  });
  assert.ok(claim);
  await assert.rejects(
    repository.completeDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: "2026-09-28T00:08:01.000Z",
      outcome: "succeeded",
    }),
    (error) =>
      error instanceof DurableAiRepositoryError && error.code === "INVALID_INPUT",
  );
  assert.equal(
    (await database.prepare("SELECT status FROM ai_dispatch_outbox").first()).status,
    "leased",
  );
  assert.equal(
    (await database.prepare("SELECT status FROM ai_attempts").first()).status,
    "running",
  );
  assert.equal((await database.prepare("SELECT status FROM ai_runs").first()).status, "running");
  assert.equal(
    (await database.prepare("SELECT status FROM quota_reservations").first()).status,
    "pending",
  );
});

test("an expired lease is closed as unknown instead of being re-delivered", async (t) => {
  const { repository } = await createFixture(t);
  const accepted = await repository.acceptRun(acceptance());
  const claim = await repository.claimDispatch({
    dispatchKey: accepted.dispatch.dispatchKey,
    now: "2026-09-28T00:03:00.000Z",
    leaseDurationMs: 1,
  });
  assert.ok(claim);
  assert.equal(
    await repository.markExpiredDispatchUnknown({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:03:00.002Z",
      usageEvent: unknownReleaseEvent(
        accepted,
        claim.attempt,
        "2026-09-28T00:03:00.002Z",
        "expired",
      ),
    }),
    true,
  );
  assert.equal(
    await repository.claimDispatch({
      dispatchKey: accepted.dispatch.dispatchKey,
      now: "2026-09-28T00:03:00.003Z",
      leaseDurationMs: 30_000,
    }),
    null,
  );
  assert.equal(
    (await repository.getDispatch(accepted.dispatch.dispatchKey)).status,
    "unknown",
  );
});
