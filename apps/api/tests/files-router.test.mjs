import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { deflateSync } from "node:zlib";

import { Miniflare } from "miniflare";

import {
  createFileStorageService,
} from "../dist/domain/files/index.js";
import { createD1FileInitializeIdempotency } from "../dist/domain/files/idempotency.js";
import { createFilesRouter } from "../dist/transport/files/router.js";

const ORIGIN = "https://minori.test";
const UPLOAD_ORIGIN = "https://uploads.example.test";
const NOW = 1_800_000_000_000;
const MIGRATIONS = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0007_rich_sharon_carter.sql",
  "0008_auth-email-rate-limits.sql",
  "0009_magenta_adam_destine.sql",
  "0010_classy_shiva.sql",
  "0011_goofy_wrecker.sql",
  "0012_grey_exiles.sql",
  "0013_motionless_gladiator.sql",
  "0015_salty_jean_grey.sql",
  "0025_two-factor.sql",
];

async function applyMigrations(database) {
  for (const name of MIGRATIONS) {
    const migration = await readFile(
      new URL(`../../../packages/db/drizzle/${name}`, import.meta.url),
      "utf8",
    );
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}

async function createFixture(t) {
  const name = `files-router-${crypto.randomUUID()}`;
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
    ).bind(NOW + 60_000, NOW, NOW),
    database.prepare(
      "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('garden-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
    database.prepare(
      "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('membership-owner-a', 'garden-a', 'owner-a', 'active', 1, ?, ?)",
    ).bind(NOW, NOW),
  ]);
  const bindings = { DB: database, FILES: bucket };
  const service = createFileStorageService({ database, bucket });
  return { bucket, database, bindings, service };
}

function jsonRequest(path, body, { idempotencyKey = "router-test-key-0001", origin = ORIGIN } = {}) {
  const headers = new Headers({
    origin,
    "content-type": "application/json",
    "Idempotency-Key": idempotencyKey,
  });
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function emptyPostRequest(path, { idempotencyKey = "router-test-key-0001", origin = ORIGIN, zeroLengthStream = false } = {}) {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: new Headers({ origin, "Idempotency-Key": idempotencyKey }),
    ...(zeroLengthStream ? { body: "" } : {}),
  });
}

function getRequest(path) {
  return new Request(`${ORIGIN}${path}`, { method: "GET" });
}

function session() {
  return { sessionId: "session-owner-a", userId: "owner-a" };
}

function baseOptions(fixture, overrides = {}) {
  return {
    getVerifiedSession: async () => session(),
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    readJson: (request) => request.json(),
    now: () => NOW,
    createStorageService: () => fixture.service,
    ...overrides,
  };
}

function initializeBody(overrides = {}) {
  return {
    feature_id: "feature-garden",
    filename: "drawing.png",
    mime_type: "image/png",
    size_bytes: 1_048_576,
    ...overrides,
  };
}

