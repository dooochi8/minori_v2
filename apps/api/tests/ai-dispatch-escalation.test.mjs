import assert from "node:assert/strict";
import test from "node:test";

import { NURIE_FIXTURES, nurieInputToWire } from "@minori/contracts";

import {
  createDurableAiRepository,
  PROVIDER_ACCEPTANCE_UNKNOWN_CODES,
  PROVIDER_PERMANENT_ERROR_CODES,
  PROVIDER_REFUSAL_CODES,
  REPAIRABLE_FAILURE_REASONS,
  runLocalAiDispatchWorker,
} from "../dist/domain/ai/index.js";
import { createJstMonthlyPeriod } from "../dist/domain/usage/index.js";
import { createDurableRunCancellation } from "../dist/domain/ai/run-cancellation.js";
import { readUsageReconciliation } from "../dist/domain/usage/reconciliation.js";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { providerCostStatement } from "./helpers/provider-cost.mjs";

const NOW = "2026-09-28T00:10:00.000Z";
const FUTURE = "2027-09-28T00:10:00.000Z";
const PERIOD = createJstMonthlyPeriod(2026, 9);
const USER_ID = "user-escalation";
const ORGANIZATION_ID = "org-escalation";
const PRIMARY = { providerId: "provider-primary", modelId: "model-primary" };
const FALLBACK = { providerId: "provider-fallback", modelId: "model-fallback", reservedProviderCostJpyMicros: 300 };
const ATTEMPT_COST_JPY_MICROS = { [PRIMARY.modelId]: 40, [FALLBACK.modelId]: 250 };

async function createFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "ai-dispatch-escalation");
  await database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, 'Escalation User', 'escalation@example.test', 1, 1, 1)").bind(USER_ID).run();
  await externalAiConsentStatement(database, USER_ID).run();
  await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?1, 'Escalation Org', ?1, 1)").bind(ORGANIZATION_ID).run();
  await database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?1, 'active', 1, 1, 1)").bind(ORGANIZATION_ID).run();
  await database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-escalation', ?1, ?2, 'member', 1)").bind(ORGANIZATION_ID, USER_ID).run();
  await database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-escalation', ?1, ?2, 'active', 1, 1, 1)").bind(ORGANIZATION_ID, USER_ID).run();
  return { database, bucket, repository: createDurableAiRepository(database) };
}

async function acceptRun(repository, { key, featureId = "mail-reply", inputJson = '{"feature_id":"mail-reply","input":{"body":"hello"}}', providerCostJpyMicrosLimit = 1_000 }) {
  const accepted = await repository.acceptRun({
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    featureId,
    operation: "dispatch-escalation-test",
    idempotencyKey: `dispatch-escalation-${key}`,
    payloadFingerprint: `payload-${key}`,
    acceptedAt: NOW,
    providerId: PRIMARY.providerId,
    modelId: PRIMARY.modelId,
    inputJson,
    inputRetention: { expiresAt: FUTURE, days: 365, decidedAt: "2027-01-01T00:00:00.000Z" },
    usage: {
      userCreditLimit: 100,
      providerCostJpyMicrosLimit,
      reservation: {
        period: PERIOD,
        userCreditUnit: "generation_credit",
        reservedUserCredits: 2,
        reservedProviderCostJpyMicros: 100,
      },
    },
  });
  return accepted.run.id;
}

function quote({ attempt }) {
  const jpyCostMicros = ATTEMPT_COST_JPY_MICROS[attempt.modelId];
  return {
    providerId: attempt.providerId,
    modelId: attempt.modelId,
    currency: "JPY",
    pricingVersion: "escalation-test-v1",
    fxVersion: "escalation-test-fx",
    fxNumeratorJpyMicros: 1,
    fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: jpyCostMicros, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
    nativeCostMicros: jpyCostMicros,
    jpyCostMicros,
  };
}

