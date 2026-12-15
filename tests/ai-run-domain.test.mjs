import assert from "node:assert/strict";
import test from "node:test";

const ai = await import("../apps/api/dist/domain/ai/index.js");

const baseRunInput = {
  id: "run-1",
  organizationId: "org-a",
  userId: "user-a",
  featureId: "mail-reply",
};

function fakeProvider({
  id,
  capabilities = ["text"],
  results,
  calls,
}) {
  let nextResult = 0;
  return {
    id,
    modelId: `${id}-model`,
    capabilities: new Set(capabilities),
    async execute(request) {
      calls.push(request);
      const result = results[nextResult];
      nextResult += 1;
      if (result instanceof Error) {
        throw result;
      }
      assert.notEqual(result, undefined, `${id} received an unexpected call`);
      return result;
    },
  };
}

function executionInput(overrides = {}) {
  const calls = overrides.calls ?? [];
  return {
    run: ai.createRun(baseRunInput),
    input: "synthetic request",
    preconditions: {
      durableAcceptanceConfirmed: true,
      primaryBudgetReserved: true,
    },
    primary:
      overrides.primary ??
      fakeProvider({
        id: "primary",
        results: [{ kind: "succeeded", output: "draft", delivery: "complete" }],
        calls,
      }),
    requiredCapabilities: new Set(["text"]),
    limits: { maxAttempts: 2, maxOutputTokens: 256 },
    authorizeFallback: async () => true,
    commitResult: async () => ({ committed: true, resultReference: "artifact-1" }),
    confirmSettlement: async () => true,
    ...overrides,
  };
}

test("Runは6状態だけを持ち、許可遷移と終端不変条件を守る", () => {
  assert.deepEqual(ai.RUN_STATUSES, [
    "queued",
    "running",
    "streaming",
    "succeeded",
    "failed",
    "cancelled",
  ]);

  const queued = ai.createRun(baseRunInput);
  const running = ai.transitionRun(queued, "running");
  const streaming = ai.transitionRun(running, "streaming");
  const succeeded = ai.transitionRun(streaming, "succeeded");

  assert.equal(ai.transitionRun(succeeded, "succeeded"), succeeded);
  assert.throws(
    () => ai.transitionRun(succeeded, "running"),
    /invalid AI run transition/u,
  );
  assert.throws(
    () => ai.transitionRun(queued, "streaming"),
    /invalid AI run transition/u,
  );
  assert.throws(() => ai.cancelRun(succeeded), /invalid AI run transition/u);
});

test("ユーザー再生成は元Runを変更せずparent付きの新Runを作る", () => {
  const original = ai.transitionRun(ai.createRun(baseRunInput), "failed");
  const regenerated = ai.createRegeneration(original, "run-2");

  assert.equal(original.status, "failed");
  assert.equal(original.parentRunId, null);
  assert.equal(regenerated.id, "run-2");
  assert.equal(regenerated.parentRunId, original.id);
  assert.equal(regenerated.status, "queued");
  assert.throws(() => ai.createRegeneration(original, original.id), /new run id/u);
});

test("正常実行は明示上限をProviderへ渡し、永続確定後だけ成功する", async () => {
  const calls = [];
  const result = await ai.executeAiRun(executionInput({ calls }));

  assert.equal(result.run.status, "succeeded");
  assert.equal(result.run.resultReference, "artifact-1");
  assert.deepEqual(result.run.outcome, { kind: "completed", code: null });
  assert.equal(result.output, "draft");
  assert.equal(result.attempts.length, 1);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].attemptNumber, 1);
  assert.equal(calls[0].maxOutputTokens, 256);
  assert.equal(result.events.at(-1).type, "completed");
});

test("永続受付または主要枠予約が未確認ならProviderを呼ばない", async () => {
  const calls = [];
  await assert.rejects(
    ai.executeAiRun(
      executionInput({
        calls,
        preconditions: {
          durableAcceptanceConfirmed: false,
          primaryBudgetReserved: true,
        },
      }),
    ),
    /preconditions are not confirmed/u,
  );
  assert.equal(calls.length, 0);
});

test("文字列のtruthyな実行Gateを拒否し、Providerを呼ばない", async () => {
  const calls = [];
  await assert.rejects(
    ai.executeAiRun(
      executionInput({
        calls,
        preconditions: {
          durableAcceptanceConfirmed: "false",
          primaryBudgetReserved: "false",
        },
      }),
    ),
    /preconditions are not confirmed/u,
  );
  assert.equal(calls.length, 0);
});

