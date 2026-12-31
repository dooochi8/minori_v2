import assert from "node:assert/strict";
import test from "node:test";

import {
  createHealthResponse, isCreatedSupportGrant, isHealthResponse, isOpsAuditLog, isOpsSupportGrant, isOpsSupportGrantList, isOpsSupportResource,
  isSupportGrant, isSupportGrantList, isSupportGrantRevocation, SUPPORT_GRANT_LIST_MAX_ITEMS, SUPPORT_VIEW_CONSENT_VERSION, validateSupportGrantInput,
} from "../packages/contracts/dist/index.js";

const NOW = Date.parse("2026-12-31T03:00:00.000Z");
const GRANTED_AT = "2026-12-31T03:00:00.000Z";
const EXPIRES_AT = "2027-01-01T03:00:00.000Z";
const NOT_IDENTIFIERS = [undefined, null, 1, ""];
const NOT_TIMESTAMPS = [undefined, null, NOW, "昨日", "2027-01-01"];
const NOT_BOOLEANS = [undefined, null, 1, "true"];
const NOT_BOUNDED_TEXT = [undefined, null, 1, "", "長".repeat(1_000)];

const GRANT_FIELDS = {
  id: "grant-1", organization_id: "garden-a", resource_type: "ai_run", resource_ids: ["run-1"], reason: "文字が欠けて見える",
  granted_at: GRANTED_AT, expires_at: EXPIRES_AT,
};
const BROKEN_GRANT_FIELDS = {
  id: NOT_IDENTIFIERS, organization_id: NOT_IDENTIFIERS, resource_type: [undefined, "conversation"],
  resource_ids: [undefined, "run-1", [], [""], ["run-1", "run-1"], Array.from({ length: 21 }, (_, index) => `run-${index}`)],
  reason: [undefined, 1, "", " 前に空白", "あ".repeat(501)], granted_at: NOT_TIMESTAMPS, expires_at: [...NOT_TIMESTAMPS, GRANTED_AT],
};
const MEMBER_GRANT = { ...GRANT_FIELDS, granted_by_viewer: true, in_effect: false };
const OPS_GRANT = { ...GRANT_FIELDS, organization_name: "ひかり園", grantor_email: "teacher@example.test" };
const LISTED = (grant, count) => Array.from({ length: count }, () => grant);
const RUN = {
  grant_id: "grant-1", resource_id: "run-1", resource_type: "ai_run", feature_id: "mail", created_at: GRANTED_AT, input: null,
  result: { kind: "text", content: "本文" },
};
const SHARE = { grant_id: "grant-1", resource_id: "share-1", resource_type: "shared_artifact", feature_id: "mail", created_at: GRANTED_AT, content: "本文" };
const SETTINGS = {
  grant_id: "grant-1", resource_id: "garden-a", resource_type: "organization_settings", organization_name: "ひかり園", retention_days: 90,
  pending_retention: null, warning_jpy: 3000, stop_jpy: 5000, ai_keys: { anthropic: "usable", google: "unregistered" },
  active_members: { owner: 1, admin: 0, member: 3 },
};
const OPERATOR_AUDIT = {
  id: "audit-1", scope: "operator", organization_id: null, actor_user_id: "operator-1", action: "ops.support_access_grant.view",
  target_type: "ai_run", target_id: "run-1", feature_id: null, reason: null, quota_grant: null, support_grant_id: "grant-1", result: null,
  created_at: GRANTED_AT,
};
const ORGANIZATION_AUDIT = {
  ...OPERATOR_AUDIT, scope: "organization", organization_id: "garden-a", action: "support_access_grant.created", target_type: "support_access_grant",
  target_id: "grant-1", support_grant_id: null, result: "success",
};
const HEALTH = createHealthResponse({ database: "ok", files: "ok" });

