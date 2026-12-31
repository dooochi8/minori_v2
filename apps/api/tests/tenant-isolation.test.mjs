import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import test from "node:test";

import { CONSENT_REQUIRED_CODE, CURRENT_CONSENT_VERSIONS as consents, publishFeatures, SUPPORT_VIEW_CONSENT_VERSION } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { createDurableAiRepository } from "../dist/domain/ai/persistence.js";
import { INVITATION_RESEND_INTERVAL_MS } from "../dist/domain/tenancy/invitation-service.js";
import { providerReplies, randomEncryptionKey } from "./helpers/ai-keys-fixture.mjs";
import { externalAiConsentStatement } from "./helpers/external-ai-consent.mjs";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";
import { grantOperatorStatement } from "./helpers/platform-operator.mjs";
import { nextSourceAddress } from "./helpers/source-address.mjs";

const origin = "http://minori.test";
const apiPrefix = "/api/v1";
const gardenA = "garden-tenant-a";
const gardenB = "garden-tenant-b";
const sessionCookieName = "better-auth.session_token";
const deniedStatuses = [403, 404];
const preRouteCodes = [CONSENT_REQUIRED_CODE, "UNTRUSTED_ORIGIN", "VERIFIED_SESSION_REQUIRED", "INVALID_REQUEST"];
const gardenBActors = ["owner", "member", "invitee"];
const expectations = ["denied", "ownGardensOnly"];
const rowFields = ["route", "actor", "expect", "organizationByHeader", "consumesSharedResource", "replayKey", "request"];
const tableLocation = "apps/api/tests/tenant-isolation.test.mjs の tenantRoutes";
const syntheticR2Bindings = {
  FILE_UPLOAD_ACCOUNT_ID: "a".repeat(32),
  FILE_UPLOAD_BUCKET_NAME: "synthetic-local-files",
  FILE_UPLOAD_ACCESS_KEY_ID: "b".repeat(32),
  FILE_UPLOAD_SECRET_ACCESS_KEY: "c".repeat(64),
  FILE_UPLOAD_FEATURES: "unlimited",
};
const mailAcceptance = {
  providerId: "synthetic-provider", modelId: "synthetic-model", userCreditUnit: "generation_credit",
  reservedUserCredits: 1, reservedProviderCostJpyMicros: 1,
  userCreditLimit: 100, providerCostJpyMicrosLimit: 10_000,
  validateInput: (input) => Object.keys(input).length === 1 && typeof input.message === "string" && input.message.length > 0,
};

const wildcardRouteCounts = new Map([
  ["ALL /api/*", 3],
  ["ALL /api/v1/*", 2],
  ["ALL /api/auth/*", 1],
  ["ALL /api/auth/organization/*", 1],
]);