test("maxAttemptsの実行時不正値をProvider呼出前に拒否する", async () => {
  for (const limits of [
    { maxAttempts: 0, maxOutputTokens: 256 },
    { maxAttempts: 2, maxOutputTokens: 0 },
  ]) {
    const calls = [];
    await assert.rejects(
      ai.executeAiRun(executionInput({ calls, limits })),
      /limits are invalid/u,
    );
    assert.equal(calls.length, 0);
  }
});

test("streaming成功はstreaming状態を経由するが切断観測は取消を作らない", async () => {
  const calls = [];
  const primary = fakeProvider({
    id: "streamer",
    capabilities: ["text", "streaming"],
    results: [{ kind: "succeeded", output: "draft", delivery: "streamed" }],
    calls,
  });
  const result = await ai.executeAiRun(
    executionInput({
      primary,
      requiredCapabilities: new Set(["text", "streaming"]),
    }),
  );
  const beforeCalls = calls.length;
  const observation = ai.observeRunEvents(result.run, result.events, 2);

  assert.deepEqual(
    observation.events.map((event) => event.type),
    ["status", "completed"],
  );
  assert.equal(observation.run.status, "succeeded");
  assert.equal(calls.length, beforeCalls);
});

test("機械的失敗だけが予約許可後に同一Runのattempt 2へ昇格する", async () => {
  const primaryCalls = [];
  const fallbackCalls = [];
  let authorizations = 0;
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "repairable_failure", reason: "schema_invalid" }],
        calls: primaryCalls,
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "repaired", delivery: "complete" }],
        calls: fallbackCalls,
      }),
      authorizeFallback: async () => {
        authorizations += 1;
        return true;
      },
    }),
  );

  assert.equal(result.run.id, "run-1");
  assert.equal(result.run.parentRunId, null);
  assert.deepEqual(
    result.attempts.map((attempt) => attempt.attemptNumber),
    [1, 2],
  );
  assert.equal(primaryCalls.length, 1);
  assert.equal(fallbackCalls.length, 1);
  assert.equal(authorizations, 1);
  assert.equal(result.run.status, "succeeded");
});

test("attempt 2の機械的失敗から3回目は実行しない", async () => {
  const calls = [];
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "repairable_failure", reason: "temporary_failure" }],
        calls,
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "repairable_failure", reason: "empty_output" }],
        calls,
      }),
    }),
  );

  assert.equal(result.run.status, "failed");
  assert.equal(result.attempts.length, 2);
  assert.equal(calls.length, 2);
});

test("fallback予約が拒否されたらattempt 2を開始しない", async () => {
  const fallbackCalls = [];
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "repairable_failure", reason: "temporary_failure" }],
        calls: [],
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "draft", delivery: "complete" }],
        calls: fallbackCalls,
      }),
      authorizeFallback: async () => false,
    }),
  );

  assert.equal(result.failureCode, "fallback_not_authorized");
  assert.equal(result.attempts.length, 1);
  assert.equal(fallbackCalls.length, 0);
});

test("fallback予約結果不明でもattempt 2を開始しない", async () => {
  const fallbackCalls = [];
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "repairable_failure", reason: "temporary_failure" }],
        calls: [],
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "draft", delivery: "complete" }],
        calls: fallbackCalls,
      }),
      authorizeFallback: async () => {
        throw new Error("secret reservation detail");
      },
    }),
  );

  assert.equal(result.failureCode, "fallback_authorization_unknown");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.equal(fallbackCalls.length, 0);
  assert.doesNotMatch(JSON.stringify(result), /secret reservation detail/u);
});

test("文字列のtruthyなfallback許可ではattempt 2を開始しない", async () => {
  const fallbackCalls = [];
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "repairable_failure", reason: "temporary_failure" }],
        calls: [],
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "draft", delivery: "complete" }],
        calls: fallbackCalls,
      }),
      authorizeFallback: async () => "true",
    }),
  );

  assert.equal(result.failureCode, "fallback_not_authorized");
  assert.equal(fallbackCalls.length, 0);
});

