import assert from "node:assert/strict";
import test from "node:test";

import { createDurableAiRepository, readCurrentAiDispatchPrincipalState, runLocalAiDispatchWorker } from "../dist/domain/ai/index.js";
import { closeExpiredWaitingRuns, WAITING_RUN_CLOSE_LIMIT } from "../dist/domain/ai/waiting-runs.js";
import { userHasCurrentExternalAiConsent } from "../dist/domain/consent/records.js";
import { purgeExpiredBodies } from "../dist/domain/retention/expired-bodies.js";
import { currentJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { readUsageReconciliation } from "../dist/domain/usage/reconciliation.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { captureLogs } from "./helpers/captured-logs.mjs";
import { DAY_MS, insertPolicy, iso } from "./helpers/conversation-bodies.mjs";
import { beforeBatch, withOverrides } from "./helpers/failing-bindings.mjs";
import { fixedTextProvider } from "./helpers/fixed-text-provider.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { readTables } from "./helpers/table-rows.mjs";
import { acceptWaitingRun, BLOCKERS, cancelWaitingRun, insertPrincipal, RESERVED, WAITING_FEATURE, withdrawExternalAiConsent } from "./helpers/waiting-runs.mjs";

const ACCEPTED_AT = Date.parse("2026-09-28T00:10:00.000Z");
const EXPIRES_AT = ACCEPTED_AT + 30 * DAY_MS;
const PRINCIPAL = { organizationId: "garden-a", userId: "user-a" };
const PRIMARY_COST = 40;

const FAILED = {
  run: "failed", settlement: "settled", outcome: "failed", code: "temporary_failure", attempt: "failed", dispatch: "completed",
  reservation: "released", held_credits: 0, held_cost: 0,
};
const WAITING = {
  run: "queued", settlement: "not_started", outcome: null, code: null, attempt: "queued", dispatch: "pending",
  reservation: "pending", held_credits: RESERVED.credits, held_cost: RESERVED.providerCostJpyMicros,
};

const closing = (closed) => ({ closed, unclosable: [] });

async function createFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "waiting-runs");
  await insertPrincipal(database, PRINCIPAL);
  const accept = (key, overrides = {}) =>
    acceptWaitingRun(database, { ...PRINCIPAL, key, acceptedAt: iso(ACCEPTED_AT), expiresAt: iso(EXPIRES_AT), ...overrides });
  return { database, bucket, accept };
}

async function stateOf(database, runId) {
  return { ...await database.prepare(`SELECT r.status AS run, r.settlement_status AS settlement, r.outcome_kind AS outcome, r.outcome_code AS code,
      a.status AS attempt, o.status AS dispatch, q.status AS reservation, q.held_user_credits AS held_credits, q.held_provider_cost_jpy_micros AS held_cost
    FROM ai_runs r JOIN ai_dispatch_outbox o ON o.run_id = r.id JOIN ai_attempts a ON a.id = o.attempt_id JOIN quota_reservations q ON q.run_id = r.id
    WHERE r.id = ?1 ORDER BY a.attempt_number DESC LIMIT 1`).bind(runId).first() };
}

async function balances(database, organizationId = PRINCIPAL.organizationId) {
  const { results } = await database.prepare("SELECT unit, held_amount AS held, consumed_amount AS consumed FROM quota_balances WHERE organization_id = ?1 ORDER BY unit").bind(organizationId).all();
  return Object.fromEntries(results.map(({ unit, held, consumed }) => [unit, { held, consumed }]));
}

async function ledgerOf(database, runId) {
  const { results } = await database.prepare("SELECT l.kind, a.attempt_number AS attempt, l.jpy_cost_micros AS cost FROM usage_ledger l LEFT JOIN ai_attempts a ON a.id = l.attempt_id WHERE l.run_id = ?1 ORDER BY a.attempt_number").bind(runId).all();
  return results.map((entry) => ({ ...entry }));
}

async function eventTypes(database, runId) {
  const { results } = await database.prepare("SELECT type FROM ai_run_events WHERE run_id = ?1 ORDER BY sequence").bind(runId).all();
  return results.map(({ type }) => type);
}