const exemptRoutes = new Map([
  ["ALL /api/*", "復旧作業中に全体を止める前処理、iOS の Native HTTP Bridge の送信元の判定（Bearer は iOS の印つきの要求だけ。native-bridge-auth.test.mjs で試す）、iOS の版の下限の前処理（どれも園に結び付かない。maintenance-mode.test.mjs・ios-release-gate.test.mjs で試し、数は wildcardRouteCounts で固定。メンテナンスが先に返る順は ios-release-gate.test.mjs の復旧作業中の試験が守る）"],
  ["ALL /api/v1/*", "同意の確認と文書 API の前処理（個々のルートは表で試す。数は wildcardRouteCounts で固定）"],
  ["ALL /api/auth/*", "Better Auth の残りの入口。いまは使えない応答だけを返す"],
  ["ALL /api/auth/organization/*", "Better Auth の園 API の入口は閉じている（主試験で 404 と園B の値が出ないことを確かめる）"],
  ["GET /api/health", "園に結び付かない死活確認"],
  ["POST /api/v1/client-errors", "園に結び付かない、画面のエラーの日ごとの件数（HIRANO-786）。利用者は送信回数の上限のための鍵つき HMAC でだけ数える（HIRANO-792）"],
  ["POST /api/auth/sign-up/email", "園に属する前の本人の登録"],
  ["POST /api/auth/send-verification-email", "本人のメール確認"],
  ["POST /api/auth/verify-email", "本人のメール確認"],
  ["GET /api/auth/verify-email", "本人のメール確認"],
  ["HEAD /api/auth/verify-email", "本人のメール確認"],
  ["POST /api/auth/sign-in/email", "本人のログイン"],
  ["GET /api/auth/get-session", "本人のセッション"],
  ["POST /api/auth/session/activity", "本人のセッション"],
  ["POST /api/auth/revoke-all", "本人のセッション"],
  ["POST /api/auth/sign-out", "本人のセッション"],
  ["GET /api/auth/two-factor/status", "本人の2段階認証の状態"],
  ["POST /api/auth/two-factor/enable", "本人の2段階認証の設定（再認証つき）"],
  ["POST /api/auth/two-factor/confirm", "本人の2段階認証の設定"],
  ["POST /api/auth/two-factor/disable", "本人の2段階認証の解除（再認証つき）"],
  ["POST /api/auth/two-factor/verify-totp", "本人のログインの2段階目"],
  ["POST /api/auth/two-factor/verify-recovery-code", "本人のログインの2段階目"],
  ["GET /api/v1/deletion-requests", "本人のアカウント削除の依頼だけを返す"],
  ["POST /api/v1/deletion-requests", "本人のアカウントだけを削除の対象にする（他人の ID は 403、apps/api/tests/account-deletion.test.mjs で試す）"],
  ["POST /api/v1/deletion-requests/:requestId/cancel", "本人の依頼だけを取り消す（他人の依頼は 404 と同じ扱い）"],
  ["GET /api/v1/consents", "本人の同意だけを返す（他人の同意の取消は consents/:consentId/withdraw の行で試す）"],
  ["POST /api/v1/consents", "本人の同意を記録する"],
  ["GET /api/v1/user-preferences/home-apps", "本人のホームのお気に入りだけを返す。園に結び付かない（他人の設定を読めないことは home-app-preferences.test.mjs で試す）"],
  ["PUT /api/v1/user-preferences/home-apps", "本人のホームのお気に入りだけを書き換える。園に結び付かない（他人の設定を書けないことは home-app-preferences.test.mjs で試す）"],
  ["PUT /api/v1/ops/chat-run-trials/:trialId", "園に結び付かない、開発環境の運営者だけの試し（HIRANO-872）。運営者以外と本番には 404（chat-run-trial.test.mjs で試す）"],
  ["GET /api/v1/ops/chat-run-trials/:trialId/partial", "園に結び付かない、開発環境の運営者が自分で始めた試しだけを返す（chat-run-trial.test.mjs で試す）"],
  ["GET /api/v1/features", "園に結び付かない公開の機能一覧"],
  ["GET /api/v1/ops/overview", "運営者表の本人だけが読む運営画面。園の owner・admin・一般には 404（ops-overview.test.mjs と T-LOG-01 で試す）"],
  ["GET /api/v1/organization-applications", "本人の園の新設申請だけを返す。園に結び付かない（organization-applications.test.mjs で試す）"],
  ["POST /api/v1/organization-applications", "本人の名前で園の新設を申請する。園に結び付かない（organization-applications.test.mjs で試す）"],
  ["GET /api/v1/ops/organization-applications", "運営者表の本人だけが読む申請の一覧。運営者以外には 404（organization-applications.test.mjs で試す）"],
  ["POST /api/v1/ops/organization-applications/:applicationId/approve", "運営者だけが承認し、申請者を owner にした園を作る。運営者以外には 404（organization-applications.test.mjs で試す）"],
  ["POST /api/v1/ops/organization-applications/:applicationId/reject", "運営者だけが理由つきで却下する。運営者以外には 404（organization-applications.test.mjs で試す）"],
  ["POST /api/v1/ops/organizations/:organizationId/features/:featureId/suspend", "運営者だけが園の AI App を理由つきで止める。園の owner・admin・一般には 404（ops-feature-suspensions.test.mjs で試す）"],
  ["POST /api/v1/ops/organizations/:organizationId/features/:featureId/resume", "運営者だけが止めた AI App を理由つきで戻す。園の owner・admin・一般には 404（ops-feature-suspensions.test.mjs で試す）"],
  ["POST /api/v1/ops/organizations/:organizationId/features/:featureId/quota-grants", "運営者だけが園の AI App に一時追加枠を理由つきで付ける。園の owner・admin・一般には 404（ops-quota-grants.test.mjs で試す）"],
  ["POST /api/v1/ops/organizations/:organizationId/quota-grants/:grantId/revoke", "運営者だけが一時追加枠を理由つきで取り消す。園の owner・admin・一般には 404（ops-quota-grants.test.mjs で試す）"],
  ["GET /api/v1/ops/support-access-grants", "運営者表の本人だけが、自分あての閲覧の許可を見る。園の owner・admin・一般には 404（support-access-view.test.mjs で試す）"],
  ["GET /api/v1/ops/support-access-grants/:grantId/resources/:resourceId", "運営者表の本人だけが、許可された対象を開く。範囲外の ID は 404（support-access-view.test.mjs で試す）"],
  ["GET /api/v1/ops/support-access-grants/:grantId/resources/:resourceId/image", "運営者表の本人だけが、許可された画像を開く。範囲外の ID は 404（support-access-view.test.mjs で試す）"],
]);

const orgHeader = (organizationId) => ({ "x-minori-organization-id": organizationId });
const uploadBody = (resources) => ({ feature_id: "unlimited", filename: `${resources.marker}.png`, mime_type: "image/png", size_bytes: resources.png.byteLength });
const aiRunBody = (resources) => ({ feature_id: "mail", input: { message: resources.marker } });

