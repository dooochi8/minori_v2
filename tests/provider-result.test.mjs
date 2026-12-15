import assert from "node:assert/strict";
import test from "node:test";

const { normalizeProviderResult } = await import("../apps/api/dist/domain/ai/provider.js");

const invalid = {
  kind: "acceptance_unknown",
  errorCode: "provider_result_invalid",
};

const repairableReasons = [
  "schema_invalid",
  "required_field_missing",
  "constraint_violation",
  "missing_citation",
  "empty_output",
  "temporary_failure",
];

const refusalCodes = ["unsafe_input", "policy_refusal", "provider_refusal"];

const permanentCodes = [
  "forbidden",
  "invalid_request",
  "unsupported_model",
  "quota_exhausted",
  "provider_permanent_failure",
];

const acceptanceCodes = [
  "provider_timeout",
  "provider_execution_state_unknown",
  "provider_result_invalid",
];

const maxRequestId = `a${"b".repeat(127)}`;

test("不正なProvider結果は固定の受付不明へ閉じ、自由文を残さない", () => {
  const secret = "Bearer secret-token";
  for (const value of [null, undefined, secret, 1, [], { kind: 1 }, { output: "secret" }]) {
    const result = normalizeProviderResult(value);
    assert.deepEqual(result, invalid);
    assert.equal(JSON.stringify(result).includes(secret), false);
  }

  assert.deepEqual(
    normalizeProviderResult({
      kind: "unexpected",
      output: secret,
      providerRequestId: "req-1",
    }),
    invalid,
  );
  assert.deepEqual(
    normalizeProviderResult({
      kind: "repairable_failure",
      reason: secret,
      providerRequestId: "req-1",
    }),
    invalid,
  );
  assert.deepEqual(
    normalizeProviderResult({
      kind: "acceptance_unknown",
      errorCode: secret,
      providerRequestId: "req-1",
    }),
    invalid,
  );
});

test("成功と修復可能失敗は承認済みの値だけを残す", () => {
  for (const delivery of ["complete", "streamed"]) {
    assert.deepEqual(
      normalizeProviderResult({
        kind: "succeeded",
        output: "ok",
        delivery,
        providerRequestId: "req-1",
      }),
      {
        kind: "succeeded",
        output: "ok",
        delivery,
        providerRequestId: "req-1",
      },
    );
  }

  assert.deepEqual(
    normalizeProviderResult({
      kind: "succeeded",
      output: "ok",
      delivery: "partial",
      providerRequestId: "req-1",
    }),
    invalid,
  );
  assert.deepEqual(
    normalizeProviderResult({ kind: "succeeded", output: 1, delivery: "complete" }),
    invalid,
  );
  assert.deepEqual(
    normalizeProviderResult({
      kind: "succeeded",
      output: "ok",
      delivery: "complete",
      providerRequestId: "bad id",
      extra: "drop-me",
    }),
    { kind: "succeeded", output: "ok", delivery: "complete" },
  );

  for (const reason of repairableReasons) {
    assert.deepEqual(
      normalizeProviderResult({
        kind: "repairable_failure",
        reason,
        providerRequestId: maxRequestId,
      }),
      { kind: "repairable_failure", reason, providerRequestId: maxRequestId },
    );
  }
});

test("拒否と恒久失敗は未知コードを固定コードへ置換し、要求IDは残す", () => {
  for (const refusalCode of refusalCodes) {
    assert.deepEqual(normalizeProviderResult({ kind: "refused", refusalCode }), {
      kind: "refused",
      refusalCode,
    });
  }
  assert.deepEqual(
    normalizeProviderResult({
      kind: "refused",
      refusalCode: "Bearer secret-token",
      providerRequestId: "req-1",
    }),
    { kind: "refused", refusalCode: "provider_refusal", providerRequestId: "req-1" },
  );
  assert.deepEqual(normalizeProviderResult({ kind: "refused" }), {
    kind: "refused",
    refusalCode: "provider_refusal",
  });

  for (const errorCode of permanentCodes) {
    assert.deepEqual(normalizeProviderResult({ kind: "permanent_failure", errorCode }), {
      kind: "permanent_failure",
      errorCode,
    });
  }
  assert.deepEqual(
    normalizeProviderResult({
      kind: "permanent_failure",
      errorCode: "Bearer secret-token",
      providerRequestId: "req-1",
    }),
    {
      kind: "permanent_failure",
      errorCode: "provider_permanent_failure",
      providerRequestId: "req-1",
    },
  );
  assert.deepEqual(normalizeProviderResult({ kind: "permanent_failure" }), {
    kind: "permanent_failure",
    errorCode: "provider_permanent_failure",
  });
});

test("受付不明は承認済みコードだけを受け、要求IDの形が違うと落とす", () => {
  for (const errorCode of acceptanceCodes) {
    assert.deepEqual(
      normalizeProviderResult({
        kind: "acceptance_unknown",
        errorCode,
        providerRequestId: "A1._:-",
      }),
      { kind: "acceptance_unknown", errorCode, providerRequestId: "A1._:-" },
    );
  }

  const tooLong = `a${"b".repeat(128)}`;
  assert.equal(maxRequestId.length, 128);
  assert.equal(tooLong.length, 129);
  assert.deepEqual(
    normalizeProviderResult({
      kind: "acceptance_unknown",
      errorCode: "provider_timeout",
      providerRequestId: tooLong,
    }),
    { kind: "acceptance_unknown", errorCode: "provider_timeout" },
  );
  assert.deepEqual(
    normalizeProviderResult({
      kind: "succeeded",
      output: "ok",
      delivery: "complete",
      providerRequestId: "",
    }),
    { kind: "succeeded", output: "ok", delivery: "complete" },
  );
});

test("配列は Provider の結果として扱わない", () => {
  assert.deepEqual(normalizeProviderResult([]), invalid);
  assert.deepEqual(
    normalizeProviderResult([{ kind: "succeeded", output: "ok", delivery: "complete" }]),
    invalid,
  );
});