for (const scenario of [
  {
    name: "安全拒否",
    providerResult: { kind: "refused", refusalCode: "unsafe_input" },
    expectedFailure: "refused:unsafe_input",
    settlement: "settled",
    expectedOutcome: { kind: "refused", code: "unsafe_input" },
  },
  {
    name: "恒久エラー",
    providerResult: { kind: "permanent_failure", errorCode: "forbidden" },
    expectedFailure: "forbidden",
    settlement: "settled",
    expectedOutcome: { kind: "failed", code: "forbidden" },
  },
  {
    name: "受付結果不明",
    providerResult: { kind: "acceptance_unknown", errorCode: "provider_timeout" },
    expectedFailure: "provider_timeout",
    settlement: "reconciliation_pending",
    expectedOutcome: null,
  },
]) {
  test(`${scenario.name}はfallbackへ無条件再送しない`, async () => {
    const fallbackCalls = [];
    let authorizations = 0;
    const result = await ai.executeAiRun(
      executionInput({
        primary: fakeProvider({
          id: "primary",
          results: [scenario.providerResult],
          calls: [],
        }),
        fallback: fakeProvider({
          id: "fallback",
          results: [{ kind: "succeeded", output: "bypass", delivery: "complete" }],
          calls: fallbackCalls,
        }),
        authorizeFallback: async () => {
          authorizations += 1;
          return true;
        },
      }),
    );

    assert.equal(result.failureCode, scenario.expectedFailure);
    assert.deepEqual(result.run.outcome, scenario.expectedOutcome);
    assert.equal(result.run.settlementStatus, scenario.settlement);
    if (scenario.expectedOutcome?.kind === "refused") {
      assert.equal(result.run.status, "failed");
      assert.equal(result.output, null);
      assert.equal(result.events.at(-1).type, "failed");
    }
    assert.equal(result.attempts.length, 1);
    assert.equal(fallbackCalls.length, 0);
    assert.equal(authorizations, 0);
  });
}

test("Provider例外は内容を漏らさず受付不明として再送を止める", async () => {
  const secret = "Bearer highly-secret-token";
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [new Error(secret)],
        calls: [],
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "bypass", delivery: "complete" }],
        calls: [],
      }),
    }),
  );

  assert.equal(result.failureCode, "provider_execution_state_unknown");
  assert.equal(result.run.status, "running");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.doesNotMatch(JSON.stringify(result), /highly-secret-token/u);
});

test("Providerの自由文エラーコードを結果へ複製しない", async () => {
  const secret = "Bearer unsafe-error-token";
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "permanent_failure", errorCode: secret }],
        calls: [],
      }),
    }),
  );

  assert.equal(result.failureCode, "provider_permanent_failure");
  assert.doesNotMatch(JSON.stringify(result), /unsafe-error-token/u);
});

test("nullや未知shapeのProvider結果はfail-closedで再送しない", async () => {
  for (const invalidResult of [
    null,
    { kind: "repairable_failure", reason: "unknown-retry-secret" },
    { kind: "unexpected", output: "secret" },
  ]) {
    const fallbackCalls = [];
    const result = await ai.executeAiRun(
      executionInput({
        primary: fakeProvider({
          id: "primary",
          results: [invalidResult],
          calls: [],
        }),
        fallback: fakeProvider({
          id: "fallback",
          results: [{ kind: "succeeded", output: "bypass", delivery: "complete" }],
          calls: fallbackCalls,
        }),
      }),
    );

    assert.equal(result.failureCode, "provider_result_invalid");
    assert.equal(result.run.settlementStatus, "reconciliation_pending");
    assert.equal(fallbackCalls.length, 0);
    assert.doesNotMatch(JSON.stringify(result), /unknown-retry-secret/u);
  }
});

test("空出力は成功にせず、機械的失敗として最大1回だけ修復する", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "succeeded", output: "  ", delivery: "complete" }],
        calls: [],
      }),
      fallback: fakeProvider({
        id: "fallback",
        results: [{ kind: "succeeded", output: "valid", delivery: "complete" }],
        calls: [],
      }),
    }),
  );

  assert.deepEqual(
    result.attempts.map((attempt) => attempt.resultKind),
    ["repairable_failure", "succeeded"],
  );
  assert.equal(result.output, "valid");
  assert.deepEqual(result.run.outcome, { kind: "completed", code: null });
});

test("修復できない空出力は成功にせずemptyとして終端する", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      limits: { maxAttempts: 1, maxOutputTokens: 256 },
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "succeeded", output: "   ", delivery: "complete" }],
        calls: [],
      }),
    }),
  );

  assert.equal(result.run.status, "failed");
  assert.equal(result.output, null);
  assert.deepEqual(result.run.outcome, { kind: "empty", code: "empty_output" });
  assert.equal(result.events.at(-1).type, "failed");
  assert.equal(result.events.some((event) => event.type === "completed"), false);
  assert.equal(result.attempts.length, 1);
});

