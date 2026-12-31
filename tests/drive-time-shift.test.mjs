import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } from "../apps/api/dist/auth.js";
import { applyAllMigrations } from "../apps/api/tests/helpers/migrations.mjs";
import { invitationExpiryStatement, sessionExpiryStatement, supportGrantExpiryStatement } from "../scripts/drive-time-shift.mjs";

const NOW = Date.parse("2026-12-27T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const INVITATION_LIFETIME_MS = 7 * DAY_MS;
const SESSION_LIMITS = Object.freeze({ absoluteSeconds: SESSION_ABSOLUTE_SECONDS, idleSeconds: SESSION_IDLE_SECONDS });

async function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  await applyAllMigrations(database);
  return database;
}

function addUser(database, id, email) {
  database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(id, id, email, NOW, NOW);
}

function addOrganization(database, id) {
  database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES (?, ?, ?, ?)").run(id, id, id, NOW);
}

function addInvitation(database, { id, organizationId, email, tokenChar, status = "pending", createdAtMs = NOW - 1_000 }) {
  database.prepare(
    `INSERT INTO tenant_invitations (id, organization_id, recipient_email, role, status, token_hash, token_version, expires_at_ms, created_at_ms, updated_at_ms, inviter_id, accepted_at_ms)
     VALUES (?, ?, ?, 'member', ?, ?, 1, ?, ?, ?, 'owner-1', ?)`,
  ).run(id, organizationId, email, status, tokenChar.repeat(64), createdAtMs + INVITATION_LIFETIME_MS, createdAtMs, createdAtMs, status === "accepted" ? createdAtMs : null);
}

function invitation(database, id) {
  return { ...database.prepare("SELECT status, expires_at_ms, created_at_ms, updated_at_ms FROM tenant_invitations WHERE id = ?").get(id) };
}

function session(database, id) {
  return { ...database.prepare("SELECT created_at, updated_at, expires_at FROM session WHERE id = ?").get(id) };
}

const UNTOUCHED_INVITATION = Object.freeze({ expires_at_ms: NOW - 1_000 + INVITATION_LIFETIME_MS, created_at_ms: NOW - 1_000, updated_at_ms: NOW - 1_000 });

test("招待の期限切れの SQL は、その園のその宛先の受け入れ待ちの招待だけを有効期間と1分だけ過去へずらし、表の制約を保つ", async () => {
  const database = await migratedDatabase();
  addUser(database, "owner-1", "owner@example.invalid");
  addOrganization(database, "org-1");
  addOrganization(database, "org-2");
  addInvitation(database, { id: "pending", organizationId: "org-1", email: "o'neil@example.invalid", tokenChar: "a" });
  addInvitation(database, { id: "accepted", organizationId: "org-1", email: "o'neil@example.invalid", tokenChar: "b", status: "accepted" });
  addInvitation(database, { id: "other-garden", organizationId: "org-2", email: "o'neil@example.invalid", tokenChar: "c" });
  addInvitation(database, { id: "other-recipient", organizationId: "org-1", email: "other@example.invalid", tokenChar: "d" });

  database.exec(invitationExpiryStatement({ email: "o'neil@example.invalid", organizationId: "org-1" }));

  const shifted = invitation(database, "pending");
  assert.equal(shifted.status, "pending");
  assert.equal(shifted.expires_at_ms, NOW - 1_000 - 60_000);
  assert.equal(shifted.expires_at_ms - shifted.created_at_ms, INVITATION_LIFETIME_MS);
  assert.ok(shifted.updated_at_ms >= shifted.created_at_ms);
  assert.deepEqual(invitation(database, "accepted"), { status: "accepted", ...UNTOUCHED_INVITATION });
  assert.deepEqual(invitation(database, "other-garden"), { status: "pending", ...UNTOUCHED_INVITATION });
  assert.deepEqual(invitation(database, "other-recipient"), { status: "pending", ...UNTOUCHED_INVITATION });
});

test("Session の期限切れの SQL は、その利用者の Session だけを API の絶対期限と無操作期限より前へずらす", async () => {
  const database = await migratedDatabase();
  addUser(database, "user-1", "o'neil@example.invalid");
  addUser(database, "user-2", "other@example.invalid");
  const insertSession = database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)");
  insertSession.run("session-1", NOW + 30 * DAY_MS, "token-1", NOW, NOW, "user-1");
  insertSession.run("session-2", NOW + 30 * DAY_MS, "token-2", NOW, NOW, "user-2");

  database.exec(sessionExpiryStatement({ email: "o'neil@example.invalid", ...SESSION_LIMITS }));

  const expired = session(database, "session-1");
  assert.ok(NOW >= expired.created_at + SESSION_ABSOLUTE_SECONDS * 1_000, "作成から絶対期限を過ぎていない");
  assert.ok(NOW >= expired.updated_at + SESSION_IDLE_SECONDS * 1_000, "最終利用から無操作期限を過ぎていない");
  assert.equal(expired.expires_at, NOW + 30 * DAY_MS);
  assert.deepEqual(session(database, "session-2"), { created_at: NOW, updated_at: NOW, expires_at: NOW + 30 * DAY_MS });
});

test("サポート閲覧許可の期限切れの SQL は、その運営者あての許可だけを期間と1分だけ過去へずらし、表の制約を保つ", async () => {
  const database = await migratedDatabase();
  addOrganization(database, "org-1");
  addUser(database, "teacher", "teacher@example.invalid");
  addUser(database, "operator-1", "o'neil@example.invalid");
  addUser(database, "operator-2", "other@example.invalid");
  const insertConsent = database.prepare("INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES (?1, 'teacher', 'support_view', ?1, '2026-12-31', ?2)");
  const insertGrant = database.prepare(
    `INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms)
     VALUES (?1, 'org-1', 'teacher', 'member-1', ?1, ?1, 'ai_run', '崩れの確認', 'idempotency-' || ?1, ?2, ?3)`,
  );
  for (const operatorId of ["operator-1", "operator-2"]) {
    insertConsent.run(operatorId, NOW);
    insertGrant.run(operatorId, NOW, NOW + 7 * DAY_MS);
  }

  database.exec(supportGrantExpiryStatement({ operatorEmail: "o'neil@example.invalid" }));

  const grant = (id) => ({ ...database.prepare("SELECT granted_at_ms, expires_at_ms FROM support_access_grants WHERE id = ?").get(id) });
  assert.deepEqual(grant("operator-1"), { granted_at_ms: NOW - 7 * DAY_MS - 60_000, expires_at_ms: NOW - 60_000 });
  assert.deepEqual(grant("operator-2"), { granted_at_ms: NOW, expires_at_ms: NOW + 7 * DAY_MS });
});