const tenantRoutes = [
  {
    route: "GET /api/v1/organizations", actor: "owner", expect: "ownGardensOnly",
    request: () => ({ path: "/organizations" }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/members", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/members` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/management/members", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/management/members` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/invitations", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/invitations` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/usage", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/usage` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/retention-policy", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/retention-policy` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/support-access-grants", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/support-access-grants` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/ai-keys", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/ai-keys` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/shared-artifacts", actor: "owner", expect: "denied", organizationByHeader: true,
    request: () => ({ path: `/organizations/${gardenB}/shared-artifacts` }),
  },
  {
    route: "GET /api/v1/organizations/:organizationId/ai-runs", actor: "owner", expect: "denied",
    request: () => ({ path: `/organizations/${gardenB}/ai-runs` }),
  },
  {
    route: "GET /api/v1/ai-runs/:runId", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/ai-runs/${resources.runId}` }),
  },
  {
    route: "GET /api/v1/ai-runs/:runId/events", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/ai-runs/${resources.runId}/events` }),
  },
  {
    route: "GET /api/v1/files/:fileId/content", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/files/${resources.fileId}/content` }),
  },
  {
    route: "GET /api/v1/artifacts/:artifactId", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources) => ({ path: `/artifacts/${resources.artifactId}` }),
  },
  {
    route: "GET /api/v1/drafts/:draftId", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources) => ({ path: `/drafts/${resources.draftId}` }),
  },
  {
    route: "GET /api/v1/drafts/:draftId/versions", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources) => ({ path: `/drafts/${resources.draftId}/versions` }),
  },
  {
    route: "GET /api/v1/shared-artifacts/:shareId", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources) => ({ path: `/shared-artifacts/${resources.shareId}` }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/retention-policy/preview", actor: "owner", expect: "denied",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy/preview`, key, body: { data_type: "conversation", days: 30 } }),
  },
  {
    route: "PUT /api/v1/organizations/:organizationId/cost-lines", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/organizations/${gardenB}/cost-lines`, method: "PUT", body: { warning_jpy: 500, stop_jpy: 2_000, expected_version: resources.costLinesVersion } }),
  },
  {
    route: "PUT /api/v1/organizations/:organizationId/ai-keys/:provider", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/organizations/${gardenB}/ai-keys/anthropic`, method: "PUT", body: { password: resources.actorPassword, api_key: "synthetic-replacement-key", expected_credential_id: resources.aiKeyId } }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/ai-keys/:provider/recheck", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/organizations/${gardenB}/ai-keys/anthropic/recheck`, body: { expected_credential_id: resources.aiKeyId } }),
  },
  {
    route: "PATCH /api/v1/organizations/:organizationId/retention-policy", actor: "owner", expect: "denied",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy`, key, body: { data_type: "conversation", days: 30 } }),
  },
  {
    route: "DELETE /api/v1/organizations/:organizationId/retention-policy/pending", actor: "owner", expect: "denied",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/retention-policy/pending`, key }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/invitations", actor: "owner", expect: "denied",
    request: (_resources, key) => ({ path: `/organizations/${gardenB}/invitations`, key, body: { email: `tenant-b-new-${key}@example.test`, role: "member" } }),
  },
  {
    route: "POST /api/v1/invitations/:invitationId/resend", actor: "owner", expect: "denied",
    request: (resources, key) => ({ path: `/invitations/${resources.resendInvitationId}/resend`, key }),
  },
  {
    route: "POST /api/v1/invitations/:invitationId/accept", actor: "invitee", expect: "denied",
    request: (resources, key) => ({ path: `/invitations/${resources.acceptInvitationId}/accept`, key, body: { token: resources.acceptInvitationToken } }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/uploads", actor: "owner", expect: "denied", replayKey: "seed-upload-ready-0001",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/uploads`, key, body: uploadBody(resources) }),
  },
  {
    route: "POST /api/v1/files/:fileId/complete", actor: "owner", expect: "denied",
    request: (resources, key) => ({ path: `/files/${resources.pendingFileId}/complete`, key }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/ai-runs", actor: "owner", expect: "denied", replayKey: "seed-ai-run-0001",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/ai-runs`, key, body: aiRunBody(resources) }),
  },
  {
    route: "PATCH /api/v1/ai-runs/:runId", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/ai-runs/${resources.runId}`, body: { title: resources.marker, pinned: true, archived: true } }),
  },
  {
    route: "POST /api/v1/feedback", actor: "owner", expect: "denied",
    request: (resources, key) => ({ path: "/feedback", key, body: { run_id: resources.runId, rating: -1 } }),
  },
  {
    route: "POST /api/v1/ai-runs/:runId/regenerations", actor: "owner", expect: "denied",
    request: (resources, key) => ({ path: `/ai-runs/${resources.runId}/regenerations`, key, body: {} }),
  },
  {
    route: "POST /api/v1/artifacts/:artifactId/drafts", actor: "owner", expect: "denied", organizationByHeader: true, replayKey: "seed-draft-create-0001",
    request: (resources, key) => ({ path: `/artifacts/${resources.artifactId}/drafts`, key }),
  },
  {
    route: "PUT /api/v1/drafts/:draftId", actor: "owner", expect: "denied", organizationByHeader: true, replayKey: "seed-draft-version-0001",
    request: (resources, key) => ({ path: `/drafts/${resources.draftId}`, key, body: { expected_revision: resources.draftRevision, text: resources.draftText, create_version: true } }),
  },
  {
    route: "POST /api/v1/drafts/:draftId/versions/:version/restore", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources, key) => ({ path: `/drafts/${resources.draftId}/versions/${resources.draftVersion}/restore`, key, body: { expected_revision: resources.draftRevision } }),
  },
  {
    route: "POST /api/v1/artifacts/:artifactId/shares", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources, key) => ({ path: `/artifacts/${resources.artifactId}/shares`, key, body: { visibility: "organization", draft_revision: resources.draftRevision, draft_id: resources.draftId } }),
  },
  {
    route: "POST /api/v1/usage-events", actor: "owner", expect: "denied", organizationByHeader: true,
    request: (resources) => ({ path: "/usage-events", body: { event: "copy", artifact_id: resources.artifactId } }),
  },
  {
    route: "PATCH /api/v1/organizations/:organizationId/members/:membershipId/role", actor: "owner", expect: "denied",
    request: (resources, key) => ({ path: `/organizations/${gardenB}/members/${resources.memberMembershipId}/role`, body: { role: "admin", operationId: `operation-${key}` } }),
  },
  {
    route: "POST /api/v1/consents/:consentId/withdraw", actor: "member", expect: "denied",
    request: (resources, key) => ({ path: `/consents/${resources.memberConsentId}/withdraw`, key, body: {} }),
  },
  {
    route: "POST /api/v1/ai-runs/:runId/cancel", actor: "owner", expect: "denied", consumesSharedResource: true,
    request: (resources, key) => ({ path: `/ai-runs/${resources.queuedRunId}/cancel`, key, body: {} }),
  },
  {
    route: "DELETE /api/v1/shared-artifacts/:shareId", actor: "owner", expect: "denied", organizationByHeader: true, consumesSharedResource: true,
    request: (resources, key) => ({ path: `/shared-artifacts/${resources.shareId}`, key, body: {} }),
  },
  {
    route: "POST /api/v1/exports", actor: "owner", expect: "denied", replayKey: "seed-export-create-0001",
    request: (resources, key) => ({ path: "/exports", key, body: { organization_id: gardenB, scope: "organization_management", format: "json" } }),
  },
  {
    route: "POST /api/v1/support-access-grants", actor: "owner", expect: "denied", replayKey: "seed-support-grant-0001",
    request: (resources, key) => ({ path: "/support-access-grants", key, body: resources.supportGrantRequest }),
  },
  {
    route: "DELETE /api/v1/support-access-grants/:grantId", actor: "owner", expect: "denied", consumesSharedResource: true,
    request: (resources, key) => ({ path: `/support-access-grants/${resources.supportGrantId}`, key }),
  },
  {
    route: "GET /api/v1/exports/:exportId", actor: "owner", expect: "denied",
    request: (resources) => ({ path: `/exports/${resources.exportId}` }),
  },
  {
    route: "DELETE /api/v1/invitations/:invitationId", actor: "owner", expect: "denied", consumesSharedResource: true,
    request: (resources, key) => ({ path: `/invitations/${resources.resendInvitationId}`, key }),
  },
  {
    route: "POST /api/v1/organizations/:organizationId/ai-keys/:provider/deletion", actor: "owner", expect: "denied", consumesSharedResource: true,
    request: (resources) => ({ path: `/organizations/${gardenB}/ai-keys/anthropic/deletion`, body: { password: resources.actorPassword, expected_credential_id: resources.aiKeyId } }),
  },
  {
    route: "DELETE /api/v1/organizations/:organizationId/members/:membershipId", actor: "owner", expect: "denied", consumesSharedResource: true,
    request: (resources, key) => ({ path: `/organizations/${gardenB}/members/${resources.memberMembershipId}`, body: { operationId: `operation-${key}` } }),
  },
];

function routeKeyCounts(routes) {
  const counts = new Map();
  for (const route of routes) counts.set(`${route.method} ${route.path}`, (counts.get(`${route.method} ${route.path}`) ?? 0) + 1);
  return counts;
}

function uncoveredRoutes(keys, table, exempt) {
  const listed = new Set([...table.map((entry) => entry.route), ...exempt.keys()]);
  return keys.filter((key) => !listed.has(key)).map((key) =>
    `${key} が他園の拒否の表にない。園に結び付くなら ${tableLocation} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`);
}

function malformedRows(table) {
  const problems = [];
  for (const entry of table) {
    const unknown = Object.keys(entry).filter((field) => !rowFields.includes(field));
    if (unknown.length > 0) problems.push(`${entry.route} に知らない項目がある: ${unknown.join(", ")}（使える項目: ${rowFields.join(", ")}）`);
    if (!gardenBActors.includes(entry.actor)) problems.push(`${entry.route} の actor は ${gardenBActors.join("・")} のどれか`);
    if (!expectations.includes(entry.expect)) problems.push(`${entry.route} の expect は ${expectations.join("・")} のどれか`);
    if (typeof entry.request !== "function") problems.push(`${entry.route} に request がない`);
  }
  return problems;
}

function rowKey(prefix, index) {
  return `${prefix}-${String(index).padStart(4, "0")}`;
}

function pngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, "ascii");
  data.copy(chunk, 8);
  let crc = 0xffffffff;
  for (const byte of chunk.subarray(4, 8 + data.length)) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
}

function validPng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.from([0, 12, 34, 56, 255]))),
    pngChunk("IEND", Buffer.alloc(0)),
  ]));
}

async function createFixture(t, extendApp) {
  const { database, bucket } = await createMigratedLocalStorage(t, "tenant-isolation");
  const verificationDeliveries = [];
  const invitationDeliveries = [];
  const app = createApp(
    { sendVerificationEmail: async (delivery) => verificationDeliveries.push(delivery) },
    {
      featureManifest: publishFeatures(["mail"]),
      aiAcceptance: { features: { mail: mailAcceptance } },
      invitations: { deliverInvitation: async (delivery) => invitationDeliveries.push(delivery) },
      aiKeys: { fetchProvider: async () => providerReplies.anthropicConfirmed() },
    },
  );
  extendApp?.(app);
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: "test-only-tenant-isolation-secret-at-least-thirty-two-characters",
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
    AI_KEY_ENCRYPTION_KEY_V1: randomEncryptionKey(),
    ...syntheticR2Bindings,
  };
  const password = `tenant-isolation-password-${crypto.randomUUID()}`;
  async function call(path, { method, body, cookie, key, headers: extraHeaders = {} } = {}) {
    const headers = new Headers({ "cf-connecting-ip": nextSourceAddress(), ...extraHeaders });
    headers.set("origin", origin);
    if (body !== undefined) headers.set("content-type", "application/json");
    if (cookie) headers.set("cookie", cookie);
    if (key) headers.set("idempotency-key", key);
    return app.request(new Request(`${origin}${path}`, {
      method: method ?? (body !== undefined ? "POST" : "GET"),
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }), undefined, bindings);
  }
  async function register(email, name) {
    assert.equal((await call("/api/auth/sign-up/email", { body: { name, email, password, consents } })).status, 202);
    const token = new URL(verificationDeliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const signedIn = await call("/api/auth/sign-in/email", { body: { email, password } });
    assert.equal(signedIn.status, 200);
    const cookie = signedIn.headers.getSetCookie().map((header) => header.split(";")[0]).find((pair) => pair.startsWith(`${sessionCookieName}=`));
    assert.ok(cookie);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    await externalAiConsentStatement(database, user.id).run();
    return { userId: user.id, cookie, email, name };
  }
  return { app, database, bucket, call, register, invitationDeliveries, password };
}

async function createGarden(database, organizationId, ownerUserId) {
  const now = Date.now();
  const memberId = `${organizationId}-${ownerUserId}`;
  await database.batch([
    database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(organizationId, `${organizationId} 表示名`, organizationId, now),
    database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(organizationId, now, now),
    database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, 'owner', ?)").bind(memberId, organizationId, ownerUserId, now),
    database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(memberId, organizationId, ownerUserId, now, now),
  ]);
}

async function finishRun(database, runId, organizationId, userId, content) {
  const repository = createDurableAiRepository(database);
  const dispatchKey = `${runId}:attempt:1`;
  const now = new Date().toISOString();
  const claim = await repository.claimDispatch({ dispatchKey, now, leaseDurationMs: 120_000 });
  assert.ok(claim);
  const attempt = await database.prepare("SELECT id FROM ai_attempts WHERE run_id=?").bind(runId).first();
  const providerRequestId = `synthetic-tenant-${runId}`;
  const providerUsage = { status: "known", cost: {
    providerId: "synthetic-provider", modelId: "synthetic-model", currency: "JPY",
    pricingVersion: "synthetic-v1", fxVersion: "synthetic-fx", fxNumeratorJpyMicros: 1, fxDenominatorNativeMicros: 1,
    usageLines: [{ unitType: "output_token", quantity: 1, rateNumeratorNativeMicros: 1, rateDenominatorUnits: 1 }],
    nativeCostMicros: 1, jpyCostMicros: 1,
  } };
  const resultReference = `result-${runId}`;
  assert.equal(await repository.finalizeDispatch({
    dispatchKey, claimToken: claim.claimToken, now, providerRequestId,
    outcome: { kind: "completed", code: null },
    result: { reference: resultReference, content, retentionExpiresAt: new Date(Date.now() + 86_400_000).toISOString() },
    usageEvent: {
      organizationId, userId, featureId: "mail", runId, attemptId: attempt.id, providerRequestId, occurredAt: now, providerUsage,
      type: "settle", sourceEventKey: `result-settle:${runId}`, consumedUserCredits: 1,
    },
  }), true);
  return resultReference;
}

async function expectJson(response, expected, label) {
  const text = await response.text();
  assert.equal(response.status, expected, `${label}: ${text}`);
  return JSON.parse(text);
}

async function inviteAndAccept(fixture, owner, invitee, key, role) {
  const created = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: owner.cookie, key, body: { email: invitee.email, role },
  }), 201, "園B の招待");
  const token = fixture.invitationDeliveries.at(-1).token;
  await expectJson(await fixture.call(`${apiPrefix}/invitations/${created.id}/accept`, {
    cookie: invitee.cookie, key: `${key}-accept`, body: { token },
  }), 200, "園B の招待の受け入れ");
  return (await fixture.database.prepare("SELECT id FROM member WHERE user_id=? AND organization_id=?").bind(invitee.userId, gardenB).first()).id;
}

async function uploadReadyFile(fixture, actor, resources, key) {
  const created = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/uploads`, {
    cookie: actor.cookie, key, body: uploadBody(resources),
  }), 201, "園B のアップロード");
  const objectKey = decodeURIComponent(new URL(created.upload_url).pathname.slice(`/${syntheticR2Bindings.FILE_UPLOAD_BUCKET_NAME}/`.length));
  await fixture.bucket.put(objectKey, resources.png, { httpMetadata: { contentType: "image/png" } });
  return created.file_id;
}

