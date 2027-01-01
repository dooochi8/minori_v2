import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

import { createAiRunHistoryRouter } from "../dist/transport/ai-runs/router.js";
import { createAiRunHistoryEntryRouter } from "../dist/transport/ai-runs/history-entry-router.js";
import { createDurableAiRunHistoryRepository } from "../dist/transport/ai-runs/durable-repository.js";
import { createDurableAiRunHistoryEntryRepository } from "../dist/transport/ai-runs/durable-history-entry.js";
import { purgeExpiredHistoryTitles } from "../dist/domain/retention/history-titles.js";
import { runScheduledRetention } from "../dist/transport/retention/scheduled.js";
import { RETENTION_TASKS } from "./helpers/scheduled-tasks.mjs";
import { parseAiRunHistoryEntryChange } from "@minori/contracts";

const MIGRATIONS = [
  "0000_audit-logs-base.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0007_rich_sharon_carter.sql",
  "0009_magenta_adam_destine.sql",
  "0011_goofy_wrecker.sql",
  "0013_motionless_gladiator.sql",
  "0014_easy_ted_forrester.sql",
  "0016_classy_shotgun.sql",
  "0017_image_artifacts.sql",
  "0020_omniscient_misty_knight.sql",
  "0022_consent-records.sql",
  "0023_organization-retention-policies.sql",
  "0026_platform-operators.sql",
  "0028_ai-run-history-preferences.sql",
  "0029_organization-applications.sql",
  "0030_organization-feature-suspensions.sql",
  "0031_geki-drafts.sql",
  "0032_feedback-submissions.sql",
  "0033_account-deletion.sql",
  "0035_artifact-usage-events.sql",
  "0037_client-error-counts.sql",
  "0038_client-error-report-limits.sql",
  "0039_organization-ai-credentials.sql",
  "0040_ai-key-permission-check.sql",
  "0041_organization-cost-lines.sql",
  "0043_support-access-grants.sql",
  "0044_support-grant-reason-retention.sql",
];
const NO_FILTER = { feature: null, from: null, to: null, archived: false };
const ARCHIVED = { ...NO_FILTER, archived: true };
const NOW = "2026-12-12T00:00:00.000Z";
const RESULT_EXPIRES_AT = "2027-01-01T00:00:00.000Z";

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

async function insertRun(database, { id, organizationId = "garden-a", userId = "user-a", featureId = "mail", updatedAt, resultExpiresAt = RESULT_EXPIRES_AT }) {
  const resultReference = resultExpiresAt === null ? null : `result-${id}`;
  await database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, organizationId, userId, featureId, `op-${id}`, `key-${id}`, `fingerprint-${id}`,
      resultReference === null ? "failed" : "succeeded", resultReference === null ? "not_started" : "settled", resultReference, updatedAt, updatedAt)
    .run();
  if (resultReference === null) return;
  await database.prepare(`INSERT INTO ai_run_results (run_id, organization_id, user_id, result_reference, content, retention_expires_at, created_at)
    VALUES (?, ?, ?, ?, '本文', ?, ?)`)
    .bind(id, organizationId, userId, resultReference, resultExpiresAt, updatedAt)
    .run();
}

async function seed(t, runs) {
  const database = await createDatabase(t);
  for (const run of runs) await insertRun(database, run);
  return {
    database,
    history: createDurableAiRunHistoryRepository({ database, now: () => NOW }),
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
    status: "succeeded", settlementStatus: "settled", resultReference: "result-run-c", summary: null,
    updatedAt: "2026-10-02T01:00:00.000Z", title: "運動会のお知らせ", resultAvailable: true, pinned: false, archived: false,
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
    status: "succeeded", settlementStatus: "settled", resultReference: "result-run-a", summary: null,
    updatedAt: "2026-10-02T03:00:00.000Z", title: null, resultAvailable: true, pinned: false, archived: false,
  });
  assert.deepEqual(await preferenceRows(database), [], "何も変わらない変更で空の行を作らない");
});

