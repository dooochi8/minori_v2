import * as contracts from "../../packages/contracts/dist/index.js";
import { fetchFeatureAvailability } from "../../apps/client/dist/types/app/feature-availability.js";
import { decodeAiRunEvent, parseAiRunHistoryItem, parseAiRunHistoryResponse, parseAiRunResponse } from "../../apps/client/dist/types/app/ai-results/model.js";
import { parseGardenResponse } from "../../apps/client/dist/types/app/garden-model.js";
import { fetchHomeFavorites } from "../../apps/client/dist/types/app/home-favorites/model.js";
import { decodeImageRunReceipt } from "../../apps/client/dist/types/app/image-generation/model.js";
import { parseManagementInvitationsResponse, parseManagementMembersResponse } from "../../apps/client/dist/types/app/invitations/model.js";
import { parseOrganizationShare } from "../../apps/client/dist/types/app/organization-http.js";
import { parseSharedArtifactPage } from "../../apps/client/dist/types/app/shared-artifacts/model.js";
import { createTextClient } from "../../apps/client/dist/types/app/text-generation/client.js";

const CONTRACTS = "packages/contracts/src";
const SCREENS = "apps/client/app";
const GARDEN = "garden-a";
const USER = "user-a";
const BEFORE = "2026-12-01T03:00:00.000Z";
const AFTER = "2026-12-05T03:00:00.000Z";

const skipsRow = (why, { at, row, report } = {}) => ({ reading: "skip", why, at, row, report });
const skipsEntry = (why, { at, unknown } = {}) => ({ reading: "skip", why, at, entry: true, unknown });
const showsAs = (shown, why, { at, shownAt } = {}) => ({ reading: "skip", why, at, shown, shownAt });
const unreadable = (why, { at } = {}) => ({ reading: "unreadable", why, at });
const counted = (at) => ({ at, after: (count) => count + 1 });
const remembered = (id) => ({ at: "skippedIds", after: (ids, row) => [...ids, row[id]] });
const madeByScreen = (why) => ({ reading: "made-by-screen", why });
const accepted = (guard) => (value) => (guard(value) ? value : null);

const KIND_OF_RESPONSE = "応答の種類を見分ける値。違う種類の応答を、この応答として扱わない";
const ONE_RESULT = "見せるものが1件だけで、状態が分からないと次の操作（待つ・直す・取り消す）を案内できない";
const PROGRESS = "実行の途中経過の1行。途中経過を読むのをやめ、見えている実行を残して1回だけ取り直す";
const ONE_SHARE = "見せるものが1件だけで、公開の範囲や状態を取り違えると、見せてよい相手を誤って伝える";
const PERMISSIONS = "権限を管理する一覧。1人抜けた一覧を全員と思って操作させない";
const GRANTS = "取り消す人の一覧。1件抜けると、残っている閲覧の許可に気づけない";
const MY_APPLICATION = "申請中かどうかが分からないまま一覧から除くと、同じ園を二重に申請させる";
const OPS_APPLICATION = "承認・却下を待つ申請の一覧。1件抜けると、申請した人が待ち続ける";
const PREFECTURE = "47都道府県で固定の値。知らない値は壊れた記録";
const RETENTION_NOW = "いまの保持期間。近い日数に読み替えると、消える日を誤って伝える";
const OPS_ROWS = "運営の一覧。1件の知らない値で全部の園を見られなくしない。除いた件数を画面に出す";