async function assertReconciled(database, principal = PRINCIPAL) {
  const { ok, report } = await readUsageReconciliation(database, { ...principal, featureId: WAITING_FEATURE, period: currentJstMonthlyPeriod(ACCEPTED_AT) });
  assert.equal(ok, true);
  assert.deepEqual(report.findings, []);
  assert.equal(report.status, "consistent");
}

function workerOptions(database, overrides = {}) {
  return {
    database,
    provider: fixedTextProvider,
    now: () => iso(ACCEPTED_AT + 1_000),
    maxCandidates: 10,
    leaseDurationMs: 60_000,
    maxOutputTokens: 256,
    consumedUserCredits: 1,
    resultRetentionExpiresAt: () => iso(EXPIRES_AT),
    providerCost: ({ attempt }) => ({
      providerId: attempt.providerId, modelId: attempt.modelId, currency: "JPY", pricingVersion: "test-v1", fxVersion: "test-fx",
      fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
      usageLines: [{ unitType: "output_token", quantity: PRIMARY_COST, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
      nativeCostMicros: PRIMARY_COST, jpyCostMicros: PRIMARY_COST,
    }),
    ...overrides,
  };
}

test("実行できないまま入力の期限が来た Run は、理由によらず失敗になり、予約が全部返り、原価は0になる。期限の直前までは待つ", async (t) => {
  const { database } = await createFixture(t);
  const waiting = [];
  for (const [index, [reason, block]] of Object.entries({ ...BLOCKERS, "実行されないまま残った": async () => {} }).entries()) {
    const principal = { organizationId: `garden-${index}`, userId: `user-${index}` };
    await insertPrincipal(database, principal);
    const runId = await acceptWaitingRun(database, { ...principal, key: reason, acceptedAt: iso(ACCEPTED_AT), expiresAt: iso(EXPIRES_AT) });
    await block(database, principal);
    waiting.push({ reason, principal, runId });
  }

  const before = await readTables(database);
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT - 1), closing(0));
  assert.deepEqual(await readTables(database), before, "期限の1ミリ秒前には何も書かない");

  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(waiting.length));
  for (const { reason, principal, runId } of waiting) {
    assert.deepEqual(await stateOf(database, runId), FAILED, reason);
    assert.deepEqual(await balances(database, principal.organizationId), { generation_credit: { held: 0, consumed: 0 }, provider_cost_jpy_micros: { held: 0, consumed: 0 } }, reason);
    assert.deepEqual(await ledgerOf(database, runId), [{ kind: "provider_cost", attempt: 1, cost: 0 }], reason);
    assert.equal((await eventTypes(database, runId)).filter((type) => type === "failed").length, 1, reason);
    await assertReconciled(database, principal);
  }

  const after = await readTables(database);
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT + DAY_MS), closing(0));
  assert.deepEqual(await readTables(database), after, "もう一度動かしても変わらない");
});

test("期限切れの本文の削除が先に入力の行を消していても、Run を失敗にする", async (t) => {
  const { database, accept } = await createFixture(t);
  const runId = await accept("purged-input");
  assert.equal((await purgeExpiredBodies(database, EXPIRES_AT)).inputs, 1);
  assert.equal((await database.prepare("SELECT COUNT(*) AS n FROM ai_run_inputs").first()).n, 0);
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(1));
  assert.deepEqual(await stateOf(database, runId), FAILED);
});

test("保持期間の延長の適用を待っている入力は、期限が来たと見なさない", async (t) => {
  const { database, accept } = await createFixture(t);
  const runId = await accept("extended");
  const [, policy] = insertPolicy(database, { organizationId: PRINCIPAL.organizationId, days: 30, pendingDays: 365, effectiveAt: EXPIRES_AT - DAY_MS });
  await policy.run();
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(0));
  assert.deepEqual(await stateOf(database, runId), WAITING);
});