test("永続確定できない結果はcompletedにしない", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      commitResult: async () => ({ committed: false }),
    }),
  );

  assert.equal(result.run.status, "failed");
  assert.equal(result.run.settlementStatus, "settled");
  assert.equal(result.run.resultReference, null);
  assert.equal(result.output, null);
  assert.equal(result.events.some((event) => event.type === "completed"), false);
});

test("永続確定処理の例外内容を漏らさずcompletedにしない", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      commitResult: async () => {
        throw new Error("secret database detail");
      },
    }),
  );

  assert.equal(result.failureCode, "result_commit_state_unknown");
  assert.equal(result.run.status, "running");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.equal(result.events.some((event) => event.type === "completed"), false);
  assert.doesNotMatch(JSON.stringify(result), /secret database detail/u);
});

test("不正shapeやtruthy文字列の成果物確定は照合待ちにする", async () => {
  for (const commit of [
    null,
    { committed: "true", resultReference: "artifact-1" },
    { committed: true },
  ]) {
    const result = await ai.executeAiRun(
      executionInput({ commitResult: async () => commit }),
    );

    assert.equal(result.failureCode, "result_commit_state_unknown");
    assert.equal(result.run.status, "running");
    assert.equal(result.run.settlementStatus, "reconciliation_pending");
    assert.equal(result.events.some((event) => event.type === "completed"), false);
  }
});

test("成果物確定後の精算未確定でも結果とcompletedを返す", async () => {
  const result = await ai.executeAiRun(
    executionInput({ confirmSettlement: async () => false }),
  );

  assert.equal(result.failureCode, null);
  assert.equal(result.run.status, "succeeded");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.equal(result.run.resultReference, "artifact-1");
  assert.equal(result.output, "draft");
  assert.deepEqual(result.run.outcome, { kind: "completed", code: null });
  assert.equal(result.events.at(-1).type, "completed");
  assert.equal(result.events.at(-1).status, "succeeded");
});

test("精算未確定の成功Runは結果を持ったまま照合でsettledになる", async () => {
  const pending = await ai.executeAiRun(
    executionInput({ confirmSettlement: async () => false }),
  );
  assert.equal(pending.run.status, "succeeded");
  assert.equal(pending.output, "draft");
  const succeeded = ai.resolveRunReconciliation(pending.run, {
    status: "succeeded",
    resultReference: "artifact-1",
  });

  assert.equal(succeeded.status, "succeeded");
  assert.equal(succeeded.settlementStatus, "settled");
  assert.deepEqual(succeeded.outcome, { kind: "completed", code: null });
  assert.throws(
    () => ai.resolveRunReconciliation(succeeded, { status: "failed" }),
    /not pending reconciliation/u,
  );

  const refusedPending = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "refused", refusalCode: "unsafe_input" }],
        calls: [],
      }),
      confirmSettlement: async () => false,
    }),
  );
  assert.equal(refusedPending.run.status, "failed");
  assert.throws(
    () =>
      ai.resolveRunReconciliation(refusedPending.run, {
        status: "succeeded",
        resultReference: "artifact-2",
      }),
    /terminal run cannot be reconciled as succeeded/u,
  );
  const failedSettled = ai.resolveRunReconciliation(refusedPending.run, {
    status: "failed",
  });
  assert.equal(failedSettled.status, "failed");
  assert.equal(failedSettled.settlementStatus, "settled");
});

test("照合resolutionはallowlist・終端状態・成果物参照を破らない", async () => {
  const pending = await ai.executeAiRun(
    executionInput({ confirmSettlement: async () => false }),
  );

  assert.throws(
    () => ai.resolveRunReconciliation(pending.run, { status: "unknown" }),
    /invalid reconciliation resolution/u,
  );
  assert.throws(
    () => ai.resolveRunReconciliation(pending.run, null),
    /invalid reconciliation resolution/u,
  );
  assert.throws(
    () =>
      ai.resolveRunReconciliation(pending.run, {
        status: "succeeded",
        resultReference: "different-artifact",
      }),
    /does not match/u,
  );

  const unknown = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "acceptance_unknown", errorCode: "provider_timeout" }],
        calls: [],
      }),
    }),
  );
  assert.equal(unknown.run.status, "running");
  assert.equal(unknown.run.outcome, null);
  const cancelled = ai.cancelRun(unknown.run);
  assert.equal(cancelled.outcome.kind, "cancelled");
  assert.throws(
    () =>
      ai.resolveRunReconciliation(cancelled, {
        status: "succeeded",
        resultReference: "artifact-1",
      }),
    /terminal run cannot be reconciled as succeeded/u,
  );
  assert.throws(
    () => ai.resolveRunReconciliation(cancelled, { status: "failed" }),
    /completed run cannot be reconciled as failed/u,
  );
  const cancelledSettled = ai.resolveRunReconciliation(cancelled, {
    status: "cancelled",
  });
  assert.equal(cancelledSettled.status, "cancelled");
  assert.equal(cancelledSettled.settlementStatus, "settled");
});