const AI_RUN = {
  runId: "run-1", organizationId: GARDEN, userId: USER, featureId: "mail", status: "succeeded", settlementStatus: "settled",
  resultReference: "result-1", summary: null, updatedAt: BEFORE, resultAvailable: true, title: "園だより", pinned: false, archived: false,
};
const IMAGE_RUN = {
  run_id: "run-1", organization_id: GARDEN, user_id: USER, feature_id: "nurie", status: "succeeded", settlement_status: "settled",
  outcome: { kind: "completed", code: null },
  result: { reference: "result-1", kind: "image", file_id: "file-1", content_type: "image/png", width: 1024, height: 1024, byte_length: 2048 },
};
const SHARE = {
  id: "share-1", organization_id: GARDEN, feature_id: "mail", visibility: "organization", status: "active",
  content: JSON.stringify({ subject: "園庭開放の中止", body: "本日は中止です。" }), file_ids: [], author_display: { kind: "active", name: "山田" },
  viewer_is_author: false, created_at: BEFORE, retention_expires_at: AFTER,
};
const KEY = {
  provider: "anthropic", status: "needs_check", credential_id: "credential-1", registered_at: BEFORE, registered_by_name: "山田", confirmed_at: BEFORE,
  paid_key_confirmed_at: null, last_failure: { kind: "key_rejected", at: AFTER },
};
const CONSENT = { id: "consent-1", purpose: "terms_privacy", actor_user_id: USER, resource_scope: "terms", consent_version: "1", recorded_at: BEFORE, withdrawn_at: null };
const APPLICATION = {
  id: "application-1", status: "pending", created_at: BEFORE, decided_at: null, organization_id: null, rejection_reason: null,
  organization_name: "ひかり園", prefecture: "東京都", applicant_role: "園長", contact_email: "owner@example.test",
};
const SUPPORT_GRANT = { id: "grant-1", organization_id: GARDEN, resource_type: "ai_run", resource_ids: ["run-1"], reason: "表示の確認", granted_at: BEFORE, expires_at: AFTER };
const SUSPENSION = { feature_id: "mail", reason: "障害のため停止", suspended_at: BEFORE };
const QUOTA_GRANT = { id: "quota-1", feature_id: "mail", user_credits: 10, reason: "行事のため", granted_at: BEFORE, expires_at: AFTER };
const AUDIT = { id: "audit-1", scope: "operator", organization_id: null, actor_user_id: "operator-a", action: "ops.feature_suspension.suspend", target_type: "organization_feature", target_id: "mail", feature_id: "mail", reason: "障害のため停止", quota_grant: null, support_grant_id: null, result: null, created_at: BEFORE };
const OPS_ORGANIZATION = {
  id: GARDEN, name: "ひかり園", status: "active", active_member_count: 3, estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null,
  ai_keys: { anthropic: "usable", google: "unregistered" }, feature_suspensions: [SUSPENSION, { ...SUSPENSION, feature_id: "nurie" }], quota_grants: [QUOTA_GRANT, { ...QUOTA_GRANT, id: "quota-2" }],
};
const OPS_USER = { id: USER, email: "owner@example.test", email_verified: true, account_status: "active", memberships: [{ organization_id: GARDEN, role: "owner", status: "active" }] };
const USAGE = {
  user_id: USER, organization_id: GARDEN, period: "2026-12", as_of: BEFORE, data_state: "recorded", estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null,
  balances: [{ user_id: USER, feature_id: "mail", unit: "user_credit", limit_amount: 10, held_amount: 0, consumed_amount: 1, remaining_amount: 9 }],
  cost_lines: { warning_jpy: 1000, stop_jpy: 3000, version: 1, reached: "warning", image_reservation_jpy: null },
};

async function readFeatures(value) {
  const result = await fetchFeatureAvailability(async () => Response.json(value));
  return result.kind === "ready" ? result.available : null;
}

async function readFavorites(value) {
  const result = await fetchHomeFavorites(new AbortController().signal, async () => Response.json(value));
  return result.kind === "ready" ? result.favorites : null;
}

async function readDraft(value) {
  const garden = { id: GARDEN, name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: [], stopLineBelowOneImage: false } };
  const answers = {
    "/api/auth/get-session": { status: "authenticated", user: { id: USER, name: "山田", email: "owner@example.test" } },
    "/api/v1/organizations": { userId: USER, organizations: [garden] },
  };
  return createTextClient({ featureId: "mail", userId: USER, organizationId: GARDEN }, async (path) => Response.json(answers[path] ?? value)).draft("draft-1").catch(() => null);
}

const shareClosed = { feature_id: unreadable(ONE_SHARE), visibility: unreadable(ONE_SHARE), status: unreadable(ONE_SHARE), "author_display.kind": unreadable(ONE_SHARE) };
const applicationClosed = (why, at = "") => ({ [`${at}status`]: unreadable(why), [`${at}prefecture`]: unreadable(PREFECTURE) });
const supportSettings = { grant_id: "grant-1", resource_id: GARDEN, resource_type: "organization_settings", organization_name: "ひかり園", retention_days: 365, pending_retention: { days: 90, effective_at: AFTER }, warning_jpy: 1000, stop_jpy: 3000, ai_keys: { anthropic: "usable", google: "unregistered" }, active_members: { owner: 1, admin: 0, member: 2 } };
const ONE_SUPPORT_VIEW = "許可された1件だけを見る画面。ほかに残して見せるものがなく、取り違えると誤った案内をする";

