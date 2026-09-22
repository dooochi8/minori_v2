import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { deflateSync } from "node:zlib";

import { Miniflare } from "miniflare";

import {
  FileStorageError,
  USER_UPLOAD_RETENTION_MS,
  createFileStorageService,
  issueBoundPresignedUpload,
  unconnectedPresignedUploadIssuer,
} from "../dist/domain/files/index.js";

const NOW = 1_800_000_000_000;
const migrationNames = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0007_rich_sharon_carter.sql",
];

async function applyMigrations(database) {
  for (const name of migrationNames) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t) {
  const name = `files-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [
      {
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
      },
    ],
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
    ).bind(NOW + 60_000, NOW, NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
  ]);
  return {
    bucket,
    database,
    service: createFileStorageService({ database, bucket }),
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

function initializeRequest(overrides = {}) {
  return {
    ...actor(),
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: NOW + 30_000,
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
  const pixels = Buffer.from([0, 12, 34, 56, 255]);
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk("IHDR", header),
      pngChunk("IDAT", deflateSync(pixels)),
      pngChunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

async function initializeAndPut(service, bucket, overrides = {}) {
  const initialized = await service.initialize(initializeRequest(overrides));
  const bytes = validPng();
  await bucket.put(initialized.objectKey, bytes, {
    httpMetadata: { contentType: "image/png" },
  });
  return { bytes, initialized };
}

function rejectsWith(code) {
  return (error) => error instanceof FileStorageError && error.code === code;
}

test("initialization fixes a server-generated private key and pending metadata", async (t) => {
  const { database, service } = await createFixture(t);
  const initialized = await service.initialize({
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: NOW + 30_000,
    nowEpochMs: NOW,
  });

  assert.match(initialized.fileId, /^[0-9a-f-]{36}$/u);
  assert.equal(
    initialized.objectKey,
    `private/garden-a/owner-a/${initialized.fileId}.png`,
  );
  assert.deepEqual(initialized.upload, {
    objectKey: initialized.objectKey,
    contentType: "image/png",
    maxBytes: 1_048_576,
    expiresAtMs: NOW + 30_000,
  });
  assert.deepEqual(
    await database
      .prepare(
        "SELECT id, object_key, status, organization_id, owner_user_id FROM private_files WHERE id = ?",
      )
      .bind(initialized.fileId)
      .first(),
    {
      id: initialized.fileId,
      object_key: initialized.objectKey,
      status: "pending",
      organization_id: "garden-a",
      owner_user_id: "owner-a",
    },
  );
});

test("a complete valid PNG becomes ready and can be retrieved only by its owner", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const { bytes, initialized } = await initializeAndPut(service, bucket);

  assert.deepEqual(await service.complete({ ...actor(), fileId: initialized.fileId }), {
    replayed: false,
  });
  assert.deepEqual(await service.complete({ ...actor(), fileId: initialized.fileId }), {
    replayed: true,
  });
  const retrieved = await service.get({ ...actor(), fileId: initialized.fileId });
  assert.deepEqual(retrieved.bytes, bytes);
  assert.equal(retrieved.contentType, "image/png");
  assert.match(retrieved.sha256, /^[0-9a-f]{64}$/u);
  assert.deepEqual(
    await database
      .prepare("SELECT status, object_version IS NOT NULL AS has_version, revision FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "ready", has_version: 1, revision: 2 },
  );
});

test("current session, membership, tenant, and ownership are checked on every operation", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const { initialized } = await initializeAndPut(service, bucket);
  await service.complete({ ...actor(), fileId: initialized.fileId });
  await database.batch([
    database.prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('member-b', 'Member B', 'member-b@example.test', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-member-b', 'garden-a', 'member-b', 'member', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-member-b', 'garden-a', 'member-b', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-member-b', ?, 'session-token-b', ?, ?, 'member-b')",
    ).bind(NOW + 60_000, NOW, NOW),
    database.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-b', 'Garden B', 'garden-b', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-b', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('membership-owner-a-b', 'garden-b', 'owner-a', 'owner', ?)",
    ).bind(NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a-b', 'garden-b', 'owner-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
  ]);

  await assert.rejects(
    service.get({
      ...actor({ sessionId: "session-member-b", actorUserId: "member-b" }),
      fileId: initialized.fileId,
    }),
    rejectsWith("access_denied"),
  );
  await assert.rejects(
    service.get({
      ...actor({ organizationId: "garden-b" }),
      fileId: initialized.fileId,
    }),
    rejectsWith("access_denied"),
  );
  await assert.rejects(
    service.get({
      ...actor({ organizationId: "garden-b" }),
      fileId: "nonexistent-file-id",
    }),
    rejectsWith("access_denied"),
  );
  await database
    .prepare("UPDATE membership_states SET status = 'suspended' WHERE member_id = 'membership-owner-a'")
    .run();
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("access_denied"),
  );
  await database
    .prepare("UPDATE membership_states SET status = 'active' WHERE member_id = 'membership-owner-a'")
    .run();
  await database
    .prepare("UPDATE session SET expires_at = ? WHERE id = 'session-owner-a'")
    .bind(NOW)
    .run();
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("access_denied"),
  );
});

test("unknown database roles fail closed for initialization and every ready-file operation", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const { initialized } = await initializeAndPut(service, bucket);
  await service.complete({ ...actor(), fileId: initialized.fileId });
  await database
    .prepare("UPDATE member SET role = 'owner,admin' WHERE id = 'membership-owner-a'")
    .run();

  await assert.rejects(service.initialize(initializeRequest()), rejectsWith("access_denied"));
  for (const operation of [
    () => service.get({ ...actor(), fileId: initialized.fileId }),
    () => service.complete({ ...actor(), fileId: initialized.fileId }),
    () => service.delete({ ...actor(), fileId: initialized.fileId }),
  ]) {
    await assert.rejects(operation(), rejectsWith("access_denied"));
  }
});

test("database guards keep file identity and the fixed upload contract immutable", async (t) => {
  const { database, service } = await createFixture(t);
  const initialized = await service.initialize(initializeRequest());
  await database.batch([
    database.prepare(
      "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('other-user', 'Other', 'other@example.test', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO organization (id, name, slug, created_at) VALUES ('other-garden', 'Other Garden', 'other-garden', ?)",
    ).bind(NOW),
  ]);
  for (const sql of [
    "UPDATE private_files SET object_key = 'private/other' WHERE id = ?",
    "UPDATE private_files SET organization_id = 'other-garden' WHERE id = ?",
    "UPDATE private_files SET owner_user_id = 'other-user' WHERE id = ?",
    "UPDATE private_files SET max_bytes = max_bytes + 1 WHERE id = ?",
    "UPDATE private_files SET upload_expires_at_ms = upload_expires_at_ms + 1 WHERE id = ?",
    "UPDATE private_files SET created_at_ms = created_at_ms + 1 WHERE id = ?",
  ]) {
    await assert.rejects(
      database.prepare(sql).bind(initialized.fileId).run(),
      /PRIVATE_FILE_IDENTITY_IMMUTABLE/u,
    );
  }
  assert.deepEqual(
    await database
      .prepare("SELECT object_key, organization_id, owner_user_id, max_bytes FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    {
      object_key: initialized.objectKey,
      organization_id: "garden-a",
      owner_user_id: "owner-a",
      max_bytes: 1_048_576,
    },
  );
  await assert.rejects(
    database
      .prepare(
        `INSERT INTO private_files
         (id, object_key, organization_id, owner_user_id, status, extension,
          content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms,
          revision, created_at_ms, updated_at_ms)
         VALUES ('invalid-max', 'private/garden-a/owner-a/invalid-max.png',
                 'garden-a', 'owner-a', 'pending', 'png', 'image/png',
                 5242881, ?, ?, 1, ?, ?)`,
      )
      .bind(NOW + 1, NOW + USER_UPLOAD_RETENTION_MS, NOW, NOW)
      .run(),
    /private_files_numbers/u,
  );
});

test("corrupt persisted bounds fail before any R2 body read", async (t) => {
  const { bucket, database } = await createFixture(t);
  let r2Reads = 0;
  const service = createFileStorageService({
    database: new Proxy(database, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql) => {
            if (!sql.includes("FROM private_files WHERE id = ?")) return target.prepare(sql);
            return {
              bind() {
                return {
                  async first() {
                    return {
                      id: "corrupt-file",
                      object_key: "private/garden-a/owner-a/corrupt-file.png",
                      organization_id: "garden-a",
                      owner_user_id: "owner-a",
                      status: "ready",
                      extension: "png",
                      content_type: "image/png",
                      max_bytes: 5_242_881,
                      upload_expires_at_ms: NOW + 1,
                      retention_expires_at_ms: NOW + USER_UPLOAD_RETENTION_MS,
                      object_version: "version",
                      object_etag: "etag",
                      size_bytes: 1,
                      sha256: "a".repeat(64),
                      revision: 2,
                      created_at_ms: NOW,
                    };
                  },
                };
              },
            };
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
    bucket: new Proxy(bucket, {
      get(target, property, receiver) {
        if (property === "get") {
          return async (...args) => {
            r2Reads += 1;
            return target.get(...args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  });
  await assert.rejects(
    service.get({ ...actor(), fileId: "corrupt-file" }),
    rejectsWith("storage_unavailable"),
  );
  assert.equal(r2Reads, 0);
});

test("unsupported, unsafe, empty, and expired uploads are denied", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  for (const request of [
    initializeRequest({ extension: "jpg" }),
    initializeRequest({ contentType: "image/jpeg" }),
    initializeRequest({ maxBytes: 0 }),
    initializeRequest({ maxBytes: Number.POSITIVE_INFINITY }),
    initializeRequest({ uploadExpiresAtMs: NOW }),
    initializeRequest({ uploadExpiresAtMs: NOW + 15 * 60 * 1_000 + 1 }),
  ]) {
    await assert.rejects(service.initialize(request), rejectsWith("invalid_input"));
  }

  const cases = [
    {
      label: "empty",
      bytes: new Uint8Array(),
      contentType: "image/png",
      maxBytes: 100,
    },
    {
      label: "mime mismatch",
      bytes: validPng(),
      contentType: "application/octet-stream",
      maxBytes: 1_000,
    },
    {
      label: "invalid content",
      bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0]),
      contentType: "image/png",
      maxBytes: 1_000,
    },
    {
      label: "corrupt full-content checksum",
      bytes: (() => {
        const bytes = validPng();
        bytes[bytes.length - 1] ^= 1;
        return bytes;
      })(),
      contentType: "image/png",
      maxBytes: 1_000,
    },
    {
      label: "invalid compressed image data",
      bytes: new Uint8Array(
        Buffer.concat([
          Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
          pngChunk("IHDR", (() => {
            const header = Buffer.alloc(13);
            header.writeUInt32BE(1, 0);
            header.writeUInt32BE(1, 4);
            header[8] = 8;
            header[9] = 6;
            return header;
          })()),
          pngChunk("IDAT", Buffer.from([1, 2, 3])),
          pngChunk("IEND", Buffer.alloc(0)),
        ]),
      ),
      contentType: "image/png",
      maxBytes: 1_000,
    },
    {
      label: "oversized",
      bytes: new Uint8Array(101),
      contentType: "image/png",
      maxBytes: 100,
    },
  ];
  for (const scenario of cases) {
    await t.test(scenario.label, async () => {
      const initialized = await service.initialize(
        initializeRequest({ maxBytes: scenario.maxBytes }),
      );
      await bucket.put(initialized.objectKey, scenario.bytes, {
        httpMetadata: { contentType: scenario.contentType },
      });
      await assert.rejects(
        service.complete({ ...actor(), fileId: initialized.fileId }),
        rejectsWith("file_rejected"),
      );
      assert.equal(await bucket.head(initialized.objectKey), null);
      assert.deepEqual(
        await database
          .prepare("SELECT status FROM private_files WHERE id = ?")
          .bind(initialized.fileId)
          .first(),
        { status: "rejected" },
      );
    });
  }

  const expired = await service.initialize(initializeRequest({ uploadExpiresAtMs: NOW + 1 }));
  await bucket.put(expired.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  await assert.rejects(
    service.complete({ ...actor({ nowEpochMs: NOW + 1 }), fileId: expired.fileId }),
    rejectsWith("upload_expired"),
  );
});

test("pending, rejected, and deleted files are never returned", async (t) => {
  const { bucket, service } = await createFixture(t);
  const pending = await service.initialize(initializeRequest());
  await assert.rejects(
    service.get({ ...actor(), fileId: pending.fileId }),
    rejectsWith("file_not_ready"),
  );

  await bucket.put(pending.objectKey, new Uint8Array([1]), {
    httpMetadata: { contentType: "image/png" },
  });
  await assert.rejects(
    service.complete({ ...actor(), fileId: pending.fileId }),
    rejectsWith("file_rejected"),
  );
  await assert.rejects(
    service.get({ ...actor(), fileId: pending.fileId }),
    rejectsWith("file_not_ready"),
  );

  const { initialized } = await initializeAndPut(service, bucket);
  await service.complete({ ...actor(), fileId: initialized.fileId });
  assert.deepEqual(await service.delete({ ...actor(), fileId: initialized.fileId }), {
    replayed: false,
  });
  assert.deepEqual(await service.delete({ ...actor(), fileId: initialized.fileId }), {
    replayed: true,
  });
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("file_not_ready"),
  );
});

test("concurrent completion is idempotent and object replacement after verification is rejected", async (t) => {
  const { bucket, service } = await createFixture(t);
  const { initialized } = await initializeAndPut(service, bucket);
  const results = await Promise.all([
    service.complete({ ...actor(), fileId: initialized.fileId }),
    service.complete({ ...actor(), fileId: initialized.fileId }),
  ]);
  assert.deepEqual(
    results.map(({ replayed }) => replayed).sort(),
    [false, true],
  );

  await bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("object_changed"),
  );
  await assert.rejects(
    service.complete({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("object_changed"),
  );
});

test("retention starts at initialization and cannot be extended by read or completion replay", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const { initialized } = await initializeAndPut(service, bucket);
  await service.complete({ ...actor(), fileId: initialized.fileId });
  const retentionExpiresAtMs = NOW + USER_UPLOAD_RETENTION_MS;
  assert.deepEqual(
    await database
      .prepare("SELECT retention_expires_at_ms FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { retention_expires_at_ms: retentionExpiresAtMs },
  );
  await database
    .prepare("UPDATE session SET created_at = ?, updated_at = ?, expires_at = ? WHERE id = 'session-owner-a'")
    .bind(retentionExpiresAtMs - 1_000, retentionExpiresAtMs - 1_000, retentionExpiresAtMs + 60_000)
    .run();
  await service.get({
    ...actor({ nowEpochMs: retentionExpiresAtMs - 1 }),
    fileId: initialized.fileId,
  });
  await assert.rejects(
    service.get({
      ...actor({ nowEpochMs: retentionExpiresAtMs }),
      fileId: initialized.fileId,
    }),
    rejectsWith("retention_expired"),
  );
  await assert.rejects(
    service.complete({
      ...actor({ nowEpochMs: retentionExpiresAtMs }),
      fileId: initialized.fileId,
    }),
    rejectsWith("retention_expired"),
  );
  assert.deepEqual(
    await database
      .prepare("SELECT retention_expires_at_ms, revision FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { retention_expires_at_ms: retentionExpiresAtMs, revision: 2 },
  );
});

test("a stale rejection cannot delete an object another completion made ready", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const initialized = await service.initialize(initializeRequest());
  await bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "application/octet-stream" },
  });
  let releaseReject;
  let signalReject;
  const rejectReached = new Promise((resolve) => { signalReject = resolve; });
  const rejectReleased = new Promise((resolve) => { releaseReject = resolve; });
  let deleteCalls = 0;
  const staleRejectService = createFileStorageService({
    database: new Proxy(database, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql) => {
            if (!sql.includes("SET status = 'rejected'")) return target.prepare(sql);
            return {
              bind(...values) {
                const statement = target.prepare(sql).bind(...values);
                return {
                  async run() {
                    signalReject();
                    await rejectReleased;
                    return statement.run();
                  },
                };
              },
            };
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
    bucket: new Proxy(bucket, {
      get(target, property, receiver) {
        if (property === "delete") {
          return async (...args) => {
            deleteCalls += 1;
            return target.delete(...args);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  });

  const staleRejection = staleRejectService.complete({
    ...actor(),
    fileId: initialized.fileId,
  });
  await rejectReached;
  const readyBytes = validPng();
  await bucket.put(initialized.objectKey, readyBytes, {
    httpMetadata: { contentType: "image/png" },
  });
  assert.deepEqual(await service.complete({ ...actor(), fileId: initialized.fileId }), {
    replayed: false,
  });
  releaseReject();
  await assert.rejects(staleRejection, rejectsWith("operation_conflict"));
  assert.equal(deleteCalls, 0);
  assert.deepEqual(
    (await service.get({ ...actor(), fileId: initialized.fileId })).bytes,
    readyBytes,
  );
});

test("download rechecks authorization and file state after the bounded R2 read", async (t) => {
  for (const scenario of ["membership suspended", "file deleted"]) {
    await t.test(scenario, async (t) => {
      const { bucket, database, service } = await createFixture(t);
      const { initialized } = await initializeAndPut(service, bucket);
      await service.complete({ ...actor(), fileId: initialized.fileId });
      let releaseRead;
      let signalRead;
      const readReached = new Promise((resolve) => { signalRead = resolve; });
      const readReleased = new Promise((resolve) => { releaseRead = resolve; });
      const delayedService = createFileStorageService({
        database,
        bucket: new Proxy(bucket, {
          get(target, property, receiver) {
            if (property === "get") {
              return async (...args) => {
                const object = await target.get(...args);
                signalRead();
                await readReleased;
                return object;
              };
            }
            const value = Reflect.get(target, property, receiver);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }),
      });
      const pendingRead = delayedService.get({ ...actor(), fileId: initialized.fileId });
      await readReached;
      if (scenario === "membership suspended") {
        await database
          .prepare("UPDATE membership_states SET status = 'suspended' WHERE member_id = 'membership-owner-a'")
          .run();
      } else {
        await service.delete({ ...actor(), fileId: initialized.fileId });
      }
      releaseRead();
      await assert.rejects(
        pendingRead,
        rejectsWith(scenario === "membership suspended" ? "access_denied" : "file_not_ready"),
      );
    });
  }
});

test("R2 and D1 failures fail closed without promoting pending metadata", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const initialized = await service.initialize(initializeRequest());
  const r2FailureService = createFileStorageService({
    database,
    bucket: new Proxy(bucket, {
      get(target, property, receiver) {
        if (property === "head") return async () => { throw new Error("synthetic"); };
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  });
  await assert.rejects(
    r2FailureService.complete({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("storage_unavailable"),
  );
  assert.deepEqual(
    await database
      .prepare("SELECT status FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "pending" },
  );

  await bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });
  const databaseFailureService = createFileStorageService({
    database: new Proxy(database, {
      get(target, property, receiver) {
        if (property === "prepare") {
          return (sql) => {
            if (sql.includes("SET status = 'ready'")) throw new Error("synthetic");
            return target.prepare(sql);
          };
        }
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
    bucket,
  });
  await assert.rejects(
    databaseFailureService.complete({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("storage_unavailable"),
  );
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("file_not_ready"),
  );
});

test("delete marks metadata inaccessible before best-effort R2 cleanup", async (t) => {
  const { bucket, database, service } = await createFixture(t);
  const { initialized } = await initializeAndPut(service, bucket);
  await service.complete({ ...actor(), fileId: initialized.fileId });
  const failingDelete = createFileStorageService({
    database,
    bucket: new Proxy(bucket, {
      get(target, property, receiver) {
        if (property === "delete") return async () => { throw new Error("synthetic"); };
        const value = Reflect.get(target, property, receiver);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }),
  });
  await assert.rejects(
    failingDelete.delete({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("storage_unavailable"),
  );
  assert.deepEqual(
    await database
      .prepare("SELECT status FROM private_files WHERE id = ?")
      .bind(initialized.fileId)
      .first(),
    { status: "deleted" },
  );
  await assert.rejects(
    service.get({ ...actor(), fileId: initialized.fileId }),
    rejectsWith("file_not_ready"),
  );
  assert.deepEqual(await service.delete({ ...actor(), fileId: initialized.fileId }), {
    replayed: true,
  });
  assert.equal(await bucket.head(initialized.objectKey), null);
});

test("the presigned upload port remains explicitly unconnected and cannot accept an arbitrary URL", async () => {
  const request = {
    objectKey: "private/garden-a/owner-a/server-generated.png",
    contentType: "image/png",
    maxBytes: 100,
    expiresAtMs: NOW + 1,
  };
  await assert.rejects(
    unconnectedPresignedUploadIssuer.issue(request),
    rejectsWith("presigned_upload_unavailable"),
  );
  await assert.rejects(
    issueBoundPresignedUpload(
      {
        async issue(input) {
          return {
            ...input,
            method: "PUT",
            url: "https://attacker.example/upload",
          };
        },
      },
      request,
      "https://expected.example",
    ),
    rejectsWith("presigned_upload_unavailable"),
  );
});