test("T-HISTORY-01: 本人以外・他園・存在しないRunは404で、何も変えない", async (t) => {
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
  assert.deepEqual(await change(entries, "run-other-user", { pinned: true }), { kind: "not_found" }, "repositoryも本人と園で限定する");
  assert.deepEqual(await entries.updateEntry({ runId: "run-mine", organizationId: "garden-b", userId: "user-a", change: { pinned: true }, now: NOW }), { kind: "not_found" });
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
    async updateEntry() { return { kind: "updated", item: { runId: "run-a", organizationId: "garden-a", userId: "user-b" } }; },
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

test("付けたタイトルは結果の保持期限が来た時点で見えなくなり、期限後や結果のないRunには付けられない（409）", async (t) => {
  const { database, entries } = await seed(t, [
    { id: "run-live", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-expiring", updatedAt: "2026-10-02T02:00:00.000Z", resultExpiresAt: "2026-12-12T00:00:01.000Z" },
    { id: "run-expired", updatedAt: "2026-10-02T01:00:00.000Z", resultExpiresAt: "2026-12-11T00:00:00.000Z" },
    { id: "run-failed", updatedAt: "2026-10-02T00:00:00.000Z", resultExpiresAt: null },
  ]);
  const app = entryApp(entries);
  assert.equal((await patch(app, "run-expiring", { title: "参観日", pinned: true })).status, 200);

  for (const runId of ["run-expired", "run-failed"]) {
    const rejected = await patch(app, runId, { title: "付けられない", pinned: true });
    assert.equal(rejected.status, 409, runId);
    assert.equal((await rejected.json()).code, "HISTORY_TITLE_UNAVAILABLE");
    const pinned = await patch(app, runId, { pinned: true });
    assert.equal(pinned.status, 200, "タイトル以外の整理は結果がなくてもできる");
    assert.deepEqual(await pinned.json().then(({ title, resultAvailable, pinned }) => ({ title, resultAvailable, pinned })), { title: null, resultAvailable: false, pinned: true });
  }

  const later = createDurableAiRunHistoryRepository({ database, now: () => "2026-12-12T00:00:01.000Z" });
  const items = (await later.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 10, cursor: null, filter: NO_FILTER })).items;
  const expiring = items.find((item) => item.runId === "run-expiring");
  assert.deepEqual([expiring.title, expiring.resultAvailable, expiring.pinned], [null, false, true], "期限と同時に消え、ピン留めは残る");
  const laterApp = entryApp(entries, { now: () => "2026-12-12T00:00:01.000Z" });
  assert.equal((await patch(laterApp, "run-expiring", { title: "付け直し" })).status, 409);
});

test("園の保持期間を短くする予約が有効になると、短い期限を過ぎた結果のタイトルも同時に見えなくなる", async (t) => {
  const { database, history, entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-11-01T00:00:00.000Z" }]);
  await change(entries, "run-a", { title: "遠足" });
  await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'A園', 'garden-a', 0)").run();
  await database.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-a', 90, 30, '2026-12-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', 'owner-a', 2, '2026-11-01T00:00:00.000Z')`).run();
  const item = (await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([item.title, item.resultAvailable], [null, false]);
});

test("定期処理は期限を過ぎたタイトルをDBから消し、ほかの整理がない行は残さない", async (t) => {
  const { database, entries } = await seed(t, [
    { id: "run-live", updatedAt: "2026-10-02T03:00:00.000Z" },
    { id: "run-pinned", updatedAt: "2026-10-02T02:00:00.000Z", resultExpiresAt: "2026-12-20T00:00:00.000Z" },
    { id: "run-plain", updatedAt: "2026-10-02T01:00:00.000Z", resultExpiresAt: "2026-12-20T00:00:00.000Z" },
  ]);
  await change(entries, "run-live", { title: "残る" });
  await change(entries, "run-pinned", { title: "消える1", pinned: true });
  await change(entries, "run-plain", { title: "消える2" });

  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse("2026-12-19T23:59:59.000Z")), { cleared: 0, rounds: 1 });
  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse("2026-12-20T00:00:00.000Z")), { cleared: 2, rounds: 1 });
  assert.deepEqual(await preferenceRows(database), [
    { run_id: "run-live", title: "残る", pinned_at: null, archived_at: null },
    { run_id: "run-pinned", title: null, pinned_at: NOW, archived_at: null },
  ]);
  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse("2026-12-20T00:00:00.000Z")), { cleared: 0, rounds: 1 }, "再実行しても同じ状態");
  await assert.rejects(purgeExpiredHistoryTitles(database, Date.parse("2027-02-01T00:00:00.000Z"), { rows: 0, rounds: 1 }), RangeError, "上限0は受け付けない");
});

const DAY_MS = 86_400_000;

async function seedOwners(database) {
  await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'A園', 'garden-a', 0)").run();
  await database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-a', 'A', 'a@example.test', 1, 1, 1)").run();
}