async function createDocuments(fixture, actor, resources, keyPrefix) {
  const runId = (await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/ai-runs`, {
    cookie: actor.cookie, key: `${keyPrefix}-ai-run-0001`, body: aiRunBody(resources),
  }), 202, "園B の AI 実行")).run_id;
  const resultText = JSON.stringify({ subject: `${resources.marker} 件名`, body: `${resources.marker} 本文` });
  const artifactId = await finishRun(fixture.database, runId, gardenB, actor.userId, resultText);
  const queuedRunId = (await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/ai-runs`, {
    cookie: actor.cookie, key: `${keyPrefix}-ai-run-queued-0001`, body: aiRunBody(resources),
  }), 202, "園B の生成中の AI 実行")).run_id;
  const draft = await expectJson(await fixture.call(`${apiPrefix}/artifacts/${artifactId}/drafts`, {
    cookie: actor.cookie, key: `${keyPrefix}-draft-create-0001`, headers: orgHeader(gardenB), method: "POST",
  }), 201, "園B の下書き");
  const versioned = await expectJson(await fixture.call(`${apiPrefix}/drafts/${draft.id}`, {
    cookie: actor.cookie, key: `${keyPrefix}-draft-version-0001`, method: "PUT", headers: orgHeader(gardenB),
    body: { expected_revision: draft.revision, text: resources.draftText, create_version: true },
  }), 200, "園B の下書きの版");
  const versions = await expectJson(await fixture.call(`${apiPrefix}/drafts/${draft.id}/versions`, { cookie: actor.cookie, headers: orgHeader(gardenB) }), 200, "園B の版の一覧");
  const share = await expectJson(await fixture.call(`${apiPrefix}/artifacts/${artifactId}/shares`, {
    cookie: actor.cookie, key: `${keyPrefix}-share-create-0001`, headers: orgHeader(gardenB),
    body: { visibility: "organization", draft_revision: versioned.revision, draft_id: draft.id },
  }), 201, "園B の共有");
  return { runId, queuedRunId, artifactId, draftId: draft.id, draftRevision: versioned.revision, draftVersion: versions.items[0].version, shareId: share.id };
}

