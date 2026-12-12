import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

import { createAiRunHistoryRouter } from "../dist/transport/ai-runs/router.js";
import { createAiRunHistoryEntryRouter } from "../dist/transport/ai-runs/history-entry-router.js";
import { createDurableAiRunHistoryRepository } from "../dist/transport/ai-runs/durable-repository.js";
import { createDurableAiRunHistoryEntryRepository } from "../dist/transport/ai-runs/durable-history-entry.js";
import { parseAiRunHistoryEntryChange } from "@minori/contracts";

const MIGRATIONS = ["0009_magenta_adam_destine.sql", "0028_ai-run-history-preferences.sql"];
const NO_FILTER = { feature: null, from: null, to: null, archived: false };
const ARCHIVED = { ...NO_FILTER, archived: true };
const NOW = "2026-12-12T00:00:00.000Z";

async function createDatabase(t) {
  const name = `ai-history-entry-${crypto.randomUUID()}`;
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
  for (const migrationName of MIGRATIONS) {
    const migration = await readFile(new URL(`../../../packages/db/drizzle/${migrationName}`, import.meta.url), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  return database;
}

function insertRun(database, { id, organizationId = "garden-a", userId = "user-a", featureId = "mail", updatedAt }) {
  return database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', 'not_started', NULL, ?, ?)`)
    .bind(id, organizationId, userId, featureId, `op-${id}`, `key-${id}`, `fingerprint-${id}`, updatedAt, updatedAt)
    .run();
}

async function seed(t, runs) {
  const database = await createDatabase(t);
  for (const run of runs) await insertRun(database, run);
  return {
    database,
    history: createDurableAiRunHistoryRepository({ database }),
    entries: createDurableAiRunHistoryEntryRepository({ database }),
  };
}

async function readAll(history, filter, limit = 2) {
  const seen = [];
  let cursor = null;
  for (let page = 0; page < 20; page += 1) {
    const result = await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit, cursor, filter });
    seen.push(...result.items.map((item) => item.runId));
    if (result.nextCursor === null) return seen;
    cursor = result.nextCursor;
  }
  throw new Error("履歴のページングが終わらない");
}

function change(entries, runId, value, userId = "user-a") {
  return entries.updateEntry({ runId, organizationId: "garden-a", userId, change: value, now: NOW });
}

function entryApp(entries, overrides = {}) {
  return createAiRunHistoryEntryRouter({
    repository: entries,
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    isTrustedOrigin: () => true,
    authorizeOrganizationAccess: async ({ organizationId }) => organizationId === "garden-a",
    now: () => NOW,
    ...overrides,
  });
}