export const RESPONSES = {
  [`${SCREENS}/garden-model.ts#parseGardenResponse`]: {
    read: parseGardenResponse,
    sample: { userId: USER, organizations: [
      { id: GARDEN, name: "ひかり園", slug: "hikari", role: "member", suspendedFeatureIds: ["mail"], aiKeys: { blockedFeatureIds: ["mail"], failingProviders: [] }, aiCost: { reached: null, stoppedFeatureIds: ["nurie"], stopLineBelowOneImage: false } },
    ] },
    alternatives: { "organizations[].aiCost.reached": { userId: USER, organizations: [{ id: GARDEN, name: "ひかり園", slug: "hikari", role: "owner", suspendedFeatureIds: [], aiKeys: { blockedFeatureIds: [], failingProviders: [] }, aiCost: { reached: "stop", stoppedFeatureIds: [], stopLineBelowOneImage: false } }] } },
    closed: {
      "organizations[].role": showsAs("member", "園を開けるように残す。権限が一番小さい職員として扱い、できない操作を見せない（HIRANO-928 の決定）"),
      "organizations[].suspendedFeatureIds[]": skipsEntry("この画面にない App の停止は、表示に関わらない"),
      "organizations[].aiKeys.blockedFeatureIds[]": skipsEntry("この画面にない App は、止まっていても表示に関わらない"),
      "organizations[].aiKeys.failingProviders[]": skipsEntry("この画面にない事業者の知らせは出さず、ほかの事業者の知らせを残す"),
      "organizations[].aiCost.reached": showsAs(null, "知らない段階の知らせは出さない。止まる App は別の一覧で伝わる"),
      "organizations[].aiCost.stoppedFeatureIds[]": skipsEntry("この画面にない App は、止まっていても表示に関わらない"),
    },
  },
  [`${SCREENS}/feature-availability.ts#parseFeatures`]: {
    read: readFeatures,
    sample: [{ id: "mail", available: true }, { id: "nurie", available: true }],
    closed: { "[]": skipsRow("この画面にない App は開けないので、一覧に出さない", { at: "[].id" }) },
  },
  [`${SCREENS}/home-favorites/model.ts#parseFavorites`]: {
    read: readFavorites,
    sample: { favorite_app_ids: ["mail", "nurie"] },
    closed: { "[]": skipsEntry("この画面にない App はお気に入りの場所に出せない", { at: "favorite_app_ids[]" }) },
  },
  [`${CONTRACTS}/index.ts#isSignedOutResponse`]: { read: accepted(contracts.isSignedOutResponse), sample: { status: "signed_out" }, closed: { status: unreadable(KIND_OF_RESPONSE) } },
  [`${CONTRACTS}/index.ts#isAuthenticatedSessionResponse`]: {
    read: accepted(contracts.isAuthenticatedSessionResponse),
    sample: { status: "authenticated", user: { id: USER, name: "山田", email: "owner@example.test" } },
    closed: { status: unreadable("ログインの状態が分からないまま、ログイン済みとして中を見せない") },
  },
  [`${SCREENS}/ai-results/model.ts#parseAiRunHistoryResponse`]: {
    read: (value) => parseAiRunHistoryResponse(value, GARDEN, USER),
    sample: { organizationId: GARDEN, userId: USER, items: [AI_RUN, { ...AI_RUN, runId: "run-2" }], nextCursor: null },
    closed: {
      "items[].status": skipsRow("知らない状態の1件で、ほかの結果を見られなくしない。表示できない件数を出す", { report: remembered("runId") }),
      "items[].settlementStatus": skipsRow("知らない精算の状態の1件で、ほかの結果を見られなくしない。表示できない件数を出す", { report: remembered("runId") }),
      kind: madeByScreen("別の人の応答だったことを、画面の読み取りが返す印"),
    },
  },
  [`${SCREENS}/ai-results/model.ts#parseAiRunHistoryItem`]: {
    read: parseAiRunHistoryItem, sample: AI_RUN,
    closed: { status: unreadable("変えた1件の返事。読めなければ、変更できたか分からないと伝える"), settlementStatus: unreadable("変えた1件の返事。読めなければ、変更できたか分からないと伝える") },
  },
  [`${SCREENS}/ai-results/model.ts#parseAiRunResponse`]: {
    read: (value) => parseAiRunResponse(value, "run-1", GARDEN, USER), sample: IMAGE_RUN,
    closed: {
      status: unreadable(ONE_RESULT), settlementStatus: unreadable(ONE_RESULT, { at: "settlement_status" }), "outcome.kind": unreadable(ONE_RESULT),
      "result.kind": unreadable("知らない種類の結果を、文章や画像として見せない"), "result.contentType": unreadable("PNG 以外の画像は表示と保存の手順が違う", { at: "result.content_type" }),
      "result.width": unreadable("決まった大きさの画像だけを扱う"), "result.height": unreadable("決まった大きさの画像だけを扱う"),
      kind: madeByScreen("別の人の応答だったことを、画面の読み取りが返す印"),
    },
  },
  [`${SCREENS}/ai-results/model.ts#decodeAiRunEvent`]: {
    read: (value) => decodeAiRunEvent(value, "run-1"), sample: { runId: "run-1", sequence: 1, type: "status", status: "running" },
    closed: { type: unreadable(PROGRESS), status: unreadable(PROGRESS) },
  },
  [`${SCREENS}/image-generation/model.ts#decodeImageRunReceipt`]: {
    read: (value) => decodeImageRunReceipt(value, null), sample: { run_id: "run-1", status: "queued", parent_run_id: null },
    closed: { status: unreadable("受付の返事。受け付けたと決めつけず、受付不明として確かめ直す操作を出す") },
  },
  [`${SCREENS}/text-generation/client.ts#document`]: {
    read: readDraft,
    sample: { id: "draft-1", artifact_id: "result-1", organization_id: GARDEN, user_id: USER, feature_id: "mail", revision: 1, text: SHARE.content },
    closed: { feature_id: unreadable("開いている App の下書きだけを編集させる。別の App の下書きに上書きしない") },
  },
  [`${SCREENS}/organization-http.ts#parseOrganizationShare`]: { read: (value) => parseOrganizationShare(value, GARDEN), sample: SHARE, closed: shareClosed },
  [`${SCREENS}/text-generation/client.ts#snapshot`]: { readBy: `${SCREENS}/organization-http.ts#parseOrganizationShare` },
  [`${SCREENS}/shared-artifacts/model.ts#activeShare`]: { readBy: `${SCREENS}/organization-http.ts#parseOrganizationShare` },
  [`${SCREENS}/shared-artifacts/model.ts#parseSharedArtifactPage`]: {
    read: (value) => parseSharedArtifactPage(value, GARDEN),
    sample: { items: [SHARE, { ...SHARE, id: "share-2" }], next_cursor: null },
    closed: {
      "items[].feature_id": skipsRow("新しい App の共有が1件あっても、ほかの共有を見られるようにする。表示できない件数を出す", { report: remembered("id") }),
      "items[].visibility": skipsRow("知らない公開の範囲を決めつけずに除き、表示できない件数を出す", { report: remembered("id") }),
      "items[].status": skipsRow("知らない状態の共有を、見られる共有として出さずに除き、表示できない件数を出す", { report: remembered("id") }),
      "items[].author_display.kind": skipsRow("作成者を決めつけずに除き、表示できない件数を出す", { report: remembered("id") }),
    },
  },
  [`${CONTRACTS}/account-deletion.ts#decodeDeletionJob`]: {
    read: contracts.decodeDeletionJob, sample: { id: "deletion-1", status: "pending", expires_at: AFTER },
    closed: { status: unreadable("削除を受け付けたか取り消せたかを、決めつけて伝えない") },
  },
  [`${CONTRACTS}/account-deletion.ts#decodeDeletionRequestList`]: {
    read: contracts.decodeDeletionRequestList,
    sample: { items: [{ id: "deletion-1", scope: "account", status: "pending", requested_at: BEFORE, cancel_deadline: AFTER }, { id: "deletion-2", scope: "account", status: "pending", requested_at: BEFORE, cancel_deadline: AFTER }] },
    closed: {
      "items[].scope": skipsRow("園や会話の削除は、アカウントの削除とは別の依頼。アカウントの削除の案内だけを残す"),
      "items[].status": unreadable("自分のアカウントの削除の状態が分からないのに、削除の予定がないと伝えない"),
    },
  },
  [`${CONTRACTS}/ai-keys.ts#decodeAiKeySettings`]: {
    read: contracts.decodeAiKeySettings,
    sample: { organization_id: GARDEN, view: "manager", can_change: true, registration_open: true, providers: [KEY, { provider: "google", status: "unregistered" }] },
    closed: {
      view: unreadable("見せてよい人の範囲を見分ける値。違う範囲の応答を見せない"),
      "providers[].provider": skipsEntry("この画面にない事業者は扱えないので除き、ほかの事業者を残す", { at: "providers[]", unknown: { provider: "value-from-a-newer-release", status: "unregistered" } }),
      "providers[].status": showsAs({ provider: "anthropic", status: "unknown" }, "「表示できません」と出し、操作を出さない。もう一方の事業者はそのまま使える", { shownAt: "providers[]" }),
      "providers[].last_failure.kind": showsAs("unknown", "失敗した日時と操作は残し、理由は表示できないと伝える"),
    },
  },
  [`${CONTRACTS}/ai-keys.ts#decodeManagedAiKey`]: {
    read: contracts.decodeManagedAiKey, sample: KEY,
    closed: {
      provider: unreadable("変えた事業者の返事かどうかを確かめる値"),
      status: unreadable("登録・削除の返事。できたと決めつけず、「変更できたか分からない」と伝えて設定を取り直す"),
      "last_failure.kind": showsAs("unknown", "失敗した日時と操作は残し、理由は表示できないと伝える"),
    },
  },
  [`${CONTRACTS}/consent.ts#parseConsentListResponse`]: {
    read: contracts.parseConsentListResponse, sample: { consents: [CONSENT, { ...CONSENT, id: "consent-2" }] },
    closed: { "consents[].purpose": skipsRow("別の目的の同意は、規約の同意を待つかどうかの判断に関わらない") },
  },
  [`${CONTRACTS}/consent.ts#isConsentRecord`]: { read: accepted(contracts.isConsentRecord), sample: CONSENT, closed: { purpose: unreadable("何に同意したかが分からないのに、同意を記録できたと伝えない") } },
  [`${CONTRACTS}/export.ts#decodeExportJob`]: { read: contracts.decodeExportJob, sample: { id: "export-1", status: "completed", expires_at: AFTER }, closed: { status: unreadable("書き出しが終わったと分かるときだけ、ファイルを取りに行く") } },
  [`${CONTRACTS}/organization-applications.ts#isMyOrganizationApplications`]: {
    read: accepted(contracts.isMyOrganizationApplications), sample: { accepting: true, applications: [APPLICATION] }, closed: applicationClosed(MY_APPLICATION, "applications[]."),
  },
  [`${CONTRACTS}/organization-applications.ts#isOrganizationApplication`]: { read: accepted(contracts.isOrganizationApplication), sample: APPLICATION, closed: applicationClosed("申請した1件の返事。受け付けられたかを決めつけて伝えない") },
  [`${CONTRACTS}/organization-applications.ts#isOpsOrganizationApplications`]: {
    read: accepted(contracts.isOpsOrganizationApplications), sample: { truncated: false, applications: [{ ...APPLICATION, applicant_user_id: USER }] }, closed: applicationClosed(OPS_APPLICATION, "applications[]."),
  },
  [`${CONTRACTS}/organization-applications.ts#isOpsOrganizationApplication`]: {
    read: accepted(contracts.isOpsOrganizationApplication), sample: { ...APPLICATION, applicant_user_id: USER }, closed: applicationClosed("承認・却下した1件の返事。決まった結果を決めつけて伝えない"),
  },
  [`${SCREENS}/invitations/model.ts#parseManagementMembersResponse`]: {
    read: (value) => parseManagementMembersResponse(value, USER, GARDEN),
    sample: { userId: USER, organizationId: GARDEN, members: [{ membershipId: "membership-1", userId: USER, name: "山田", email: "owner@example.test", role: "owner", status: "active" }] },
    closed: { "members[].role": unreadable(PERMISSIONS), "members[].status": unreadable(PERMISSIONS) },
  },
  [`${SCREENS}/invitations/model.ts#parseManagementInvitationsResponse`]: {
    read: (value) => parseManagementInvitationsResponse(value, USER, GARDEN),
    sample: { userId: USER, organizationId: GARDEN, invitations: [{ id: "invitation-1", email: "staff@example.test", role: "member", status: "pending", expiresAt: AFTER, deliveryStatus: "sent" }] },
    closed: { "invitations[].role": unreadable(PERMISSIONS), "invitations[].status": unreadable(PERMISSIONS), "invitations[].deliveryStatus": unreadable(PERMISSIONS) },
  },
  [`${CONTRACTS}/ops-reading.ts#decodeOpsOverview`]: {
    read: contracts.decodeOpsOverview,
    sample: {
      operator_user_id: "operator-a", as_of: BEFORE, period: "2026-12", organizations: [OPS_ORGANIZATION, { ...OPS_ORGANIZATION, id: "garden-b" }], organizations_truncated: false,
      users: [OPS_USER, { ...OPS_USER, id: "user-b" }], users_truncated: false,
      errors: [{ feature_id: "mail", outcome_kind: "failed", outcome_code: null, count: 2 }, { feature_id: "mail", outcome_kind: "empty", outcome_code: null, count: 1 }], errors_truncated: false,
      client_errors: [{ source: "render", kind: "TypeError", screen: "mail", count: 3 }, { source: "render", kind: "RangeError", screen: "home", count: 1 }], client_errors_truncated: false,
      audit_logs: [AUDIT, { ...AUDIT, id: "audit-2" }], skipped_rows: 2,
    },
    closed: {
      "organizations[].status": skipsRow(OPS_ROWS, { report: counted("skipped_organizations") }),
      "organizations[].ai_keys.anthropic": showsAs("unknown", "園の行は残し、キーの状態だけを「表示できません」と出す"),
      "organizations[].ai_keys.google": showsAs("unknown", "園の行は残し、キーの状態だけを「表示できません」と出す"),
      "organizations[].feature_suspensions[].feature_id": skipsRow("この画面にない App の停止は操作できない。園の行は残し、除いた件数をその園の欄に出す", { report: counted("organizations[].skipped_feature_suspensions") }),
      "organizations[].quota_grants[].feature_id": skipsRow("この画面にない App の追加枠は操作できない。園の行は残し、除いた件数をその園の欄に出す", { report: counted("organizations[].skipped_quota_grants") }),
      "users[].account_status": skipsRow(OPS_ROWS, { report: counted("skipped_users") }),
      "users[].memberships[].role": skipsRow("所属だけを除くと「所属なし」と誤って伝わるので、人の行ごと除いて件数を出す", { row: "users[]", report: counted("skipped_users") }),
      "users[].memberships[].status": skipsRow("所属だけを除くと「所属なし」と誤って伝わるので、人の行ごと除いて件数を出す", { row: "users[]", report: counted("skipped_users") }),
      "errors[].outcome_kind": skipsRow(OPS_ROWS, { report: counted("skipped_errors") }),
      "client_errors[].source": skipsRow(OPS_ROWS, { report: counted("skipped_client_errors") }),
      "client_errors[].kind": skipsRow(OPS_ROWS, { report: counted("skipped_client_errors") }),
      "client_errors[].screen": skipsRow("新しい画面を足すと増える値。ほかの画面のエラーを見られるように残す", { report: counted("skipped_client_errors") }),
      "audit_logs[].scope": skipsRow(OPS_ROWS, { report: counted("skipped_audit_logs") }),
      "audit_logs[].target_type": skipsRow(OPS_ROWS, { report: counted("skipped_audit_logs") }),
      "audit_logs[].feature_id": skipsRow(OPS_ROWS, { report: counted("skipped_audit_logs") }),
    },
  },
  [`${CONTRACTS}/ops-reading.ts#decodeOpsOrganizationFeatureSuspensions`]: {
    read: contracts.decodeOpsOrganizationFeatureSuspensions, sample: { organization_id: GARDEN, feature_suspensions: [SUSPENSION, { ...SUSPENSION, feature_id: "nurie" }] },
    closed: { "feature_suspensions[].feature_id": skipsRow("変更できたことは伝え、この画面にない App の停止だけを除いて、件数をその園の欄に出す", { report: counted("skipped_feature_suspensions") }) },
  },
  [`${CONTRACTS}/ops-reading.ts#decodeOpsOrganizationQuotaGrants`]: {
    read: contracts.decodeOpsOrganizationQuotaGrants, sample: { organization_id: GARDEN, quota_grants: [QUOTA_GRANT, { ...QUOTA_GRANT, id: "quota-2" }] },
    closed: { "quota_grants[].feature_id": skipsRow("変更できたことは伝え、この画面にない App の追加枠だけを除いて、件数をその園の欄に出す", { report: counted("skipped_quota_grants") }) },
  },
  [`${CONTRACTS}/support-access.ts#decodeOpsSupportGrantList`]: {
    read: contracts.decodeOpsSupportGrantList,
    sample: { operator_id: "operator-a", truncated: false, skipped_rows: 1, grants: [SUPPORT_GRANT, { ...SUPPORT_GRANT, id: "grant-2" }].map((grant) => ({ ...grant, organization_name: "ひかり園", grantor_email: "owner@example.test" })) },
    closed: { "grants[].resource_type": skipsRow("知らない種類の中身は開けない。ほかの許可は開けるように残し、除いた件数を画面に出す", { report: counted("skipped_grants") }) },
  },
  [`${CONTRACTS}/support-access.ts#isSupportGrantList`]: {
    read: accepted(contracts.isSupportGrantList), sample: { organization_id: GARDEN, grants: [{ ...SUPPORT_GRANT, granted_by_viewer: true, in_effect: true }] },
    closed: { "grants[].resource_type": unreadable(GRANTS) },
  },
  [`${CONTRACTS}/support-access.ts#isOpsSupportResource`]: {
    read: accepted(contracts.isOpsSupportResource), sample: supportSettings,
    alternatives: { "result.kind": { grant_id: "grant-1", resource_id: "run-1", resource_type: "ai_run", feature_id: "mail", created_at: BEFORE, input: null, result: { kind: "image" } } },
    closed: {
      resource_type: unreadable(KIND_OF_RESPONSE), retention_days: unreadable(ONE_SUPPORT_VIEW), "pending_retention.days": unreadable(ONE_SUPPORT_VIEW),
      "ai_keys.anthropic": unreadable(ONE_SUPPORT_VIEW), "ai_keys.google": unreadable(ONE_SUPPORT_VIEW), "result.kind": unreadable(ONE_SUPPORT_VIEW),
    },
  },
  [`${CONTRACTS}/retention.ts#decodeRetentionPolicy`]: {
    read: contracts.decodeRetentionPolicy,
    sample: { organization_id: GARDEN, data_type: "conversation", days: 365, options: [30, 90, 180, 365, 730], pending: { days: 90, effective_at: AFTER, requested_at: BEFORE }, can_change: true },
    closed: {
      data_type: unreadable(KIND_OF_RESPONSE), days: unreadable(RETENTION_NOW), "pending.days": unreadable(RETENTION_NOW),
      "options[]": skipsEntry("知らない日数だけを選べなくし、いまの設定と知っている選択肢を残す"),
    },
  },
  [`${CONTRACTS}/two-factor.ts#isTwoFactorRequiredResponse`]: { read: accepted(contracts.isTwoFactorRequiredResponse), sample: { status: "two_factor_required" }, closed: { status: unreadable(KIND_OF_RESPONSE) } },
  [`${CONTRACTS}/two-factor.ts#isTwoFactorEnrollmentResponse`]: {
    read: accepted(contracts.isTwoFactorEnrollmentResponse),
    sample: { status: "confirmation_required", totpUri: "otpauth://totp/minori", recoveryCodes: Array.from({ length: contracts.TWO_FACTOR_LIMITS.recoveryCodeCount }, () => "ABCDE-FGHIJ") },
    closed: { status: unreadable("二段階認証を設定できたかを、決めつけて伝えない") },
  },
  [`${CONTRACTS}/two-factor.ts#isTwoFactorDisabledResponse`]: { read: accepted(contracts.isTwoFactorDisabledResponse), sample: { status: "disabled" }, closed: { status: unreadable("二段階認証を解除できたかを、決めつけて伝えない") } },
  [`${CONTRACTS}/usage.ts#decodeOrganizationUsage`]: {
    read: contracts.decodeOrganizationUsage, sample: USAGE,
    closed: {
      data_state: showsAs("unknown", "明細は残して見せる。明細がないときは「使われていない」と決めつけず、表示できないと伝える"),
      "cost_lines.reached": showsAs(null, "知らない段階の知らせは出さない。金額と上限は残す"),
    },
  },
  [`${CONTRACTS}/index.ts#isRegistrationAcceptedResponse`]: {
    read: accepted(contracts.isRegistrationAcceptedResponse), sample: { status: "verification_required", emailDelivery: "email", resendAvailable: true, message: "確認メールを送りました。" },
    closed: { status: unreadable(KIND_OF_RESPONSE), emailDelivery: unreadable("確認メールが届くかどうかを、決めつけて案内しない") },
  },
  [`${CONTRACTS}/index.ts#isEmailVerificationResponse`]: { read: accepted(contracts.isEmailVerificationResponse), sample: { status: "verified", continueTo: "/" }, closed: { status: unreadable("確認できたと分かるときだけ、次の画面へ進める") } },
  ...Object.fromEntries([
    `${CONTRACTS}/index.ts#isPublicApiError`, `${CONTRACTS}/feedback.ts#isFeedbackResponse`, `${CONTRACTS}/retention.ts#decodeRetentionPreview`, `${CONTRACTS}/retention.ts#decodeRetentionChange`,
    `${CONTRACTS}/retention.ts#decodeRetentionCancellation`, `${CONTRACTS}/support-access.ts#isCreatedSupportGrant`, `${CONTRACTS}/support-access.ts#isSupportGrantRevocation`,
    `${CONTRACTS}/two-factor.ts#isTwoFactorStatusResponse`, `${CONTRACTS}/cost-lines.ts#decodeChangedCostLines`, `${SCREENS}/ai-results/model.ts#parseAiRunDetail`, `${SCREENS}/file-upload/model.ts#parseGrant`,
  ].map((reader) => [reader, { closed: {} }])),
};