async function insertImageRun(database, { id, fileStatus = "ready", fileExpiresAt = RESULT_EXPIRES_AT, artifactExpiresAt = RESULT_EXPIRES_AT }) {
  const reference = `artifact:${id}`;
  await database.prepare(`INSERT INTO ai_runs
    (id, organization_id, user_id, feature_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at)
    VALUES (?, 'garden-a', 'user-a', 'nurie', ?, ?, ?, 'succeeded', 'settled', ?, '2026-10-02T00:00:00.000Z', '2026-10-02T00:00:00.000Z')`)
    .bind(id, `op-${id}`, `key-${id}`, `fingerprint-${id}`, reference).run();
  const createdMs = Date.parse("2026-10-02T00:00:00.000Z");
  await database.prepare(`INSERT INTO private_files
    (id, object_key, organization_id, owner_user_id, status, extension, content_type, max_bytes, upload_expires_at_ms, retention_expires_at_ms, object_version, object_etag, size_bytes, sha256, revision, created_at_ms, updated_at_ms, deleted_at_ms)
    VALUES (?, ?, 'garden-a', 'user-a', ?, 'png', 'image/png', 1024, ?, ?, 'v1', 'etag', 10, ?, 1, ?, ?, ?)`)
    .bind(`file-${id}`, `objects/${id}`, fileStatus, createdMs + DAY_MS, Date.parse(fileExpiresAt), "a".repeat(64), createdMs, createdMs, fileStatus === "deleted" ? createdMs : null).run();
  await database.prepare(`INSERT INTO artifacts
    (id, run_id, organization_id, user_id, kind, file_id, content_type, width, height, byte_length, retention_expires_at, created_at)
    VALUES (?, ?, 'garden-a', 'user-a', 'image', ?, 'image/png', 1024, 1024, 10, ?, '2026-10-02T00:00:00.000Z')`)
    .bind(reference, id, `file-${id}`, artifactExpiresAt).run();
}

test("画像の結果は詳細表示と同じく、ファイルがreadyで期限内のときだけタイトルを付けられ、表示する", async (t) => {
  const database = await createDatabase(t);
  await seedOwners(database);
  await insertImageRun(database, { id: "image-ready" });
  await insertImageRun(database, { id: "image-deleted", fileStatus: "deleted" });
  await insertImageRun(database, { id: "image-file-expired", fileExpiresAt: "2026-12-11T00:00:00.000Z" });
  await insertImageRun(database, { id: "image-artifact-expired", artifactExpiresAt: "2026-12-11T00:00:00.000Z" });
  const entries = createDurableAiRunHistoryEntryRepository({ database });
  const app = entryApp(entries);
  const named = await patch(app, "image-ready", { title: "ぬりえ" });
  assert.equal(named.status, 200);
  assert.deepEqual(await named.json().then(({ title, resultAvailable }) => ({ title, resultAvailable })), { title: "ぬりえ", resultAvailable: true });
  for (const runId of ["image-deleted", "image-file-expired", "image-artifact-expired"]) {
    const rejected = await patch(app, runId, { title: "ぬりえ" });
    assert.equal(rejected.status, 409, runId);
  }
  await database.prepare("UPDATE private_files SET status = 'deleted', deleted_at_ms = created_at_ms WHERE id = 'file-image-ready'").run();
  const history = createDurableAiRunHistoryRepository({ database, now: () => NOW });
  const item = (await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 10, cursor: null, filter: NO_FILTER })).items.find((entry) => entry.runId === "image-ready");
  assert.deepEqual([item.title, item.resultAvailable], [null, false], "ファイルを消すとタイトルも見えなくなる");
  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse(NOW)), { cleared: 1, rounds: 1 });
});

test("期限切れの他人・他園のRunへのタイトルは409ではなく404で、存在を漏らさない", async (t) => {
  const { entries } = await seed(t, [
    { id: "run-other-user", userId: "user-b", updatedAt: "2026-10-02T03:00:00.000Z", resultExpiresAt: "2026-12-11T00:00:00.000Z" },
    { id: "run-other-garden", organizationId: "garden-b", updatedAt: "2026-10-02T02:00:00.000Z", resultExpiresAt: "2026-12-11T00:00:00.000Z" },
  ]);
  for (const runId of ["run-other-user", "run-other-garden"]) {
    assert.equal((await patch(entryApp(entries), runId, { title: "のぞき見" })).status, 404, runId);
  }
});

