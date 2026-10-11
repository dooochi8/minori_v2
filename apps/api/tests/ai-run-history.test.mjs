import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

import {
  createAiRunHistoryRouter,
} from "../dist/transport/ai-runs/router.js";
import {
  createDurableAiRunHistoryRepository,
} from "../dist/transport/ai-runs/durable-repository.js";
import {
  decodeAiRunHistoryCursor,
} from "../dist/transport/ai-runs/history-cursor.js";

const MIGRATION = "0009_magenta_adam_destine.sql";

async function createDatabase(t) {
  const name = `ai-history-${crypto.randomUUID()}`;
  const runtime = new Miniflare({ workers: [{ config: {
    name,
    type: "worker",
    compatibilityDate: "2026-09-21",
    manifest: { mainModule: "index.js", modulesRoot: process.cwd(), modules: {
      "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" },
    } },
    env: { DB: { type: "d1", name } },
  } }] });
  t.after(() => runtime.dispose());
  const database = await runtime.getD1Database("DB");
  const migration = await readFile(new URL(`../../../packages/db/drizzle/${MIGRATION}`, import.meta.url), "utf8");
  for (const statement of migration.split("--> statement-breakpoint")) {
    if (statement.trim()) await database.prepare(statement).run();
  }
  return database;
}

function insertRun(database, {
  id,
  organizationId = "garden-a",
  userId = "user-a",
  updatedAt,
  status = "queued",
  settlementStatus = "not_started",
  resultReference = null,
}) {
  return database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, 'mail', ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, organizationId, userId, `op-${id}`, `key-${id}`, `fingerprint-${id}`, status, settlementStatus, resultReference, updatedAt, updatedAt)
    .run();
}

test("履歴routerはSession・現所属・本人scopeを再確認し、projection以外を返さない", async () => {
  const calls = [];
  const app = createAiRunHistoryRouter({
    repository: {
      async listRuns(input) {
        calls.push(input);
        return {
          items: [{
            runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "mail",
            status: "queued", settlementStatus: "not_started", resultReference: null,
            updatedAt: "2026-09-28T00:00:00.000Z",
          }],
          nextCursor: null,
        };
      },
    },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async (input) => {
      calls.push({ authorized: input });
      return input.organizationId === "garden-a";
    },
  });
  const response = await app.request("/organizations/garden-a/ai-runs?limit=1");
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    organizationId: "garden-a",
    userId: "user-a",
    items: [{
      runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "mail",
      status: "queued", settlementStatus: "not_started", resultReference: null,
      updatedAt: "2026-09-28T00:00:00.000Z",
    }],
    nextCursor: null,
  });
  assert.equal(calls[0].authorized.sessionId, "session-a");
  const listCall = calls.find((call) => call.limit === 1);
  assert.equal(listCall.userId, "user-a");

  for (const query of ["?limit=0", "?limit=21", "?limit=1&limit=2", "?cursor=bad"]) {
    const invalid = await app.request(`/organizations/garden-a/ai-runs${query}`);
    assert.equal(invalid.status, 400, query);
  }
  const denied = await app.request("/organizations/garden-b/ai-runs");
  assert.equal(denied.status, 403);
});

test("D1履歴repositoryは園×本人を限定し、updated_at/idのcursorで重複なくページングする", async (t) => {
  const database = await createDatabase(t);
  for (const run of [
    { id: "run-a", updatedAt: "2026-09-28T00:03:00.000Z" },
    { id: "run-b", updatedAt: "2026-09-28T00:02:00.000Z" },
    { id: "run-c", updatedAt: "2026-09-28T00:01:00.000Z" },
    { id: "run-other-user", userId: "user-b", updatedAt: "2026-09-28T00:04:00.000Z" },
    { id: "run-other-garden", organizationId: "garden-b", updatedAt: "2026-09-28T00:05:00.000Z" },
  ]) {
    await insertRun(database, run);
  }
  const repository = createDurableAiRunHistoryRepository({ database });
  const first = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: null });
  assert.deepEqual(first.items.map((item) => item.runId), ["run-a", "run-b"]);
  assert.equal(typeof first.nextCursor, "string");
  const cursor = decodeAiRunHistoryCursor(first.nextCursor);
  assert.deepEqual(cursor, { updatedAt: "2026-09-28T00:02:00.000Z", runId: "run-b" });
  const second = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: first.nextCursor });
  assert.deepEqual(second.items.map((item) => item.runId), ["run-c"]);
  assert.equal(second.nextCursor, null);
});

test("履歴routerはSession未確認・所属再確認失敗・repository異常をfail closedする", async () => {
  const base = {
    repository: { async listRuns() { throw new Error("db"); } },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  };
  const unavailable = await createAiRunHistoryRouter(base).request("/organizations/garden-a/ai-runs");
  assert.equal(unavailable.status, 503);
  assert.equal((await createAiRunHistoryRouter({ ...base, getVerifiedSession: async () => null }).request("/organizations/garden-a/ai-runs")).status, 401);
  assert.equal((await createAiRunHistoryRouter({ ...base, authorizeOrganizationAccess: async () => false }).request("/organizations/garden-a/ai-runs")).status, 403);
});

test("履歴read中に所属が失効した場合はprojectionを返さない", async () => {
  let authorizationChecks = 0;
  const app = createAiRunHistoryRouter({
    repository: {
      async listRuns() {
        return { items: [], nextCursor: null };
      },
    },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => {
      authorizationChecks += 1;
      return authorizationChecks === 1;
    },
  });
  const response = await app.request("/organizations/garden-a/ai-runs");
  assert.equal(response.status, 403);
  assert.equal(authorizationChecks, 2);
  assert.deepEqual(await response.json(), { code: "history_access_denied" });
});