/** Scripts each Run's Provider answers by Attempt number and records every call. */
function scriptedProvider(scripts, calls) {
  return ({ runId, attempt }) => ({
    id: attempt.providerId,
    modelId: attempt.modelId,
    capabilities: new Set(["text"]),
    async execute(request) {
      calls.push({ runId, attemptNumber: request.attemptNumber, modelId: attempt.modelId });
      const answer = scripts.get(runId)?.[request.attemptNumber - 1];
      if (answer === undefined) throw new Error(`unexpected Attempt ${request.attemptNumber} for ${runId}`);
      if (answer instanceof Error) throw answer;
      return { ...answer, providerRequestId: `scripted-${request.attemptNumber}-${runId}` };
    },
  });
}

function workerOptions(database, scripts, calls, overrides = {}) {
  return {
    database,
    provider: scriptedProvider(scripts, calls),
    providerCost: quote,
    fallback: () => FALLBACK,
    now: () => NOW,
    maxCandidates: 50,
    leaseDurationMs: 60_000,
    maxOutputTokens: 256,
    consumedUserCredits: 1,
    resultRetentionExpiresAt: ({ now }) => new Date(Date.parse(now) + 86_400_000).toISOString(),
    ...overrides,
  };
}

const SUCCESS = { kind: "succeeded", delivery: "complete", output: "draft" };
const MECHANICAL = { kind: "repairable_failure", reason: "temporary_failure" };

async function attempts(database, runId) {
  const { results } = await database
    .prepare("SELECT attempt_number, provider_id, model_id, status FROM ai_attempts WHERE run_id = ?1 ORDER BY attempt_number")
    .bind(runId)
    .all();
  return results;
}

async function runState(database, runId) {
  return database
    .prepare("SELECT r.status, r.settlement_status, r.outcome_kind, r.outcome_code, q.status AS reservation_status, q.held_provider_cost_jpy_micros, (SELECT COUNT(*) FROM ai_dispatch_outbox WHERE run_id = r.id) AS dispatches, (SELECT COUNT(*) FROM ai_dispatch_outbox WHERE run_id = r.id AND status != 'completed') AS open_dispatches FROM ai_runs r JOIN quota_reservations q ON q.run_id = r.id WHERE r.id = ?1")
    .bind(runId)
    .first();
}

async function providerLedger(database, runId) {
  const { results } = await database
    .prepare("SELECT l.model_id, l.jpy_cost_micros, a.attempt_number FROM usage_ledger l JOIN ai_attempts a ON a.id = l.attempt_id WHERE l.run_id = ?1 AND l.kind = 'provider_cost' ORDER BY a.attempt_number")
    .bind(runId)
    .all();
  return results;
}

async function assertReconciled(database, status = "consistent") {
  const result = await readUsageReconciliation(database, {
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    featureId: "mail-reply",
    period: PERIOD,
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.report.findings, []);
  assert.equal(result.report.status, status);
}

test("Attempt 1 の機械的失敗だけが同じ Run の Attempt 2 を作り、同じ実行で結果まで進む", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "mechanical" });
  const calls = [];

  const report = await runLocalAiDispatchWorker(workerOptions(database, new Map([[runId, [MECHANICAL, SUCCESS]]]), calls));

  assert.equal(report.counts.escalated, 1, JSON.stringify(report));
  assert.equal(report.counts.completed, 1, JSON.stringify(report));
  assert.deepEqual(calls.map((call) => [call.attemptNumber, call.modelId]), [[1, PRIMARY.modelId], [2, FALLBACK.modelId]]);
  assert.deepEqual(await attempts(database, runId), [
    { attempt_number: 1, provider_id: PRIMARY.providerId, model_id: PRIMARY.modelId, status: "failed" },
    { attempt_number: 2, provider_id: FALLBACK.providerId, model_id: FALLBACK.modelId, status: "succeeded" },
  ]);
  assert.deepEqual({ ...(await runState(database, runId)) }, {
    status: "succeeded",
    settlement_status: "settled",
    outcome_kind: "completed",
    outcome_code: null,
    reservation_status: "settled",
    held_provider_cost_jpy_micros: 0,
    dispatches: 2,
    open_dispatches: 0,
  });
  assert.deepEqual(await providerLedger(database, runId), [
    { model_id: PRIMARY.modelId, jpy_cost_micros: 40, attempt_number: 1 },
    { model_id: FALLBACK.modelId, jpy_cost_micros: 250, attempt_number: 2 },
  ]);
  const credits = await database.prepare("SELECT SUM(quantity) AS credits FROM usage_ledger WHERE run_id = ?1 AND kind = 'user_credit'").bind(runId).first();
  assert.equal(credits.credits, 1);
  await assertReconciled(database);
});

