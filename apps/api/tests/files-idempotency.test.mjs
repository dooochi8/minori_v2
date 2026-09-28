import assert from "node:assert/strict";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createD1FileInitializeIdempotency,
  FileInitializeIdempotencyError,
} from "../dist/domain/files/idempotency.js";

const NOW = 1_800_000_000_000;
const CLAIM_LEASE_MS = 15 * 60 * 1_000;

const CREATE_TABLE = `
CREATE TABLE file_initialize_idempotency_records (
  organization_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  payload_fingerprint TEXT NOT NULL,
  file_id TEXT NOT NULL,
  status TEXT NOT NULL,
  claim_token TEXT,
  claim_expires_at_ms INTEGER,
  response_upload_url TEXT,
  response_expires_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  PRIMARY KEY (organization_id, user_id, operation, idempotency_key)
);
CREATE INDEX file_initialize_idempotency_claim_expiry_idx
  ON file_initialize_idempotency_records(status, claim_expires_at_ms);
`;

async function createFixture(t) {
  const name = `file-idempotency-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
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
        env: { DB: { type: "d1", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  for (const statement of CREATE_TABLE.split(";")) {
    if (statement.trim().length > 0) await database.prepare(statement).run();
  }
  return { database };
}

function input(overrides = {}) {
  return {
    organizationId: "garden-a",
    userId: "owner-a",
    nowEpochMs: NOW,
    operation: "initialize",
    key: "file-init-key-0001",
    payloadFingerprint: "a".repeat(64),
    ...overrides,
  };
}

function response(fileId, overrides = {}) {
  return {
    file_id: fileId,
    upload_url: "https://uploads.example.test/private/object.png?sig=1",
    expires_at: new Date(NOW + 30_000).toISOString(),
    ...overrides,
  };
}

test("D1冪等記録は再生成portを跨いで同一file IDをreplayし、payload違いを拒否する", async (t) => {
  const { database } = await createFixture(t);
  const firstPort = createD1FileInitializeIdempotency(database, { now: () => NOW });
  const first = await firstPort.begin(input());
  assert.equal(first.kind, "new");
  assert.ok(first.fileId);
  const firstResponse = response(first.fileId);
  await first.commit(firstResponse);

  const recreatedPort = createD1FileInitializeIdempotency(database, { now: () => NOW });
  const replay = await recreatedPort.begin(input());
  assert.deepEqual(replay, { kind: "replay", response: firstResponse });

  const conflict = await recreatedPort.begin(
    input({ payloadFingerprint: "b".repeat(64) }),
  );
  assert.deepEqual(conflict, { kind: "conflict" });
  assert.deepEqual(
    await recreatedPort.reconcile(input()),
    { kind: "committed", response: firstResponse },
  );
});

test("lease takeoverは同じfile IDを保持し、古いclaimのcommit/rollbackが新claimを壊さない", async (t) => {
  const { database } = await createFixture(t);
  let clock = NOW;
  const port = createD1FileInitializeIdempotency(database, { now: () => clock });
  const first = await port.begin(input());
  assert.equal(first.kind, "new");
  assert.ok(first.fileId);

  const concurrent = await port.begin(input());
  assert.deepEqual(concurrent, { kind: "conflict" });

  clock = NOW + CLAIM_LEASE_MS + 1;
  const recovered = await port.begin(input({ nowEpochMs: clock }));
  assert.equal(recovered.kind, "new");
  assert.equal(recovered.fileId, first.fileId);
  await first.rollback();
  assert.deepEqual(await port.begin(input({ nowEpochMs: clock })), { kind: "conflict" });

  await assert.rejects(
    first.commit(response(first.fileId)),
    (error) => error instanceof FileInitializeIdempotencyError,
  );
  const recoveredResponse = response(recovered.fileId, {
    expires_at: new Date(clock + 30_000).toISOString(),
  });
  await recovered.commit(recoveredResponse);
  assert.deepEqual(
    await port.reconcile(input({ nowEpochMs: clock })),
    { kind: "committed", response: recoveredResponse },
  );
});

test("commit適用後のthrowは結果不明のまま再照合できる", async (t) => {
  const { database } = await createFixture(t);
  const realPrepare = database.prepare.bind(database);
  const throwingDatabase = Object.create(database);
  throwingDatabase.prepare = (sql) => {
    const statement = realPrepare(sql);
    if (!sql.includes("SET status = 'committed'")) return statement;
    const wrap = (bound) => new Proxy(bound, {
      get(target, property, receiver) {
        if (property === "bind") {
          return (...args) => wrap(target.bind(...args));
        }
        if (property === "run") {
          return async (...args) => {
            await target.run(...args);
            throw new Error("response lost after commit");
          };
        }
        return Reflect.get(target, property, receiver);
      },
    });
    return wrap(statement);
  };
  const port = createD1FileInitializeIdempotency(throwingDatabase, { now: () => NOW });
  const claim = await port.begin(input());
  assert.equal(claim.kind, "new");
  const committedResponse = response(claim.fileId);
  await assert.rejects(claim.commit(committedResponse));

  const rechecked = createD1FileInitializeIdempotency(database, { now: () => NOW });
  assert.deepEqual(
    await rechecked.reconcile(input()),
    { kind: "committed", response: committedResponse },
  );
  assert.deepEqual(await rechecked.begin(input()), {
    kind: "replay",
    response: committedResponse,
  });
});
