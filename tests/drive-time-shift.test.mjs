import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

import { SESSION_ABSOLUTE_SECONDS, SESSION_IDLE_SECONDS } from "../apps/api/dist/auth.js";
import { invitationExpiryStatement, repositoryRoot, sessionExpiryStatement } from "../scripts/verify-app.mjs";

const MIGRATIONS = path.join(repositoryRoot, "packages/db/drizzle");
const NOW = Date.parse("2026-12-27T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1_000;
const INVITATION_LIFETIME_MS = 7 * DAY_MS;

async function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const file of (await readdir(MIGRATIONS)).filter((entry) => entry.endsWith(".sql")).sort()) {
    for (const part of (await readFile(path.join(MIGRATIONS, file), "utf8")).split("--> statement-breakpoint")) {
      if (part.trim()) database.exec(part);
    }
  }
  return database;
}

function addUser(database, id, email) {
  database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)").run(id, id, email, NOW, NOW);
}

function addInvitation(database, { id, email, tokenHash, status = "pending", createdAtMs = NOW - 1_000 }) {
  database.prepare(
    `INSERT INTO tenant_invitations (id, organization_id, recipient_email, role, status, token_hash, token_version, expires_at_ms, created_at_ms, updated_at_ms, inviter_id, accepted_at_ms)
     VALUES (?, 'org-1', ?, 'member', ?, ?, 1, ?, ?, ?, 'owner-1', ?)`,
  ).run(id, email, status, tokenHash.repeat(64), createdAtMs + INVITATION_LIFETIME_MS, createdAtMs, createdAtMs, status === "accepted" ? createdAtMs : null);
}

function invitation(database, id) {
  return { ...database.prepare("SELECT status, expires_at_ms, created_at_ms, updated_at_ms FROM tenant_invitations WHERE id = ?").get(id) };
}

test("招待の期限切れの SQL は受け入れ待ちの招待だけを期限と1分だけ過去へずらし、有効期間と表の制約を保つ", async () => {
  const database = await migratedDatabase();
  addUser(database, "owner-1", "owner@example.invalid");
  database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', '園', 'org-1', ?)").run(NOW);
  addInvitation(database, { id: "pending", email: "invitee@example.invalid", tokenHash: "a" });
  addInvitation(database, { id: "accepted", email: "invitee@example.invalid", tokenHash: "b", status: "accepted" });
  addInvitation(database, { id: "other", email: "other@example.invalid", tokenHash: "c" });

  database.exec(invitationExpiryStatement("  Invitee@Example.invalid "));

  const shifted = invitation(database, "pending");
  assert.equal(shifted.status, "pending");
  assert.equal(shifted.expires_at_ms, NOW - 1_000 - 60_000);
  assert.ok(shifted.expires_at_ms < NOW);
  assert.equal(shifted.expires_at_ms - shifted.created_at_ms, INVITATION_LIFETIME_MS);
  assert.ok(shifted.updated_at_ms >= shifted.created_at_ms);
  assert.deepEqual(invitation(database, "accepted"), { status: "accepted", expires_at_ms: NOW - 1_000 + INVITATION_LIFETIME_MS, created_at_ms: NOW - 1_000, updated_at_ms: NOW - 1_000 });
  assert.equal(invitation(database, "other").expires_at_ms, NOW - 1_000 + INVITATION_LIFETIME_MS);
});

test("Session の期限切れの SQL はその利用者の Session だけを API の絶対期限と無操作期限より前へずらす", async () => {
  const database = await migratedDatabase();
  addUser(database, "user-1", "user@example.invalid");
  addUser(database, "user-2", "o'neil@example.invalid");
  const insertSession = database.prepare("INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES (?, ?, ?, ?, ?, ?)");
  insertSession.run("session-1", NOW + 30 * DAY_MS, "token-1", NOW, NOW, "user-1");
  insertSession.run("session-2", NOW + 30 * DAY_MS, "token-2", NOW, NOW, "user-2");

  database.exec(sessionExpiryStatement("USER@example.invalid"));

  const expired = database.prepare("SELECT created_at, updated_at, expires_at FROM session WHERE id = 'session-1'").get();
  assert.ok(NOW >= expired.created_at + SESSION_ABSOLUTE_SECONDS * 1_000, "作成から絶対期限を過ぎていない");
  assert.ok(NOW >= expired.updated_at + SESSION_IDLE_SECONDS * 1_000, "最終利用から無操作期限を過ぎていない");
  assert.equal(expired.expires_at, NOW + 30 * DAY_MS);
  assert.deepEqual({ ...database.prepare("SELECT created_at, updated_at FROM session WHERE id = 'session-2'").get() }, { created_at: NOW, updated_at: NOW });
  assert.match(sessionExpiryStatement("o'neil@example.invalid"), /'o''neil@example\.invalid'/u);
});
