import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import {
  REAPPLY_RULES,
  RESTORED_AS_IS,
  TABLE_RECOVERY_POLICY,
  applyPlan,
  planReapply,
  renderSql,
  summarize,
} from "../scripts/recovery-reapply.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MIGRATIONS = path.join(ROOT, "packages/db/drizzle");
const SCRIPT = path.join(ROOT, "scripts/recovery-reapply.mjs");

const T0 = Date.parse("2026-12-10T00:00:00.000Z");
const RESTORE_POINT = Date.parse("2026-12-11T00:00:00.000Z");
const IN_WINDOW = Date.parse("2026-12-11T06:00:00.000Z");
const INCIDENT = Date.parse("2026-12-11T12:00:00.000Z");
const AFTER_INCIDENT = Date.parse("2026-12-11T13:00:00.000Z");
const iso = (epochMs) => new Date(epochMs).toISOString();
const DAY_MS = 86_400_000;
const SHA = "a".repeat(64);

async function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  database.exec("PRAGMA foreign_keys = ON");
  for (const file of (await readdir(MIGRATIONS)).filter((entry) => entry.endsWith(".sql")).sort()) {
    for (const part of (await readFile(path.join(MIGRATIONS, file), "utf8")).split("--> statement-breakpoint")) {
      if (part.trim()) database.exec(part);
    }
  }
  return database;
}

function insert(database, table, row) {
  const columns = Object.keys(row);
  database.prepare(`INSERT INTO "${table}" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`)
    .run(...columns.map((column) => row[column]));
}

function seedAtRestorePoint(database) {
  for (const id of ["owner", "leaver", "suspended", "consenter"]) {
    insert(database, "user", { id, name: id, email: `${id}@example.com`, email_verified: 1, created_at: T0, updated_at: T0 });
  }
  insert(database, "organization", { id: "garden", name: "ひまわり園", slug: "garden", created_at: T0 });
  for (const [memberId, userId, role] of [["m-owner", "owner", "owner"], ["m-leaver", "leaver", "member"], ["m-suspended", "suspended", "member"]]) {
    insert(database, "member", { id: memberId, organization_id: "garden", user_id: userId, role, created_at: T0 });
    insert(database, "membership_states", { member_id: memberId, organization_id: "garden", user_id: userId, status: "active", version: 1, created_at_ms: T0, updated_at_ms: T0 });
  }
  insert(database, "session", { id: "session-leaver", expires_at: T0 + 30 * DAY_MS, token: "token-leaver", created_at: T0, updated_at: T0, user_id: "leaver" });
  for (const id of ["share-revoked", "share-after-incident"]) {
    insert(database, "shared_artifacts", {
      id, organization_id: "garden", author_user_id: "leaver", author_member_id: "m-leaver", feature_id: "mail",
      visibility: "organization", status: "active", text: "共有した文", created_at: iso(T0), retention_expires_at: iso(T0 + 90 * DAY_MS),
    });
  }
  insert(database, "organization_retention_policies", { organization_id: "garden", conversation_days: 90, version: 1, updated_at: iso(T0) });
  insert(database, "consent_records", { id: "consent-photo", user_id: "consenter", purpose: "child_photo", resource_scope: "garden", consent_version: "v1", recorded_at_ms: T0 });
  insert(database, "tenant_invitations", {
    id: "invite", organization_id: "garden", recipient_email: "new@example.com", role: "member", status: "pending",
    token_hash: SHA, token_version: 1, expires_at_ms: T0 + 7 * DAY_MS, created_at_ms: T0, updated_at_ms: T0, inviter_id: "owner",
  });
  insert(database, "private_files", {
    id: "file-photo", object_key: "private/garden/owner/file-photo.png", organization_id: "garden", owner_user_id: "owner", status: "ready",
    extension: "png", content_type: "image/png", max_bytes: 5_242_880, upload_expires_at_ms: T0 + 60_000, retention_expires_at_ms: T0 + 90 * DAY_MS,
    object_version: "v1", object_etag: "etag", size_bytes: 10, sha256: SHA, revision: 1, created_at_ms: T0, updated_at_ms: T0,
  });
}