function createIdempotencyPort() {
  let record = null;
  let activeClaim = null;
  let rollbackCount = 0;
  let failNextCommit = false;
  return {
    get rollbackCount() {
      return rollbackCount;
    },
    setResponse(response) {
      if (record === null) throw new Error("no committed response");
      record = { ...record, response };
    },
    failNextCommit() {
      failNextCommit = true;
    },
    async begin(input) {
      if (activeClaim !== null) return { kind: "conflict" };
      if (record !== null) {
        if (
          record.organizationId !== input.organizationId ||
          record.userId !== input.userId ||
          record.key !== input.key
        ) {
          return { kind: "conflict" };
        }
        if (record.payloadFingerprint !== input.payloadFingerprint) {
          return { kind: "conflict" };
        }
        return { kind: "replay", response: record.response };
      }
      const claimToken = crypto.randomUUID();
      activeClaim = { ...input, claimToken };
      let rolledBack = false;
      return {
        kind: "new",
        claimToken,
        async commit(response) {
          if (rolledBack) throw new Error("claim rolled back");
          if (activeClaim?.claimToken !== claimToken) throw new Error("claim is not active");
          if (failNextCommit) {
            failNextCommit = false;
            record = { ...input, response };
            activeClaim = null;
            throw new Error("durable commit unavailable");
          }
          record = { ...input, response };
          activeClaim = null;
        },
        async rollback() {
          if (activeClaim?.claimToken !== claimToken) return;
          rolledBack = true;
          activeClaim = null;
          rollbackCount += 1;
        },
      };
    },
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

async function countPending(database) {
  const row = await database
    .prepare("SELECT COUNT(*) AS count FROM private_files WHERE status = 'pending'")
    .first();
  return Number(row.count);
}

function signer() {
  return {
    async issue(request) {
      return {
        ...request,
        method: "PUT",
        url: `${UPLOAD_ORIGIN}/put/${crypto.randomUUID()}`,
      };
    },
  };
}

function routerFor(fixture, overrides = {}) {
  return createFilesRouter(baseOptions(fixture, overrides));
}

async function call(router, fixture, request) {
  return router.request(request, undefined, fixture.bindings);
}

test("署名器・Feature認可・永続冪等性が未接続なら初期化せず503にする", async (t) => {
  const fixture = await createFixture(t);
  const router = routerFor(fixture);
  const response = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );

  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "FILE_UPLOAD_UNAVAILABLE");
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(await countPending(fixture.database), 0);
});

test("D1 durable portとfake signerのrouter再送は同じfile IDをreplayする", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => NOW,
  });
  const router = routerFor(fixture, {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    createInitializeIdempotency: () => idempotency,
  });
  const first = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(first.status, 201);
  const firstBody = await first.json();

  const replay = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), firstBody);
  assert.equal(await countPending(fixture.database), 1);

  const conflict = await call(
    router,
    fixture,
    jsonRequest(
      "/organizations/garden-a/uploads",
      initializeBody({ size_bytes: 2_048 }),
    ),
  );
  assert.equal(conflict.status, 409);
  assert.equal((await conflict.json()).code, "IDEMPOTENCY_CONFLICT");
  assert.equal(await countPending(fixture.database), 1);
});

test("冪等portのnull・undefined・不完全claim/replay結果を固定503へ閉じる", async (t) => {
  const fixture = await createFixture(t);
  const base = {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
  };
  const malformedResults = [
    null,
    undefined,
    { kind: "new", claimToken: "claim-only" },
    { kind: "replay", response: null },
    { kind: "replay", response: { file_id: "file-only" } },
  ];
  for (const result of malformedResults) {
    const router = routerFor(fixture, {
      ...base,
      initializeIdempotency: { begin: async () => result },
    });
    const response = await call(
      router,
      fixture,
      jsonRequest("/organizations/garden-a/uploads", initializeBody(), {
        idempotencyKey: `malformed-result-${String(malformedResults.indexOf(result)).padStart(4, "0")}`,
      }),
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "FILE_IDEMPOTENCY_UNAVAILABLE");
    assert.equal(await countPending(fixture.database), 0);
  }
});

test("credential付きuploadOriginは初回署名でもrejectしpendingを残さない", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  const router = routerFor(fixture, {
    uploadOrigin: "https://user:pass@uploads.example.test",
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  });
  const response = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "FILE_STORAGE_UNAVAILABLE");
  assert.equal(await countPending(fixture.database), 0);
  assert.equal(idempotency.rollbackCount, 1);
});