async function seedGardens(fixture) {
  const marker = `T-TENANT-01園B目印-${crypto.randomUUID()}`;
  const ownerB = await fixture.register("tenant-b-owner@example.test", `${marker}-園B owner`);
  const memberB = await fixture.register("tenant-b-member@example.test", `${marker}-園B member`);
  const inviteeB = await fixture.register("tenant-b-invitee@example.test", `${marker}-園B 招待先`);
  const actorA = await fixture.register("tenant-a-owner@example.test", "園A owner");
  await createGarden(fixture.database, gardenB, ownerB.userId);
  await createGarden(fixture.database, gardenA, actorA.userId);
  const memberMembershipId = await inviteAndAccept(fixture, ownerB, memberB, "seed-invite-member-0001", "member");

  const resendInvitation = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: ownerB.cookie, key: "seed-invite-resend-0001", body: { email: "tenant-b-pending@example.test", role: "member" },
  }), 201, "園B の保留中の招待");
  await fixture.database.prepare("UPDATE tenant_invitation_deliveries SET created_at_ms = created_at_ms - ? WHERE invitation_id = ?").bind(INVITATION_RESEND_INTERVAL_MS + 1, resendInvitation.id).run();
  const acceptInvitation = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/invitations`, {
    cookie: ownerB.cookie, key: "seed-invite-accept-0001", body: { email: inviteeB.email, role: "member" },
  }), 201, "園B の受け入れ前の招待");
  const acceptInvitationToken = fixture.invitationDeliveries.at(-1).token;

  const base = { marker, png: validPng(), draftText: JSON.stringify({ subject: `${marker} 版`, body: `${marker} 版の本文` }) };
  const fileId = await uploadReadyFile(fixture, ownerB, base, "seed-upload-ready-0001");
  await expectJson(await fixture.call(`${apiPrefix}/files/${fileId}/complete`, { cookie: ownerB.cookie, method: "POST", key: "seed-complete-0001" }), 200, "園B のファイル確定");
  const pendingFileId = await uploadReadyFile(fixture, ownerB, base, "seed-upload-pending-0001");
  const documents = await createDocuments(fixture, ownerB, base, "seed");
  const memberConsents = await expectJson(await fixture.call(`${apiPrefix}/consents`, { cookie: memberB.cookie }), 200, "園B member の同意");
  const exportId = (await expectJson(await fixture.call(`${apiPrefix}/exports`, {
    cookie: ownerB.cookie, key: "seed-export-create-0001", body: { organization_id: gardenB, scope: "organization_management", format: "json" },
  }), 202, "園B の書き出し")).id;

  const aiKeyId = (await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/ai-keys/anthropic`, {
    cookie: ownerB.cookie, method: "PUT",
    body: { password: fixture.password, api_key: "synthetic-garden-b-key", expected_credential_id: null },
  }), 200, "園B の API キー")).credential_id;

  await grantOperatorStatement(fixture.database, memberB.userId).run();
  const supportGrantRequest = {
    organization_id: gardenB, resource_type: "shared_artifact", resource_ids: [documents.shareId], operator_id: memberB.userId,
    reason: `${marker} 相談の内容`, expires_at: new Date(Date.now() + 86_400_000).toISOString(), consent_version: SUPPORT_VIEW_CONSENT_VERSION,
  };
  const supportGrantId = (await expectJson(await fixture.call(`${apiPrefix}/support-access-grants`, {
    cookie: ownerB.cookie, key: "seed-support-grant-0001", body: supportGrantRequest,
  }), 201, "園B の閲覧の許可")).grant_id;

  const resources = {
    ...base, ...documents, supportGrantRequest, supportGrantId, aiKeyId, actorPassword: fixture.password, fileId, pendingFileId, memberMembershipId, exportId, memberConsentId: memberConsents.consents[0].id,
    resendInvitationId: resendInvitation.id, acceptInvitationId: acceptInvitation.id, acceptInvitationToken,
  };
  const gardenBValues = [marker, ownerB.email, memberB.email, inviteeB.email, "tenant-b-pending@example.test", `${gardenB} 表示名`];
  const gardenBIds = [gardenB, ownerB.userId, memberB.userId, inviteeB.userId, fileId, pendingFileId, memberMembershipId,
    resources.memberConsentId, resendInvitation.id, acceptInvitation.id, documents.runId, documents.queuedRunId, documents.artifactId, documents.draftId, documents.shareId, exportId, aiKeyId, supportGrantId];
  return { actorA, actors: { owner: ownerB, member: memberB, invitee: inviteeB }, resources, gardenBValues, gardenBIds };
}