test("昇格直後に止まっても、予約は Attempt 1 の原価と Attempt 2 の枠で照合が合い、次の実行で Attempt 2 を拾う", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "resume" });
  const scripts = new Map([[runId, [MECHANICAL, SUCCESS]]]);
  const calls = [];
  let fallbackReads = 0;
  const interrupted = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          if (sql.includes("AS dispatch_id") && sql.includes("WHERE o.dispatch_key = ?1")) {
            fallbackReads += 1;
            throw new Error("worker stopped after escalation");
          }
          return target.prepare(sql);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });

  const first = await runLocalAiDispatchWorker(workerOptions(interrupted, scripts, calls));

  assert.equal(fallbackReads, 1);
  assert.equal(first.counts.escalated, 1, JSON.stringify(first));
  assert.equal(calls.length, 1);
  const pending = await runState(database, runId);
  assert.equal(pending.status, "running");
  assert.equal(pending.reservation_status, "pending");
  assert.equal(pending.held_provider_cost_jpy_micros, FALLBACK.reservedProviderCostJpyMicros);
  assert.equal(pending.open_dispatches, 1);
  await assertReconciled(database);

  const second = await runLocalAiDispatchWorker(workerOptions(database, scripts, calls));
  assert.equal(second.counts.completed, 1, JSON.stringify(second));
  assert.deepEqual(calls.map((call) => call.attemptNumber), [1, 2]);
  await assertReconciled(database);
});

test("Attempt 2 の機械的失敗で Run は失敗で終わり、Attempt 3 は作られず、再実行しても Provider を呼ばない", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "second-failure" });
  const calls = [];
  const worker = workerOptions(database, new Map([[runId, [MECHANICAL, { kind: "repairable_failure", reason: "schema_invalid" }]]]), calls);

  const report = await runLocalAiDispatchWorker(worker);
  const again = await runLocalAiDispatchWorker(worker);

  assert.equal(report.counts.escalated, 1, JSON.stringify(report));
  assert.equal(report.counts.failed, 1, JSON.stringify(report));
  assert.equal(again.candidates, 0);
  assert.equal(calls.length, 2);
  const rows = await attempts(database, runId);
  assert.deepEqual(rows.map((row) => [row.attempt_number, row.status]), [[1, "failed"], [2, "failed"]]);
  const maximum = await database.prepare("SELECT MAX(attempt_number) AS maximum FROM ai_attempts").first();
  assert.equal(maximum.maximum, 2);
  const state = await runState(database, runId);
  assert.equal(state.status, "failed");
  assert.equal(state.outcome_kind, "failed");
  assert.equal(state.outcome_code, "schema_invalid");
  assert.equal(state.reservation_status, "released");
  await assertReconciled(database);
});

const NON_MECHANICAL = [
  ...PROVIDER_REFUSAL_CODES.map((refusalCode) => ({ name: `refused:${refusalCode}`, answer: { kind: "refused", refusalCode }, record: "failed" })),
  ...PROVIDER_PERMANENT_ERROR_CODES.map((errorCode) => ({ name: `permanent:${errorCode}`, answer: { kind: "permanent_failure", errorCode }, record: "failed" })),
  ...PROVIDER_ACCEPTANCE_UNKNOWN_CODES.map((errorCode) => ({ name: `unknown:${errorCode}`, answer: { kind: "acceptance_unknown", errorCode }, record: "unknown" })),
  { name: "thrown", answer: new Error("provider connection reset"), record: "unknown" },
];
const MECHANICAL_REASONS = REPAIRABLE_FAILURE_REASONS.map((reason) => ({ name: `repairable:${reason}`, answer: { kind: "repairable_failure", reason } }));

