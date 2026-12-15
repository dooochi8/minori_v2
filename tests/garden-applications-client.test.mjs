import assert from "node:assert/strict";
import test from "node:test";

import {
  isMyOrganizationApplications,
  isOpsOrganizationApplication,
  validateOrganizationApplicationInput,
  validateRejectionReason,
} from "../packages/contracts/dist/index.js";
import {
  decideApplication,
  fetchMyApplications,
  fetchOpsApplications,
  submitApplication,
} from "../apps/client/dist/types/app/garden-applications/model.js";

const PENDING = {
  id: "application-1",
  status: "pending",
  organization_name: "ひまわり保育園",
  prefecture: "東京都",
  applicant_role: "園長",
  contact_email: "contact@example.test",
  created_at: "2026-12-13T03:00:00.000Z",
  decided_at: null,
  organization_id: null,
  rejection_reason: null,
};
const REJECTED = { ...PENDING, id: "application-0", status: "rejected", decided_at: "2026-12-13T04:00:00.000Z", rejection_reason: "確認できませんでした。" };

function json(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function recorder(response) {
  const calls = [];
  return { calls, request: async (path, init) => { calls.push({ path, init }); return response(); } };
}

test("申請の入力は4項目だけを受け、空白・都道府県以外・不正なメールを拒否し、メールを小文字にする", () => {
  const valid = { organization_name: "ひまわり保育園", prefecture: "沖縄県", applicant_role: "主任", contact_email: "A@Example.Test" };
  assert.deepEqual(validateOrganizationApplicationInput(valid), { ok: true, value: { ...valid, contact_email: "a@example.test" } });
  assert.equal(validateOrganizationApplicationInput({ ...valid, prefecture: "大阪" }).reason, "invalid_prefecture");
  assert.equal(validateOrganizationApplicationInput({ ...valid, organization_name: "園\u0000" }).reason, "invalid_organization_name");
  assert.equal(validateOrganizationApplicationInput({ ...valid, applicant_role: "園長 " }).reason, "invalid_applicant_role");
  for (const contact_email of ["a@b", "a@example..com", "a@.example.com", "a@example.com.", ".a@example.com", "a..b@example.com"]) {
    assert.equal(validateOrganizationApplicationInput({ ...valid, contact_email }).reason, "invalid_contact_email", contact_email);
  }
  assert.equal(validateOrganizationApplicationInput({ ...valid, contact_email: "first.last+tag@mail.example.co.jp" }).ok, true);
  assert.equal(validateOrganizationApplicationInput({ ...valid, phone: "0000" }).reason, "invalid_shape");
  assert.equal(validateRejectionReason({ reason: "1行目\n2行目" }).ok, true);
  assert.equal(validateRejectionReason({ reason: "\u0007" }).ok, false);
});

test("本人の申請一覧と運営の一覧は決まった形だけを受け取る", async () => {
  assert.equal(isMyOrganizationApplications({ accepting: true, applications: [PENDING, REJECTED] }), true);
  assert.equal(isMyOrganizationApplications({ accepting: true, applications: [{ ...PENDING, rejection_reason: "x" }] }), false);
  assert.equal(isMyOrganizationApplications({ accepting: true, applications: [{ ...PENDING, applicant_user_id: "user-1" }] }), false);
  assert.equal(isOpsOrganizationApplication({ ...REJECTED, applicant_user_id: "user-1" }), true);
  assert.equal(isOpsOrganizationApplication({ ...REJECTED, status: "approved", applicant_user_id: "user-1" }), false);

  const ready = recorder(() => json(200, { accepting: false, applications: [PENDING] }));
  assert.deepEqual(await fetchMyApplications(new AbortController().signal, ready.request), { kind: "ready", value: { accepting: false, applications: [PENDING] } });
  assert.equal(ready.calls[0].path, "/api/v1/organization-applications");
  assert.equal((await fetchMyApplications(new AbortController().signal, recorder(() => json(401, { code: "VERIFIED_SESSION_REQUIRED", message: "x" })).request)).kind, "unauthorized");
  assert.equal((await fetchMyApplications(new AbortController().signal, recorder(() => json(200, { accepting: true })).request)).kind, "unavailable");
  assert.equal((await fetchOpsApplications(new AbortController().signal, recorder(() => json(404, { code: "NOT_FOUND", message: "x" })).request)).kind, "not_found");
});

test("申請と決定は Idempotency-Key と理由を送り、サーバーの案内をそのまま出す", async () => {
  const created = recorder(() => json(201, PENDING));
  const input = { organization_name: PENDING.organization_name, prefecture: PENDING.prefecture, applicant_role: PENDING.applicant_role, contact_email: PENDING.contact_email };
  assert.deepEqual(await submitApplication(input, "org-application-key-0001", created.request), { kind: "submitted", application: PENDING });
  assert.equal(created.calls[0].init.headers["idempotency-key"], "org-application-key-0001");
  assert.deepEqual(JSON.parse(created.calls[0].init.body), input);

  const pending = recorder(() => json(409, { code: "ORGANIZATION_APPLICATION_PENDING", message: "審査中の申請があります。" }));
  assert.deepEqual(await submitApplication(input, "org-application-key-0002", pending.request), { kind: "refused", code: "ORGANIZATION_APPLICATION_PENDING", message: "審査中の申請があります。" });
  const unknown = recorder(() => json(409, { code: "SOMETHING_ELSE", message: "内部の文言" }));
  assert.deepEqual(await submitApplication(input, "org-application-key-0003", unknown.request), { kind: "unavailable" });

  const rejected = recorder(() => json(200, { ...REJECTED, id: "application-1", applicant_user_id: "user-1" }));
  const result = await decideApplication("application-1", { action: "reject", reason: "確認できませんでした。" }, rejected.request);
  assert.equal(result.kind, "decided");
  assert.equal(rejected.calls[0].path, "/api/v1/ops/organization-applications/application-1/reject");
  assert.deepEqual(JSON.parse(rejected.calls[0].init.body), { reason: "確認できませんでした。" });
  const other = recorder(() => json(200, { ...REJECTED, applicant_user_id: "user-1" }));
  assert.equal((await decideApplication("application-1", { action: "approve" }, other.request)).kind, "unavailable");
  const decided = recorder(() => json(409, { code: "ORGANIZATION_APPLICATION_DECIDED", message: "この申請はすでに承認または却下されています。" }));
  assert.deepEqual(await decideApplication("application-1", { action: "approve" }, decided.request), { kind: "refused", code: "ORGANIZATION_APPLICATION_DECIDED", message: "この申請はすでに承認または却下されています。" });
});
