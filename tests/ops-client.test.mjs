import assert from "node:assert/strict";
import test from "node:test";

import { isOpsOverview, OPS_RESPONSE_MAX_BYTES } from "../packages/contracts/dist/index.js";
import { changeFeatureSuspension, fetchOpsOverview } from "../apps/client/dist/types/app/ops/model.js";

const OVERVIEW = {
  operator_user_id: "operator-a",
  as_of: "2026-12-15T03:00:00.000Z",
  period: "2026-12",
  organizations: [{ id: "garden-a", name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: 120000, unsettled_reservation_jpy_micros: null, feature_suspensions: [{ feature_id: "mail", reason: "障害のため停止", suspended_at: "2026-12-15T02:30:00.000Z" }] }],
  organizations_truncated: false,
  users: [{ id: "owner-a", email: "owner@example.test", email_verified: true, account_status: "active", memberships: [{ organization_id: "garden-a", role: "owner", status: "active" }] }],
  users_truncated: false,
  errors: [{ feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 }],
  errors_truncated: false,
  skipped_rows: 0,
  audit_logs: [
    { id: "audit-1", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.overview.view", target_type: null, target_id: null, feature_id: null, result: null, created_at: "2026-12-15T03:00:00.000Z" },
    { id: "audit-2", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "membership.role_changed", target_type: "membership", target_id: "membership-1", feature_id: null, result: "success", created_at: "2026-12-15T02:00:00.000Z" },
  ],
};

function respond(response) {
  const calls = [];
  const request = async (path, init) => {
    calls.push({ path, init });
    return response();
  };
  return { request, calls };
}

test("運営画面の応答は決まった形だけ受け取り、本文やほかの欄が混ざれば拒否する", () => {
  assert.equal(isOpsOverview(OVERVIEW), true);
  assert.equal(isOpsOverview({ ...OVERVIEW, body: "本文" }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, users: [{ ...OVERVIEW.users[0], name: "名前" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, errors: [{ ...OVERVIEW.errors[0], message: "入力本文" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, errors: [{ ...OVERVIEW.errors[0], count: 0 }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [{ ...OVERVIEW.audit_logs[0], target_id: "x" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [{ ...OVERVIEW.audit_logs[1], organization_id: null }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [{ ...OVERVIEW.audit_logs[1], target_id: "メモ 本文" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, organizations: [{ ...OVERVIEW.organizations[0], status: "paused" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, period: "2026-13" }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, skipped_rows: -1 }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [{ ...OVERVIEW.audit_logs[1], result: JSON.stringify({ status: "success", reason: "理由" }) }] }), false);
  const organization = OVERVIEW.organizations[0];
  const suspension = organization.feature_suspensions[0];
  for (const feature_suspensions of [
    undefined,
    [{ ...suspension, feature_id: "chat" }],
    [{ ...suspension, reason: "" }],
    [{ ...suspension, reason: " 前後に空白 " }],
    [{ ...suspension, suspended_at: "2026-12-15" }],
    [{ ...suspension, suspended_by: "operator-a" }],
    [suspension, suspension],
  ]) {
    assert.equal(isOpsOverview({ ...OVERVIEW, organizations: [{ ...organization, feature_suspensions }] }), false, JSON.stringify(feature_suspensions));
  }
  const featureAudit = { ...OVERVIEW.audit_logs[0], action: "ops.organization_feature.suspend", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail" };
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [featureAudit] }), true);
  for (const audit of [
    { ...featureAudit, feature_id: null },
    { ...featureAudit, feature_id: "chat" },
    { ...featureAudit, target_type: "organization" },
    { ...OVERVIEW.audit_logs[0], feature_id: "mail" },
    { ...OVERVIEW.audit_logs[1], feature_id: "mail" },
  ]) assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [audit] }), false, JSON.stringify(audit));
});

test("AI App の停止・再開は理由を本文で送り、決まった形の応答だけを受け取る", async () => {
  const changed = { organization_id: "garden-a", feature_suspensions: [] };
  const ok = respond(() => Response.json(changed));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "resume", "復旧した", ok.request), { kind: "changed", organization: changed });
  assert.equal(ok.calls[0].path, "/api/v1/ops/organizations/garden-a/features/mail/resume");
  assert.equal(ok.calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { reason: "復旧した" });

  const otherGarden = respond(() => Response.json({ ...changed, organization_id: "garden-b" }));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "resume", "復旧した", otherGarden.request), { kind: "unavailable" });

  const unchanged = respond(() => Response.json({ code: "FEATURE_SUSPENSION_UNCHANGED", message: "この AI App はすでに止まっています。" }, { status: 409 }));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "suspend", "障害", unchanged.request), { kind: "refused", message: "この AI App はすでに止まっています。" });

  const unknownCode = respond(() => Response.json({ code: "SOMETHING_ELSE", message: "内部の説明" }, { status: 409 }));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "suspend", "障害", unknownCode.request), { kind: "unavailable" });
  const hidden = respond(() => Response.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, { status: 404 }));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "suspend", "障害", hidden.request), { kind: "unavailable" });
});

test("運営画面は 404 を画面の 404 にし、ほかの失敗・別人の応答・大きすぎる応答は取得できない扱いにする", async () => {
  const ready = respond(() => Response.json(OVERVIEW));
  assert.deepEqual(await fetchOpsOverview("operator-a", new AbortController().signal, ready.request), { kind: "ready", overview: OVERVIEW });
  assert.equal(ready.calls[0].path, "/api/v1/ops/overview");
  assert.equal(ready.calls[0].init.cache, "no-store");
  assert.equal(ready.calls[0].init.credentials, "same-origin");

  const notFoundResponse = Response.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, { status: 404 });
  const notFound = respond(() => notFoundResponse);
  assert.deepEqual(await fetchOpsOverview("operator-a", new AbortController().signal, notFound.request), { kind: "not_found" });
  assert.equal(notFoundResponse.bodyUsed, true);

  const unavailableResponse = Response.json({ code: "OPS_UNAVAILABLE" }, { status: 503 });
  const unavailable = respond(() => unavailableResponse);
  assert.deepEqual(await fetchOpsOverview("operator-a", new AbortController().signal, unavailable.request), { kind: "unavailable" });
  assert.equal(unavailableResponse.bodyUsed, true);

  const otherOperator = respond(() => Response.json(OVERVIEW));
  assert.deepEqual(await fetchOpsOverview("operator-b", new AbortController().signal, otherOperator.request), { kind: "unavailable" });

  const tooLarge = respond(() => new Response(" ".repeat(OPS_RESPONSE_MAX_BYTES + 1)));
  assert.deepEqual(await fetchOpsOverview("operator-a", new AbortController().signal, tooLarge.request), { kind: "unavailable" });
});
