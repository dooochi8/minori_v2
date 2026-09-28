import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { deflateSync } from "node:zlib";

import { Miniflare } from "miniflare";

import { createFileStorageService } from "../dist/domain/files/index.js";
import {
  FileMaintenanceError,
  createFileMaintenanceService,
} from "../dist/domain/files/maintenance.js";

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
  const name = `files-maintenance-${crypto.randomUUID()}`;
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
  const service = createFileStorageService({ database, bucket });
  return {
    bucket,
    database,
    service,
    maintenance: createFileMaintenanceService({ database, bucket }),
  };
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

function actor(overrides = {}) {
  return {
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    nowEpochMs: NOW,
    ...overrides,
  };
}

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) === 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBytes = Buffer.from(type, "ascii");
  const output = Buffer.alloc(12 + data.length);
  output.writeUInt32BE(data.length, 0);
  typeBytes.copy(output, 4);
  data.copy(output, 8);
  output.writeUInt32BE(crc32(Buffer.concat([typeBytes, data])), 8 + data.length);
  return output;
}

function validPng() {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0);
  header.writeUInt32BE(1, 4);
  header[8] = 8;
  header[9] = 6;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", deflateSync(Buffer.from([0, 12, 34, 56, 255]))),
      pngChunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

async function createPending(fixture, overrides = {}) {
  const initialized = await fixture.service.initialize(
    initializeRequest({ uploadExpiresAtMs: NOW + 1, ...overrides }),
  );
  await fixture.bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  return initialized;
}

async function insertClaim(database, fileId, expiresAtMs = NOW + 5_000) {
  await database.prepare(
    `INSERT INTO file_initialize_idempotency_records
     (organization_id, user_id, operation, idempotency_key, payload_fingerprint,
      file_id, status, claim_token, claim_expires_at_ms, revision, created_at_ms, updated_at_ms)
     VALUES (?, ?, 'initialize', ?, ?, ?, 'claimed', ?, ?, 1, ?, ?)`,
  ).bind(
    "garden-a",
    "owner-a",
    `maintenance-key-${fileId}`,
    "a".repeat(64),
    fileId,
    `claim-${fileId}`,
    expiresAtMs,
    NOW,
    NOW,
  ).run();
}

async function fileState(database, fileId) {
  return database.prepare(
    "SELECT status, revision, object_key FROM private_files WHERE id = ?",
  ).bind(fileId).first();
}

function canonicalObjectKey(fileId) {
  return "private/garden-a/owner-a/" + fileId + ".png";
}

function maintenanceRow(
  id,
  status,
  { createdAtMs = NOW, uploadExpiresAtMs = NOW - 1, objectKey } = {},
) {
  return {
    id,
    objectKey: objectKey ?? canonicalObjectKey(id),
    organizationId: "garden-a",
    ownerUserId: "owner-a",
    status,
    maxBytes: 1_048_576,
    uploadExpiresAtMs,
    retentionExpiresAtMs: createdAtMs + 30_000,
    revision: 1,
    createdAtMs,
    updatedAtMs: createdAtMs,
  };
}

async function insertMaintenanceRows(database, rows) {
  const statement =
    "INSERT INTO private_files " +
    "(id, object_key, organization_id, owner_user_id, status, extension, content_type, " +
    "max_bytes, upload_expires_at_ms, retention_expires_at_ms, revision, created_at_ms, updated_at_ms) " +
    "VALUES (?, ?, ?, ?, ?, 'png', 'image/png', ?, ?, ?, ?, ?, ?)";
  for (let offset = 0; offset < rows.length; offset += 50) {
    await database.batch(
      rows.slice(offset, offset + 50).map((row) => database.prepare(statement).bind(
        row.id,
        row.objectKey,
        row.organizationId,
        row.ownerUserId,
        row.status,
        row.maxBytes,
        row.uploadExpiresAtMs,
        row.retentionExpiresAtMs,
        row.revision,
        row.createdAtMs,
        row.updatedAtMs,
      )),
    );
  }
}

function errorCode(code) {
  return (error) => error instanceof FileMaintenanceError && error.code === code;
}

test("期限切れpendingをCASでrejected化しR2を掃除し、同じreceiptを保持する", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createPending(fixture);
  await insertClaim(fixture.database, initialized.fileId, NOW - 1);
  const result = await fixture.maintenance.run({ nowEpochMs: NOW + 2 });
  assert.deepEqual(result, {
    scanned: 1,
    rejected: 1,
    cleaned: 1,
    skipped: 0,
    failed: 0,
    nextCursor: null,
  });
  assert.deepEqual(await fileState(fixture.database, initialized.fileId), {
    status: "rejected",
    revision: 2,
    object_key: initialized.objectKey,
  });
  assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  assert.deepEqual(
    await fixture.database.prepare(
      "SELECT file_id, status, claim_token FROM file_initialize_idempotency_records WHERE file_id = ?",
    ).bind(initialized.fileId).first(),
    {
      file_id: initialized.fileId,
      status: "claimed",
      claim_token: `claim-${initialized.fileId}`,
    },
  );
  const rerun = await fixture.maintenance.run({ nowEpochMs: NOW + 3 });
  assert.equal(rerun.rejected, 1);
  assert.equal(rerun.cleaned, 1);
  assert.equal((await fileState(fixture.database, initialized.fileId)).status, "rejected");
});

