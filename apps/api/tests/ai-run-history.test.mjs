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

const NO_FILTER = { featureId: null, from: null, to: null };

function insertRun(database, {
  id,
  organizationId = "garden-a",
  userId = "user-a",
  featureId = "mail",
  updatedAt,
  status = "queued",
  settlementStatus = "not_started",
  resultReference = null,
}) {
  return database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, organizationId, userId, featureId, `op-${id}`, `key-${id}`, `fingerprint-${id}`, status, settlementStatus, resultReference, updatedAt, updatedAt)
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

  assert.deepEqual(listCall.filter, NO_FILTER);

  for (const query of [
    "?limit=0", "?limit=21", "?limit=1&limit=2", "?cursor=bad",
    "?featureId=unlimited", "?featureId=", "?featureId=mail&featureId=nurie", "?feature=mail",
    "?from=2026-02-30", "?from=2026-9-1", "?to=2026-10-01T00:00:00.000Z", "?from=1999-12-31",
    "?from=2026-10-02&to=2026-10-01",
  ]) {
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
  const first = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: null, filter: NO_FILTER });
  assert.deepEqual(first.items.map((item) => item.runId), ["run-a", "run-b"]);
  assert.equal(typeof first.nextCursor, "string");
  const cursor = decodeAiRunHistoryCursor(first.nextCursor, NO_FILTER);
  assert.deepEqual(cursor, { updatedAt: "2026-09-28T00:02:00.000Z", runId: "run-b", filter: NO_FILTER });
  const second = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: first.nextCursor, filter: NO_FILTER });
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

async function readAll(repository, filter, limit = 2) {
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit, cursor, filter });
    seen.push(...result.items.map((item) => item.runId));
    if (result.nextCursor === null) return seen;
    cursor = result.nextCursor;
  }
  throw new Error("履歴のページングが終わらない");
}

test("D1履歴repositoryは機能とJSTの日付範囲で絞り込み、cursorと組み合わせても重複・取りこぼしがない", async (t) => {
  const database = await createDatabase(t);
  const runs = [
    { id: "run-01", featureId: "mail", updatedAt: "2026-10-02T14:59:59.999Z" },
    { id: "run-02", featureId: "nurie", updatedAt: "2026-10-02T10:00:00.000Z" },
    { id: "run-03", featureId: "mail", updatedAt: "2026-10-02T10:00:00.000Z" },
    { id: "run-04", featureId: "mail", updatedAt: "2026-10-02T10:00:00.000Z" },
    { id: "run-05", featureId: "mail", updatedAt: "2026-10-01T15:00:00.000Z" },
    { id: "run-06", featureId: "mail", updatedAt: "2026-10-01T14:59:59.999Z" },
    { id: "run-07", featureId: "nurie", updatedAt: "2026-09-30T15:00:00.000Z" },
    { id: "run-08", featureId: "mail", updatedAt: "2026-09-30T14:59:59.999Z" },
    { id: "run-09", featureId: "mail", updatedAt: "2026-10-02T15:00:00.000Z" },
    { id: "run-other-user", userId: "user-b", featureId: "mail", updatedAt: "2026-10-02T10:00:00.000Z" },
    { id: "run-other-garden", organizationId: "garden-b", featureId: "mail", updatedAt: "2026-10-02T10:00:00.000Z" },
  ];
  for (const run of runs) await insertRun(database, run);
  const repository = createDurableAiRunHistoryRepository({ database });

  assert.deepEqual(
    await readAll(repository, { featureId: "mail", from: "2026-10-02", to: "2026-10-02" }),
    ["run-01", "run-04", "run-03", "run-05"],
  );
  assert.deepEqual(
    await readAll(repository, { featureId: null, from: "2026-10-01", to: "2026-10-02" }),
    ["run-01", "run-04", "run-03", "run-02", "run-05", "run-06", "run-07"],
  );
  assert.deepEqual(
    await readAll(repository, { featureId: "nurie", from: null, to: null }, 1),
    ["run-02", "run-07"],
  );
  assert.deepEqual(
    await readAll(repository, { featureId: null, from: null, to: "2026-09-30" }),
    ["run-08"],
  );
  assert.deepEqual(
    await readAll(repository, { featureId: "youroku", from: null, to: null }),
    [],
  );
});

test("条件を変えたあとに古いcursorを使うと、repositoryもrouterも受け付けない", async (t) => {
  const database = await createDatabase(t);
  for (const run of [
    { id: "run-a", featureId: "mail", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-b", featureId: "mail", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-c", featureId: "mail", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]) await insertRun(database, run);
  const repository = createDurableAiRunHistoryRepository({ database });
  const mailFilter = { featureId: "mail", from: null, to: null };
  const first = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: mailFilter });
  assert.equal(typeof first.nextCursor, "string");
  await assert.rejects(
    repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: first.nextCursor, filter: NO_FILTER }),
    /cursor is invalid/u,
  );
  assert.equal(decodeAiRunHistoryCursor(first.nextCursor, { ...mailFilter, from: "2026-10-01" }), null);

  const app = createAiRunHistoryRouter({
    repository,
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const cursor = encodeURIComponent(first.nextCursor);
  const same = await app.request(`/organizations/garden-a/ai-runs?limit=1&featureId=mail&cursor=${cursor}`);
  assert.equal(same.status, 200);
  assert.deepEqual((await same.json()).items.map((item) => item.runId), ["run-b"]);
  for (const changed of ["", "&featureId=nurie", "&featureId=mail&from=2026-10-02", "&featureId=mail&to=2026-10-02"]) {
    const response = await app.request(`/organizations/garden-a/ai-runs?limit=1${changed}&cursor=${cursor}`);
    assert.equal(response.status, 400, changed);
    assert.deepEqual(await response.json(), { code: "invalid_history_query" });
  }
});

test("routerは条件をrepositoryへ渡し、他人・他園・条件外の行が混ざった応答を返さない", async () => {
  const calls = [];
  const item = {
    runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "nurie",
    status: "succeeded", settlementStatus: "settled", resultReference: "result-1",
    updatedAt: "2026-10-01T15:00:00.000Z",
  };
  let served = [item];
  const app = createAiRunHistoryRouter({
    repository: {
      async listRuns(input) {
        calls.push(input);
        return { items: served, nextCursor: null };
      },
    },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const path = "/organizations/garden-a/ai-runs?featureId=nurie&from=2026-10-02&to=2026-10-02";
  const ok = await app.request(path);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].filter, { featureId: "nurie", from: "2026-10-02", to: "2026-10-02" });
  assert.equal(calls[0].userId, "user-a");
  assert.equal(calls[0].organizationId, "garden-a");

  for (const leaked of [
    { ...item, userId: "user-b" },
    { ...item, organizationId: "garden-b" },
    { ...item, featureId: "mail" },
    { ...item, updatedAt: "2026-10-01T14:59:59.999Z" },
    { ...item, updatedAt: "2026-10-02T15:00:00.000Z" },
  ]) {
    served = [leaked];
    const response = await app.request(path);
    assert.equal(response.status, 503, JSON.stringify(leaked));
  }
});