test("初期化は固定入力・署名URL・冪等replayを検証し、pendingを1件だけ作る", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  const clock = { value: NOW };
  const router = routerFor(fixture, {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
    now: () => clock.value,
  });
  const first = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(first.status, 201);
  const firstBody = await first.json();
  assert.match(firstBody.file_id, /^[0-9a-f-]{36}$/u);
  assert.equal(new URL(firstBody.upload_url).origin, UPLOAD_ORIGIN);
  assert.equal(await countPending(fixture.database), 1);

  const replay = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(replay.status, 201);
  assert.deepEqual(await replay.json(), firstBody);
  assert.equal(await countPending(fixture.database), 1);

  const extra = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", {
      ...initializeBody(),
      filename: "other.png",
    }),
  );
  assert.equal(extra.status, 409);
  assert.equal((await extra.json()).code, "IDEMPOTENCY_CONFLICT");

  clock.value = NOW + 15 * 60 * 1_000;
  await fixture.database
    .prepare("UPDATE session SET expires_at = ? WHERE id = 'session-owner-a'")
    .bind(clock.value + 60_000)
    .run();
  const expiredUploadReplay = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(expiredUploadReplay.status, 409);
  assert.equal((await expiredUploadReplay.json()).code, "UPLOAD_EXPIRED");

  await fixture.database
    .prepare("UPDATE session SET expires_at = ? WHERE id = 'session-owner-a'")
    .bind(clock.value)
    .run();
  const expiredReplay = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(expiredReplay.status, 403);
  assert.equal((await expiredReplay.json()).code, "FILE_ACCESS_DENIED");
  assert.equal(await countPending(fixture.database), 1);
});

test("署名発行失敗は成功に見せず、作成済みpendingと冪等claimを巻き戻す", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  let failSigning = true;
  const router = routerFor(fixture, {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: {
      async issue(request) {
        if (failSigning) throw new Error("signer is not configured");
        return {
          ...request,
          method: "PUT",
          url: `${UPLOAD_ORIGIN}/put/${crypto.randomUUID()}`,
        };
      },
    },
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  });
  const response = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );

  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "FILE_STORAGE_UNAVAILABLE");
  assert.equal(await countPending(fixture.database), 0);
  assert.equal(idempotency.rollbackCount, 1);

  failSigning = false;
  const retry = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(retry.status, 201);
  assert.equal(await countPending(fixture.database), 1);
});

test("Date範囲外になる安全整数clockは期限応答前にcleanupし副作用なく503にする", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  const boundaryClock = 8_640_000_000_000_000;
  await fixture.database
    .prepare("UPDATE session SET expires_at = ?, created_at = ?, updated_at = ? WHERE id = 'session-owner-a'")
    .bind(boundaryClock + 60_000, boundaryClock, boundaryClock)
    .run();
  const router = routerFor(fixture, {
    now: () => boundaryClock,
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  });
  const response = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, "FILE_STORAGE_UNAVAILABLE");
  assert.equal(await countPending(fixture.database), 0);
  assert.equal(idempotency.rollbackCount, 1);
});

test("冪等claimの適用後throwは結果不明としてpendingとreplayを保持する", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  idempotency.failNextCommit();
  const router = routerFor(fixture, {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  });
  const failed = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).code, "FILE_IDEMPOTENCY_UNAVAILABLE");
  assert.equal(await countPending(fixture.database), 1);
  assert.equal(idempotency.rollbackCount, 0);

  const retry = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(retry.status, 201);
  const retryBody = await retry.json();
  const pending = await fixture.database
    .prepare("SELECT id FROM private_files WHERE status = 'pending'")
    .first();
  assert.equal(retryBody.file_id, pending.id);
  assert.equal(await countPending(fixture.database), 1);
});

test("冪等replayの署名URLと期限をconfigured origin・pending metadataへ再拘束する", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  const router = routerFor(fixture, {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  });
  const first = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(first.status, 201);
  const original = await first.json();
  const tamperedResponses = [
    { ...original, upload_url: "https://attacker.example/upload" },
    { ...original, upload_url: "https://user:pass@uploads.example.test/upload" },
    { ...original, upload_url: "https://uploads.example.test/upload#fragment" },
    {
      ...original,
      expires_at: new Date(Date.parse(original.expires_at) + 1_000).toISOString(),
    },
  ];
  for (const tampered of tamperedResponses) {
    idempotency.setResponse(tampered);
    const response = await call(
      router,
      fixture,
      jsonRequest("/organizations/garden-a/uploads", initializeBody()),
    );
    assert.equal(response.status, 503);
    assert.equal((await response.json()).code, "FILE_IDEMPOTENCY_UNAVAILABLE");
  }
  assert.equal(await countPending(fixture.database), 1);
});