function patch(app, runId, body) {
  return app.request(`/${runId}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function preferenceRows(database) {
  const result = await database.prepare("SELECT run_id, title, pinned_at, archived_at FROM ai_run_history_preferences ORDER BY run_id").all();
  return result.results;
}

test("変更内容はtitle・pinned・archivedの1つ以上だけを受け、タイトルは前後の空白を除いて1〜80文字にする", () => {
  assert.deepEqual(parseAiRunHistoryEntryChange({ title: "  運動会のお知らせ  " }), { title: "運動会のお知らせ" });
  assert.deepEqual(parseAiRunHistoryEntryChange({ title: null }), { title: null });
  assert.deepEqual(parseAiRunHistoryEntryChange({ pinned: true, archived: false }), { pinned: true, archived: false });
  assert.deepEqual(parseAiRunHistoryEntryChange({ title: "あ".repeat(80) }), { title: "あ".repeat(80) });
  assert.deepEqual(parseAiRunHistoryEntryChange({ title: "🌸".repeat(80) }), { title: "🌸".repeat(80) });
  assert.deepEqual(parseAiRunHistoryEntryChange({ title: "👨\u200D👩\u200D👧" }), { title: "👨\u200D👩\u200D👧" });
  for (const invalid of [
    null, [], "title", {}, { title: "" }, { title: "   " }, { title: "　" }, { title: "あ".repeat(81) },
    { title: "改行\nあり" }, { title: "\u200B" }, { title: "逆\u202E転" }, { title: 1 }, { pinned: "true" }, { archived: 1 }, { pinned: true, extra: true },
  ]) {
    assert.equal(parseAiRunHistoryEntryChange(invalid), null, JSON.stringify(invalid));
  }
});

test("本人はタイトル変更・ピン留め・解除・アーカイブ・復帰ができ、Runのupdated_atは変わらない", async (t) => {
  const { database, history, entries } = await seed(t, [
    { id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-b", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-c", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]);
  const app = entryApp(entries);

  const renamed = await patch(app, "run-c", { title: "  運動会のお知らせ " });
  assert.equal(renamed.status, 200);
  assert.deepEqual(await renamed.json(), {
    runId: "run-c", organizationId: "garden-a", userId: "user-a", featureId: "mail",
    status: "queued", settlementStatus: "not_started", resultReference: null,
    updatedAt: "2026-10-02T01:00:00.000Z", title: "運動会のお知らせ", pinned: false, archived: false,
  });
  assert.equal(renamed.headers.get("cache-control"), "no-store");

  assert.equal((await patch(app, "run-c", { pinned: true })).status, 200);
  assert.deepEqual(await readAll(history, NO_FILTER), ["run-c", "run-a", "run-b"]);
  const pinnedItem = (await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([pinnedItem.title, pinnedItem.pinned, pinnedItem.updatedAt], ["運動会のお知らせ", true, "2026-10-02T01:00:00.000Z"]);

  assert.equal((await patch(app, "run-c", { pinned: false })).status, 200);
  assert.deepEqual(await readAll(history, NO_FILTER), ["run-a", "run-b", "run-c"], "解除すると元の位置へ戻る");

  const archived = await patch(app, "run-a", { archived: true });
  assert.equal(archived.status, 200);
  assert.equal((await archived.json()).archived, true);
  assert.deepEqual(await readAll(history, NO_FILTER), ["run-b", "run-c"]);
  assert.deepEqual(await readAll(history, ARCHIVED), ["run-a"]);

  assert.equal((await patch(app, "run-a", { archived: false })).status, 200);
  assert.deepEqual(await readAll(history, NO_FILTER), ["run-a", "run-b", "run-c"]);
  assert.deepEqual(await readAll(history, ARCHIVED), []);

  const cleared = await patch(app, "run-c", { title: null });
  assert.equal((await cleared.json()).title, null);
  const runRows = await database.prepare("SELECT id, updated_at FROM ai_runs ORDER BY id").all();
  assert.deepEqual(runRows.results.map((row) => row.updated_at), [
    "2026-10-02T03:00:00.000Z", "2026-10-02T02:00:00.000Z", "2026-10-02T01:00:00.000Z",
  ]);
});

test("一部だけ送った変更は、送っていない項目とピン留めの時刻を変えない", async (t) => {
  const { database, entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" }]);
  await change(entries, "run-a", { title: "保護者会", pinned: true });
  await entries.updateEntry({ runId: "run-a", organizationId: "garden-a", userId: "user-a", change: { pinned: true, archived: true }, now: "2026-12-13T00:00:00.000Z" });
  assert.deepEqual(await preferenceRows(database), [
    { run_id: "run-a", title: "保護者会", pinned_at: NOW, archived_at: "2026-12-13T00:00:00.000Z" },
  ]);
});

test("絵文字80文字のタイトルはDBの上限（length() <= 80）にも収まり、すべて未設定に戻した行は残さない", async (t) => {
  const { database, entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" }]);
  const app = entryApp(entries);
  const response = await patch(app, "run-a", { title: "🌸".repeat(80) });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).title, "🌸".repeat(80));
  assert.equal((await patch(app, "run-a", { title: "🌸".repeat(81) })).status, 400);

  assert.equal((await patch(app, "run-a", { title: null, pinned: false, archived: false })).status, 200);
  assert.deepEqual(await preferenceRows(database), []);
  const unchanged = await patch(app, "run-a", { pinned: false });
  assert.deepEqual(await unchanged.json(), {
    runId: "run-a", organizationId: "garden-a", userId: "user-a", featureId: "mail",
    status: "queued", settlementStatus: "not_started", resultReference: null,
    updatedAt: "2026-10-02T03:00:00.000Z", title: null, pinned: false, archived: false,
  });
  assert.deepEqual(await preferenceRows(database), [], "何も変わらない変更で空の行を作らない");
});

test("本人以外・他園・存在しないRunは404で、何も変えない", async (t) => {
  const { database, entries } = await seed(t, [
    { id: "run-mine", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-other-user", userId: "user-b", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-other-garden", organizationId: "garden-b", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]);
  const app = entryApp(entries);
  for (const runId of ["run-other-user", "run-other-garden", "run-missing"]) {
    for (const body of [{ title: "のぞき見" }, { pinned: true }, { archived: true }]) {
      const response = await patch(app, runId, body);
      assert.equal(response.status, 404, `${runId} ${JSON.stringify(body)}`);
      assert.equal((await response.json()).code, "RUN_NOT_FOUND");
    }
  }
  assert.deepEqual(await preferenceRows(database), []);
  assert.equal(await change(entries, "run-other-user", { pinned: true }), null, "repositoryも本人と園で限定する");
  assert.equal(await entries.updateEntry({ runId: "run-mine", organizationId: "garden-b", userId: "user-a", change: { pinned: true }, now: NOW }), null);
  assert.deepEqual(await preferenceRows(database), []);

  const leftGarden = entryApp(entries, { authorizeOrganizationAccess: async () => false });
  assert.equal((await patch(leftGarden, "run-mine", { pinned: true })).status, 404, "退園後の自分のRunも404");
  assert.deepEqual(await preferenceRows(database), []);
});

test("PATCHは送信元・Session・本文を検査し、repositoryの異常は503にする", async (t) => {
  const { entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" }]);
  assert.equal((await patch(entryApp(entries, { isTrustedOrigin: () => false }), "run-a", { pinned: true })).status, 403);
  assert.equal((await patch(entryApp(entries, { getVerifiedSession: async () => null }), "run-a", { pinned: true })).status, 401);
  assert.equal((await patch(entryApp(entries, { getVerifiedSession: async () => { throw new Error("auth"); } }), "run-a", { pinned: true })).status, 503);
  assert.equal((await patch(entryApp(entries), "bad%20id", { pinned: true })).status, 400);
  for (const body of ["{", "[]", "{}", JSON.stringify({ title: "" }), JSON.stringify({ title: "あ".repeat(81) }), JSON.stringify({ pinned: 1 }), JSON.stringify({ title: "x", other: 1 })]) {
    const response = await patch(entryApp(entries), "run-a", body);
    assert.equal(response.status, 400, body);
    assert.equal((await response.json()).code, "INVALID_HISTORY_ENTRY_CHANGE");
  }
  const oversized = await patch(entryApp(entries), "run-a", JSON.stringify({ title: "あ", pad: "x".repeat(5_000) }));
  assert.equal(oversized.status, 400, "4KiBを超える本文は読まずに拒否する");
  const broken = { async findOwnedEntry() { throw new Error("db"); }, async updateEntry() { throw new Error("db"); } };
  assert.equal((await patch(entryApp(broken), "run-a", { pinned: true })).status, 503);
  const foreign = {
    async findOwnedEntry() { return { runId: "run-a", organizationId: "garden-a", userId: "user-a" }; },
    async updateEntry() { return { runId: "run-a", organizationId: "garden-a", userId: "user-b" }; },
  };
  assert.equal((await patch(entryApp(foreign), "run-a", { pinned: true })).status, 503, "他人の行を返す repository は応答に出さない");
});

test("ピン留めとcursorページングを組み合わせても、重複・欠落がない（同時刻・絞り込み・アーカイブを含む）", async (t) => {
  const runs = [
    { id: "run-01", featureId: "mail", updatedAt: "2026-10-02T05:00:00.000Z" },
    { id: "run-02", featureId: "nurie", updatedAt: "2026-10-02T04:00:00.000Z" },
    { id: "run-03", featureId: "mail", updatedAt: "2026-10-02T04:00:00.000Z" },
    { id: "run-04", featureId: "mail", updatedAt: "2026-10-02T04:00:00.000Z" },
    { id: "run-05", featureId: "mail", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-06", featureId: "nurie", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-07", featureId: "mail", updatedAt: "2026-10-02T01:00:00.000Z" },
    { id: "run-other-user", userId: "user-b", updatedAt: "2026-10-02T06:00:00.000Z" },
  ];
  const { history, entries } = await seed(t, runs);
  for (const runId of ["run-07", "run-03", "run-02"]) await change(entries, runId, { pinned: true });
  await change(entries, "run-05", { archived: true });
  await change(entries, "run-06", { archived: true, pinned: true });

  const expected = ["run-03", "run-02", "run-07", "run-01", "run-04"];
  for (const limit of [1, 2, 3, 20]) {
    assert.deepEqual(await readAll(history, NO_FILTER, limit), expected, `limit=${limit}`);
  }
  assert.deepEqual(await readAll(history, { ...NO_FILTER, feature: "mail" }, 1), ["run-03", "run-07", "run-01", "run-04"]);
  assert.deepEqual(
    await readAll(history, { ...NO_FILTER, from: "2026-10-02T02:00:00.000Z", to: "2026-10-02T05:00:00.000Z" }, 1),
    ["run-03", "run-02", "run-04"],
  );
  assert.deepEqual(await readAll(history, ARCHIVED, 1), ["run-06", "run-05"]);
});

test("以前の形式（v3）のcursorは通常の一覧のピン留めしていない区分の続きとして読む", async (t) => {
  const { history, entries } = await seed(t, [
    { id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-b", updatedAt: "2026-10-02T02:00:00.000Z" },
    { id: "run-c", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]);
  await change(entries, "run-c", { archived: true });
  const v3 = Buffer.from(JSON.stringify({ v: 3, updatedAt: "2026-10-02T03:00:00.000Z", runId: "run-a", feature: null, from: null, to: null }))
    .toString("base64url");
  const next = await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 20, cursor: v3, filter: NO_FILTER });
  assert.deepEqual(next.items.map((item) => item.runId), ["run-b"]);
  await assert.rejects(
    history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 20, cursor: v3, filter: ARCHIVED }),
    /cursor is invalid/u,
  );
});

test("cursorは一覧の種類（通常・アーカイブ）を含み、種類を変えて使うと400になる", async (t) => {
  const { history, entries } = await seed(t, [
    { id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-b", updatedAt: "2026-10-02T02:00:00.000Z" },
  ]);
  const app = createAiRunHistoryRouter({
    repository: history,
    getVerifiedSession: async () => ({ sessionId: "session-a", userId: "user-a" }),
    authorizeOrganizationAccess: async () => true,
  });
  const first = await (await app.request("/organizations/garden-a/ai-runs?limit=1")).json();
  assert.deepEqual(first.items.map((item) => item.runId), ["run-a"]);
  const cursor = encodeURIComponent(first.nextCursor);
  assert.equal((await app.request(`/organizations/garden-a/ai-runs?limit=1&archived=false&cursor=${cursor}`)).status, 200);
  assert.equal((await app.request(`/organizations/garden-a/ai-runs?limit=1&archived=true&cursor=${cursor}`)).status, 400);
  for (const query of ["?archived=1", "?archived=", "?archived=true&archived=false", "?archived=TRUE"]) {
    assert.equal((await app.request(`/organizations/garden-a/ai-runs${query}`)).status, 400, query);
  }
  await change(entries, "run-b", { archived: true });
  const archived = await (await app.request("/organizations/garden-a/ai-runs?archived=true")).json();
  assert.deepEqual(archived.items.map((item) => [item.runId, item.archived]), [["run-b", true]]);
});