test("全ての Provider 結果の分類で、Attempt 2 を始めるのは機械的失敗だけ（拒否・恒久・受付不明・例外は0件）", async (t) => {
  const { database, repository } = await createFixture(t);
  const scripts = new Map();
  const cases = [];
  for (const scenario of [...MECHANICAL_REASONS, ...NON_MECHANICAL]) {
    const runId = await acceptRun(repository, { key: scenario.name, providerCostJpyMicrosLimit: 100_000 });
    const mechanical = scenario.answer.kind === "repairable_failure";
    scripts.set(runId, mechanical ? [scenario.answer, SUCCESS] : [scenario.answer]);
    cases.push({ ...scenario, runId, mechanical });
  }
  const calls = [];
  const worker = workerOptions(database, scripts, calls);

  const report = await runLocalAiDispatchWorker(worker);
  const again = await runLocalAiDispatchWorker(worker);

  assert.equal(report.counts.escalated, MECHANICAL_REASONS.length, JSON.stringify(report.counts));
  assert.equal(report.counts.completed, MECHANICAL_REASONS.length, JSON.stringify(report.counts));
  assert.equal(again.candidates, 0, JSON.stringify(again));
  for (const scenario of cases) {
    const rows = await attempts(database, scenario.runId);
    const runCalls = calls.filter((call) => call.runId === scenario.runId).map((call) => call.attemptNumber);
    if (scenario.mechanical) {
      assert.deepEqual(rows.map((row) => row.attempt_number), [1, 2], scenario.name);
      assert.deepEqual(runCalls, [1, 2], scenario.name);
    } else {
      assert.deepEqual(rows.map((row) => row.attempt_number), [1], scenario.name);
      assert.deepEqual(runCalls, [1], scenario.name);
      const record = report.records.find((item) => item.runId === scenario.runId);
      assert.equal(record.outcome, scenario.record, scenario.name);
    }
  }
  const third = await database.prepare("SELECT COUNT(*) AS count FROM ai_attempts WHERE attempt_number >= 3").first();
  assert.equal(third.count, 0);
});

test("Attempt 2 の追加予約が園の原価上限を超えるときは昇格せず、Attempt 1 の失敗で終える", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "quota", providerCostJpyMicrosLimit: 300 });
  const calls = [];

  const report = await runLocalAiDispatchWorker(workerOptions(database, new Map([[runId, [MECHANICAL]]]), calls));

  assert.equal(report.counts.escalated, 0, JSON.stringify(report));
  assert.equal(report.counts.failed, 1, JSON.stringify(report));
  assert.equal(calls.length, 1);
  assert.deepEqual((await attempts(database, runId)).map((row) => [row.attempt_number, row.status]), [[1, "failed"]]);
  const state = await runState(database, runId);
  assert.equal(state.status, "failed");
  assert.equal(state.outcome_code, "temporary_failure");
  assert.equal(report.records[0].reason, "temporary_failure:fallback_quota_exceeded");
  assert.equal(state.reservation_status, "released");
  assert.equal(state.held_provider_cost_jpy_micros, 0);
  await assertReconciled(database);
});