test("期限切れのRunへタイトルとピン留めを同時に送ると409で、ピン留めも変えない", async (t) => {
  const { database, entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z", resultExpiresAt: "2026-12-11T00:00:00.000Z" }]);
  assert.deepEqual(await change(entries, "run-a", { title: "遅すぎる", pinned: true }), { kind: "title_unavailable" });
  assert.deepEqual(await preferenceRows(database), []);
});

test("定期処理は短縮予約だけで期限が来たタイトルも消し、上限ごとに繰り返す", async (t) => {
  const { database, entries } = await seed(t, [
    { id: "run-a", updatedAt: "2026-11-01T00:00:00.000Z" },
    { id: "run-b", updatedAt: "2026-11-01T00:00:01.000Z" },
    { id: "run-c", updatedAt: "2026-11-01T00:00:02.000Z" },
  ]);
  for (const runId of ["run-a", "run-b", "run-c"]) await change(entries, runId, { title: `題-${runId}` });
  await database.prepare("INSERT INTO organization (id, name, slug, created_at) VALUES ('garden-a', 'A園', 'garden-a', 0)").run();
  await database.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-a', 90, 30, '2026-12-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z', 'owner-a', 2, '2026-11-01T00:00:00.000Z')`).run();
  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse(NOW), { rows: 1, rounds: 2 }), { cleared: 2, rounds: 2 });
  assert.deepEqual((await preferenceRows(database)).map((row) => row.run_id), ["run-c"], "run_id順に上限まで消す");
  assert.deepEqual(await purgeExpiredHistoryTitles(database, Date.parse(NOW), { rows: 1, rounds: 5 }), { cleared: 1, rounds: 2 });
  assert.deepEqual(await preferenceRows(database), []);
});

test("毎時の定期処理は保持期間の適用に失敗してもタイトルを消し、失敗をその処理の結果として返す", async (t) => {
  const { database, entries } = await seed(t, [{ id: "run-a", updatedAt: "2026-10-02T03:00:00.000Z", resultExpiresAt: "2026-12-20T00:00:00.000Z" }]);
  await change(entries, "run-a", { title: "消える" });
  const logs = [];
  t.mock.method(console, "info", (line) => logs.push(JSON.parse(line)));
  t.mock.method(console, "error", (line) => logs.push(JSON.parse(line)));
  await runScheduledRetention({ DB: database }, Date.parse("2026-12-20T00:00:00.000Z"));
  assert.deepEqual(logs.find((entry) => entry.event === "retention.history_titles"), { event: "retention.history_titles", cleared: 1, rounds: 1 });
  assert.deepEqual(await preferenceRows(database), []);

  await change(entries, "run-a", { pinned: true });
  let prepared = 0;
  const failing = new Proxy(database, {
    get(target, property) {
      if (property === "prepare") {
        return (query) => {
          prepared += 1;
          if (prepared === 1) throw new Error("policy store down");
          return target.prepare(query);
        };
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  logs.length = 0;
  const outcomes = await runScheduledRetention({ DB: failing }, Date.parse("2026-12-20T00:00:00.000Z"));
  assert.deepEqual(outcomes.map(({ task, ok }) => [task, ok]), RETENTION_TASKS.map((task) => [task, task !== "retention.scheduled"]));
  assert.match(logs.find((entry) => entry.event === "retention.scheduled").error, /policy store down/u);
  assert.deepEqual(logs.map((entry) => entry.event), RETENTION_TASKS);
});

test("Date を結果期限の後に固定しても、注入した時計の履歴一覧はタイトルを返し、期限ちょうどの時計では出さない", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2099-01-01T00:00:00.000Z") });
  t.after(() => t.mock.timers.reset());
  const { database, history, entries } = await seed(t, [
    { id: "run-c", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]);
  await change(entries, "run-c", { title: "運動会のお知らせ" });
  const live = (await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([live.title, live.resultAvailable], ["運動会のお知らせ", true]);

  const expired = createDurableAiRunHistoryRepository({ database, now: () => RESULT_EXPIRES_AT });
  const expiredItem = (await expired.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([expiredItem.title, expiredItem.resultAvailable], [null, false], "期限切れの扱いは変えない");
});

test("Date を結果期限の後に固定しても、注入した時計の履歴一覧はタイトルを返し、期限ちょうどの時計では出さない", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2099-01-01T00:00:00.000Z") });
  t.after(() => t.mock.timers.reset());
  const { database, history, entries } = await seed(t, [
    { id: "run-c", updatedAt: "2026-10-02T01:00:00.000Z" },
  ]);
  await change(entries, "run-c", { title: "運動会のお知らせ" });
  const live = (await history.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([live.title, live.resultAvailable], ["運動会のお知らせ", true]);

  const expired = createDurableAiRunHistoryRepository({ database, now: () => RESULT_EXPIRES_AT });
  const expiredItem = (await expired.listRuns({ organizationId: "garden-a", userId: "user-a", limit: 1, cursor: null, filter: NO_FILTER })).items[0];
  assert.deepEqual([expiredItem.title, expiredItem.resultAvailable], [null, false], "期限切れの扱いは変えない");
});
