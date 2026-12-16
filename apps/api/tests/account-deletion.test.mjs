import assert from "node:assert/strict";
import test from "node:test";

import { ACCOUNT_DELETION_PENDING_CODE, CURRENT_CONSENT_VERSIONS as consents } from "@minori/contracts";

import { createApp } from "../dist/index.js";
import { purgeDueAccountDeletions } from "../dist/domain/account-deletion/purge.js";
import { createAccountDeletionRouter } from "../dist/transport/account-deletion/router.js";
import { createTextDocumentsRouter } from "../dist/transport/content/router.js";
import { readBoundedBody } from "../dist/transport/request-body.js";
import { createMigratedLocalStorage } from "./helpers/local-d1-r2.mjs";

const ORIGIN = "http://minori.test";
const SECRET = "test-only-auth-secret-with-at-least-32-characters";
const PASSWORD = "safe-test-password-730";
const DAY_MS = 86_400_000;
const NOW = Date.parse("2026-12-16T00:00:00.000Z");
const RESULT_TEXT = JSON.stringify({ subject: "お知らせ", body: "園児の名前を含む本文" });

function request(path, { body, cookie, key, method = body ? "POST" : "GET" } = {}) {
  const headers = new Headers({ origin: ORIGIN });
  if (body) headers.set("content-type", "application/json");
  if (cookie) headers.set("cookie", cookie);
  if (key) headers.set("idempotency-key", key);
  return new Request(`${ORIGIN}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) });
}

async function appFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "account-deletion-app");
  const deliveries = [];
  const app = createApp({ sendVerificationEmail: async (delivery) => deliveries.push(delivery) });
  const bindings = {
    APP_ENV: "development",
    AUTH_EMAIL_DELIVERY: "unavailable",
    AUTH_SECRET: SECRET,
    AUTH_TRUSTED_ORIGIN: "http://localhost:5173",
    DB: database,
    FILES: bucket,
  };
  const call = (path, options) => app.request(request(path, options), undefined, bindings);
  async function signIn(email) {
    const response = await call("/api/auth/sign-in/email", { body: { email, password: PASSWORD } });
    assert.equal(response.status, 200);
    return response.headers.get("set-cookie")?.split(";")[0];
  }
  async function register(email) {
    assert.equal((await call("/api/auth/sign-up/email", { body: { name: "削除する先生", email, password: PASSWORD, consents } })).status, 202);
    const token = new URL(deliveries.at(-1).verificationUrl).searchParams.get("token");
    assert.equal((await call("/api/auth/verify-email", { body: { token, returnTo: "/login" } })).status, 200);
    const user = await database.prepare("SELECT id FROM user WHERE email = ?").bind(email).first();
    return user.id;
  }
  return { database, call, register, signIn };
}

test("削除依頼は全 Session を切り、再ログインは削除の確認と取消だけができる限定 Session になる", async (t) => {
  const { database, call, register, signIn } = await appFixture(t);
  const email = "delete730@example.test";
  const userId = await register(email);
  const cookie = await signIn(email);

  const otherScope = await call("/api/v1/deletion-requests", { cookie, key: "deletion-key-0000001", body: { scope: "organization", resource_id: "garden-a" } });
  assert.equal(otherScope.status, 400);
  assert.equal((await otherScope.json()).code, "DELETION_SCOPE_UNSUPPORTED");
  const someoneElse = await call("/api/v1/deletion-requests", { cookie, key: "deletion-key-0000001", body: { scope: "account", resource_id: "other-user" } });
  assert.equal(someoneElse.status, 403);
  assert.equal((await call("/api/v1/deletion-requests", { cookie, body: { scope: "account", resource_id: userId } })).status, 400, "Idempotency-Key は必須");

  const accepted = await call("/api/v1/deletion-requests", { cookie, key: "deletion-key-0000001", body: { scope: "account", resource_id: userId } });
  assert.equal(accepted.status, 202);
  const job = await accepted.json();
  assert.equal(job.status, "pending");
  assert.match(accepted.headers.get("set-cookie") ?? "", /Max-Age=0/iu);
  assert.equal(
    Date.parse(job.expires_at) - (await database.prepare("SELECT requested_at_ms FROM deletion_jobs WHERE id = ?").bind(job.id).first()).requested_at_ms,
    30 * DAY_MS,
  );
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(userId).first()).count, 0);
  assert.deepEqual(await (await call("/api/auth/get-session", { cookie })).json(), { status: "signed_out" });
  assert.equal((await call("/api/v1/deletion-requests", { cookie, key: "deletion-key-0000001", body: { scope: "account", resource_id: userId } })).status, 401);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM deletion_jobs WHERE user_id = ?").bind(userId).first()).count, 1);

  const limited = await signIn(email);
  const restored = await call("/api/auth/get-session", { cookie: limited });
  assert.equal(restored.status, 403);
  assert.equal((await restored.json()).code, ACCOUNT_DELETION_PENDING_CODE);
  assert.equal((await call("/api/v1/features", { cookie: limited })).status, 401, "通常の API は使えない");
  assert.equal((await call("/api/v1/organizations", { cookie: limited })).status, 401);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(userId).first()).count, 1, "限定 Session は通常 API の拒否で消えない");
  assert.equal((await call("/api/v1/deletion-requests", { cookie: limited, key: "deletion-key-0000002", body: { scope: "account", resource_id: userId } })).status, 409);

  const listed = await call("/api/v1/deletion-requests", { cookie: limited });
  assert.equal(listed.status, 200);
  const { items } = await listed.json();
  assert.deepEqual(items.map((item) => [item.id, item.scope, item.status, item.cancel_deadline]), [[job.id, "account", "pending", job.expires_at]]);

  assert.equal((await call(`/api/v1/deletion-requests/${job.id}/cancel`, { cookie: limited, body: {} })).status, 400, "Idempotency-Key は必須");
  assert.equal((await call("/api/v1/deletion-requests/unknown-job/cancel", { cookie: limited, key: "cancel-key-000000001", body: {} })).status, 404);
  const cancelled = await call(`/api/v1/deletion-requests/${job.id}/cancel`, { cookie: limited, key: "cancel-key-000000001", body: {} });
  assert.equal(cancelled.status, 200);
  assert.deepEqual(await cancelled.json(), { id: job.id, status: "cancelled", expires_at: null });
  assert.equal((await call("/api/auth/get-session", { cookie: limited })).status, 200, "取消すと通常の Session に戻る");
  assert.equal((await call("/api/v1/features", { cookie: limited })).status, 200);

  await database.prepare("UPDATE session SET created_at = created_at - ? WHERE user_id = ?").bind(6 * 60_000, userId).run();
  const stale = await call("/api/v1/deletion-requests", { cookie: limited, key: "deletion-key-0000003", body: { scope: "account", resource_id: userId } });
  assert.equal(stale.status, 403);
  assert.equal((await stale.json()).code, "REAUTHENTICATION_REQUIRED");
  assert.equal((await database.prepare("SELECT status FROM user_account_states WHERE user_id = ?").bind(userId).first()).status, "active");
});

test("期限を過ぎて消えたアカウントはログインできず、限定 Session も出ない", async (t) => {
  const { database, call, register, signIn } = await appFixture(t);
  const email = "expired730@example.test";
  const userId = await register(email);
  const cookie = await signIn(email);
  const accepted = await call("/api/v1/deletion-requests", { cookie, key: "deletion-key-0000010", body: { scope: "account", resource_id: userId } });
  assert.equal(accepted.status, 202);
  await database.prepare("UPDATE deletion_jobs SET requested_at_ms = requested_at_ms - ?1, purge_at_ms = purge_at_ms - ?1 WHERE user_id = ?2").bind(31 * DAY_MS, userId).run();
  const rejected = await call("/api/auth/sign-in/email", { body: { email, password: PASSWORD } });
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, "ACCOUNT_UNAVAILABLE");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = ?").bind(userId).first()).count, 0);
});

async function gardenFixture(t) {
  const { database, bucket } = await createMigratedLocalStorage(t, "account-deletion-garden");
  const at = new Date(NOW).toISOString();
  for (const garden of ["garden-a", "garden-solo"]) {
    await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").bind(garden, garden, garden, NOW).run();
    await database.prepare("INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES (?, 'active', 1, ?, ?)").bind(garden, NOW, NOW).run();
  }
  for (const [userId, garden, role] of [["author", "garden-a", "member"], ["manager", "garden-a", "owner"], ["solo", "garden-solo", "owner"]]) {
    await database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").bind(userId, userId, `${userId}@example.test`, NOW, NOW).run();
    await database.prepare("INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES (?, ?, ?, ?, ?)").bind(`member-${userId}`, garden, userId, role, NOW).run();
    await database.prepare("INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES (?, ?, ?, 'active', 1, ?, ?)").bind(`member-${userId}`, garden, userId, NOW, NOW).run();
    await database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)").bind(`session-${userId}`, NOW + DAY_MS, `token-${userId}`, NOW, NOW, userId).run();
  }
  await database.prepare(`INSERT INTO ai_runs (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES ('run-author', 'garden-a', 'author', 'mail', 'run', 'run-key-author', 'fingerprint', 'succeeded', 'settled', 'result-author', ?, ?)`).bind(at, at).run();
  await database.prepare(`INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at)
    VALUES ('run-author', 'garden-a', 'author', 'result-author', ?, ?, ?)`).bind(RESULT_TEXT, new Date(NOW + 365 * DAY_MS).toISOString(), at).run();
  await database.prepare(`INSERT INTO shared_artifacts (id, organization_id, author_user_id, author_member_id, feature_id, visibility, status, text, created_at, retention_expires_at)
    VALUES ('share-author', 'garden-a', 'author', 'member-author', 'mail', 'organization', 'active', ?, ?, ?)`).bind(RESULT_TEXT, at, new Date(NOW + 365 * DAY_MS).toISOString()).run();
  const objectKey = "private/garden-a/author/file-author.png";
  await bucket.put(objectKey, new Uint8Array([137, 80, 78, 71]));
  await database.prepare(`INSERT INTO private_files (id, object_key, organization_id, owner_user_id, status, extension, content_type, max_bytes,
      upload_expires_at_ms, retention_expires_at_ms, object_version, object_etag, size_bytes, sha256, revision, created_at_ms, updated_at_ms)
    VALUES ('file-author', ?, 'garden-a', 'author', 'ready', 'png', 'image/png', 5242880, ?, ?, 'v1', 'etag', 4, ?, 1, ?, ?)`)
    .bind(objectKey, NOW + 60_000, NOW + 365 * DAY_MS, "a".repeat(64), NOW, NOW).run();

  let clock = NOW;
  const sessions = (userId) => async () => ({ sessionId: `session-${userId}`, userId, sessionCreatedAtMs: clock, access: "active" });
  const deletion = (userId) => createAccountDeletionRouter({
    getAccountSession: sessions(userId),
    isTrustedOrigin: () => true,
    endUserSessions: async () => new Headers(),
    now: () => clock,
  });
  const deleteAs = (userId, key, path = "/deletion-requests", body = { scope: "account", resource_id: userId }) =>
    deletion(userId).request(request(path, { body, key }), undefined, { DB: database });
  const content = (userId) => createTextDocumentsRouter({
    getVerifiedSession: async () => ({ sessionId: `session-${userId}`, userId }),
    isTrustedOrigin: () => true,
    readBody: (raw) => readBoundedBody(raw, 65_536),
    now: () => clock,
  });
  const readAs = (userId, path) => content(userId).request(
    new Request(`${ORIGIN}${path}`, { headers: { origin: ORIGIN, "x-minori-organization-id": "garden-a" } }),
    undefined,
    { DB: database },
  );
  const reissueSession = (userId) => database
    .prepare("INSERT OR REPLACE INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)")
    .bind(`session-${userId}`, clock + DAY_MS, `token-${userId}`, clock, clock, userId).run();
  return { database, bucket, objectKey, deleteAs, readAs, reissueSession, setClock: (value) => { clock = value; } };
}

test("最後の owner は 403 で、アカウントも園も残る（D-8-2）", async (t) => {
  const { database, deleteAs } = await gardenFixture(t);
  const response = await deleteAs("solo", "deletion-key-solo-0001");
  assert.equal(response.status, 403);
  assert.equal((await response.json()).code, "LAST_OWNER_DELETION_FORBIDDEN");
  assert.equal((await database.prepare("SELECT status FROM user_account_states WHERE user_id = 'solo'").first()).status, "active");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM organization WHERE id = 'garden-solo'").first()).count, 1);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM deletion_jobs").first()).count, 0);
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM session WHERE user_id = 'solo'").first()).count, 1);
});

test("依頼の直後から共有物は管理者にも返らず、30日以内の取消で戻り、期限後は取り消せない", async (t) => {
  const { database, deleteAs, readAs, reissueSession, setClock } = await gardenFixture(t);
  assert.equal((await readAs("manager", "/shared-artifacts/share-author")).status, 200);

  const first = await deleteAs("author", "deletion-key-author-01");
  assert.equal(first.status, 202);
  const job = await first.json();
  const replay = await deleteAs("author", "deletion-key-author-01");
  assert.equal(replay.status, 202);
  assert.deepEqual(await replay.json(), job, "同じ Idempotency-Key は同じ依頼を返す");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM deletion_jobs WHERE user_id = 'author'").first()).count, 1);

  assert.equal((await readAs("manager", "/shared-artifacts/share-author")).status, 404);
  assert.deepEqual((await (await readAs("manager", "/organizations/garden-a/shared-artifacts")).json()).items, []);
  assert.equal((await readAs("author", "/shared-artifacts/share-author")).status, 401, "本人にも返らない");

  setClock(NOW + 29 * DAY_MS);
  await reissueSession("manager");
  const foreign = await deleteAs("manager", "cancel-key-manager-001", `/deletion-requests/${job.id}/cancel`, {});
  assert.equal(foreign.status, 404, "ほかの人の依頼は取り消せない");
  assert.equal((await database.prepare("SELECT status FROM deletion_jobs WHERE id = ?").bind(job.id).first()).status, "pending");
  const cancelled = await deleteAs("author", "cancel-key-author-0001", `/deletion-requests/${job.id}/cancel`, {});
  assert.equal(cancelled.status, 200);
  assert.equal((await readAs("manager", "/shared-artifacts/share-author")).status, 200, "取消でデータが戻る");

  setClock(NOW + 29 * DAY_MS + 1);
  await reissueSession("author");
  const second = await deleteAs("author", "deletion-key-author-02");
  assert.equal(second.status, 202);
  const secondJob = await second.json();
  setClock(NOW + 59 * DAY_MS + 1);
  const late = await deleteAs("author", "cancel-key-author-0002", `/deletion-requests/${secondJob.id}/cancel`, {});
  assert.equal(late.status, 409);
  assert.equal((await late.json()).code, "DELETION_CANCEL_EXPIRED");
  assert.equal((await database.prepare("SELECT status FROM user_account_states WHERE user_id = 'author'").first()).status, "deleted");
});

test("期限後の消去で D1 の行と R2 のオブジェクトが消え、tombstone が残る", async (t) => {
  const { database, bucket, objectKey, deleteAs } = await gardenFixture(t);
  const accepted = await deleteAs("author", "deletion-key-purge-001");
  assert.equal(accepted.status, 202);
  const job = await accepted.json();

  assert.deepEqual(await purgeDueAccountDeletions(database, bucket, NOW + 30 * DAY_MS - 1), { due: 0, purged: 0, failed: 0 });
  assert.notEqual(await bucket.head(objectKey), null);

  assert.deepEqual(await purgeDueAccountDeletions(database, bucket, NOW + 30 * DAY_MS), { due: 1, purged: 1, failed: 0 });
  assert.equal(await bucket.head(objectKey), null);
  for (const [table, column] of [
    ["user", "id"], ["user_account_states", "user_id"], ["member", "user_id"], ["session", "user_id"],
    ["ai_runs", "user_id"], ["ai_run_results", "user_id"], ["shared_artifacts", "author_user_id"],
    ["private_files", "owner_user_id"], ["consent_records", "user_id"],
  ]) {
    const row = await database.prepare(`SELECT COUNT(*) AS count FROM ${table} WHERE ${column} = 'author'`).first();
    assert.equal(row.count, 0, `${table} に行が残っている`);
  }
  assert.deepEqual(
    await database.prepare(`SELECT id, organization_id, user_id, resource_type, resource_id, cause, requested_at,
      cancellation_deadline, purge_due_at, d1_completed_at, backup_expires_at, job_id FROM deletion_tombstones`).all().then((result) => result.results),
    [{
      id: "account:author:user_request",
      organization_id: null,
      user_id: "author",
      resource_type: "account",
      resource_id: "author",
      cause: "user_request",
      requested_at: new Date(NOW).toISOString(),
      cancellation_deadline: job.expires_at,
      purge_due_at: job.expires_at,
      d1_completed_at: new Date(NOW + 30 * DAY_MS).toISOString(),
      backup_expires_at: null,
      job_id: job.id,
    }],
  );
  assert.equal((await database.prepare("SELECT status FROM deletion_jobs WHERE id = ?").bind(job.id).first()).status, "purged");
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM user WHERE id = 'manager'").first()).count, 1, "ほかの人は消えない");
  assert.deepEqual(await purgeDueAccountDeletions(database, bucket, NOW + 31 * DAY_MS), { due: 0, purged: 0, failed: 0 });
});

test("R2 に届かないときは D1 を消さずに次の実行へ残す", async (t) => {
  const { database, deleteAs } = await gardenFixture(t);
  assert.equal((await deleteAs("author", "deletion-key-nobucket1")).status, 202);
  assert.deepEqual(await purgeDueAccountDeletions(database, undefined, NOW + 30 * DAY_MS), { due: 1, purged: 0, failed: 1 });
  assert.equal((await database.prepare("SELECT COUNT(*) AS count FROM user WHERE id = 'author'").first()).count, 1);
  assert.equal((await database.prepare("SELECT status FROM deletion_jobs WHERE user_id = 'author'").first()).status, "pending");
});
