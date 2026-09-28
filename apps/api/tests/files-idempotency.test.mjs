import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";

import { Miniflare } from "miniflare";

import {
  createD1FileInitializeIdempotency,
  FileInitializeIdempotencyError,
} from "../dist/domain/files/idempotency.js";

const NOW = 1_800_000_000_000;
const CLAIM_LEASE_MS = 15 * 60 * 1_000;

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
  const directory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const file of (await readdir(directory))
    .filter((name) => name.endsWith(".sql"))
    .sort()) {
    const migration = await readFile(new URL(file, directory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim().length > 0) await database.prepare(statement).run();
    }
  }
  await database.batch([
    database.prepare(
      "INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES ('owner-a','Owner A','owner-a@example.test',1,1,1)",
    ),
    database.prepare(
      "INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','Garden A','garden-a',1)",
    ),
  ]);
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