const inputsOf = (...features) => features.map(([file, name]) => `${CONTRACTS}/${file}.ts#parse${name}Input`);

const OTHER_READERS = [
  ["人が入力した値の確かめ。送る前に画面が見るもので、応答ではない", [
    ...inputsOf(["asobi", "Asobi"], ["denwa", "Denwa"], ["ehon", "Ehon"], ["geki", "Geki"], ["hattatsu", "Hattatsu"], ["hiyari", "Hiyari"], ["illust", "Illust"], ["kotoba", "Kotoba"], ["mail-reply", "Mail"], ["nurie", "Nurie"], ["otayori", "Otayori"], ["seisaku", "Seisaku"], ["youroku", "Youroku"]),
    `${CONTRACTS}/two-factor.ts#validateTotpCodeInput`, `${CONTRACTS}/two-factor.ts#validateRecoveryCodeInput`, `${CONTRACTS}/cost-lines.ts#parseCostLines`, `${CONTRACTS}/ai-keys.ts#decodeAiKeyRegistration`,
    `${CONTRACTS}/support-access.ts#validateSupportGrantInput`, `${CONTRACTS}/organization-applications.ts#validateOrganizationApplicationInput`, `${CONTRACTS}/organization-applications.ts#validateRejectionReason`,
    `${CONTRACTS}/ops.ts#validateOpsChangeReason`, `${CONTRACTS}/ops.ts#validateOpsQuotaGrantInput`, `${CONTRACTS}/index.ts#validateSignInInput`, `${CONTRACTS}/index.ts#validateRegistrationInput`, `${SCREENS}/invitations/model.ts#parseManagementRole`,
  ]],
  ["断りの応答の番号を見て、出す文を選ぶ。知らない番号は、どれにも当てはめずに「できなかった」と伝える", [
    `${SCREENS}/organization-http.ts#matchedAcceptanceRejection`, `${SCREENS}/organization-http.ts#unmatchedAcceptanceRejection`, `${SCREENS}/garden-applications/model.ts#refusal`, `${SCREENS}/support-access/model.ts#refusal`,
    `${SCREENS}/retention/model.ts#rejectionCodeOf`, `${SCREENS}/invitations/accept.ts#conflictState`, `${SCREENS}/file-upload/model.ts#responseField`,
  ]],
  ["送る本文やヘッダーを組み立てる。応答を読む関数は引数で受け取るので、その関数のほうが表にある", [
    `${SCREENS}/organization-http.ts#organizationHeaders`, `${SCREENS}/api-mutation.ts#jsonMutationInit`, `${SCREENS}/invitations/model.ts#postMutation`, `${SCREENS}/ops/model.ts#postOpsChange`, `${SCREENS}/two-factor/model.ts#send`,
  ]],
  ["画面の中の値（例外・保存した設定・画面の移動の記録・iOS の部品の返事）を見る。API の応答ではない", [
    `${SCREENS}/platform/api-fetch.ts#bridgeResponse`, `${SCREENS}/app-shell-model.ts#normalizeTheme`, `${SCREENS}/offline-lifecycle.ts#errorCode`, `${SCREENS}/client-errors/model.ts#classifyClientError`, `${SCREENS}/client-errors/model.ts#classifyRouteError`,
    `${SCREENS}/shared-artifacts/model.ts#readError`, `${SCREENS}/shared-artifacts/model.ts#revokeError`, `${SCREENS}/app-navigation.ts#readNavOrigin`,
  ]],
  ["形を1段だけ見る部品。読み取った結果の印や、表にある読み取りの中で使う", [`${CONTRACTS}/record.ts#isRecord`, `${SCREENS}/ai-results/model.ts#isAiRunIdentityMismatch`]],
];