test("active claimは保護し、lease失効後だけ同じfile IDをrejected化する", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createPending(fixture);
  await insertClaim(fixture.database, initialized.fileId, NOW + 5_000);
  const active = await fixture.maintenance.run({ nowEpochMs: NOW + 2 });
  assert.deepEqual(active, {
    scanned: 0,
    rejected: 0,
    cleaned: 0,
    skipped: 0,
    failed: 0,
    nextCursor: null,
  });
  assert.equal((await fileState(fixture.database, initialized.fileId)).status, "pending");
  assert.notEqual(await fixture.bucket.head(initialized.objectKey), null);

  await fixture.database.prepare(
    "UPDATE file_initialize_idempotency_records SET claim_expires_at_ms = ? WHERE file_id = ?",
  ).bind(NOW + 1, initialized.fileId).run();
  const expired = await fixture.maintenance.run({ nowEpochMs: NOW + 2 });
  assert.equal(expired.rejected, 1);
  assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  assert.equal(
    (await fixture.database.prepare(
      "SELECT file_id FROM file_initialize_idempotency_records WHERE file_id = ?",
    ).bind(initialized.fileId).first()).file_id,
    initialized.fileId,
  );
});

test("ready・deleted・未期限切れpending・canonical違反は触らない", async (t) => {
  const fixture = await createFixture(t);
  const live = await createPending(fixture, { uploadExpiresAtMs: NOW + 10_000 });
  const ready = await createPending(fixture);
  await fixture.service.complete({ ...actor(), fileId: ready.fileId });
  const deleted = await createPending(fixture);
  await fixture.service.complete({ ...actor(), fileId: deleted.fileId });
  await fixture.database.prepare(
    `UPDATE private_files
     SET status = 'deleted', deleted_at_ms = ?, revision = revision + 1, updated_at_ms = ?
     WHERE id = ?`,
  ).bind(NOW, NOW, deleted.fileId).run();
  const malformedFileId = "malformed-maintenance-file";
  await fixture.database.prepare(
    "INSERT INTO private_files " +
    "(id, object_key, organization_id, owner_user_id, status, extension, content_type, " +
    "max_bytes, upload_expires_at_ms, retention_expires_at_ms, revision, created_at_ms, updated_at_ms) " +
    "VALUES (?, 'private/wrong-key', 'garden-a', 'owner-a', 'rejected', 'png', 'image/png', " +
    "1048576, ?, ?, 1, ?, ?)",
  ).bind(malformedFileId, NOW + 1, NOW + 30_000, NOW, NOW).run();
  await fixture.bucket.put("private/wrong-key", validPng());
  // A rejected row with a non-canonical key must not become an R2 delete primitive.

  const result = await fixture.maintenance.run({ nowEpochMs: NOW + 2 });
  assert.equal(result.rejected, 0);
  assert.ok(result.skipped >= 1);
  assert.equal((await fileState(fixture.database, live.fileId)).status, "pending");
  assert.equal((await fileState(fixture.database, ready.fileId)).status, "ready");
  assert.equal((await fileState(fixture.database, deleted.fileId)).status, "deleted");
  assert.notEqual(await fixture.bucket.head(live.objectKey), null);
  assert.notEqual(await fixture.bucket.head("private/wrong-key"), null);
});

