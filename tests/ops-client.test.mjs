import assert from "node:assert/strict";
import test from "node:test";

import { isOpsOverview, OPS_RESPONSE_MAX_BYTES } from "../packages/contracts/dist/index.js";
import { fetchOpsOverview } from "../apps/client/dist/types/app/ops/model.js";

const OVERVIEW = {
  operator_user_id: "operator-a",
  as_of: "2026-12-15T03:00:00.000Z",
  period: "2026-12",
  organizations: [{ id: "garden-a", name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: 120000, unsettled_reservation_jpy_micros: null }],
  organizations_truncated: false,
  users: [{ id: "owner-a", email: "owner@example.test", email_verified: true, account_status: "active", memberships: [{ organization_id: "garden-a", role: "owner", status: "active" }] }],
  users_truncated: false,
  errors: [{ feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 }],
  errors_truncated: false,
  skipped_rows: 0,
  audit_logs: [
    { id: "audit-1", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.overview.view", target_type: null, target_id: null, result: null, created_at: "2026-12-15T03:00:00.000Z" },
    { id: "audit-2", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "membership.role_changed", target_type: "membership", target_id: "membership-1", result: "success", created_at: "2026-12-15T02:00:00.000Z" },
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