test("Attempt 2 の追加予約で園の止める額を超えるとき、画像は昇格せずに Attempt 1 の失敗で終え、ちょうど収まる画像と文章は昇格する", async (t) => {
  const image = { inputJson: JSON.stringify({ feature_id: "nurie", input: nurieInputToWire(NURIE_FIXTURES[0].input) }), capabilities: ["image"] };
  const cases = [
    { ...image, featureId: "nurie", spent: 999_661, escalated: 0, cost: 40 },
    { ...image, featureId: "nurie", spent: 999_660, escalated: 1, cost: 290 },
    { featureId: "mail-reply", spent: 999_661, escalated: 1, cost: 290 },
  ];
  await Promise.all(cases.map(async ({ featureId, inputJson, capabilities, spent, escalated, cost }, index) => {
    const { database, bucket, repository } = await createFixture(t);
    await database.prepare("INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES (?1, 1, 1, 1, 1)").bind(ORGANIZATION_ID).run();
    await providerCostStatement(database, { organizationId: ORGANIZATION_ID, featureId: "seisaku", periodKey: PERIOD.key, consumed: spent }).run();
    const runId = await acceptRun(repository, { key: `cost-stop-${index}`, featureId, inputJson });
    const calls = [];
    const options = workerOptions(database, new Map([[runId, [MECHANICAL, MECHANICAL]]]), calls, { bucket });
    const provider = (context) => ({ ...options.provider(context), capabilities: new Set(capabilities ?? ["text"]) });

    const report = await runLocalAiDispatchWorker({ ...options, provider });

    assert.equal(report.counts.escalated, escalated, JSON.stringify(report));
    assert.equal(calls.length, 1 + escalated, JSON.stringify(report));
    if (escalated === 0) assert.equal(report.records[0].reason, "temporary_failure:fallback_cost_stopped");
    assert.equal((await runState(database, runId)).status, "failed");
    const ledger = await providerLedger(database, runId);
    assert.equal(ledger.reduce((total, row) => total + row.jpy_cost_micros, 0), cost, JSON.stringify(ledger));
    const balance = await database.prepare("SELECT consumed_amount, held_amount FROM quota_balances WHERE feature_id = ?1 AND unit = 'provider_cost_jpy_micros'").bind(featureId).first();
    assert.deepEqual({ ...balance }, { consumed_amount: cost, held_amount: 0 });
    assert.equal(await database.prepare("SELECT COUNT(*) AS n FROM ai_dispatch_transaction_guards").first("n"), 0);
  }));
});

test("昇格の保存は済んだのに応答も確認も届かなかったとき、止める額ちょうどでも、断ったことにせず Attempt 2 へ進む", async (t) => {
  const { database, bucket, repository } = await createFixture(t);
  await database.prepare("INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES (?1, 1, 1, 1, 1)").bind(ORGANIZATION_ID).run();
  await providerCostStatement(database, { organizationId: ORGANIZATION_ID, featureId: "seisaku", periodKey: PERIOD.key, consumed: 999_660 }).run();
  const runId = await acceptRun(repository, { key: "answer-lost", featureId: "nurie", inputJson: JSON.stringify({ feature_id: "nurie", input: nurieInputToWire(NURIE_FIXTURES[0].input) }) });
  let stage = "waiting";
  const unanswered = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          if (sql.includes("VALUES (?1, ?2, 2, ?3, ?4, 'queued'")) stage = "escalating";
          if (stage === "saved" && sql.includes("FROM usage_event_receipts")) {
            stage = "unconfirmed";
            throw new Error("D1_ERROR: network connection lost");
          }
          return target.prepare(sql);
        };
      }
      if (property === "batch") {
        return async (statements) => {
          const results = await target.batch(statements);
          if (stage !== "escalating") return results;
          stage = "saved";
          throw new Error("D1_ERROR: network connection lost");
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const options = workerOptions(unanswered, new Map([[runId, [MECHANICAL, MECHANICAL]]]), [], { bucket });
  const provider = (context) => ({ ...options.provider(context), capabilities: new Set(["image"]) });

  const report = await runLocalAiDispatchWorker({ ...options, provider });

  assert.equal(stage, "unconfirmed");
  assert.equal(report.counts.escalated, 1, JSON.stringify(report));
  assert.deepEqual((await attempts(database, runId)).map((row) => row.attempt_number), [1, 2]);
});

