import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import { createFileStorageService } from "../dist/domain/files/index.js";
import { createD1FileInitializeIdempotency } from "../dist/domain/files/idempotency.js";
import { createFilesRouter } from "../dist/transport/files/router.js";

const ORIGIN = "https://minori.test";
const UPLOAD_ORIGIN = "https://uploads.example.test";
const NOW = 1_800_000_000_000;
const CLAIM_LEASE_MS = 5 * 60 * 1_000;
const UPLOAD_WINDOW_MS = 15 * 60 * 1_000;
const KEY = "durable-retry-key-0001";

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
  const name = `files-durable-retry-${crypto.randomUUID()}`;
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
  const bindings = { DB: database, FILES: bucket };
  return {
    bucket,
    database,
    bindings,
    service: createFileStorageService({ database, bucket }),
  };
}

function initializeBody() {
  return {
    feature_id: "feature-garden",
    filename: "drawing.png",
    mime_type: "image/png",
    size_bytes: 1_048_576,
  };
}

function input(nowEpochMs = NOW) {
  return {
    organizationId: "garden-a",
    userId: "owner-a",
    nowEpochMs,
    operation: "initialize",
    key: KEY,
    payloadFingerprint: "a".repeat(64),
  };
}

function routerInput(nowEpochMs = NOW) {
  return {
    ...input(nowEpochMs),
    payloadFingerprint: createHash("sha256")
      .update(JSON.stringify(initializeBody()))
      .digest("hex"),
  };
}

function jsonRequest() {
  return new Request(`${ORIGIN}/organizations/garden-a/uploads`, {
    method: "POST",
    headers: new Headers({
      origin: ORIGIN,
      "content-type": "application/json",
      "Idempotency-Key": KEY,
    }),
    body: JSON.stringify(initializeBody()),
  });
}

