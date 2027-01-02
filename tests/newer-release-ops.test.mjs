import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { decodeOpsOverview, isOpsOverview } from "../packages/contracts/dist/index.js";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { renderSignedInRoute } = await import("./helpers/garden-route.mjs");
const { default: Ops } = await import("../apps/client/dist/types/app/routes/ops.js");

const FROM_A_NEWER_RELEASE = "value-from-a-newer-release";
const OPERATOR = "operator-1";
const AT = "2026-12-30T03:00:00.000Z";

const organization = {
  id: "garden-a", name: "ひかり園", status: "active", active_member_count: 1, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null,
  feature_suspensions: [{ feature_id: "mail", reason: "障害のため停止", suspended_at: AT }],
  quota_grants: [{ id: "grant-1", feature_id: "mail", user_credits: 20, reason: "行事の準備", granted_at: AT, expires_at: "2027-01-10T15:00:00.000Z" }],
  ai_keys: { anthropic: "usable", google: "unregistered" },
};
const grantAudit = {
  id: "audit-1", scope: "operator", organization_id: null, actor_user_id: OPERATOR, action: "ops.organization_quota_grant.create", target_type: "organization_feature",
  target_id: "garden-a", feature_id: "mail", reason: "行事の準備", quota_grant: { id: "grant-1", user_credits: 20, expires_at: "2027-01-10T15:00:00.000Z" },
  support_grant_id: null, result: null, created_at: AT,
};
const OVERVIEW = {
  operator_user_id: OPERATOR, as_of: AT, period: "2026-12", organizations: [organization], organizations_truncated: false,
  users: [{ id: "owner-a", email: "owner@example.test", email_verified: true, account_status: "active", memberships: [{ organization_id: "garden-a", role: "owner", status: "active" }] }],
  users_truncated: false, errors: [{ feature_id: "mail", outcome_kind: "failed", outcome_code: "temporary_failure", count: 2 }], errors_truncated: false,
  client_errors: [{ source: "render", kind: "TypeError", screen: "mail", count: 3 }], client_errors_truncated: false, audit_logs: [grantAudit], skipped_rows: 0,
};
assert.ok(isOpsOverview(OVERVIEW), "試験の入力は運営画面の契約を満たすこと");

const supportGrants = { operator_id: OPERATOR, grants: [], truncated: false, skipped_rows: 0 };

async function opsText(overview, readyText, grants = supportGrants) {
  const respond = async (path) => {
    if (path.includes("/api/v1/ops/overview")) return Response.json(overview);
    if (path.includes("/api/v1/ops/support-access-grants")) return Response.json(grants);
    return path.includes("/api/v1/ops/") ? new Response("", { status: 503 }) : undefined;
  };
  const view = await renderSignedInRoute(Ops, "/ops", { userId: OPERATOR, organizations: [] }, (container) => container.textContent.includes(readyText), { respond });
  const text = view.container.textContent;
  view.unmount();
  assert.ok(view.ready, text.slice(0, 600));
  assert.ok(!text.includes(FROM_A_NEWER_RELEASE));
  return text;
}

const note = (name) => `この画面では表示できない${name}が1件あります。`;

test("運営画面は、区域ごとに表示できない件数を出し、全部が表示できなくても「ない」と言わない", async () => {
  const text = await opsText({
    ...OVERVIEW,
    organizations: [{ ...organization, status: FROM_A_NEWER_RELEASE }],
    users: [{ ...OVERVIEW.users[0], memberships: [{ ...OVERVIEW.users[0].memberships[0], role: FROM_A_NEWER_RELEASE }] }],
    errors: [{ ...OVERVIEW.errors[0], outcome_kind: FROM_A_NEWER_RELEASE }],
    client_errors: [{ ...OVERVIEW.client_errors[0], screen: FROM_A_NEWER_RELEASE }],
    audit_logs: [{ ...grantAudit, action: FROM_A_NEWER_RELEASE }],
  }, note("園"));
  for (const name of ["園", "ユーザー", "エラー分類", "エラーの種類", "監査ログ"]) assert.ok(text.includes(note(name)), name);
  assert.doesNotMatch(text, /園はまだありません|ユーザーはまだいません|今月はまだエラーがありません|今月はまだ記録がありません/u);
});

test("運営画面の園の欄は、知らない App の停止と追加枠を「ありません」と言わない", async () => {
  const unknownFeature = (rows) => rows.map((row) => ({ ...row, feature_id: FROM_A_NEWER_RELEASE }));
  const text = await opsText({
    ...OVERVIEW, organizations: [{ ...organization, feature_suspensions: unknownFeature(organization.feature_suspensions), quota_grants: unknownFeature(organization.quota_grants) }],
  }, note("一時追加枠"));
  assert.ok(text.includes(note("停止中の AI App")));
  assert.doesNotMatch(text, /止めている AI App はありません|一時追加枠はありません/u);
  const known = await opsText(OVERVIEW, "ひかり園");
  assert.doesNotMatch(known, /表示できない/u);
});

test("知らない事業者のキーは除き、知っている事業者の状態は出す。知らない状態は「表示できません」と出す", async () => {
  const added = { ...organization, ai_keys: { ...organization.ai_keys, [FROM_A_NEWER_RELEASE]: "usable" } };
  assert.deepEqual(decodeOpsOverview({ ...OVERVIEW, organizations: [added] })?.organizations[0].ai_keys, organization.ai_keys);
  const text = await opsText({ ...OVERVIEW, organizations: [{ ...organization, ai_keys: { anthropic: "usable", google: FROM_A_NEWER_RELEASE } }] }, "ひかり園");
  assert.match(text, /Claude使えますGemini表示できません/u);
});

test("監査ログは、追加枠の知らない操作を除いて件数に入れ、ほかの欄が欠けていれば読めなかったことにする", () => {
  const read = (log) => decodeOpsOverview({ ...OVERVIEW, audit_logs: [grantAudit, log] });
  const skipped = read({ ...grantAudit, id: "audit-2", action: FROM_A_NEWER_RELEASE });
  assert.deepEqual([skipped?.audit_logs.map(({ id }) => id), skipped?.skipped_audit_logs], [["audit-1"], 1]);
  assert.equal(read({ ...grantAudit, id: "audit-2", reason: null }), null);
  assert.equal(read({ ...grantAudit, id: "audit-2", action: FROM_A_NEWER_RELEASE, quota_grant: null })?.skipped_audit_logs, 0);
});

test("サポートの許可は、知らない種類があれば件数を伝え、見られるものがないとは言わない", async () => {
  const grant = {
    id: "support-1", organization_id: "garden-a", resource_type: FROM_A_NEWER_RELEASE, resource_ids: ["run-1"], reason: "相談", granted_at: AT, expires_at: "2027-01-05T03:00:00.000Z",
    organization_name: "ひかり園", grantor_email: "owner@example.test",
  };
  const text = await opsText(OVERVIEW, note("許可"), { ...supportGrants, grants: [grant] });
  assert.doesNotMatch(text, /いま見られるものはありません/u);
});