test("Provider が課金なしと示した失敗だけを原価0円で終え、印の無い失敗は見積もりの原価を残す", async (t) => {
  const { database, repository } = await createFixture(t);
  const cases = [
    { key: "rate-limited", answer: { ...MECHANICAL, uncharged: "provider_rejected_request" }, cost: [0, "provider-rejected-request-v1"] },
    { key: "forbidden", answer: { kind: "permanent_failure", errorCode: "forbidden", uncharged: "provider_rejected_request" }, cost: [0, "provider-rejected-request-v1"] },
    { key: "invalid-input", answer: { kind: "permanent_failure", errorCode: "invalid_request", uncharged: "provider_not_called" }, cost: [0, "local-provider-not-called-v1"] },
    { key: "unmarked-forbidden", answer: { kind: "permanent_failure", errorCode: "forbidden" }, cost: [40, "escalation-test-v1"] },
    { key: "unmarked-temporary", answer: MECHANICAL, cost: [40, "escalation-test-v1"] },
    { key: "refused", answer: { kind: "refused", refusalCode: "provider_refusal" }, cost: [40, "escalation-test-v1"] },
  ];
  const scripts = new Map();
  for (const scenario of cases) {
    scenario.runId = await acceptRun(repository, scenario);
    scripts.set(scenario.runId, [scenario.answer]);
  }
  const report = await runLocalAiDispatchWorker(workerOptions(database, scripts, [], { fallback: () => null }));
  assert.equal(report.counts.failed, cases.length, JSON.stringify(report));
  for (const { key, runId, cost } of cases) {
    const { results } = await database.prepare("SELECT jpy_cost_micros, pricing_version FROM usage_ledger WHERE run_id = ?1 AND kind = 'provider_cost'").bind(runId).all();
    assert.deepEqual(results.map((row) => [row.jpy_cost_micros, row.pricing_version]), [cost], key);
    assert.equal((await runState(database, runId)).reservation_status, "released", key);
  }
  await assertReconciled(database);
});

test("課金なしで断られた Attempt 1 から昇格しても、台帳は Attempt 1 を0円、Attempt 2 を見積もりで分けて残す", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "uncharged-escalation" });
  const scripts = new Map([[runId, [{ ...MECHANICAL, uncharged: "provider_rejected_request" }, SUCCESS]]]);
  const report = await runLocalAiDispatchWorker(workerOptions(database, scripts, []));
  assert.equal(report.counts.completed, 1, JSON.stringify(report));
  assert.deepEqual((await providerLedger(database, runId)).map((row) => [row.attempt_number, row.jpy_cost_micros]), [[1, 0], [2, 250]]);
  await assertReconciled(database);
});

test("Attempt 2 の行き先が無い、または Attempt 1 の原価が不明なときは昇格しない", async (t) => {
  const { database, repository } = await createFixture(t);
  const noFallback = await acceptRun(repository, { key: "no-fallback" });
  const unknownCost = await acceptRun(repository, { key: "unknown-cost" });
  const sameTarget = await acceptRun(repository, { key: "same-target" });
  const scripts = new Map([[noFallback, [MECHANICAL]], [unknownCost, [MECHANICAL]]]);
  const calls = [];

  const report = await runLocalAiDispatchWorker(workerOptions(database, scripts, calls, {
    fallback: ({ runId }) => (runId === noFallback ? null : FALLBACK),
    providerCost: (context) => (context.runId === unknownCost ? { ...quote(context), jpyCostMicros: 1 } : quote(context)),
  }));
  const sameModel = await runLocalAiDispatchWorker(workerOptions(database, new Map([[sameTarget, [MECHANICAL]]]), calls, {
    fallback: () => ({ ...PRIMARY, reservedProviderCostJpyMicros: 300 }),
    providerCost: (context) => (context.runId === unknownCost ? { ...quote(context), jpyCostMicros: 1 } : quote(context)),
  }));

  assert.equal(report.counts.escalated, 0, JSON.stringify(report));
  assert.equal(sameModel.counts.escalated, 0, JSON.stringify(sameModel));
  assert.equal(calls.length, 3);
  assert.equal(report.records.find((record) => record.runId === noFallback).reason, "temporary_failure");
  assert.equal(report.records.find((record) => record.runId === unknownCost).reason, "temporary_failure:attempt_cost_unknown");
  assert.equal((await attempts(database, sameTarget)).length, 1);
  assert.equal((await attempts(database, noFallback)).length, 1);
  assert.equal((await attempts(database, unknownCost)).length, 1);
  assert.equal((await runState(database, noFallback)).reservation_status, "released");
  assert.equal((await runState(database, unknownCost)).reservation_status, "reconcile");
});

