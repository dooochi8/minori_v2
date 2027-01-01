import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

import { CORE6_FEATURE_IDS, isAiRunFeatureId } from "@minori/contracts";

import {
  createAiRunHistoryRouter,
} from "../dist/transport/ai-runs/router.js";
import {
  createDurableAiRunHistoryRepository,
} from "../dist/transport/ai-runs/durable-repository.js";
import {
  decodeAiRunHistoryCursor,
} from "../dist/transport/ai-runs/history-cursor.js";

const MIGRATIONS = [
  "0007_rich_sharon_carter.sql",
  "0009_magenta_adam_destine.sql",
  "0011_goofy_wrecker.sql",
  "0013_motionless_gladiator.sql",
  "0016_classy_shotgun.sql",
  "0017_image_artifacts.sql",
  "0023_organization-retention-policies.sql",
  "0028_ai-run-history-preferences.sql",
];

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
  for (const name of MIGRATIONS) {
    const migration = await readFile(new URL(`../../../packages/db/drizzle/${name}`, import.meta.url), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  return database;
}

function assertContractError(response, status, code, name) {
  assert.equal(response.status, status, name);
  assert.equal(response.headers.get("cache-control"), "no-store", name);
  assert.match(response.headers.get("content-type") ?? "", /^application\/json/u, name);
  return response.json().then((body) => {
    assert.deepEqual(Object.keys(body).sort(), ["code", "message", "request_id"], name);
    assert.equal(body.code, code, name);
    assert.equal(typeof body.message, "string", name);
    assert.ok(body.message.length > 0, name);
    assert.equal(typeof body.request_id, "string", name);
    assert.ok(body.request_id.length > 0, name);
  });
}

const NO_FILTER = { feature: null, from: null, to: null, archived: false };
const UNNAMED = { title: null, resultAvailable: false, pinned: false, archived: false };
const NOW = "2026-10-03T00:00:00.000Z";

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

function insertInput(database, {
  runId,
  organizationId = "garden-a",
  userId = "user-a",
  inputJson,
  retentionExpiresAt = "2027-09-28T00:00:00.000Z",
  createdAt = "2026-09-28T00:00:00.000Z",
}) {
  return database.prepare(`INSERT INTO ai_run_inputs
    (run_id, organization_id, user_id, input_json, retention_expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(runId, organizationId, userId, inputJson, retentionExpiresAt, createdAt)
    .run();
}

function storedInput(featureId, input) {
  return JSON.stringify({ feature_id: featureId, file_ids: [], input });
}

test("T-HISTORY-01: 履歴routerはSession・現所属・本人scopeを再確認し、projection以外を返さない", async () => {
  const calls = [];
  const app = createAiRunHistoryRouter({
    repository: {
      async listRuns(input) {
        calls.push(input);
        return {
          items: [{
            runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "mail",
            status: "queued", settlementStatus: "not_started", resultReference: null,
            summary: null, updatedAt: "2026-09-28T00:00:00.000Z", ...UNNAMED,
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
      summary: null, updatedAt: "2026-09-28T00:00:00.000Z", ...UNNAMED,
    }],
    nextCursor: null,
  });
  assert.equal(calls[0].authorized.sessionId, "session-a");
  const listCall = calls.find((call) => call.limit === 1);
  assert.equal(listCall.userId, "user-a");

  assert.deepEqual(listCall.filter, NO_FILTER);

  for (const query of [
    "?limit=0", "?limit=21", "?limit=1&limit=2", "?cursor=bad",
    "?feature=unlimited", "?feature=", "?feature=mail&feature=nurie",
    "?from=2026-10-01", "?from=2026-02-30T00:00:00Z", "?from=2026-10-01T24:00:00Z", "?to=2026-10-01T00:00:00+09:60",
    "?from=1999-12-31T00:00:00.000Z", "?from=1999-12-31T23:59:59.999%2B09:00", "?from=2026-10-02T00:00:00Z&to=2026-10-01T00:00:00Z",
    "?from=2026-10-01T00:00:00Z&to=2026-10-01T00:00:00Z", "?from=2026-10-01T00:00:00Z&from=2026-10-02T00:00:00Z",
    "?to=9999-12-31T23:00:00-05:00", "?from=2026-10-01T00:00:00.0000Z",
  ]) {
    const invalid = await app.request(`/organizations/garden-a/ai-runs${query}`);
    assert.equal(invalid.status, 400, query);
  }
  assert.equal((await app.request("/organizations/garden-a/ai-runs?from=2000-01-01T00:00:00%2B09:00")).status, 200);
  assert.deepEqual(calls.filter((call) => call.filter !== undefined).at(-1).filter.from, "1999-12-31T15:00:00.000Z");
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
  const repository = createDurableAiRunHistoryRepository({ database, now: () => NOW });
  const first = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: null, filter: NO_FILTER });
  assert.deepEqual(first.items.map((item) => item.runId), ["run-a", "run-b"]);
  assert.equal(typeof first.nextCursor, "string");
  const cursor = decodeAiRunHistoryCursor(first.nextCursor, NO_FILTER);
  assert.deepEqual(cursor, { pinned: false, updatedAt: "2026-09-28T00:02:00.000Z", runId: "run-b", filter: NO_FILTER });
  const second = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 2, cursor: first.nextCursor, filter: NO_FILTER });
  assert.deepEqual(second.items.map((item) => item.runId), ["run-c"]);
  assert.equal(second.nextCursor, null);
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
  assert.equal(authorizationChecks, 2);
  await assertContractError(response, 403, "HISTORY_ACCESS_DENIED");
});

test("履歴routerは失敗をfail closedし、本文は04のError（UPPER_SNAKEのcodeとmessage）にする", async () => {
  const ownItem = {
    runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "mail",
    status: "queued", settlementStatus: "not_started", resultReference: null,
    summary: null, updatedAt: "2026-09-28T00:00:00.000Z", ...UNNAMED,
  };
  const listing = (items) => ({ async listRuns() { return { items, nextCursor: null }; } });
  const base = {
    repository: listing([ownItem]),
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  };
  const failing = async () => { throw new Error("down"); };
  const cases = [
    ["不正な園ID", base, "/organizations/%20/ai-runs", 400, "INVALID_ORGANIZATION_ID"],
    ["不正なquery", base, "/organizations/garden-a/ai-runs?limit=", 400, "INVALID_HISTORY_QUERY"],
    ["Session確認の失敗", { ...base, getVerifiedSession: failing }, "/organizations/garden-a/ai-runs", 503, "HISTORY_UNAVAILABLE"],
    ["未ログイン", { ...base, getVerifiedSession: async () => null }, "/organizations/garden-a/ai-runs", 401, "VERIFIED_SESSION_REQUIRED"],
    ["所属確認の失敗", { ...base, authorizeOrganizationAccess: failing }, "/organizations/garden-a/ai-runs", 503, "HISTORY_UNAVAILABLE"],
    ["非所属", { ...base, authorizeOrganizationAccess: async () => false }, "/organizations/garden-a/ai-runs", 403, "HISTORY_ACCESS_DENIED"],
    ["repository異常", { ...base, repository: { listRuns: failing } }, "/organizations/garden-a/ai-runs", 503, "HISTORY_UNAVAILABLE"],
    ["他園の行が混ざる", { ...base, repository: listing([{ ...ownItem, organizationId: "garden-b" }]) }, "/organizations/garden-a/ai-runs", 503, "HISTORY_UNAVAILABLE"],
  ];
  assert.equal((await createAiRunHistoryRouter(base).request("/organizations/garden-a/ai-runs")).status, 200);
  for (const [name, dependencies, path, status, code] of cases) {
    await assertContractError(await createAiRunHistoryRouter(dependencies).request(path), status, code, name);
  }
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

test("T-HISTORY-01: D1履歴repositoryは機能と期間（from以上・to未満）で絞り込み、cursorと組み合わせても重複・取りこぼしがない", async (t) => {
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
  const repository = createDurableAiRunHistoryRepository({ database, now: () => NOW });

  assert.deepEqual(
    await readAll(repository, { feature: "mail", from: "2026-10-01T15:00:00.000Z", to: "2026-10-02T15:00:00.000Z", archived: false }),
    ["run-01", "run-04", "run-03", "run-05"],
  );
  assert.deepEqual(
    await readAll(repository, { feature: null, from: "2026-09-30T15:00:00.000Z", to: "2026-10-02T15:00:00.000Z", archived: false }),
    ["run-01", "run-04", "run-03", "run-02", "run-05", "run-06", "run-07"],
  );
  assert.deepEqual(
    await readAll(repository, { feature: "nurie", from: null, to: null, archived: false }, 1),
    ["run-02", "run-07"],
  );
  assert.deepEqual(
    await readAll(repository, { feature: null, from: null, to: "2026-09-30T15:00:00.000Z", archived: false }),
    ["run-08"],
  );
  assert.deepEqual(
    await readAll(repository, { feature: "youroku", from: null, to: null, archived: false }),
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
  const repository = createDurableAiRunHistoryRepository({ database, now: () => NOW });
  const mailFilter = { feature: "mail", from: null, to: null, archived: false };
  const first = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: mailFilter });
  assert.equal(typeof first.nextCursor, "string");
  await assert.rejects(
    repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: first.nextCursor, filter: NO_FILTER }),
    /cursor is invalid/u,
  );
  assert.equal(decodeAiRunHistoryCursor(first.nextCursor, { ...mailFilter, from: "2026-09-30T15:00:00.000Z" }), null);

  const app = createAiRunHistoryRouter({
    repository,
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const cursor = encodeURIComponent(first.nextCursor);
  const same = await app.request(`/organizations/garden-a/ai-runs?limit=1&feature=mail&cursor=${cursor}`);
  assert.equal(same.status, 200);
  assert.deepEqual((await same.json()).items.map((item) => item.runId), ["run-b"]);
  for (const changed of ["", "&feature=nurie", "&feature=mail&from=2026-10-01T15:00:00.000Z", "&feature=mail&to=2026-10-02T15:00:00.000Z"]) {
    const response = await app.request(`/organizations/garden-a/ai-runs?limit=1${changed}&cursor=${cursor}`);
    await assertContractError(response, 400, "INVALID_HISTORY_QUERY", changed);
  }
});

test("T-HISTORY-01: routerは条件をrepositoryへ渡し、他人・他園・条件外の行が混ざった応答を返さない", async () => {
  const calls = [];
  const item = {
    runId: "run-1", organizationId: "garden-a", userId: "user-a", featureId: "nurie",
    status: "succeeded", settlementStatus: "settled", resultReference: "result-1",
    summary: "うさぎ / 3〜4歳", updatedAt: "2026-10-01T15:00:00.000Z", ...UNNAMED,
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
  const path = "/organizations/garden-a/ai-runs?feature=nurie&from=2026-10-02T00:00:00%2B09:00&to=2026-10-03T00:00:00%2B09:00";
  const ok = await app.request(path);
  assert.equal(ok.status, 200);
  assert.deepEqual(calls[0].filter, { feature: "nurie", from: "2026-10-01T15:00:00.000Z", to: "2026-10-02T15:00:00.000Z", archived: false });
  assert.equal(calls[0].userId, "user-a");
  assert.equal(calls[0].organizationId, "garden-a");

  for (const leaked of [
    { ...item, userId: "user-b" },
    { ...item, organizationId: "garden-b" },
    { ...item, featureId: "mail" },
    { ...item, updatedAt: "2026-10-01T14:59:59.999Z" },
    { ...item, updatedAt: "2026-10-02T15:00:00.000Z" },
    { ...item, archived: true },
    { ...item, title: "" },
    { ...item, title: " 前後に空白 " },
    { ...item, title: "あ".repeat(81) },
    { ...item, pinned: "true" },
  ]) {
    served = [leaked];
    const response = await app.request(path);
    assert.equal(response.status, 503, JSON.stringify(leaked));
  }
});

test("実行を受け付ける App はどれも、履歴の全件にも App の絞り込みにも出す", async (t) => {
  const database = await createDatabase(t);
  const apps = CORE6_FEATURE_IDS.filter(isAiRunFeatureId);
  for (const featureId of apps) await insertRun(database, { id: `run-${featureId}`, featureId, updatedAt: "2026-10-02T03:00:00.000Z" });
  const app = createAiRunHistoryRouter({
    repository: createDurableAiRunHistoryRepository({ database, now: () => NOW }),
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const featuresOf = async (query) => {
    const response = await app.request(`/organizations/garden-a/ai-runs${query}`);
    assert.equal(response.status, 200, query);
    return (await response.json()).items.map((item) => item.featureId).sort();
  };
  assert.deepEqual(await featuresOf(""), [...apps].sort());
  for (const featureId of apps) assert.deepEqual(await featuresOf(`?feature=${featureId}`), [featureId]);
});

test("以前の形式（v1、条件なしのv2）のcursorは、条件なしの問い合わせでだけ続きを読める", async (t) => {
  const database = await createDatabase(t);
  for (const run of [
    { id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-b", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-c", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]) await insertRun(database, run);
  const legacy = Buffer.from(JSON.stringify({ v: 1, updatedAt: "2026-10-02T03:00:00.000Z", runId: "run-a" }))
    .toString("base64url");
  assert.deepEqual(decodeAiRunHistoryCursor(legacy, NO_FILTER), {
    pinned: false, updatedAt: "2026-10-02T03:00:00.000Z", runId: "run-a", filter: NO_FILTER,
  });
  assert.equal(decodeAiRunHistoryCursor(legacy, { ...NO_FILTER, feature: "mail" }), null);
  const app = createAiRunHistoryRouter({
    repository: createDurableAiRunHistoryRepository({ database, now: () => NOW }),
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const next = await app.request(`/organizations/garden-a/ai-runs?limit=20&cursor=${legacy}`);
  assert.equal(next.status, 200);
  assert.deepEqual((await next.json()).items.map((item) => item.runId), ["run-b", "run-c"]);
  const filtered = await app.request(`/organizations/garden-a/ai-runs?feature=mail&cursor=${legacy}`);
  assert.equal(filtered.status, 400);

  const encode = (body) => Buffer.from(JSON.stringify(body)).toString("base64url");
  const unfilteredV2 = encode({ v: 2, updatedAt: "2026-10-02T03:00:00.000Z", runId: "run-a", featureId: null, from: null, to: null });
  const fromV2 = await app.request(`/organizations/garden-a/ai-runs?cursor=${unfilteredV2}`);
  assert.equal(fromV2.status, 200);
  assert.deepEqual((await fromV2.json()).items.map((item) => item.runId), ["run-b", "run-c"]);
  const filteredV2 = encode({ v: 2, updatedAt: "2026-10-02T03:00:00.000Z", runId: "run-a", featureId: "mail", from: null, to: null });
  assert.equal((await app.request(`/organizations/garden-a/ai-runs?feature=mail&cursor=${filteredV2}`)).status, 400);
  assert.equal((await app.request(`/organizations/garden-a/ai-runs?cursor=${filteredV2}`)).status, 400);
});

test("D1履歴repositoryは本人の保持期限内の入力から見出しを作り、期限切れ・他人の入力・読めない入力は見出しにしない", async (t) => {
  const database = await createDatabase(t);
  const now = "2026-10-01T00:00:00.000Z";
  const updatedAt = "2026-09-28T00:00:00.000Z";
  for (const run of [
    { id: "run-live", featureId: "seisaku" },
    { id: "run-same-app", featureId: "seisaku" },
    { id: "run-expired", featureId: "mail" },
    { id: "run-no-input", featureId: "mail" },
    { id: "run-foreign-input", featureId: "mail" },
    { id: "run-broken", featureId: "mail" },
    { id: "run-not-object", featureId: "mail" },
    { id: "run-long", featureId: "illust" },
  ]) {
    await insertRun(database, { ...run, updatedAt });
  }
  await insertInput(database, { runId: "run-live", inputJson: storedInput("seisaku", { season: "秋", source_materials: "落ち葉、画用紙、のり", target_age: "3〜4歳" }) });
  await insertInput(database, { runId: "run-same-app", inputJson: storedInput("seisaku", { season: "冬", source_materials: "紙コップ、毛糸", target_age: "5歳" }) });
  await insertInput(database, { runId: "run-expired", inputJson: storedInput("mail", { reply_points: "期限切れ" }), retentionExpiresAt: now });
  await insertInput(database, { runId: "run-foreign-input", userId: "user-b", inputJson: storedInput("mail", { reply_points: "他人の入力" }) });
  await insertInput(database, { runId: "run-broken", inputJson: "{broken" });
  await insertInput(database, { runId: "run-not-object", inputJson: JSON.stringify({ feature_id: "mail", input: "本文" }) });
  await insertInput(database, { runId: "run-long", inputJson: storedInput("illust", { content: "あ".repeat(4096), style: "水彩" }) });
  await insertRun(database, { id: "run-policy-garden", organizationId: "garden-short", featureId: "mail", updatedAt });
  await insertInput(database, { runId: "run-policy-garden", organizationId: "garden-short", inputJson: storedInput("mail", { reply_points: "保持短縮で期限切れ" }), createdAt: "2026-08-01T00:00:00.000Z" });
  await database.prepare("CREATE TABLE organization (id TEXT PRIMARY KEY NOT NULL)").run();
  await database.prepare("INSERT INTO organization (id) VALUES ('garden-short')").run();
  await database.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-short', 365, 30, '2026-09-30T00:00:00.000Z', '2026-09-01T00:00:00.000Z', 'user-a', 1, '2026-09-01T00:00:00.000Z')`)
    .run();

  const repository = createDurableAiRunHistoryRepository({ database, now: () => now });
  const page = await repository.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 20, cursor: null, filter: NO_FILTER });
  const summaries = Object.fromEntries(page.items.map((item) => [item.runId, item.summary]));
  assert.deepEqual(summaries, {
    "run-live": "落ち葉、画用紙、のり / 3〜4歳 / 秋",
    "run-same-app": "紙コップ、毛糸 / 5歳 / 冬",
    "run-expired": null,
    "run-no-input": null,
    "run-foreign-input": null,
    "run-broken": null,
    "run-not-object": null,
    "run-long": `${"あ".repeat(79)}…`,
  });
  const shortened = await repository.listRuns({ organizationId: "garden-short", userId: "user-a", limit: 20, cursor: null, filter: NO_FILTER });
  assert.deepEqual(shortened.items.map((item) => [item.runId, item.summary]), [["run-policy-garden", null]]);
  await assert.rejects(
    createDurableAiRunHistoryRepository({ database, now: () => "2026-10-01" }).listRuns({ organizationId: "garden-a", userId: "user-a", limit: 20, cursor: null, filter: NO_FILTER }),
    /clock/u,
  );
});

test("履歴routerは見出しを本人の項目として返し、上限を超える見出しはfail closedする", async () => {
  const item = {
    runId: "run-1",
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "seisaku",
    status: "succeeded",
    settlementStatus: "settled",
    resultReference: "artifact-1",
    updatedAt: "2026-09-28T00:00:00.000Z",
    ...UNNAMED,
  };
  const router = (summary) => createAiRunHistoryRouter({
    repository: { async listRuns() { return { items: [summary === undefined ? item : { ...item, summary }], nextCursor: null }; } },
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const ready = await router("落ち葉、画用紙、のり / 3〜4歳 / 秋").request("/organizations/garden-a/ai-runs");
  assert.equal(ready.status, 200);
  assert.equal((await ready.json()).items[0].summary, "落ち葉、画用紙、のり / 3〜4歳 / 秋");
  const empty = await router(null).request("/organizations/garden-a/ai-runs");
  assert.equal((await empty.json()).items[0].summary, null);
  for (const invalid of ["あ".repeat(81), "", 42, undefined]) {
    assert.equal((await router(invalid).request("/organizations/garden-a/ai-runs")).status, 503, String(invalid));
  }
});
