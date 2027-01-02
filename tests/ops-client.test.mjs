import assert from "node:assert/strict";
import test from "node:test";

import { isOpsOverview, jstDateAfterDays, OPS_RESPONSE_MAX_BYTES, validateOpsQuotaGrantInput } from "../packages/contracts/dist/index.js";
import {
  changeFeatureSuspension,
  createQuotaGrant,
  fetchOpsOverview,
  formatQuotaGrantLastDay,
  revokeQuotaGrant,
} from "../apps/client/dist/types/app/ops/model.js";

const OVERVIEW = {
  operator_user_id: "operator-a",
  as_of: "2026-12-15T03:00:00.000Z",
  period: "2026-12",
  organizations: [{ id: "garden-a", name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: 120000, unsettled_reservation_jpy_micros: null, feature_suspensions: [{ feature_id: "mail", reason: "障害のため停止", suspended_at: "2026-12-15T02:30:00.000Z" }], quota_grants: [], ai_keys: { anthropic: "usable", google: "unregistered" } }],
  organizations_truncated: false,
  users: [{ id: "owner-a", email: "owner@example.test", email_verified: true, account_status: "active", memberships: [{ organization_id: "garden-a", role: "owner", status: "active" }] }],
  users_truncated: false,
  errors: [{ feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 }],
  errors_truncated: false,
  client_errors: [{ source: "render", kind: "TypeError", screen: "mail", count: 3 }],
  client_errors_truncated: false,
  skipped_rows: 0,
  audit_logs: [
    { id: "audit-1", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.overview.view", target_type: null, target_id: null, feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: null, created_at: "2026-12-15T03:00:00.000Z" },
    { id: "audit-2", scope: "organization", organization_id: "garden-a", actor_user_id: "owner-a", action: "membership.role_changed", target_type: "membership", target_id: "membership-1", feature_id: null, reason: null, quota_grant: null, support_grant_id: null, result: "success", created_at: "2026-12-15T02:00:00.000Z" },
  ],
};

const SHOWN_OVERVIEW = {
  ...OVERVIEW,
  organizations: OVERVIEW.organizations.map((organization) => ({ ...organization, skipped_feature_suspensions: 0, skipped_quota_grants: 0 })),
  skipped_organizations: 0, skipped_users: 0, skipped_errors: 0, skipped_client_errors: 0, skipped_audit_logs: 0,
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
  assert.equal(isOpsOverview({ ...OVERVIEW, client_errors: [{ ...OVERVIEW.client_errors[0], message: "入力本文" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, client_errors: [{ ...OVERVIEW.client_errors[0], screen: "/runs/run-1" }] }), false);
  assert.equal(isOpsOverview({ ...OVERVIEW, client_errors_truncated: undefined }), false);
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
  const featureAudit = { ...OVERVIEW.audit_logs[0], action: "ops.organization_feature.suspend", target_type: "organization_feature", target_id: "garden-a", feature_id: "mail", reason: "障害のため停止" };
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [featureAudit] }), true);
  const quotaGrant = { id: "grant-1", user_credits: 20, expires_at: "2026-12-24T15:00:00.000Z" };
  const grantAudit = { ...featureAudit, action: "ops.organization_quota_grant.create", quota_grant: quotaGrant };
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [grantAudit] }), true);
  const supportView = {
    ...OVERVIEW.audit_logs[0], action: "ops.support_access_grant.view", target_type: "ai_run", target_id: "run-1", support_grant_id: "support-1",
  };
  assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [supportView] }), true);
  for (const audit of [
    { ...supportView, support_grant_id: null },
    { ...supportView, target_type: "organization_application" },
    { ...supportView, target_type: null, target_id: null },
    { ...supportView, reason: "閲覧" },
    { ...OVERVIEW.audit_logs[0], support_grant_id: "support-1" },
    { ...OVERVIEW.audit_logs[1], support_grant_id: "support-1" },
    { ...featureAudit, support_grant_id: "support-1" },
    { ...featureAudit, feature_id: null },
    { ...featureAudit, reason: null },
    { ...featureAudit, reason: " 障害" },
    { ...OVERVIEW.audit_logs[0], reason: "閲覧" },
    { ...OVERVIEW.audit_logs[1], reason: "変更" },
    { ...featureAudit, feature_id: "chat" },
    { ...featureAudit, target_type: "organization" },
    { ...OVERVIEW.audit_logs[0], feature_id: "mail" },
    { ...OVERVIEW.audit_logs[1], feature_id: "mail" },
    { ...grantAudit, quota_grant: null },
    { ...grantAudit, quota_grant: { ...quotaGrant, user_credits: 0 } },
    { ...grantAudit, quota_grant: { ...quotaGrant, expires_at: "2026-12-24" } },
    { ...grantAudit, quota_grant: { ...quotaGrant, extra: true } },
    { ...featureAudit, quota_grant: quotaGrant },
    { ...OVERVIEW.audit_logs[1], quota_grant: quotaGrant },
  ]) assert.equal(isOpsOverview({ ...OVERVIEW, audit_logs: [audit] }), false, JSON.stringify(audit));
});