const WIRES = [
  { name: "許可の応答", accepts: isCreatedSupportGrant, valid: { grant_id: "grant-1", consent_id: "consent-1", expires_at: EXPIRES_AT },
    broken: { grant_id: NOT_IDENTIFIERS, consent_id: NOT_IDENTIFIERS, expires_at: NOT_TIMESTAMPS } },
  { name: "取り消しの応答", accepts: isSupportGrantRevocation, valid: { revoked: true }, broken: { revoked: NOT_BOOLEANS } },
  { name: "利用者の許可", accepts: isSupportGrant, valid: MEMBER_GRANT,
    broken: { ...BROKEN_GRANT_FIELDS, granted_by_viewer: NOT_BOOLEANS, in_effect: NOT_BOOLEANS } },
  { name: "利用者の一覧", accepts: isSupportGrantList, valid: { organization_id: "garden-a", grants: [MEMBER_GRANT] },
    broken: {
      organization_id: [...NOT_IDENTIFIERS, "garden-b"],
      grants: [undefined, {}, [OPS_GRANT], LISTED(MEMBER_GRANT, SUPPORT_GRANT_LIST_MAX_ITEMS + 1)],
    } },
  { name: "運営の許可", accepts: isOpsSupportGrant, valid: OPS_GRANT,
    broken: { ...BROKEN_GRANT_FIELDS, organization_name: NOT_BOUNDED_TEXT, grantor_email: NOT_BOUNDED_TEXT } },
  { name: "運営の一覧", accepts: isOpsSupportGrantList, valid: { operator_id: "operator-1", grants: [OPS_GRANT], truncated: false, skipped_rows: 0 },
    broken: {
      operator_id: NOT_IDENTIFIERS, grants: [undefined, {}, [MEMBER_GRANT], LISTED(OPS_GRANT, SUPPORT_GRANT_LIST_MAX_ITEMS + 1)],
      truncated: NOT_BOOLEANS, skipped_rows: [undefined, -1, 0.5],
    } },
  { name: "開いたAI結果", accepts: isOpsSupportResource, valid: RUN,
    broken: {
      grant_id: NOT_IDENTIFIERS, resource_id: NOT_IDENTIFIERS, resource_type: [undefined, "conversation", "shared_artifact"], feature_id: NOT_IDENTIFIERS,
      created_at: NOT_TIMESTAMPS, input: [undefined, "本文"],
      result: [undefined, null, "本文", { kind: "video" }, { kind: "text" }, { kind: "text", content: 1 }, { kind: "image", content: "本文" }],
    } },
  { name: "開いた園の共有", accepts: isOpsSupportResource, valid: SHARE,
    broken: { feature_id: NOT_IDENTIFIERS, created_at: NOT_TIMESTAMPS, content: [undefined, null, 1] } },
  { name: "開いた園の設定", accepts: isOpsSupportResource, valid: SETTINGS,
    broken: {
      organization_name: NOT_BOUNDED_TEXT, retention_days: [undefined, 7],
      pending_retention: [undefined, "予約", { days: 365 }, { days: 7, effective_at: EXPIRES_AT }, { days: 365, effective_at: "明日" }],
      warning_jpy: [undefined, 0], stop_jpy: [undefined, 0], ai_keys: [undefined, { anthropic: "usable" }],
      active_members: [undefined, null, { owner: 1, admin: 0 }, { owner: 1, admin: 0, member: -1 }],
    } },
  { name: "閲覧の監査", accepts: isOpsAuditLog, valid: OPERATOR_AUDIT,
    broken: {
      support_grant_id: [undefined, null, "", 1], target_type: [undefined, null, "organization_application", "conversation"], target_id: [undefined, null],
      organization_id: ["garden-a"], actor_user_id: [null], feature_id: ["mail"], reason: ["相談"], quota_grant: [{}], result: ["success"],
      created_at: NOT_TIMESTAMPS, action: NOT_IDENTIFIERS, id: NOT_IDENTIFIERS,
    } },
  { name: "新設申請の監査", accepts: isOpsAuditLog,
    valid: { ...OPERATOR_AUDIT, action: "ops.organization_application.approve", target_type: "organization_application", target_id: "application-1", support_grant_id: null },
    broken: { support_grant_id: ["grant-1", 1], target_id: [null], action: NOT_IDENTIFIERS } },
  { name: "園の監査", accepts: isOpsAuditLog, valid: ORGANIZATION_AUDIT,
    broken: { support_grant_id: [undefined, "grant-1"], organization_id: [null], feature_id: ["mail"], reason: ["相談"], quota_grant: [{}], target_id: [null] } },
  { name: "稼働の確認", accepts: isHealthResponse, valid: HEALTH,
    broken: {
      service: ["web"], version: [undefined, "0"], status: ["unavailable"],
      checks: [undefined, null, {}, { ...HEALTH.checks, extra: "ok" }, { ...HEALTH.checks, files: "unknown" }],
    } },
];

for (const { name, accepts, valid, broken } of WIRES) {
  test(`${name}は決まった形だけ受け取り、欄を1つでも崩すと拒む`, () => {
    assert.equal(accepts(valid), true, JSON.stringify(valid));
    for (const notRecord of [null, undefined, "本文", [valid]]) assert.equal(accepts(notRecord), false);
    assert.equal(accepts({ ...valid, extra: 1 }), false, "余分な欄");
    for (const [field, values] of Object.entries(broken)) {
      for (const value of values) assert.equal(accepts({ ...valid, [field]: value }), false, `${field} = ${JSON.stringify(value)}`);
    }
  });
}

test("許可の入力は、崩れた欄ごとに直す所の分かる理由で断る", () => {
  const input = {
    organization_id: "garden-a", resource_type: "ai_run", resource_ids: ["run-1"], operator_id: "operator-1", reason: " 文字が欠けて見える ",
    expires_at: EXPIRES_AT, consent_version: SUPPORT_VIEW_CONSENT_VERSION,
  };
  assert.deepEqual(validateSupportGrantInput(input, NOW), { ok: true, value: { ...input, reason: "文字が欠けて見える" } });
  const reasons = {
    organization_id: [NOT_IDENTIFIERS, "invalid"], resource_type: [["conversation"], "invalid"], resource_ids: [BROKEN_GRANT_FIELDS.resource_ids, "invalid"],
    operator_id: [NOT_IDENTIFIERS, "invalid_operator"], reason: [["", 1, "あ".repeat(501)], "invalid_reason"],
    expires_at: [[...NOT_TIMESTAMPS, GRANTED_AT, "2027-01-07T03:00:00.001Z"], "invalid_expiry"],
  };
  for (const [field, [values, reason]] of Object.entries(reasons)) {
    for (const value of values) assert.deepEqual(validateSupportGrantInput({ ...input, [field]: value }, NOW), { ok: false, reason }, `${field} = ${JSON.stringify(value)}`);
  }
  assert.deepEqual(validateSupportGrantInput({ ...input, consent_version: 1 }, NOW), { ok: false, reason: "invalid" });
  assert.deepEqual(validateSupportGrantInput({ ...input, consent_version: "2020-01-01" }, NOW), { ok: false, reason: "stale_version" });
  for (const notRecord of [null, "本文", [input], { ...input, extra: 1 }]) assert.deepEqual(validateSupportGrantInput(notRecord, NOW), { ok: false, reason: "invalid" });
});