test("文字列のtruthyな精算確定はsettledにしない", async () => {
  const result = await ai.executeAiRun(
    executionInput({ confirmSettlement: async () => "true" }),
  );

  assert.equal(result.failureCode, null);
  assert.equal(result.run.status, "succeeded");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.equal(result.output, "draft");
  assert.equal(result.events.at(-1).type, "completed");
});

test("精算確認例外は詳細を漏らさず要照合にする", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      confirmSettlement: async () => {
        throw new Error("secret settlement detail");
      },
    }),
  );

  assert.equal(result.failureCode, null);
  assert.equal(result.run.status, "succeeded");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
  assert.equal(result.output, "draft");
  assert.doesNotMatch(JSON.stringify(result), /secret settlement detail/u);
});

test("拒否時も精算証跡がなければ要照合のままにする", async () => {
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "primary",
        results: [{ kind: "refused", refusalCode: "unsafe_input" }],
        calls: [],
      }),
      confirmSettlement: async () => false,
    }),
  );

  assert.equal(result.failureCode, "refused:unsafe_input");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
});

test("不足CapabilityはProviderを呼ばず失敗する", async () => {
  const calls = [];
  let settlementChecks = 0;
  const result = await ai.executeAiRun(
    executionInput({
      primary: fakeProvider({
        id: "text-only",
        results: [{ kind: "succeeded", output: "draft", delivery: "complete" }],
        calls,
      }),
      requiredCapabilities: new Set(["text", "search"]),
      confirmSettlement: async () => {
        settlementChecks += 1;
        return false;
      },
    }),
  );

  assert.equal(result.failureCode, "unsupported_capability:search");
  assert.equal(result.attempts.length, 0);
  assert.equal(calls.length, 0);
  assert.equal(settlementChecks, 1);
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
});

test("ログ投影は入力本文・出力本文・Provider request ID・Tokenを含めない", async () => {
  const secretInput = "child-name and Bearer input-token";
  const secretOutput = "private generated draft";
  const primary = fakeProvider({
    id: "primary",
    results: [
      {
        kind: "succeeded",
        output: secretOutput,
        delivery: "complete",
        providerRequestId: "provider-request-secret",
      },
    ],
    calls: [],
  });
  const result = await ai.executeAiRun(
    executionInput({ primary, input: secretInput }),
  );
  const serialized = JSON.stringify(ai.createRunLogRecord(result));

  assert.doesNotMatch(serialized, /child-name|input-token|private generated|provider-request-secret/u);
  assert.match(serialized, /ai_run_finished/u);
});

test("観測cursorは対象Runの新しいイベントだけを順序どおり返す", () => {
  const run = ai.transitionRun(ai.createRun(baseRunInput), "running");
  const events = [
    { runId: run.id, sequence: 3, type: "status", status: "running" },
    { runId: "other", sequence: 4, type: "failed", status: "failed" },
    { runId: run.id, sequence: 2, type: "accepted", status: "queued" },
  ];
  const observation = ai.observeRunEvents(run, events, 1);

  assert.deepEqual(
    observation.events.map((event) => event.sequence),
    [2, 3],
  );
  assert.equal(observation.nextCursor, 3);
  assert.equal(observation.run, run);
  assert.throws(() => ai.observeRunEvents(run, events, -1), /non-negative/u);
});

test("前提・上限・成果物確定が配列なら、オブジェクトでない場合と同じく止める", async () => {
  await assert.rejects(
    ai.executeAiRun(executionInput({ preconditions: [] })),
    /preconditions are not confirmed/u,
  );
  await assert.rejects(
    ai.executeAiRun(executionInput({ limits: [] })),
    /AI run limits are invalid/u,
  );
  const result = await ai.executeAiRun(
    executionInput({ commitResult: async () => [] }),
  );
  assert.equal(result.failureCode, "result_commit_state_unknown");
  assert.equal(result.run.settlementStatus, "reconciliation_pending");
});
