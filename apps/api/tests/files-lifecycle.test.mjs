import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

import { createFileStorageService } from "../dist/domain/files/index.js";
import {
  FileLifecycleError,
  USER_FILE_DELETION_GRACE_MS,
  createFileLifecycleService,
} from "../dist/domain/files/lifecycle.js";

const NOW = 1_800_000_000_000;
const UPLOAD_WINDOW_MS = 15 * 60 * 1_000;

async function applyMigrations(database) {
  const directory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const name of (await readdir(directory))
    .filter((entry) => entry.endsWith(".sql"))
    .sort()) {
    const migration = await readFile(new URL(name, directory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t) {
  const name = `files-lifecycle-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: {
            "index.js": {
              type: "esm",
              contents: "export default { fetch() { return new Response('ok') } }",
            },
          },
        },
        env: {
          DB: { type: "d1", name },
          FILES: { type: "r2", name },
        },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const bucket = await miniflare.getR2Bucket("FILES");
  await applyMigrations(database);
  await database.batch([
    database.prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('owner-a', 'Owner A', 'owner-a@example.test', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'Garden A', 'garden-a', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'owner', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-owner-a', ?, 'session-token-a', ?, ?, 'owner-a')",
    ).bind(NOW + 24 * 60 * 60 * 1_000, NOW, NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
  ]);
  const storage = createFileStorageService({ database, bucket });
  const lifecycle = createFileLifecycleService({ database, bucket });
  return { bucket, database, lifecycle, storage };
}

function initializeRequest(overrides = {}) {
  return {
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: NOW + UPLOAD_WINDOW_MS,
    nowEpochMs: NOW,
    ...overrides,
  };
}

function actor(fileId, nowEpochMs = NOW, overrides = {}) {
  return {
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    fileId,
    nowEpochMs,
    ...overrides,
  };
}

function validPng() {
  // The storage service's existing tests cover the full PNG fixture. Lifecycle
  // tests only need a persisted ready row, so use a preverified row below.
  return new Uint8Array([137, 80, 78, 71]);
}

async function createReadyFile(fixture) {
  const initialized = await fixture.storage.initialize(initializeRequest());
  await fixture.database
    .prepare(
      `UPDATE private_files
       SET status = 'ready', object_version = 'version-1', object_etag = 'etag-1',
           size_bytes = 4, sha256 = ?, revision = revision + 1, updated_at_ms = ?
       WHERE id = ?`,
    )
    .bind("a".repeat(64), NOW, initialized.fileId)
    .run();
  await fixture.bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  return initialized;
}

function rejectsWith(code) {
  return (error) => error instanceof FileLifecycleError && error.code === code;
}

function rejectsWithCode(code) {
  return (error) => error?.code === code;
}

function databaseWithMutationRace(database, beforeBatch) {
  let armed = true;
  return new Proxy(database, {
    get(target, property, receiver) {
      if (property === "batch") {
        return async (statements) => {
          if (armed) {
            armed = false;
            await beforeBatch();
          }
          return target.batch(statements);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
}

async function suspendMembership(database) {
  await database
    .prepare(
      "UPDATE membership_states SET status = 'suspended', version = version + 1, updated_at_ms = ? WHERE member_id = 'membership-owner-a'",
    )
    .bind(NOW + 1)
    .run();
}

test("削除開始は即時にready取得を止め、30日猶予を既存retentionより延長しない", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const shortenedRetention = NOW + 5_000;
  await fixture.database
    .prepare("UPDATE private_files SET retention_expires_at_ms = ? WHERE id = ?")
    .bind(shortenedRetention, initialized.fileId)
    .run();

  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId, NOW + 1));
  assert.equal(deleted.status, "requested");
  assert.equal(deleted.purgeAtMs, shortenedRetention);
  assert.equal(deleted.purgeAtMs < NOW + USER_FILE_DELETION_GRACE_MS, true);
  assert.deepEqual(
    await fixture.database.prepare("SELECT status, revision FROM private_files WHERE id = ?")
      .bind(initialized.fileId).first(),
    { status: "deleted", revision: 3 },
  );
  await assert.rejects(
    fixture.storage.get(actor(initialized.fileId, NOW + 2)),
    rejectsWithCode("file_not_ready"),
  );
  assert.equal((await fixture.bucket.head(initialized.objectKey)) !== null, true);
});

test("deletedからreadyへの直接更新はguardなしで拒否し、期限内の本人取消だけが復元する", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId));
  await assert.rejects(
    fixture.database
      .prepare(
        "UPDATE private_files SET status = 'ready', deleted_at_ms = NULL, revision = revision + 1, updated_at_ms = ? WHERE id = ?",
      )
      .bind(NOW + 1, initialized.fileId)
      .run(),
    /PRIVATE_FILE_STATE_TRANSITION_INVALID/u,
  );

  const cancelled = await fixture.lifecycle.cancelDeletion(
    actor(initialized.fileId, NOW + 1),
  );
  assert.equal(cancelled.deletionId, deleted.deletionId);
  assert.equal(cancelled.status, "cancelled");
  assert.deepEqual(
    await fixture.database.prepare("SELECT status, deleted_at_ms FROM private_files WHERE id = ?")
      .bind(initialized.fileId).first(),
    { status: "ready", deleted_at_ms: null },
  );
  assert.deepEqual(
    await fixture.database.prepare("SELECT status FROM private_file_deletion_receipts WHERE id = ?")
      .bind(deleted.deletionId).first(),
    { status: "cancelled" },
  );
});

test("purgeは期限到達後にR2を消し、D1のfile行を消してreceiptだけをpurged tombstoneとして残す", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId));
  const result = await fixture.lifecycle.purge({ nowEpochMs: deleted.purgeAtMs });
  assert.deepEqual(result, {
    scanned: 1,
    claimed: 1,
    purged: 1,
    failed: 0,
    skipped: 0,
    nextCursor: null,
  });
  assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  assert.equal(
    await fixture.database.prepare("SELECT id FROM private_files WHERE id = ?")
      .bind(initialized.fileId).first(),
    null,
  );
  assert.deepEqual(
    await fixture.database.prepare("SELECT status, purged_at_ms FROM private_file_deletion_receipts WHERE id = ?")
      .bind(deleted.deletionId).first(),
    { status: "purged", purged_at_ms: deleted.purgeAtMs },
  );
  await assert.rejects(
    fixture.lifecycle.cancelDeletion(actor(initialized.fileId, deleted.purgeAtMs)),
    rejectsWith("access_denied"),
  );
});

test("R2 purge失敗はD1削除を進めず、次回のbounded sweepで再試行できる", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId));
  let fail = true;
  const failingBucket = new Proxy(fixture.bucket, {
    get(target, property, receiver) {
      if (property === "delete") {
        return async (key) => {
          if (fail) throw new Error("synthetic r2 failure");
          return target.delete(key);
        };
      }
      const value = Reflect.get(target, property, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  const failingLifecycle = createFileLifecycleService({
    database: fixture.database,
    bucket: failingBucket,
  });
  const failed = await failingLifecycle.purge({ nowEpochMs: deleted.purgeAtMs });
  assert.equal(failed.failed, 1);
  assert.equal(failed.purged, 0);
  assert.deepEqual(
    await fixture.database.prepare("SELECT status FROM private_file_deletion_receipts WHERE id = ?")
      .bind(deleted.deletionId).first(),
    { status: "purge_failed" },
  );
  assert.notEqual(await fixture.database.prepare("SELECT id FROM private_files WHERE id = ?")
    .bind(initialized.fileId).first(), null);

  fail = false;
  const retried = await fixture.lifecycle.purge({ nowEpochMs: deleted.purgeAtMs });
  assert.equal(retried.purged, 1);
  assert.equal(await fixture.bucket.head(initialized.objectKey), null);
});

test("取消は現在の本人・園認可と30日境界を再確認する", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId));
  await fixture.database
    .prepare("UPDATE session SET expires_at = ? WHERE id = 'session-owner-a'")
    .bind(NOW + 1)
    .run();
  await assert.rejects(
    fixture.lifecycle.cancelDeletion(actor(initialized.fileId, NOW + 2)),
    rejectsWith("access_denied"),
  );

  const lateNow = NOW + USER_FILE_DELETION_GRACE_MS + 60_000;
  await fixture.database
    .prepare("UPDATE session SET expires_at = ?, created_at = ?, updated_at = ? WHERE id = 'session-owner-a'")
    .bind(lateNow + 60_000, lateNow, lateNow)
    .run();
  await assert.rejects(
    fixture.lifecycle.cancelDeletion(actor(initialized.fileId, deleted.purgeAtMs)),
    rejectsWith("deletion_expired"),
  );
  assert.deepEqual(
    await fixture.database.prepare("SELECT status FROM private_files WHERE id = ?")
      .bind(initialized.fileId).first(),
    { status: "deleted" },
  );
});

test("mutation直前の所属停止は削除開始batchをrollbackする", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const racedDatabase = databaseWithMutationRace(
    fixture.database,
    () => suspendMembership(fixture.database),
  );
  const racedLifecycle = createFileLifecycleService({
    database: racedDatabase,
    bucket: fixture.bucket,
  });

  await assert.rejects(
    racedLifecycle.requestDeletion(actor(initialized.fileId)),
    rejectsWith("operation_conflict"),
  );
  assert.deepEqual(
    await fixture.database
      .prepare("SELECT status FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "ready" },
  );
  assert.equal(
    await fixture.database
      .prepare("SELECT id FROM private_file_deletion_receipts WHERE file_id = ?")
      .bind(initialized.fileId)
      .first(),
    null,
  );
});

test("mutation直前の所属停止は取消batchをrollbackする", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createReadyFile(fixture);
  const deleted = await fixture.lifecycle.requestDeletion(actor(initialized.fileId));
  const racedDatabase = databaseWithMutationRace(
    fixture.database,
    () => suspendMembership(fixture.database),
  );
  const racedLifecycle = createFileLifecycleService({
    database: racedDatabase,
    bucket: fixture.bucket,
  });

  await assert.rejects(
    racedLifecycle.cancelDeletion(actor(initialized.fileId, NOW + 1)),
    rejectsWith("operation_conflict"),
  );
  assert.deepEqual(
    await fixture.database
      .prepare("SELECT status FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "deleted" },
  );
  assert.deepEqual(
    await fixture.database
      .prepare("SELECT status, id FROM private_file_deletion_receipts WHERE file_id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "requested", id: deleted.deletionId },
  );
});