test("completeが先にreadyへ進んだ場合、保守CAS敗北後にR2を削除しない", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await createPending(fixture);
  let release;
  let reached;
  const reachedPromise = new Promise((resolve) => { reached = resolve; });
  const releasePromise = new Promise((resolve) => { release = resolve; });
  const database = new Proxy(fixture.database, {
    get(target, property, receiver) {
      if (property !== "prepare") return Reflect.get(target, property, receiver);
      return (sql) => {
        const statement = target.prepare(sql);
        if (!sql.includes("SET status = 'rejected'")) return statement;
        return {
          bind(...values) {
            const bound = statement.bind(...values);
            return {
              async run() {
                reached();
                await releasePromise;
                return bound.run();
              },
            };
          },
        };
      };
    },
  });
  const deletes = [];
  const bucket = new Proxy(fixture.bucket, {
    get(target, property, receiver) {
      if (property === "delete") {
        return async (key) => {
          deletes.push(key);
          return target.delete(key);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const maintenance = createFileMaintenanceService({ database, bucket });
  const pending = maintenance.run({ nowEpochMs: NOW + 2 });
  await reachedPromise;
  await fixture.service.complete({ ...actor({ nowEpochMs: NOW }), fileId: initialized.fileId });
  release();
  const result = await pending;
  assert.equal(result.skipped, 1);
  assert.equal(result.cleaned, 0);
  assert.deepEqual(deletes, []);
  assert.equal((await fileState(fixture.database, initialized.fileId)).status, "ready");
  assert.notEqual(await fixture.bucket.head(initialized.objectKey), null);
});

test("D1 CAS失敗はR2を削除せず、R2失敗と応答喪失はrejectedを維持して再試行できる", async (t) => {
  await t.test("D1失敗", async (t) => {
    const fixture = await createFixture(t);
    const initialized = await createPending(fixture);
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => {
          if (sql.includes("SET status = 'rejected'")) throw new Error("D1 unavailable");
          return target.prepare(sql);
        };
      },
    });
    const maintenance = createFileMaintenanceService({ database, bucket: fixture.bucket });
    await assert.rejects(
      maintenance.run({ nowEpochMs: NOW + 2 }),
      errorCode("storage_unavailable"),
    );
    assert.equal((await fileState(fixture.database, initialized.fileId)).status, "pending");
    assert.notEqual(await fixture.bucket.head(initialized.objectKey), null);
  });

  await t.test("D1適用後の応答喪失", async (t) => {
    const fixture = await createFixture(t);
    const initialized = await createPending(fixture);
    const database = new Proxy(fixture.database, {
      get(target, property, receiver) {
        if (property !== "prepare") return Reflect.get(target, property, receiver);
        return (sql) => {
          const statement = target.prepare(sql);
          if (!sql.includes("SET status = 'rejected'")) return statement;
          return {
            bind(...values) {
              const bound = statement.bind(...values);
              return {
                async run() {
                  await bound.run();
                  throw new Error("D1 response lost");
                },
              };
            },
          };
        };
      },
    });
    const maintenance = createFileMaintenanceService({ database, bucket: fixture.bucket });
    await assert.rejects(
      maintenance.run({ nowEpochMs: NOW + 2 }),
      errorCode("storage_unavailable"),
    );
    assert.equal((await fileState(fixture.database, initialized.fileId)).status, "rejected");
    assert.notEqual(await fixture.bucket.head(initialized.objectKey), null);
    const retried = await fixture.maintenance.run({ nowEpochMs: NOW + 3 });
    assert.equal(retried.cleaned, 1);
    assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  });

  await t.test("R2失敗後の再実行", async (t) => {
    const fixture = await createFixture(t);
    const initialized = await createPending(fixture);
    const failingBucket = new Proxy(fixture.bucket, {
      get(target, property, receiver) {
        if (property === "delete") return async () => { throw new Error("R2 unavailable"); };
        return Reflect.get(target, property, receiver);
      },
    });
    const failed = await createFileMaintenanceService({
      database: fixture.database,
      bucket: failingBucket,
    }).run({ nowEpochMs: NOW + 2 });
    assert.deepEqual(failed, {
      scanned: 1,
      rejected: 1,
      cleaned: 0,
      skipped: 0,
      failed: 1,
      nextCursor: null,
    });
    assert.equal((await fileState(fixture.database, initialized.fileId)).status, "rejected");
    assert.notEqual(await fixture.bucket.head(initialized.objectKey), null);
    const retried = await fixture.maintenance.run({ nowEpochMs: NOW + 3 });
    assert.equal(retried.cleaned, 1);
    assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  });

  await t.test("R2適用後の応答喪失", async (t) => {
    const fixture = await createFixture(t);
    const initialized = await createPending(fixture);
    const lostResponseBucket = new Proxy(fixture.bucket, {
      get(target, property, receiver) {
        if (property === "delete") {
          return async (key) => {
            await target.delete(key);
            throw new Error("R2 response lost");
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    const failed = await createFileMaintenanceService({
      database: fixture.database,
      bucket: lostResponseBucket,
    }).run({ nowEpochMs: NOW + 2 });
    assert.equal(failed.failed, 1);
    assert.equal((await fileState(fixture.database, initialized.fileId)).status, "rejected");
    assert.equal(await fixture.bucket.head(initialized.objectKey), null);
    const retried = await fixture.maintenance.run({ nowEpochMs: NOW + 3 });
    assert.equal(retried.cleaned, 1);
    assert.equal(await fixture.bucket.head(initialized.objectKey), null);
  });
});

test("100件のrejectedが先頭を占めてもkeyset cursorで後続pendingへ進む", async (t) => {
  const fixture = await createFixture(t);
  const rejected = Array.from({ length: 100 }, (_, index) => (
    maintenanceRow("old-rejected-" + String(index).padStart(3, "0"), "rejected")
  ));
  const pending = maintenanceRow("zzzz-expired-pending", "pending", {
    createdAtMs: NOW + 1,
  });
  await insertMaintenanceRows(fixture.database, [...rejected, pending]);
  await fixture.bucket.put(pending.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });

  const first = await fixture.maintenance.run({ nowEpochMs: NOW + 2, limit: 100 });
  assert.equal(first.scanned, 100);
  assert.equal(first.rejected, 100);
  assert.equal(first.cleaned, 100);
  assert.deepEqual(first.nextCursor, {
    createdAtMs: NOW,
    fileId: "old-rejected-099",
  });
  assert.equal((await fileState(fixture.database, pending.id)).status, "pending");

  const second = await fixture.maintenance.run({
    nowEpochMs: NOW + 2,
    limit: 100,
    cursor: first.nextCursor,
  });
  assert.equal(second.scanned, 1);
  assert.equal(second.rejected, 1);
  assert.equal(second.cleaned, 1);
  assert.equal(second.nextCursor, null);
  assert.equal((await fileState(fixture.database, pending.id)).status, "rejected");
  assert.equal(await fixture.bucket.head(pending.objectKey), null);
});

test("100件のcanonical不正行が先頭を占めても後続pendingを処理する", async (t) => {
  const fixture = await createFixture(t);
  const malformed = Array.from({ length: 100 }, (_, index) => {
    const id = "malformed-" + String(index).padStart(3, "0");
    return maintenanceRow(id, "rejected", {
      objectKey: "private/not-canonical/" + id,
    });
  });
  const pending = maintenanceRow("zzzz-valid-pending", "pending", {
    createdAtMs: NOW + 1,
  });
  await insertMaintenanceRows(fixture.database, [...malformed, pending]);
  await fixture.bucket.put(pending.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  let deleteCalls = 0;
  const bucket = new Proxy(fixture.bucket, {
    get(target, property, receiver) {
      if (property === "delete") {
        return async (key) => {
          deleteCalls += 1;
          return target.delete(key);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });
  const maintenance = createFileMaintenanceService({
    database: fixture.database,
    bucket,
  });

  const first = await maintenance.run({ nowEpochMs: NOW + 2, limit: 100 });
  assert.equal(first.scanned, 100);
  assert.equal(first.skipped, 100);
  assert.equal(first.rejected, 0);
  assert.equal(deleteCalls, 0);
  assert.deepEqual(first.nextCursor, {
    createdAtMs: NOW,
    fileId: "malformed-099",
  });
  assert.equal((await fileState(fixture.database, pending.id)).status, "pending");

  const second = await maintenance.run({
    nowEpochMs: NOW + 2,
    limit: 100,
    cursor: first.nextCursor,
  });
  assert.equal(second.scanned, 1);
  assert.equal(second.skipped, 0);
  assert.equal(second.rejected, 1);
  assert.equal(deleteCalls, 1);
  assert.equal(second.nextCursor, null);
});

test("keyset cursorの最終pageはnullになり、次の一巡を開始できる", async (t) => {
  const fixture = await createFixture(t);
  const rows = [
    maintenanceRow("boundary-a", "rejected"),
    maintenanceRow("boundary-b", "rejected"),
  ];
  await insertMaintenanceRows(fixture.database, rows);

  const first = await fixture.maintenance.run({ nowEpochMs: NOW + 2, limit: 2 });
  assert.deepEqual(first.nextCursor, {
    createdAtMs: NOW,
    fileId: "boundary-b",
  });
  const last = await fixture.maintenance.run({
    nowEpochMs: NOW + 2,
    limit: 2,
    cursor: first.nextCursor,
  });
  assert.equal(last.scanned, 0);
  assert.equal(last.nextCursor, null);
  const nextSweep = await fixture.maintenance.run({ nowEpochMs: NOW + 2, limit: 2 });
  assert.equal(nextSweep.scanned, 2);
});

test("保守処理の入力clockとbatch上限をfail closedにする", async (t) => {
  const fixture = await createFixture(t);
  await assert.rejects(
    fixture.maintenance.run({ nowEpochMs: -1 }),
    errorCode("invalid_input"),
  );
  await assert.rejects(
    fixture.maintenance.run({ nowEpochMs: NOW, limit: 101 }),
    errorCode("invalid_input"),
  );
  await assert.rejects(
    fixture.maintenance.run({
      nowEpochMs: NOW,
      cursor: { createdAtMs: -1, fileId: "malformed" },
    }),
    errorCode("invalid_input"),
  );
});