test("実行中・結果不明・取り消し済み・完了した Run には、入力の期限が過ぎていても触らない", async (t) => {
  const { database, accept } = await createFixture(t);
  const repository = createDurableAiRepository(database);
  const now = iso(ACCEPTED_AT + 1_000);
  await accept("succeeded");
  assert.equal((await runLocalAiDispatchWorker(workerOptions(database))).counts.completed, 1);
  await accept("unknown");
  const lost = async () => { throw new Error("connection lost"); };
  const unanswered = (context) => ({ ...fixedTextProvider(context), execute: lost });
  assert.equal((await runLocalAiDispatchWorker(workerOptions(database, { provider: unanswered }))).counts.unknown, 1);
  const leased = await accept("leased");
  const { dispatch } = await repository.getPendingDispatchCandidate(`${leased}:attempt:1`);
  assert.notEqual(await repository.claimDispatch({ dispatchKey: dispatch.dispatchKey, now, leaseDurationMs: 60 * DAY_MS }), null);
  const cancelled = await accept("cancelled");
  assert.equal((await cancelWaitingRun(database, { ...PRINCIPAL, runId: cancelled, now })).kind, "accepted");

  const before = await readTables(database);
  assert.deepEqual(before.ai_dispatch_outbox.map(({ status }) => status).sort(), ["completed", "leased", "pending", "unknown"]);
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(0));
  assert.deepEqual(await readTables(database), before);
});

test("Attempt 2 を待ったまま期限が来た Run は、Attempt 1 の原価を残して失敗にする", async (t) => {
  const { database, accept } = await createFixture(t);
  const runId = await accept("escalated");
  const repairable = (context) => ({ ...fixedTextProvider(context), execute: async () => ({ kind: "repairable_failure", reason: "temporary_failure", providerRequestId: "first" }) });
  const stopped = withOverrides(database, {
    prepare: (original) => (query) => {
      if (query.includes("AS dispatch_id") && query.includes("WHERE o.dispatch_key = ?1")) throw new Error("stopped");
      return original.prepare(query);
    },
  });
  const fallback = () => ({ providerId: "synthetic", modelId: "synthetic-fallback", reservedProviderCostJpyMicros: 300 });
  assert.equal((await runLocalAiDispatchWorker(workerOptions(stopped, { provider: repairable, fallback }))).counts.escalated, 1);
  assert.equal((await stateOf(database, runId)).held_cost, 300);

  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(1));
  assert.deepEqual(await stateOf(database, runId), FAILED);
  assert.deepEqual(await ledgerOf(database, runId), [{ kind: "provider_cost", attempt: 1, cost: PRIMARY_COST }, { kind: "provider_cost", attempt: 2, cost: 0 }]);
  assert.deepEqual(await balances(database), { generation_credit: { held: 0, consumed: 0 }, provider_cost_jpy_micros: { held: 0, consumed: PRIMARY_COST } });
  await assertReconciled(database);
});

test("1回の上限より多く待っていれば、古い順に上限まで終わらせ、残りは次の回に終わらせる", async (t) => {
  const { database, accept } = await createFixture(t);
  const runIds = [];
  for (let index = 0; index <= WAITING_RUN_CLOSE_LIMIT; index += 1) runIds.push(await accept(`many-${index}`, { acceptedAt: iso(ACCEPTED_AT + index) }));
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(WAITING_RUN_CLOSE_LIMIT));
  assert.deepEqual(await stateOf(database, runIds.at(-1)), WAITING, "いちばん新しい1件が残る");
  assert.deepEqual((await balances(database)).generation_credit, { held: RESERVED.credits, consumed: 0 });
  assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(1));
  assert.deepEqual((await balances(database)).generation_credit, { held: 0, consumed: 0 });
  await assertReconciled(database);
});