test("complete/getはfile metadataから園を導出し、毎回認可してno-storeで返す", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await fixture.service.initialize({
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: NOW + 30_000,
    nowEpochMs: NOW,
  });
  const bytes = validPng();
  await fixture.bucket.put(initialized.objectKey, bytes, {
    httpMetadata: { contentType: "image/png" },
  });
  const router = routerFor(fixture);

  const complete = await call(
    router,
    fixture,
    emptyPostRequest(`/files/${initialized.fileId}/complete`),
  );
  assert.equal(complete.status, 200);
  assert.deepEqual(await complete.json(), {
    file_id: initialized.fileId,
    status: "ready",
  });
  assert.equal(complete.headers.get("cache-control"), "no-store");

  const content = await call(
    router,
    fixture,
    getRequest(`/files/${initialized.fileId}/content`),
  );
  assert.equal(content.status, 200);
  assert.equal(content.headers.get("cache-control"), "no-store");
  assert.equal(content.headers.get("pragma"), "no-cache");
  assert.equal(content.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await content.arrayBuffer()), bytes);
});

test("completeは、Workerが本文なしPOSTを長さ0のストリームとして渡しても確定できる", async (t) => {
  const fixture = await createFixture(t);
  const initialized = await fixture.service.initialize({
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: NOW + 30_000,
    nowEpochMs: NOW,
  });
  await fixture.bucket.put(initialized.objectKey, validPng(), {
    httpMetadata: { contentType: "image/png" },
  });

  const complete = await call(
    routerFor(fixture),
    fixture,
    emptyPostRequest(`/files/${initialized.fileId}/complete`, { zeroLengthStream: true }),
  );
  assert.equal(complete.status, 200);
  assert.deepEqual(await complete.json(), { file_id: initialized.fileId, status: "ready" });
});

test("Content-Length: 0でも実bodyを空POSTとして扱わずserviceへ渡さない", async (t) => {
  const fixture = await createFixture(t);
  let serviceCalls = 0;
  const router = routerFor(fixture, {
    createStorageService: () => {
      serviceCalls += 1;
      return fixture.service;
    },
  });
  const response = await call(
    router,
    fixture,
    new Request(`${ORIGIN}/files/not-a-file/complete`, {
      method: "POST",
      headers: new Headers({
        origin: ORIGIN,
        "content-length": "0",
        "Idempotency-Key": "router-test-key-0001",
      }),
      body: "{}",
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).code, "INVALID_REQUEST");
  assert.equal(serviceCalls, 0);
});

test("Origin・Session・body・Idempotency-Keyの境界をfail-closedにする", async (t) => {
  const fixture = await createFixture(t);
  const idempotency = createIdempotencyPort();
  const options = {
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
  };
  const router = routerFor(fixture, options);

  const untrusted = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody(), {
      origin: "https://attacker.example",
    }),
  );
  assert.equal(untrusted.status, 403);
  assert.equal(await countPending(fixture.database), 0);

  const unauthenticated = await call(
    createFilesRouter(baseOptions(fixture, {
      ...options,
      getVerifiedSession: async () => null,
    })),
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody()),
  );
  assert.equal(unauthenticated.status, 401);

  const extraField = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", {
      ...initializeBody(),
      unexpected: true,
    }, { idempotencyKey: "router-test-key-0002" }),
  );
  assert.equal(extraField.status, 400);
  assert.equal(await countPending(fixture.database), 0);

  const shortKey = await call(
    router,
    fixture,
    jsonRequest("/organizations/garden-a/uploads", initializeBody(), {
      idempotencyKey: "short",
    }),
  );
  assert.equal(shortKey.status, 400);
  assert.equal(await countPending(fixture.database), 0);
});