test("AI App の停止・再開は理由を本文で送り、決まった形の応答だけを受け取る", async () => {
  const changed = { organization_id: "garden-a", feature_suspensions: [] };
  const ok = respond(() => Response.json(changed));
  assert.deepEqual(await changeFeatureSuspension("garden-a", "mail", "resume", "復旧した", ok.request), { kind: "changed", organization: { ...changed, skipped_feature_suspensions: 0 } });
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
  assert.deepEqual(await fetchOpsOverview("operator-a", new AbortController().signal, ready.request), { kind: "ready", overview: SHOWN_OVERVIEW });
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

const GRANT = {
  id: "grant-1", feature_id: "mail", user_credits: 20, reason: "行事の準備",
  granted_at: "2026-12-15T03:00:00.000Z", expires_at: "2026-12-20T15:00:00.000Z",
};

test("運営画面の園は有効な一時追加枠を決まった形で持ち、形の違う枠は受け取らない", () => {
  const [organization] = OVERVIEW.organizations;
  assert.equal(isOpsOverview({ ...OVERVIEW, organizations: [{ ...organization, quota_grants: [GRANT] }] }), true);
  for (const quota_grants of [
    [{ ...GRANT, user_credits: 0 }],
    [{ ...GRANT, user_credits: 1001 }],
    [{ ...GRANT, feature_id: "chat" }],
    [{ ...GRANT, reason: "" }],
    [{ ...GRANT, expires_at: GRANT.granted_at }],
    [GRANT, GRANT],
    Array.from({ length: 21 }, (_, index) => ({ ...GRANT, id: `grant-${index}` })),
  ]) {
    assert.equal(isOpsOverview({ ...OVERVIEW, organizations: [{ ...organization, quota_grants }] }), false, JSON.stringify(quota_grants).slice(0, 80));
  }
  const { quota_grants: _omitted, ...withoutGrants } = organization;
  assert.equal(isOpsOverview({ ...OVERVIEW, organizations: [withoutGrants] }), false);
});

test("運営画面の園は API キーの状態を事業者ごとに1つ持ち、知らない状態や、状態のほかの値が混ざれば受け取らない", () => {
  const [organization] = OVERVIEW.organizations;
  const accepts = (ai_keys) => isOpsOverview({ ...OVERVIEW, organizations: [{ ...organization, ai_keys }] });
  for (const anthropic of ["unregistered", "usable", "needs_check"]) {
    for (const google of ["unregistered", "usable", "needs_check"]) assert.equal(accepts({ anthropic, google }), true, `${anthropic}・${google}`);
  }
  for (const ai_keys of [
    undefined,
    null,
    [],
    { anthropic: "usable" },
    { anthropic: "usable", google: "expired" },
    { anthropic: "usable", google: null },
    { anthropic: "usable", google: "usable", openai: "usable" },
    { anthropic: "usable", google: "usable", registered_by_name: "園長" },
    { anthropic: { status: "usable", credential_id: "credential-1" }, google: "usable" },
  ]) assert.equal(accepts(ai_keys), false, JSON.stringify(ai_keys));
});

test("一時追加枠の入力は回数・期限の日・理由を確かめ、期限は日本時間のその日の終わりにする", () => {
  const now = Date.parse("2026-12-15T03:00:00.000Z");
  assert.deepEqual(validateOpsQuotaGrantInput({ user_credits: 5, expires_on: "2026-12-20", reason: " 行事 " }, now), {
    ok: true, value: { userCredits: 5, expiresAtMs: Date.parse("2026-12-20T15:00:00.000Z"), reason: "行事" },
  });
  assert.equal(validateOpsQuotaGrantInput({ user_credits: 5, expires_on: "2026-12-16", reason: "行事" }, now).ok, true, "明日は付けられる");
  assert.equal(validateOpsQuotaGrantInput({ user_credits: 5, expires_on: "2026-12-15", reason: "行事" }, now).ok, false, "今日は付けられない");
  assert.equal(validateOpsQuotaGrantInput({ user_credits: 5, expires_on: "2027-03-17", reason: "行事" }, now).ok, true, "92日後まで");
  assert.equal(validateOpsQuotaGrantInput({ user_credits: 5, expires_on: "2027-03-18", reason: "行事" }, now).ok, false);
  assert.equal(validateOpsQuotaGrantInput({ user_credits: "5", expires_on: "2026-12-20", reason: "行事" }, now).ok, false);
  assert.equal(jstDateAfterDays(Date.parse("2026-12-15T15:00:00.000Z"), 0), "2026-12-16", "日本時間の日付で数える");
  assert.equal(jstDateAfterDays(Date.parse("2026-12-15T14:59:59.999Z"), 1), "2026-12-16");
  assert.equal(formatQuotaGrantLastDay("2026-12-20T15:00:00.000Z"), "12月20日まで", "期限は最後の日の翌日0時なので、その前の日を出す");
});

test("一時追加枠の付与と取消は本文で送り、決まった形の応答と既知の拒否だけを受け取る", async () => {
  const changed = { organization_id: "garden-a", quota_grants: [GRANT] };
  const ok = respond(() => Response.json(changed, { status: 201 }));
  assert.deepEqual(await createQuotaGrant("garden-a", "mail", { userCredits: 20, expiresOn: "2026-12-20", reason: "行事の準備" }, ok.request), { kind: "changed", organization: { ...changed, skipped_quota_grants: 0 } });
  assert.equal(ok.calls[0].path, "/api/v1/ops/organizations/garden-a/features/mail/quota-grants");
  assert.equal(ok.calls[0].init.method, "POST");
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { user_credits: 20, expires_on: "2026-12-20", reason: "行事の準備" });

  const revoked = respond(() => Response.json({ organization_id: "garden-a", quota_grants: [] }));
  assert.deepEqual(await revokeQuotaGrant("garden-a", "grant/1", "取りやめ", revoked.request), { kind: "changed", organization: { organization_id: "garden-a", quota_grants: [], skipped_quota_grants: 0 } });
  assert.equal(revoked.calls[0].path, "/api/v1/ops/organizations/garden-a/quota-grants/grant%2F1/revoke");
  assert.deepEqual(JSON.parse(revoked.calls[0].init.body), { reason: "取りやめ" });

  const otherGarden = respond(() => Response.json({ ...changed, organization_id: "garden-b" }, { status: 201 }));
  assert.deepEqual(await createQuotaGrant("garden-a", "mail", { userCredits: 20, expiresOn: "2026-12-20", reason: "行事" }, otherGarden.request), { kind: "unavailable" });
  for (const [code, status] of [["INVALID_QUOTA_GRANT", 400], ["QUOTA_GRANT_LIMIT_REACHED", 409], ["QUOTA_GRANT_NOT_FOUND", 404], ["QUOTA_GRANT_INACTIVE", 409]]) {
    const refused = respond(() => Response.json({ code, message: "説明" }, { status }));
    assert.deepEqual(await revokeQuotaGrant("garden-a", "grant-1", "取りやめ", refused.request), { kind: "refused", message: "説明" }, code);
  }
  const hidden = respond(() => Response.json({ code: "NOT_FOUND", message: "ページが見つかりません。" }, { status: 404 }));
  assert.deepEqual(await revokeQuotaGrant("garden-a", "grant-1", "取りやめ", hidden.request), { kind: "unavailable" });
});