test("壊れた記録の Run が1回の上限より多く先に並んでいても、ほかの園の Run を終わらせ、どの Run が壊れているかを失敗として出す", async (t) => {
  const { database, bucket, accept } = await createFixture(t);
  const other = { organizationId: "garden-b", userId: "user-b" };
  await insertPrincipal(database, other);
  const corrupt = [];
  for (let index = 0; index <= WAITING_RUN_CLOSE_LIMIT; index += 1) corrupt.push(await accept(`corrupt-${index}`, { acceptedAt: iso(ACCEPTED_AT - DAY_MS + index) }));
  const original = JSON.parse((await database.prepare("SELECT state_json FROM quota_reservations WHERE run_id = ?1").bind(corrupt[0]).first()).state_json);
  await database.prepare("UPDATE quota_reservations SET state_json = '{}'").run();
  await database.prepare("UPDATE quota_reservations SET state_json = ?1 WHERE run_id = ?2").bind(JSON.stringify({ ...original, organizationId: "garden-other" }), corrupt[0]).run();
  const healthy = await accept("healthy", other);
  const logs = captureLogs(t);
  const outcomes = await runScheduledRetention({ DB: database, FILES: bucket }, EXPIRES_AT);
  assert.deepEqual(outcomes.filter(({ ok }) => !ok).map(({ task }) => task), ["retention.waiting_runs"]);
  const { level, entry } = logs.find((line) => line.entry.event === "retention.waiting_runs");
  assert.equal(level, "error");
  const [, detail] = entry.error.split("WAITING_RUNS_UNCLOSABLE: ");
  assert.deepEqual(JSON.parse(detail), {
    closed: 1, unclosable: corrupt.length,
    runs: corrupt.slice(0, 10).map((runId, index) => ({ runId, reason: index === 0 ? "SCOPE_MISMATCH" : "CORRUPT_STATE" })),
  });
  assert.deepEqual(await stateOf(database, healthy), FAILED);
  assert.deepEqual(await stateOf(database, corrupt[0]), WAITING);
});

test("残高の行が無いか予約より少ない園の Run だけを残し、ほかの園の Run を終わらせる", async (t) => {
  const { database, accept } = await createFixture(t);
  const other = { organizationId: "garden-b", userId: "user-b" };
  const missing = { organizationId: "garden-c", userId: "user-c" };
  await insertPrincipal(database, other);
  await insertPrincipal(database, missing);
  const [first, second] = [await accept("short-1"), await accept("short-2", { acceptedAt: iso(ACCEPTED_AT + 1) })];
  const absent = await accept("absent", missing);
  const healthy = await accept("healthy", other);
  await database.batch([
    database.prepare("UPDATE quota_balances SET held_amount = held_amount - 1 WHERE organization_id = ?1 AND unit = 'provider_cost_jpy_micros'").bind(PRINCIPAL.organizationId),
    database.prepare("DELETE FROM quota_balances WHERE organization_id = ?1 AND unit = 'generation_credit'").bind(missing.organizationId),
  ]);
  const { closed, unclosable } = await closeExpiredWaitingRuns(database, EXPIRES_AT);
  assert.equal(closed, 2);
  assert.deepEqual(new Map(unclosable.map(({ runId, reason }) => [runId, reason])), new Map([[absent, "QUOTA_BALANCE_SHORT"], [second, "QUOTA_BALANCE_SHORT"]]));
  assert.deepEqual(await stateOf(database, first), FAILED, "残高が足りる分は返す");
  assert.deepEqual(await stateOf(database, healthy), FAILED);
});

const INCONSISTENCIES = {
  "dispatch が別の Run の Attempt を指す": {
    reason: "ATTEMPT_RUN_MISMATCH",
    corrupt: (database, runId, other) => database.prepare("UPDATE ai_dispatch_outbox SET attempt_id = (SELECT id FROM ai_attempts WHERE run_id = ?1) WHERE run_id = ?2").bind(other, runId).run(),
  },
  "返却の受領記録だけがある": {
    reason: "ALREADY_RELEASED",
    corrupt: (database, runId) => database.prepare("INSERT INTO usage_event_receipts (source_event_key, reservation_id, fingerprint, recorded_at) SELECT 'reservation:' || q.run_id || ':release:' || a.id, q.id, 'recorded', ?2 FROM quota_reservations q JOIN ai_attempts a ON a.run_id = q.run_id WHERE q.run_id = ?1").bind(runId, iso(ACCEPTED_AT)).run(),
  },
  "識別子が長すぎて読めない": {
    reason: "CORRUPT_STATE",
    corrupt: (database, runId) => database.prepare("UPDATE ai_dispatch_outbox SET last_error_code = ?1 WHERE run_id = ?2").bind("x".repeat(10_000), runId).run(),
  },
};