function session() {
  return { sessionId: "session-owner-a", userId: "owner-a" };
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

function routerFor(fixture, now, idempotency, overrides = {}) {
  return createFilesRouter({
    getVerifiedSession: async () => session(),
    isTrustedOrigin: (request) => request.headers.get("origin") === ORIGIN,
    readJson: (request) => request.json(),
    now: () => now.value,
    uploadOrigin: UPLOAD_ORIGIN,
    presignedUploadIssuer: signer(),
    authorizeFeature: async () => true,
    initializeIdempotency: idempotency,
    createStorageService: () => fixture.service,
    ...overrides,
  });
}

async function call(router, fixture) {
  return router.request(jsonRequest(), undefined, fixture.bindings);
}

async function pendingRows(database) {
  const result = await database
    .prepare(
      "SELECT id, upload_expires_at_ms FROM private_files WHERE status = 'pending' ORDER BY id",
    )
    .all();
  return result.results;
}

async function receipt(database) {
  return database
    .prepare(
      `SELECT file_id, status, claim_token, claim_expires_at_ms
       FROM file_initialize_idempotency_records
       WHERE organization_id = 'garden-a' AND user_id = 'owner-a'
         AND operation = 'initialize' AND idempotency_key = ?`,
    )
    .bind(KEY)
    .first();
}

function databaseThatThrowsAfterPrivateFileInsert(database) {
  const realPrepare = database.prepare.bind(database);
  const wrapped = Object.create(database);
  wrapped.prepare = (sql) => {
    const statement = realPrepare(sql);
    if (!sql.includes("INSERT INTO private_files")) return statement;
    const wrap = (bound) => new Proxy(bound, {
      get(target, property, receiver) {
        if (property === "bind") return (...args) => wrap(target.bind(...args));
        if (property === "run") {
          return async (...args) => {
            await target.run(...args);
            throw new Error("private file insert response lost");
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    return wrap(statement);
  };
  return wrapped;
}

function databaseThatThrowsAroundBatch(database, mode) {
  const wrapped = Object.create(database);
  wrapped.prepare = database.prepare.bind(database);
  wrapped.batch = async (statements) => {
    if (mode === "after") {
      await database.batch(statements);
    }
    throw new Error(`cleanup batch ${mode} failure`);
  };
  return wrapped;
}

async function initializePending(fixture, claim, nowEpochMs = NOW) {
  return fixture.service.initialize({
    sessionId: "session-owner-a",
    actorUserId: "owner-a",
    organizationId: "garden-a",
    fileId: claim.fileId,
    extension: "png",
    contentType: "image/png",
    maxBytes: 1_048_576,
    uploadExpiresAtMs: nowEpochMs + UPLOAD_WINDOW_MS,
    nowEpochMs,
  });
}

test("initialize INSERT適用後throwはclaimと予約file IDを保持して再送できる", async (t) => {
  const fixture = await createFixture(t);
  const now = { value: NOW };
  const idempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const uncertainService = createFileStorageService({
    database: databaseThatThrowsAfterPrivateFileInsert(fixture.database),
    bucket: fixture.bucket,
  });
  const firstRouter = routerFor(fixture, now, idempotency, {
    createStorageService: () => uncertainService,
  });

  const failed = await call(firstRouter, fixture);
  assert.equal(failed.status, 503);
  assert.equal((await failed.json()).code, "FILE_STORAGE_UNAVAILABLE");
  const firstPending = (await pendingRows(fixture.database))[0];
  assert.ok(firstPending);
  assert.equal((await receipt(fixture.database)).status, "claimed");

  now.value += 6 * 60 * 1_000;
  const recovered = await call(routerFor(fixture, now, idempotency), fixture);
  assert.equal(recovered.status, 201);
  assert.equal((await recovered.json()).file_id, firstPending.id);
  assert.equal((await receipt(fixture.database)).status, "committed");
  assert.equal((await pendingRows(fixture.database)).length, 1);
});

test("古いworkerのsigner失敗はtakeover後のpendingとcommitted receiptを消さない", async (t) => {
  const fixture = await createFixture(t);
  const now = { value: NOW };
  let signerStarted;
  let rejectSigner;
  const signerStartedPromise = new Promise((resolve) => {
    signerStarted = resolve;
  });
  const delayedSigner = {
    async issue() {
      signerStarted();
      return new Promise((resolve, reject) => {
        rejectSigner = reject;
      });
    },
  };
  const firstIdempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const secondIdempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const firstPromise = call(
    routerFor(fixture, now, firstIdempotency, {
      presignedUploadIssuer: delayedSigner,
    }),
    fixture,
  );
  await signerStartedPromise;
  const firstPending = (await pendingRows(fixture.database))[0];
  assert.ok(firstPending);

  now.value += CLAIM_LEASE_MS + 1_000;
  const second = await call(routerFor(fixture, now, secondIdempotency), fixture);
  assert.equal(second.status, 201);
  const secondBody = await second.json();
  assert.equal(secondBody.file_id, firstPending.id);

  rejectSigner(new Error("old signer failed"));
  const first = await firstPromise;
  assert.equal(first.status, 503);
  assert.equal((await first.json()).code, "FILE_STORAGE_UNAVAILABLE");
  assert.equal((await pendingRows(fixture.database)).length, 1);
  const finalReceipt = await receipt(fixture.database);
  assert.equal(finalReceipt.status, "committed");
  assert.equal(finalReceipt.file_id, secondBody.file_id);
});

test("lease期限後の旧cleanupはtakeover前でも同じfile IDの対応を保持する", async (t) => {
  const fixture = await createFixture(t);
  const now = { value: NOW };
  const port = createD1FileInitializeIdempotency(fixture.database, { now: () => now.value });
  const first = await port.begin(input());
  assert.equal(first.kind, "new");
  await initializePending(fixture, first);
  now.value += CLAIM_LEASE_MS;
  await first.rollbackAndRemovePending();
  await first.rollback();
  assert.deepEqual((await pendingRows(fixture.database)).map((row) => row.id), [first.fileId]);
  assert.equal((await receipt(fixture.database)).file_id, first.fileId);
  const next = await port.begin({ ...input(), nowEpochMs: now.value });
  assert.equal(next.kind, "new");
  assert.equal(next.fileId, first.fileId);

  const emptyFixture = await createFixture(t);
  const emptyClock = { value: NOW };
  const emptyPort = createD1FileInitializeIdempotency(emptyFixture.database, { now: () => emptyClock.value });
  const empty = await emptyPort.begin(input());
  emptyClock.value += CLAIM_LEASE_MS;
  await empty.rollback();
  assert.equal((await receipt(emptyFixture.database)).file_id, empty.fileId);
});

test("upload期限後のcrash復旧は同一file IDの期限切れ状態を保持して新規IDを作らない", async (t) => {
  const fixture = await createFixture(t);
  const now = { value: NOW };
  let signerStarted;
  let rejectSigner;
  const signerStartedPromise = new Promise((resolve) => {
    signerStarted = resolve;
  });
  const delayedSigner = {
    async issue() {
      signerStarted();
      return new Promise((resolve, reject) => {
        rejectSigner = reject;
      });
    },
  };
  const firstIdempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const firstPromise = call(
    routerFor(fixture, now, firstIdempotency, {
      presignedUploadIssuer: delayedSigner,
    }),
    fixture,
  );
  await signerStartedPromise;
  const firstPending = (await pendingRows(fixture.database))[0];
  assert.ok(firstPending);

  now.value += UPLOAD_WINDOW_MS + 1;
  const takeoverIdempotency = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const expired = await call(routerFor(fixture, now, takeoverIdempotency), fixture);
  assert.equal(expired.status, 409);
  assert.equal((await expired.json()).code, "UPLOAD_EXPIRED");
  assert.equal((await receipt(fixture.database)).file_id, firstPending.id);
  assert.equal((await pendingRows(fixture.database)).length, 1);

  rejectSigner(new Error("old signer failed"));
  const first = await firstPromise;
  assert.equal(first.status, 503);

  now.value += CLAIM_LEASE_MS + 1_000;
  const secondTakeover = await call(
    routerFor(
      fixture,
      now,
      createD1FileInitializeIdempotency(fixture.database, {
        now: () => now.value,
      }),
    ),
    fixture,
  );
  assert.equal(secondTakeover.status, 409);
  assert.equal((await secondTakeover.json()).code, "UPLOAD_EXPIRED");
  assert.equal((await receipt(fixture.database)).file_id, firstPending.id);
  assert.equal((await pendingRows(fixture.database)).length, 1);
});

test("takeover後の現auth拒否は既存pendingを根拠にclaimを解放しない", async (t) => {
  const fixture = await createFixture(t);
  const now = { value: NOW };
  const firstPort = createD1FileInitializeIdempotency(fixture.database, {
    now: () => now.value,
  });
  const first = await firstPort.begin(routerInput());
  assert.equal(first.kind, "new");
  const initialized = await initializePending(fixture, first);

  now.value += CLAIM_LEASE_MS + 1_000;
  await fixture.database
    .prepare("UPDATE membership_states SET status = 'suspended' WHERE member_id = 'membership-owner-a'")
    .run();
  const rejected = await call(
    routerFor(
      fixture,
      now,
      createD1FileInitializeIdempotency(fixture.database, {
        now: () => now.value,
      }),
    ),
    fixture,
  );
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, "FILE_ACCESS_DENIED");
  const rejectedReceipt = await receipt(fixture.database);
  assert.equal(rejectedReceipt.status, "claimed");
  assert.equal(rejectedReceipt.file_id, initialized.fileId);
  assert.equal((await pendingRows(fixture.database)).length, 1);

  await fixture.database
    .prepare("UPDATE membership_states SET status = 'active' WHERE member_id = 'membership-owner-a'")
    .run();
  now.value += CLAIM_LEASE_MS + 1_000;
  const recovered = await call(
    routerFor(
      fixture,
      now,
      createD1FileInitializeIdempotency(fixture.database, {
        now: () => now.value,
      }),
    ),
    fixture,
  );
  assert.equal(recovered.status, 201);
  assert.equal((await recovered.json()).file_id, initialized.fileId);
});

test("pending cleanupはtoken/revision CAS batchで未適用throwと適用後throwを区別する", async (t) => {
  const beforeFixture = await createFixture(t);
  const beforePort = createD1FileInitializeIdempotency(
    databaseThatThrowsAroundBatch(beforeFixture.database, "before"),
    { now: () => NOW },
  );
  const beforeClaim = await beforePort.begin(input());
  assert.equal(beforeClaim.kind, "new");
  await initializePending(beforeFixture, beforeClaim);
  await assert.rejects(beforeClaim.rollbackAndRemovePending?.());
  assert.equal((await pendingRows(beforeFixture.database)).length, 1);
  assert.equal((await receipt(beforeFixture.database)).status, "claimed");

  const afterFixture = await createFixture(t);
  const afterPort = createD1FileInitializeIdempotency(
    databaseThatThrowsAroundBatch(afterFixture.database, "after"),
    { now: () => NOW },
  );
  const afterClaim = await afterPort.begin(input());
  assert.equal(afterClaim.kind, "new");
  await initializePending(afterFixture, afterClaim);
  await assert.rejects(afterClaim.rollbackAndRemovePending?.());
  assert.equal((await pendingRows(afterFixture.database)).length, 0);
  assert.equal(await receipt(afterFixture.database), null);

  const ignoredFixture = await createFixture(t);
  const ignoredPort = createD1FileInitializeIdempotency(ignoredFixture.database, {
    now: () => NOW,
  });
  const ignoredClaim = await ignoredPort.begin(input());
  assert.equal(ignoredClaim.kind, "new");
  await initializePending(ignoredFixture, ignoredClaim);
  await ignoredFixture.database
    .prepare("DELETE FROM private_files WHERE id = ?")
    .bind(ignoredClaim.fileId)
    .run();
  await ignoredClaim.rollbackAndRemovePending?.();
  assert.equal((await receipt(ignoredFixture.database)).status, "claimed");
});