async function snapshot(database) {
  const tables = await database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*' AND name NOT GLOB 'd1_*'").all();
  const results = await database.batch(tables.results.map(({ name }) => database.prepare(`SELECT * FROM "${name}"`)));
  return new Map(tables.results.map(({ name }, index) => [name, new Set(results[index].results.map((row) => JSON.stringify(row)))]));
}

function changedRows(before, after, gardenBIds) {
  const changes = [];
  for (const [table, afterRows] of after) {
    const beforeRows = before.get(table) ?? new Set();
    const touched = [...afterRows].filter((row) => !beforeRows.has(row)).concat([...beforeRows].filter((row) => !afterRows.has(row)));
    for (const row of touched) {
      if (gardenBIds.some((id) => row.includes(id))) changes.push(`${table}: ${row}`);
    }
  }
  return changes;
}

function secretForms(value) {
  const encoded = encodeURIComponent(value);
  const ascii = JSON.stringify(value).slice(1, -1).replace(/[^\x20-\x7e]/gu, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  return [...new Set([
    value,
    encoded,
    encoded.replace(/%[0-9A-F]{2}/gu, (escape) => escape.toLowerCase()),
    JSON.stringify(value).slice(1, -1),
    ascii,
    Buffer.from(value).toString("base64"),
    Buffer.from(value).toString("base64url"),
  ])];
}

function orderedRoutes(table) {
  return [...table.filter((entry) => !entry.consumesSharedResource), ...table.filter((entry) => entry.consumesSharedResource)];
}

function routeRequest(entry, resources, key) {
  const [method, template] = entry.route.split(" ");
  const { path, body, key: idempotencyKey } = entry.request(resources, key);
  assert.equal(typeof path, "string", `${entry.route} の行に path がない`);
  const target = `${apiPrefix}${path}`;
  const pattern = new RegExp(`^${template.replace(/:[A-Za-z]+/gu, "[^/]+")}$`, "u");
  assert.match(target, pattern, `${entry.route} の行が別のパスを呼んでいる`);
  return { method, target, body, idempotencyKey };
}

function attackVariants(entry, key) {
  const headers = entry.organizationByHeader ? [gardenA, gardenB] : [gardenA];
  const variants = headers.map((headerOrganization) => ({ headerOrganization, key: `${key}-${headerOrganization}`, replayed: false }));
  return entry.replayKey ? [...variants, { headerOrganization: gardenA, key: entry.replayKey, replayed: true }] : variants;
}

function statusProblem(entry, response, body) {
  if (entry.expect === "ownGardensOnly") return response.status === 200 ? null : `200 を返す（実際 ${response.status}）`;
  if (!deniedStatuses.includes(response.status)) return `${response.status} を返した。403 か 404 にする`;
  if (body === null) return `${response.status} がルートの応答でない（どのルートにも当たっていない）`;
  if (preRouteCodes.includes(body.code)) return `ルートの認可より前の検査（${body.code}）で止まり、他園の拒否を試せていない`;
  return null;
}

async function attack(fixture, seed, entry, resources, cookie, key) {
  const problems = [];
  for (const variant of attackVariants(entry, key)) {
    const request = routeRequest(entry, resources, variant.key);
    const idempotencyKey = request.idempotencyKey === undefined ? undefined : variant.replayed ? variant.key : request.idempotencyKey;
    const at = { route: entry.route, call: `${request.method} ${request.target}`, headerOrganization: variant.headerOrganization, idempotencyKey };
    const before = await snapshot(fixture.database);
    const response = await fixture.call(request.target, { cookie, key: idempotencyKey, body: request.body, method: request.method, headers: orgHeader(variant.headerOrganization) });
    const text = await response.text();
    const body = (response.headers.get("content-type") ?? "").includes("application/json") ? JSON.parse(text) : null;
    const status = statusProblem(entry, response, body);
    if (status !== null) problems.push({ ...at, kind: "status", detail: status });
    const observed = `${[...response.headers].map(([name, value]) => `${name}: ${value}`).join("\n")}\n${text}`;
    const leakable = [
      ...seed.gardenBValues,
      ...seed.gardenBIds.filter((id) => !request.target.includes(id) && (entry.expect === "ownGardensOnly" || id !== gardenB)),
    ];
    for (const value of leakable) {
      if (secretForms(value).some((form) => observed.includes(form))) problems.push({ ...at, kind: "leak", detail: value });
    }
    for (const change of changedRows(before, await snapshot(fixture.database), seed.gardenBIds)) {
      problems.push({ ...at, kind: "rowChange", detail: change });
    }
  }
  return problems;
}

function formatProblems(problems) {
  const reasons = { status: "応答", leak: "応答に園B の値が出た", rowChange: "園B の行が変わった" };
  return problems.map((problem) => `${problem.route}（${problem.call}、園ヘッダー ${problem.headerOrganization}、冪等キー ${problem.idempotencyKey ?? "なし"}）: ${reasons[problem.kind]}: ${problem.detail}`).join("\n");
}

async function currentResources(fixture, seed) {
  const draft = await expectJson(await fixture.call(`${apiPrefix}/drafts/${seed.resources.draftId}`, { cookie: seed.actors.owner.cookie, headers: orgHeader(gardenB) }), 200, "園B の下書きの現在の版");
  const aiKeys = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/ai-keys`, { cookie: seed.actors.owner.cookie }), 200, "園B の API キーの状態");
  const aiKeyId = aiKeys.providers.find(({ provider }) => provider === "anthropic").credential_id;
  const usage = await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/usage`, { cookie: seed.actors.owner.cookie }), 200, "園B の月の額の今の版");
  return { ...seed.resources, draftRevision: draft.revision, aiKeyId, costLinesVersion: usage.cost_lines.version };
}