for (const [name, { reason, corrupt }] of Object.entries(INCONSISTENCIES)) {
  test(`${name} Run だけを残し、後ろの Run を終わらせる`, async (t) => {
    const { database, accept } = await createFixture(t);
    const broken = await accept("broken");
    const healthy = await accept("healthy", { acceptedAt: iso(ACCEPTED_AT + 1) });
    await corrupt(database, broken, healthy);
    assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), { closed: 1, unclosable: [{ runId: broken, reason }] });
    assert.deepEqual(await stateOf(database, healthy), FAILED);
    assert.equal((await stateOf(database, broken)).reservation, "pending");
    assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), { closed: 0, unclosable: [{ runId: broken, reason }] }, "直すまで毎回知らせる");
  });
}

test("記録の破損ではない例外は、壊れた Run に数えずに投げる", async (t) => {
  const { database, accept } = await createFixture(t);
  await accept("defect");
  const defective = withOverrides(database, {
    prepare: (original) => (query) => {
      if (query.startsWith("INSERT INTO ai_dispatch_transaction_guards")) throw new TypeError("defect");
      return original.prepare(query);
    },
  });
  await assert.rejects(closeExpiredWaitingRuns(defective, EXPIRES_AT), { code: "INVALID_INPUT" });
});

test("AI の設定が無くても、定時処理は期限の来た Run を失敗にし、件数だけを記録する", async (t) => {
  const { database, bucket, accept } = await createFixture(t);
  const runId = await accept("without-ai-config");
  const logs = captureLogs(t);
  await runScheduledRetention({ DB: database, FILES: bucket }, EXPIRES_AT);
  assert.deepEqual(await stateOf(database, runId), FAILED);
  assert.deepEqual(logs.find((line) => line.entry.event === "retention.waiting_runs"), { level: "info", entry: { event: "retention.waiting_runs", closed: 1 } });
});

const RACES = {
  "取り消された": {
    interrupt: (database, runId) => cancelWaitingRun(database, { ...PRINCIPAL, runId, now: iso(EXPIRES_AT) }),
    next: 1,
  },
  "実行が始まった": {
    interrupt: (database, runId) => createDurableAiRepository(database).claimDispatch({ dispatchKey: `${runId}:attempt:1`, now: iso(EXPIRES_AT), leaseDurationMs: 60_000 }),
    next: 1,
  },
  "入力の期限が延びた": {
    interrupt: (database, runId) => database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1 WHERE run_id = ?2").bind(iso(EXPIRES_AT + DAY_MS), runId).run(),
    next: 1,
  },
  "別の起動が先に終わらせた": {
    interrupt: (database) => closeExpiredWaitingRuns(database, EXPIRES_AT),
    next: 0,
  },
};

for (const [name, { interrupt, next }] of Object.entries(RACES)) {
  test(`選んだ直後に1件が${name}ときは、まとめ書きを全部戻し、次の回に残りを終わらせる`, async (t) => {
    const { database, accept } = await createFixture(t);
    const raced = await accept("raced");
    const other = await accept("other");
    let snapshot;
    const racing = beforeBatch(database, 1, async () => {
      await interrupt(database, raced);
      snapshot = await readTables(database);
    });
    await assert.rejects(closeExpiredWaitingRuns(racing.database, EXPIRES_AT), /transaction_guards_assertion/u);
    assert.deepEqual(await readTables(database), snapshot, "割り込んだ操作のほかは何も書かれない");

    assert.deepEqual(await closeExpiredWaitingRuns(database, EXPIRES_AT), closing(next));
    assert.deepEqual(await stateOf(database, other), FAILED);
  });
}