test("昇格の batch が失敗して Attempt 2 が保存されていなければ、Attempt 1 の本当の理由で失敗させ、原価も照合が合う", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "batch-failure" });
  let escalationPrepared = false;
  const failing = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          if (sql.includes("VALUES (?1, ?2, 2, ?3, ?4, 'queued'")) escalationPrepared = true;
          return target.prepare(sql);
        };
      }
      if (property === "batch") {
        return async (statements) => {
          if (escalationPrepared) {
            escalationPrepared = false;
            throw new Error("D1_ERROR: network connection lost");
          }
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const calls = [];

  const report = await runLocalAiDispatchWorker(workerOptions(failing, new Map([[runId, [{ kind: "repairable_failure", reason: "empty_output" }]]]), calls));

  assert.equal(report.counts.escalated, 0, JSON.stringify(report));
  assert.equal(report.counts.failed, 1, JSON.stringify(report));
  assert.equal(report.records[0].reason, "empty_output:fallback_failed:Error");
  assert.equal(calls.length, 1);
  assert.deepEqual((await attempts(database, runId)).map((row) => row.attempt_number), [1]);
  const state = await runState(database, runId);
  assert.equal(state.outcome_kind, "empty");
  assert.equal(state.outcome_code, "empty_output");
  assert.equal(state.reservation_status, "released");
  await assertReconciled(database);
});

test("Attempt 2 が待っている間に取り消すと、Attempt 2 は呼ばれず、Attempt 1 の原価を残して返却する", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "cancel" });
  const calls = [];
  const blocked = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (sql) => {
          if (sql.includes("AS dispatch_id") && sql.includes("WHERE o.dispatch_key = ?1")) throw new Error("stopped");
          return target.prepare(sql);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  await runLocalAiDispatchWorker(workerOptions(blocked, new Map([[runId, [MECHANICAL, SUCCESS]]]), calls));

  const cancelled = await createDurableRunCancellation(database).cancel({
    runId,
    organizationId: ORGANIZATION_ID,
    userId: USER_ID,
    idempotencyKey: "cancel-escalated",
    now: NOW,
  });
  const report = await runLocalAiDispatchWorker(workerOptions(database, new Map([[runId, [MECHANICAL, SUCCESS]]]), calls));

  assert.equal(cancelled.kind, "accepted");
  assert.equal(report.counts.released, 1, JSON.stringify(report));
  assert.equal(calls.length, 1);
  const state = await runState(database, runId);
  assert.equal(state.status, "cancelled");
  assert.equal(state.reservation_status, "released");
  assert.equal(state.held_provider_cost_jpy_micros, 0);
  assert.deepEqual((await providerLedger(database, runId)).map((row) => [row.attempt_number, row.jpy_cost_micros]), [[1, 40], [2, 0]]);
  await assertReconciled(database);
});

test("Attempt 2 の受付が不明なら Attempt 2 の枠を照合待ちに残し、3回目を始めない", async (t) => {
  const { database, repository } = await createFixture(t);
  const runId = await acceptRun(repository, { key: "fallback-unknown" });
  const calls = [];
  const worker = workerOptions(database, new Map([[runId, [MECHANICAL, new Error("socket hang up")]]]), calls);

  const report = await runLocalAiDispatchWorker(worker);
  const again = await runLocalAiDispatchWorker(worker);

  assert.equal(report.counts.escalated, 1, JSON.stringify(report));
  assert.equal(report.counts.unknown, 1, JSON.stringify(report));
  assert.equal(again.candidates, 0);
  assert.equal(calls.length, 2);
  const state = await runState(database, runId);
  assert.equal(state.settlement_status, "reconciliation_pending");
  assert.equal(state.reservation_status, "reconcile");
  assert.equal(state.held_provider_cost_jpy_micros, FALLBACK.reservedProviderCostJpyMicros);
  assert.deepEqual((await providerLedger(database, runId)).map((row) => row.attempt_number), [1]);
  await assertReconciled(database, "needs_reconciliation");
});