async function control(fixture, seed, entry, resources, key) {
  const { method, target, body, idempotencyKey } = routeRequest(entry, resources, key);
  const response = await fixture.call(target, { cookie: seed.actors[entry.actor].cookie, key: idempotencyKey, method, body, headers: orgHeader(gardenB) });
  const text = await response.text();
  assert.ok(response.status < 400, `対照: 園B の ${entry.actor} の ${entry.route} は成功する（実際 ${response.status} ${text}）。要求の形が正しいので、園A への 403/404 は他園の拒否による`);
}

async function joinGardenBThenLeave(fixture, seed) {
  const actor = seed.actorA;
  const membershipId = await inviteAndAccept(fixture, seed.actors.owner, actor, "switch-invite-a-0001", "admin");
  const listed = await expectJson(await fixture.call(`${apiPrefix}/organizations`, { cookie: actor.cookie }), 200, "両方に所属した本人の園一覧");
  assert.ok(JSON.stringify(listed).includes(gardenB), "所属中は園B が一覧に出る");
  const fileId = await uploadReadyFile(fixture, actor, seed.resources, "switch-upload-ready-0001");
  await expectJson(await fixture.call(`${apiPrefix}/files/${fileId}/complete`, { cookie: actor.cookie, method: "POST", key: "switch-complete-0001" }), 200, "所属中のファイル確定");
  const documents = await createDocuments(fixture, actor, seed.resources, "switch");
  for (const path of [
    `/organizations/${gardenB}/management/members`, `/ai-runs/${documents.runId}`, `/files/${fileId}/content`,
    `/drafts/${documents.draftId}`, `/shared-artifacts/${documents.shareId}`,
  ]) {
    assert.equal((await fixture.call(`${apiPrefix}${path}`, { cookie: actor.cookie, headers: orgHeader(gardenB) })).status, 200, `所属中の admin は ${path} を読める`);
  }
  await expectJson(await fixture.call(`${apiPrefix}/organizations/${gardenB}/members/${membershipId}`, {
    cookie: actor.cookie, method: "DELETE", body: { operationId: "operation-switch-leave-0001" },
  }), 200, "園B からの退園");
  return { membershipId, fileId, documents };
}

test("T-TENANT-01 表は main の全ルートを覆い、各行は決まった形で、園に結び付くルートは表か理由つきの除外のどちらかにある", () => {
  const counts = routeKeyCounts(createApp().routes);
  const keys = [...counts.keys()];
  assert.deepEqual(uncoveredRoutes(keys, tenantRoutes, exemptRoutes), []);
  assert.deepEqual([...tenantRoutes.map((entry) => entry.route), ...exemptRoutes.keys()].filter((key) => !counts.has(key)), [], "表に実在しないルートがある");
  assert.equal(new Set(tenantRoutes.map((entry) => entry.route)).size, tenantRoutes.length, "表に同じルートが2回ある");
  assert.deepEqual(malformedRows(tenantRoutes), []);
  assert.deepEqual(
    [...wildcardRouteCounts].filter(([key, count]) => counts.get(key) !== count).map(([key, count]) => `${key} は ${count} 個のはずが ${counts.get(key) ?? 0} 個`),
    [],
    "全体にかかる入口が増えた。足した入口が園に結び付くかを確かめ、wildcardRouteCounts を更新する",
  );
});