function revokeInWindow(database) {
  database.prepare("DELETE FROM member WHERE id = 'm-leaver'").run();
  insert(database, "membership_events", {
    id: "event-left", operation_id: "op-left", payload_hash: "hash", organization_id: "garden", subject_user_id: "leaver", actor_user_id: "leaver",
    member_id_snapshot: "m-leaver", event_type: "left", previous_status: "active", next_status: "left", previous_role: "member", next_role: "member",
    occurred_at_ms: IN_WINDOW, recorded_at_ms: IN_WINDOW,
  });
  insert(database, "audit_logs", { id: "audit-left", organization_id: "garden", actor_user_id: "leaver", action: "membership.left", target_type: "membership", target_id: "m-leaver", result: "success", created_at_ms: IN_WINDOW });
  database.prepare("UPDATE membership_states SET status = 'suspended', version = 2, updated_at_ms = ? WHERE member_id = 'm-suspended'").run(IN_WINDOW);
  database.prepare("UPDATE shared_artifacts SET status = 'revoked', revoked_at = ?, delete_after = ? WHERE id = 'share-revoked'").run(iso(IN_WINDOW), iso(IN_WINDOW + 30 * DAY_MS));
  insert(database, "audit_logs", { id: "audit-share", organization_id: "garden", actor_user_id: "owner", action: "shared_artifact.revoked", target_type: "shared_artifact", target_id: "share-revoked", result: "{}", created_at_ms: IN_WINDOW });
  database.prepare("UPDATE organization_retention_policies SET conversation_days = 30, version = 2, updated_at = ? WHERE organization_id = 'garden'").run(iso(IN_WINDOW));
  database.prepare("UPDATE consent_records SET withdrawn_at_ms = ? WHERE id = 'consent-photo'").run(IN_WINDOW);
  database.prepare("UPDATE tenant_invitations SET status = 'revoked', revoked_at_ms = ?, updated_at_ms = ? WHERE id = 'invite'").run(IN_WINDOW, IN_WINDOW);
  insert(database, "private_file_deletion_receipts", {
    id: "receipt-photo", file_id: "file-photo", organization_id: "garden", owner_user_id: "owner", object_key: "private/garden/owner/file-photo.png",
    retention_expires_at_ms: T0 + 90 * DAY_MS, file_revision: 2, status: "requested", requested_at_ms: IN_WINDOW, purge_at_ms: IN_WINDOW + DAY_MS, updated_at_ms: IN_WINDOW,
  });
  database.prepare("UPDATE private_files SET status = 'deleted', deleted_at_ms = ?, revision = 2, updated_at_ms = ? WHERE id = 'file-photo'").run(IN_WINDOW, IN_WINDOW);
  insert(database, "private_files", {
    id: "file-new", object_key: "private/garden/owner/file-new.png", organization_id: "garden", owner_user_id: "owner", status: "pending",
    extension: "png", content_type: "image/png", max_bytes: 5_242_880, upload_expires_at_ms: IN_WINDOW + 60_000, retention_expires_at_ms: IN_WINDOW + 90 * DAY_MS,
    revision: 1, created_at_ms: IN_WINDOW, updated_at_ms: IN_WINDOW,
  });
}

function revokeAfterIncident(database) {
  database.prepare("UPDATE shared_artifacts SET status = 'revoked', revoked_at = ?, delete_after = ? WHERE id = 'share-after-incident'").run(iso(AFTER_INCIDENT), iso(AFTER_INCIDENT + 30 * DAY_MS));
}

async function drill(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "recovery-reapply-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const live = await migratedDatabase();
  seedAtRestorePoint(live);
  const restoredPath = path.join(directory, "restored.sqlite");
  live.exec(`VACUUM INTO '${restoredPath}'`);
  revokeInWindow(live);
  revokeAfterIncident(live);
  const beforePath = path.join(directory, "before.sqlite");
  live.exec(`VACUUM INTO '${beforePath}'`);
  const restored = new DatabaseSync(restoredPath);
  restored.exec("PRAGMA foreign_keys = ON");
  return { directory, before: new DatabaseSync(beforePath, { readOnly: true }), restored, beforePath, restoredPath };
}

const value = (database, sql, ...params) => database.prepare(sql).get(...params);

test("every table has a recovery policy, so a new table must be classified", async () => {
  const database = await migratedDatabase();
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
  assert.deepEqual(Object.keys(TABLE_RECOVERY_POLICY).sort(), tables);
  for (const policy of Object.values(TABLE_RECOVERY_POLICY)) {
    assert.ok(policy === RESTORED_AS_IS || REAPPLY_RULES.includes(policy), policy);
  }
});

test("reapplying after a restore keeps revocations made between the restore point and the incident", async (t) => {
  const { before, restored } = await drill(t);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM member WHERE id = 'm-leaver'").count, 1);

  const plan = planReapply(before, restored, { restorePointMs: RESTORE_POINT, incidentMs: INCIDENT });
  assert.deepEqual(summarize(plan).actions, {
    sessions: 1,
    "member-left": 1,
    "membership-suspended": 1,
    "share-revoked": 1,
    "retention-policy": 1,
    "consent-withdrawn": 1,
    "invitation-revoked": 1,
    "file-deleted": 1,
  });
  applyPlan(restored, plan);

  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM member WHERE id = 'm-leaver'").count, 0);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM membership_states WHERE member_id = 'm-leaver'").count, 0);
  assert.equal(value(restored, "SELECT event_type FROM membership_events WHERE id = 'event-left'").event_type, "left");
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id IN ('audit-left', 'audit-share')").count, 2);
  assert.equal(value(restored, "SELECT status FROM membership_states WHERE member_id = 'm-suspended'").status, "suspended");
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM session").count, 0);
  assert.deepEqual({ ...value(restored, "SELECT status, revoked_at FROM shared_artifacts WHERE id = 'share-revoked'") }, { status: "revoked", revoked_at: iso(IN_WINDOW) });
  assert.equal(value(restored, "SELECT conversation_days FROM organization_retention_policies WHERE organization_id = 'garden'").conversation_days, 30);
  assert.equal(value(restored, "SELECT withdrawn_at_ms FROM consent_records WHERE id = 'consent-photo'").withdrawn_at_ms, IN_WINDOW);
  assert.equal(value(restored, "SELECT status FROM tenant_invitations WHERE id = 'invite'").status, "revoked");
  assert.equal(value(restored, "SELECT status FROM private_files WHERE id = 'file-photo'").status, "deleted");
  assert.equal(value(restored, "SELECT status FROM private_file_deletion_receipts WHERE file_id = 'file-photo'").status, "requested");
  assert.deepEqual(plan.r2Orphans, ["private/garden/owner/file-new.png"]);
  assert.deepEqual(plan.liveObjectKeys, []);
});