test("実行できない Run が候補の上限より多く先に並んでいても、実行できる Run をその回に始める", async (t) => {
  const { database, accept } = await createFixture(t);
  const blocked = { organizationId: "garden-blocked", userId: "user-blocked" };
  await insertPrincipal(database, blocked);
  const options = workerOptions(database);
  for (let index = 0; index <= options.maxCandidates; index += 1) await accept(`blocked-${index}`, { ...blocked, acceptedAt: iso(ACCEPTED_AT - DAY_MS + index) });
  await withdrawExternalAiConsent(database, blocked);
  const runnable = await accept("runnable");

  const report = await runLocalAiDispatchWorker(options);
  assert.deepEqual(report.records.map(({ runId, outcome }) => ({ runId, outcome })), [{ runId: runnable, outcome: "completed" }]);
});

test("候補に入れる条件は、実行の直前に確かめる条件と、状態のどの組み合わせでも一致する", async (t) => {
  const { database, accept } = await createFixture(t);
  const runId = await accept("matrix");
  await database.prepare("DROP TRIGGER consent_records_append_only_before_update").run();
  const { resource_scope: scope, consent_version: version } = await database.prepare("SELECT resource_scope, consent_version FROM consent_records WHERE purpose = 'external_ai'").first();
  const nowMs = ACCEPTED_AT + 1_000;
  const now = iso(nowMs);
  const statusOf = (table) => ["active", "suspended"].map((status) => database.prepare(`UPDATE ${table} SET status = ?1`).bind(status));
  const consent = (resourceScope, consentVersion, withdrawnAt) =>
    database.prepare("UPDATE consent_records SET resource_scope = ?1, consent_version = ?2, withdrawn_at_ms = ?3 WHERE purpose = 'external_ai'").bind(resourceScope, consentVersion, withdrawnAt);
  const input = (expiresAt, createdAt) => database.prepare("UPDATE ai_run_inputs SET retention_expires_at = ?1, created_at = ?2").bind(iso(expiresAt), iso(createdAt));
  const policy = (days, pendingDays) =>
    database.prepare("UPDATE organization_retention_policies SET conversation_days = ?1, pending_days = ?2").bind(days, pendingDays);
  await insertPolicy(database, { organizationId: PRINCIPAL.organizationId, days: 365, pendingDays: 30, effectiveAt: ACCEPTED_AT })[1].run();
  const axes = [
    statusOf("user_account_states"),
    statusOf("organization_states"),
    statusOf("membership_states"),
    ["member", "guest"].map((role) => database.prepare("UPDATE member SET role = ?1").bind(role)),
    [consent(scope, version, null), consent(scope, version, 2), consent("other-scope", version, null), consent(scope, "older-version", null)],
    [input(EXPIRES_AT, ACCEPTED_AT), input(nowMs, ACCEPTED_AT), input(EXPIRES_AT, ACCEPTED_AT - 60 * DAY_MS)],
    [policy(365, 30), policy(30, 365)],
  ];
  const combinations = axes.reduce((tails, choices) => tails.flatMap((tail) => choices.map((_, choice) => [...tail, choice])), [[]]);
  const repository = createDurableAiRepository(database);
  let runnable = 0;
  for (const combination of combinations) {
    await database.batch(combination.map((choice, axis) => axes[axis][choice]));
    const listed = (await repository.listDispatchCandidates({ now, limit: 10 })).some((candidate) => candidate.run.id === runId);
    const expected = (await readCurrentAiDispatchPrincipalState(database, { ...PRINCIPAL, nowEpochMs: nowMs })).ok
      && await userHasCurrentExternalAiConsent(database, PRINCIPAL.userId)
      && await repository.getRunInput(runId, { ...PRINCIPAL, now }) !== null;
    assert.equal(listed, expected, `組み合わせ ${combination.join(",")}`);
    if (expected) runnable += 1;
  }
  t.diagnostic(`${combinations.length} 通りのうち、実行できるのは ${runnable} 通り`);
  assert.equal(runnable, 3, "期限内の入力は、延長でも短縮でも読める。短縮で期限が過ぎた入力は、延長なら読める");
});
