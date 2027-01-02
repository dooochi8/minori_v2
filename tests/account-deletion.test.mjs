import assert from "node:assert/strict";
import test from "node:test";

import {
  ACCOUNT_DELETION_PENDING_CODE,
  decodeDeletionJob,
  decodeDeletionRequestList,
  validateDeletionInput,
} from "../packages/contracts/dist/index.js";
import { restoreSession } from "../apps/client/dist/types/app/app-shell-model.js";
import {
  cancelAccountDeletion,
  deletionAcceptedMessage,
  fetchPendingDeletion,
  requestAccountDeletion,
} from "../apps/client/dist/types/app/account-deletion/model.js";

const PENDING_JOB = { id: "job-1", status: "pending", expires_at: "2027-01-15T00:00:00.000Z" };
const PENDING_REQUEST = {
  id: "job-1",
  scope: "account",
  status: "pending",
  requested_at: "2026-12-16T00:00:00.000Z",
  cancel_deadline: "2027-01-15T00:00:00.000Z",
};

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function recorder(response) {
  const calls = [];
  return {
    calls,
    request: async (input, init) => {
      calls.push({ url: String(input), init });
      return response();
    },
  };
}

test("削除の入力は本人の account だけを通し、ほかの scope は未対応として分ける", () => {
  assert.deepEqual(validateDeletionInput({ scope: "account", resource_id: "user-1" }), { ok: true, value: { scope: "account", resource_id: "user-1" } });
  assert.deepEqual(validateDeletionInput({ scope: "organization", resource_id: "garden-1" }), { ok: false, reason: "unsupported_scope" });
  assert.deepEqual(validateDeletionInput({ scope: "conversation", resource_id: "c-1" }), { ok: false, reason: "unsupported_scope" });
  for (const input of [null, {}, { scope: "account" }, { scope: "account", resource_id: "" }, { scope: "account", resource_id: "u", extra: 1 }, { scope: "everything", resource_id: "u" }]) {
    assert.deepEqual(validateDeletionInput(input), { ok: false, reason: "invalid" }, JSON.stringify(input));
  }
});

test("Job と依頼一覧の応答は形が違えば読まない", () => {
  assert.deepEqual(decodeDeletionJob(PENDING_JOB), PENDING_JOB);
  assert.deepEqual(decodeDeletionJob({ id: "job-1", status: "cancelled", expires_at: null }), { id: "job-1", status: "cancelled", expires_at: null });
  assert.equal(decodeDeletionJob({ id: "job-1", status: "pending", expires_at: null }), null);
  assert.equal(decodeDeletionJob({ ...PENDING_JOB, status: "completed" }), null);
  assert.deepEqual(decodeDeletionRequestList({ items: [PENDING_REQUEST] }), { items: [PENDING_REQUEST] });
  assert.equal(decodeDeletionRequestList({ items: [{ ...PENDING_REQUEST, cancel_deadline: PENDING_REQUEST.requested_at }] }), null);
  assert.deepEqual(decodeDeletionRequestList({ items: [{ ...PENDING_REQUEST, id: "request-2", scope: "organization" }, PENDING_REQUEST] }), { items: [PENDING_REQUEST] }, "園の削除は別の依頼なので、アカウントの削除の一覧に入れない");
  assert.equal(decodeDeletionRequestList({ items: [{ ...PENDING_REQUEST, scope: "園" }] }), null);
});

test("ログイン状態の確認が削除依頼中を返したら、取消の画面へ分ける", async () => {
  assert.deepEqual(
    await restoreSession(async () => json({ code: ACCOUNT_DELETION_PENDING_CODE, message: "削除の手続き中" }, 403)),
    { kind: "deletion_pending" },
  );
});

test("削除の依頼は Idempotency-Key を付けて送り、結果ごとに画面の分岐を返す", async () => {
  const accepted = recorder(() => json(PENDING_JOB, 202));
  assert.deepEqual(await requestAccountDeletion("user-1", accepted.request), { kind: "accepted", cancelDeadline: PENDING_JOB.expires_at });
  assert.equal(accepted.calls[0].url, "/api/v1/deletion-requests");
  assert.equal(accepted.calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(accepted.calls[0].init.body), { scope: "account", resource_id: "user-1" });
  assert.match(accepted.calls[0].init.headers["idempotency-key"], /^[0-9a-f-]{36}$/u);

  const cases = [
    [() => json({ code: "REAUTHENTICATION_REQUIRED", message: "x" }, 403), "reauthentication_required"],
    [() => json({ code: "LAST_OWNER_DELETION_FORBIDDEN", message: "x" }, 403), "last_owner"],
    [() => json({ code: "UNTRUSTED_ORIGIN", message: "x" }, 403), "failed"],
    [() => new Response(null, { status: 401 }), "signed_out"],
    [() => json({ code: "DELETION_UNAVAILABLE", message: "x" }, 503), "failed"],
    [() => json({ id: "job-1", status: "cancelled", expires_at: null }, 202), "failed"],
  ];
  for (const [response, kind] of cases) {
    assert.equal((await requestAccountDeletion("user-1", recorder(response).request)).kind, kind);
  }
});

test("取消できる依頼を読み、取消の結果を分ける", async () => {
  const signal = new AbortController().signal;
  assert.deepEqual(await fetchPendingDeletion(signal, recorder(() => json({ items: [PENDING_REQUEST] }, 200)).request), { kind: "ready", request: PENDING_REQUEST });
  assert.deepEqual(await fetchPendingDeletion(signal, recorder(() => json({ items: [] }, 200)).request), { kind: "ready", request: null });
  assert.deepEqual(await fetchPendingDeletion(signal, recorder(() => new Response(null, { status: 401 })).request), { kind: "signed_out" });
  assert.deepEqual(await fetchPendingDeletion(signal, recorder(() => json({ items: "x" }, 200)).request), { kind: "unavailable" });

  const cancelled = recorder(() => json({ id: "job/1", status: "cancelled", expires_at: null }, 200));
  assert.equal(await cancelAccountDeletion("job/1", cancelled.request), "failed", "id が API 識別子の形でなければ読まない");
  assert.equal(cancelled.calls[0].url, "/api/v1/deletion-requests/job%2F1/cancel");
  assert.equal(await cancelAccountDeletion("job-1", recorder(() => json({ id: "job-1", status: "cancelled", expires_at: null }, 200)).request), "cancelled");
  assert.equal(await cancelAccountDeletion("job-1", recorder(() => json({ code: "DELETION_CANCEL_EXPIRED", message: "x" }, 409)).request), "expired");
  assert.equal(await cancelAccountDeletion("job-1", recorder(() => new Response(null, { status: 401 })).request), "signed_out");
  assert.equal(await cancelAccountDeletion("job-1", recorder(() => json({ code: "DELETION_NOT_FOUND", message: "x" }, 404)).request), "failed");
});

test("受付の案内は取消期限を日本時間で示す", () => {
  assert.equal(
    deletionAcceptedMessage("2027-01-14T15:30:00.000Z"),
    "アカウントの削除を受け付け、ログアウトしました。2027年1月15日 00:30までは、ログインし直すと取り消せます。",
  );
});