test("changes after the incident time are not reapplied, because they may be the incident itself", async (t) => {
  const { before, restored } = await drill(t);
  applyPlan(restored, planReapply(before, restored, { restorePointMs: RESTORE_POINT, incidentMs: INCIDENT }));
  assert.equal(value(restored, "SELECT status FROM shared_artifacts WHERE id = 'share-after-incident'").status, "active");
});

test("a second plan after reapplying is empty, so the step can be rerun safely", async (t) => {
  const { before, restored } = await drill(t);
  const window = { restorePointMs: RESTORE_POINT, incidentMs: INCIDENT };
  applyPlan(restored, planReapply(before, restored, window));
  const again = planReapply(before, restored, window);
  assert.equal(again.actions.length, 0);
});

test("an invalid window is rejected before anything is planned", async (t) => {
  const { before, restored } = await drill(t);
  assert.throws(() => planReapply(before, restored, { restorePointMs: INCIDENT, incidentMs: RESTORE_POINT }), /restore point must be before/u);
  assert.throws(() => planReapply(before, restored, { restorePointMs: Number.NaN, incidentMs: INCIDENT }), /epoch milliseconds/u);
});

test("the rendered SQL file gives the same result as applying the plan", async (t) => {
  const { before, restored } = await drill(t);
  const plan = planReapply(before, restored, { restorePointMs: RESTORE_POINT, incidentMs: INCIDENT });
  restored.exec("BEGIN");
  restored.exec(renderSql(plan));
  restored.exec("COMMIT");
  assert.equal(planReapply(before, restored, { restorePointMs: RESTORE_POINT, incidentMs: INCIDENT }).actions.length, 0);
});

test("the CLI writes the SQL file and the R2 orphan list and prints only counts", async (t) => {
  const { directory, beforePath, restoredPath } = await drill(t);
  const out = path.join(directory, "reapply.sql");
  const orphans = path.join(directory, "orphans.txt");
  const live = path.join(directory, "live.txt");
  const { stdout } = await promisify(execFile)(process.execPath, [
    SCRIPT, "--before", beforePath, "--restored", restoredPath,
    "--restore-point", iso(RESTORE_POINT), "--incident", iso(INCIDENT), "--out", out, "--r2-orphans", orphans, "--live-keys", live,
  ]);
  const summary = JSON.parse(stdout);
  assert.equal(summary.actions["member-left"], 1);
  assert.equal(summary.r2Orphans, 1);
  assert.match(await readFile(out, "utf8"), /DELETE FROM member WHERE id = 'm-leaver'/u);
  assert.equal(await readFile(orphans, "utf8"), "private/garden/owner/file-new.png\n");
  assert.equal(await readFile(live, "utf8"), "");
  assert.doesNotMatch(stdout, /@example\.com/u);
});

test("the CLI accepts a wrangler d1 export SQL file as a snapshot", async (t) => {
  const { directory, beforePath, restoredPath } = await drill(t);
  const dump = (source) => {
    const database = new DatabaseSync(source, { readOnly: true });
    const lines = ["PRAGMA defer_foreign_keys=TRUE;"];
    const objects = database.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, name").all();
    for (const object of objects.filter((entry) => entry.type === "table")) {
      lines.push(`${object.sql};`);
      for (const row of database.prepare(`SELECT * FROM "${object.name}"`).all()) {
        const values = Object.values(row).map((cell) => (cell === null ? "NULL" : typeof cell === "number" ? String(cell) : `'${String(cell).replaceAll("'", "''")}'`));
        lines.push(`INSERT INTO "${object.name}" VALUES(${values.join(",")});`);
      }
    }
    for (const object of objects.filter((entry) => entry.type !== "table")) lines.push(`${object.sql};`);
    return `${lines.join("\n")}\n`;
  };
  const beforeSql = path.join(directory, "before.sql");
  const restoredSql = path.join(directory, "restored.sql");
  await writeFile(beforeSql, dump(beforePath));
  await writeFile(restoredSql, dump(restoredPath));
  const out = path.join(directory, "reapply.sql");
  const { stdout } = await promisify(execFile)(process.execPath, [
    SCRIPT, "--before", beforeSql, "--restored", restoredSql,
    "--restore-point", iso(RESTORE_POINT), "--incident", iso(INCIDENT), "--out", out,
  ]);
  assert.equal(JSON.parse(stdout).statements > 0, true);
});