export const NOT_RESPONSES = new Map(OTHER_READERS.flatMap(([why, readers]) => readers.map((reader) => [reader, why])));

export const READ_IN_PLACE = new Map([
  [`${SCREENS}/text-generation/client.ts#publication`, "機能の一覧から、開いている App の行だけを見る。知らない App の行は読み飛ばす"],
  [`${SCREENS}/text-generation/client.ts#submit`, "受付の番号だけを見る。決まった一覧の値は使わない"],
  [`${SCREENS}/text-generation/client.ts#versions`, "下書きの版の番号と文章だけを見る。決まった一覧の値は使わない"],
  [`${SCREENS}/invitations/accept.ts#acceptInvitation`, "園の番号と、再送だったかどうかだけを見る。決まった一覧の値は使わない"],
  [`${SCREENS}/invitations/model.ts#readErrorBody`, "断りの応答の番号を見て文を選ぶ。知らない番号は「できなかった」と伝える"],
  [`${SCREENS}/garden-selection.ts#parse`, "端末に保存した園の選択。API の応答ではない"],
  [`${SCREENS}/text-generation/hooks.ts#send`, "送る前に画面が組み立てた入力。API の応答ではない"],
  [`${SCREENS}/text-generation/compose-definition.ts#textDraftValue`, "端末に保存した入力の下書き。API の応答ではない"],
  [`${SCREENS}/platform/native-app.ts#isInsideNativeApp`, "iOS の中かどうかの印。API の応答ではない"],
]);