test("T-TENANT-01 表にないルートや形の崩れた行を足すと、足し方つきで失敗する", () => {
  const app = createApp();
  app.get(`${apiPrefix}/organizations/:organizationId/unlisted-report`, (context) => context.json({}));
  app.all(`${apiPrefix}/organizations/:organizationId/unlisted-any`, (context) => context.json({}));
  assert.deepEqual(uncoveredRoutes([...routeKeyCounts(app.routes).keys()], tenantRoutes, exemptRoutes), [
    `GET ${apiPrefix}/organizations/:organizationId/unlisted-report が他園の拒否の表にない。園に結び付くなら ${tableLocation} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`,
    `ALL ${apiPrefix}/organizations/:organizationId/unlisted-any が他園の拒否の表にない。園に結び付くなら ${tableLocation} に園B の ID で呼ぶ行を足し、結び付かないなら exemptRoutes に理由つきで足す`,
  ]);
  const misspelled = { route: "GET /api/v1/x", actor: "owner", expect: "denied", organisationByHeader: true, request: () => ({ path: "/x" }) };
  const noActor = { route: "GET /api/v1/y", expect: "allowed", request: () => ({ path: "/y" }) };
  assert.deepEqual(malformedRows([misspelled, noActor]), [
    `GET /api/v1/x に知らない項目がある: organisationByHeader（使える項目: ${rowFields.join(", ")}）`,
    "GET /api/v1/y の actor は owner・member・invitee のどれか",
    "GET /api/v1/y の expect は denied・ownGardensOnly のどれか",
  ]);
});

test("T-TENANT-01 園A の本人が園B の ID を差し込んでも、全ルートで 403/404 になり、園B の値も行の変化も出ない（退園直後も同じ）", async (t) => {
  const fixture = await createFixture(t);
  const seed = await seedGardens(fixture);
  const routes = orderedRoutes(tenantRoutes);

  const outsiderProblems = [];
  for (const [index, entry] of routes.entries()) {
    outsiderProblems.push(...await attack(fixture, seed, entry, seed.resources, seed.actorA.cookie, rowKey("attack-outsider", index)));
  }
  const closedOrganizationApi = await fixture.call(`/api/auth/organization/get-full-organization?organizationId=${gardenB}`, { cookie: seed.actorA.cookie });
  const closedText = await closedOrganizationApi.text();
  assert.equal(closedOrganizationApi.status, 404, closedText);
  assert.ok(seed.gardenBValues.every((value) => !closedText.includes(value)), closedText);
  assert.equal(formatProblems(outsiderProblems), "");

  const left = await joinGardenBThenLeave(fixture, seed);
  seed.gardenBIds.push(left.membershipId, left.fileId, ...Object.values(left.documents).filter((value) => typeof value === "string"));
  const leaverOwned = { ...seed.resources, ...left.documents, fileId: left.fileId };

  const leftProblems = [];
  for (const [index, entry] of routes.entries()) {
    const resources = await currentResources(fixture, seed);
    leftProblems.push(...await attack(fixture, seed, entry, resources, seed.actorA.cookie, rowKey("attack-left-key", index)));
    if (JSON.stringify(entry.request(resources, "same")) !== JSON.stringify(entry.request(leaverOwned, "same"))) {
      leftProblems.push(...await attack(fixture, seed, entry, leaverOwned, seed.actorA.cookie, rowKey("attack-own-key", index)));
    }
    await control(fixture, seed, entry, resources, rowKey("control-key", index));
  }
  assert.equal(formatProblems(leftProblems), "");
});

test("T-TENANT-01 他園の権限検査を外した読み取り・書き込みのルートを表に足すと、試験が失敗する", async (t) => {
  const fixture = await createFixture(t, (app) => {
    app.get(`${apiPrefix}/organizations/:organizationId/leaky-members`, async (context) => {
      const rows = await context.env.DB.prepare("SELECT user.name, user.email FROM member JOIN user ON user.id = member.user_id WHERE member.organization_id = ?")
        .bind(context.req.param("organizationId")).all();
      return context.json({ items: rows.results });
    });
    app.post(`${apiPrefix}/organizations/:organizationId/leaky-rename`, async (context) => {
      await context.env.DB.prepare("UPDATE organization SET name = '書き換え' WHERE id = ?").bind(context.req.param("organizationId")).run();
      return context.json({ status: "renamed" });
    });
  });
  const seed = await seedGardens(fixture);
  const readEntry = { route: `GET ${apiPrefix}/organizations/:organizationId/leaky-members`, actor: "owner", expect: "denied", request: () => ({ path: `/organizations/${gardenB}/leaky-members` }) };
  const writeEntry = { route: `POST ${apiPrefix}/organizations/:organizationId/leaky-rename`, actor: "owner", expect: "denied", request: () => ({ path: `/organizations/${gardenB}/leaky-rename`, body: {} }) };
  assert.deepEqual(malformedRows([readEntry, writeEntry]), []);

  const kinds = (problems) => problems.map((problem) => `${problem.kind}: ${problem.detail}`);
  const readProblems = kinds(await attack(fixture, seed, readEntry, seed.resources, seed.actorA.cookie, "attack-leaky-read"));
  assert.ok(readProblems.includes("status: 200 を返した。403 か 404 にする"), readProblems.join("\n"));
  assert.ok(readProblems.includes(`leak: ${seed.actors.owner.email}`), readProblems.join("\n"));
  const writeProblems = kinds(await attack(fixture, seed, writeEntry, seed.resources, seed.actorA.cookie, "attack-leaky-write"));
  assert.ok(writeProblems.includes("status: 200 を返した。403 か 404 にする"), writeProblems.join("\n"));
  assert.ok(writeProblems.some((problem) => problem.startsWith("rowChange: organization: ")), writeProblems.join("\n"));
});
