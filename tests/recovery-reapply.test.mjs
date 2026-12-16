import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { DRILL_IDS, checkDrill, drillObjectKey, drillSql } from "../scripts/recovery-drill.mjs";
import {
  REAPPLY_RULES,
  RESTORED_AS_IS,
  TABLE_RECOVERY_POLICY,
  applyPlan,
  planReapply,
  renderSql,
  summarize,
} from "../scripts/recovery-reapply.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const MIGRATIONS = path.join(ROOT, "packages/db/drizzle");
const REAPPLY = path.join(ROOT, "scripts/recovery-reapply.mjs");
const DRILL = path.join(ROOT, "scripts/recovery-drill.mjs");
const run = promisify(execFile);

const SEEDED = Date.parse("2026-12-10T00:00:00.000Z");
const RESTORE_POINT = Date.parse("2026-12-11T00:00:00.000Z");
const IN_WINDOW = Date.parse("2026-12-11T06:00:00.000Z");
const INCIDENT = Date.parse("2026-12-11T12:00:00.000Z");
const AFTER_INCIDENT = Date.parse("2026-12-11T13:00:00.000Z");
const WINDOW = Object.freeze({ restorePointMs: RESTORE_POINT, incidentMs: INCIDENT });
const iso = (epochMs) => new Date(epochMs).toISOString();

async function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const file of (await readdir(MIGRATIONS)).filter((entry) => entry.endsWith(".sql")).sort()) {
    for (const part of (await readFile(path.join(MIGRATIONS, file), "utf8")).split("--> statement-breakpoint")) {
      if (part.trim()) database.exec(part);
    }
  }
  return database;
}

async function drill(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "recovery-reapply-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const live = await migratedDatabase();
  live.exec(drillSql("seed", SEEDED));
  const restoredPath = path.join(directory, "restored.sqlite");
  live.exec(`VACUUM INTO '${restoredPath}'`);
  live.exec(drillSql("window", IN_WINDOW));
  live.exec(drillSql("incident", AFTER_INCIDENT));
  const beforePath = path.join(directory, "before.sqlite");
  live.exec(`VACUUM INTO '${beforePath}'`);
  return {
    directory,
    beforePath,
    restoredPath,
    before: new DatabaseSync(beforePath, { readOnly: true }),
    restored: new DatabaseSync(restoredPath),
  };
}

const value = (database, sql, ...params) => database.prepare(sql).get(...params);
const failedChecks = (database) => checkDrill(database).filter((result) => !result.ok).map((result) => result.label);

function dumpSql(source) {
  const database = new DatabaseSync(source, { readOnly: true });
  const objects = database.prepare("SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  const cell = (data) => (data === null ? "NULL" : typeof data === "number" ? String(data) : `'${String(data).replaceAll("'", "''")}'`);
  const lines = ["PRAGMA defer_foreign_keys=TRUE;"];
  for (const object of objects.filter((entry) => entry.type === "table")) {
    lines.push(`${object.sql};`);
    for (const row of database.prepare(`SELECT * FROM "${object.name}"`).all()) {
      lines.push(`INSERT INTO "${object.name}" VALUES(${Object.values(row).map(cell).join(",")});`);
    }
  }
  for (const object of objects.filter((entry) => entry.type !== "table")) lines.push(`${object.sql};`);
  return `${lines.join("\n")}\n`;
}

test("every table has a recovery policy, so a new table must be classified", async () => {
  const database = await migratedDatabase();
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((row) => row.name);
  assert.deepEqual(Object.keys(TABLE_RECOVERY_POLICY).sort(), tables);
  for (const policy of Object.values(TABLE_RECOVERY_POLICY)) {
    assert.ok(policy === RESTORED_AS_IS || REAPPLY_RULES.includes(policy), policy);
  }
});

test("the drill check fails on a bare restore, so it can tell a missing reapply", async (t) => {
  const { restored } = await drill(t);
  assert.deepEqual(failedChecks(restored), [
    "退園した利用者の所属が戻らない",
    "退園の記録が残る",
    "停止した所属が停止のまま",
    "ログイン中のセッションが残らない",
    "解除した共有が戻らない",
    "短くした保持期間が戻らない",
    "撤回した同意が戻らない",
    "取り消した招待が戻らない",
    "削除したファイルが戻らない",
  ]);
});

test("reapplying after a restore keeps revocations made between the restore point and the incident", async (t) => {
  const { before, restored } = await drill(t);
  const plan = planReapply(before, restored, WINDOW);
  assert.deepEqual(summarize(plan).actions, {
    sessions: 1,
    "member-left": 1,
    "membership-suspended": 1,
    "share-revoked": 1,
    "retention-policy": 1,
    "consent-withdrawn": 1,
    "invitation-revoked": 1,
    "file-deleted": 1,
  });
  applyPlan(restored, plan);

  assert.deepEqual(failedChecks(restored), []);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM membership_states WHERE member_id = ?", DRILL_IDS.leaverMember).count, 0);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM audit_logs WHERE id IN (?, ?)", DRILL_IDS.leftAudit, DRILL_IDS.shareAudit).count, 2);
  assert.equal(value(restored, "SELECT revoked_at FROM shared_artifacts WHERE id = ?", DRILL_IDS.revokedShare).revoked_at, iso(IN_WINDOW));
  assert.equal(value(restored, "SELECT status FROM private_file_deletion_receipts WHERE file_id = ?", DRILL_IDS.photo).status, "requested");
  assert.deepEqual(plan.r2Orphans, [drillObjectKey(DRILL_IDS.upload)]);
  assert.deepEqual(plan.liveObjectKeys, []);
});

test("a second plan after reapplying is empty, so the step can be rerun safely", async (t) => {
  const { before, restored } = await drill(t);
  applyPlan(restored, planReapply(before, restored, WINDOW));
  assert.equal(planReapply(before, restored, WINDOW).actions.length, 0);
});

test("a failing statement rolls the whole reapply back", async (t) => {
  const { before, restored } = await drill(t);
  const plan = planReapply(before, restored, WINDOW);
  const broken = { ...plan, actions: [...plan.actions, { rule: "sessions", subject: "broken", statements: [{ sql: "INSERT INTO missing_table VALUES (1)", params: [] }] }] };
  assert.throws(() => applyPlan(restored, broken), /no such table/u);
  assert.equal(value(restored, "SELECT COUNT(*) AS count FROM member WHERE id = ?", DRILL_IDS.leaverMember).count, 1);
});

test("an invalid window is rejected before anything is planned", async (t) => {
  const { before, restored } = await drill(t);
  assert.throws(() => planReapply(before, restored, { restorePointMs: INCIDENT, incidentMs: RESTORE_POINT }), /restore point must be before/u);
  assert.throws(() => planReapply(before, restored, { restorePointMs: Number.NaN, incidentMs: INCIDENT }), /epoch milliseconds/u);
});

test("the rendered SQL file gives the same result as applying the plan", async (t) => {
  const { before, restored } = await drill(t);
  restored.exec(`BEGIN;\n${renderSql(planReapply(before, restored, WINDOW))}COMMIT;`);
  assert.deepEqual(failedChecks(restored), []);
  assert.equal(planReapply(before, restored, WINDOW).actions.length, 0);
});

test("rendering refuses values it cannot write as SQL literals", () => {
  const plan = { window: { restorePoint: iso(RESTORE_POINT), incident: iso(INCIDENT) }, actions: [{ rule: "sessions", subject: "x", statements: [{ sql: "SELECT ?", params: [1.5] }] }] };
  assert.throws(() => renderSql(plan), /unsupported SQL value/u);
});

test("the CLI reads wrangler-style SQL exports, writes the reapply SQL and key lists, and prints only counts", async (t) => {
  const { directory, beforePath, restoredPath } = await drill(t);
  const files = Object.fromEntries(["before.sql", "restored.sql", "reapply.sql", "orphans.txt", "live.txt"].map((name) => [name, path.join(directory, name)]));
  await writeFile(files["before.sql"], dumpSql(beforePath));
  await writeFile(files["restored.sql"], dumpSql(restoredPath));
  const { stdout } = await run(process.execPath, [
    REAPPLY, "--before", files["before.sql"], "--restored", files["restored.sql"],
    "--restore-point", iso(RESTORE_POINT), "--incident", iso(INCIDENT),
    "--out", files["reapply.sql"], "--r2-orphans", files["orphans.txt"], "--live-keys", files["live.txt"],
  ]);
  const summary = JSON.parse(stdout);
  assert.equal(summary.actions["member-left"], 1);
  assert.equal(summary.r2Orphans, 1);
  assert.match(await readFile(files["reapply.sql"], "utf8"), new RegExp(`DELETE FROM member WHERE id = '${DRILL_IDS.leaverMember}'`, "u"));
  assert.equal(await readFile(files["orphans.txt"], "utf8"), `${drillObjectKey(DRILL_IDS.upload)}\n`);
  assert.equal(await readFile(files["live.txt"], "utf8"), "");
  assert.doesNotMatch(stdout, /@recovery-drill\.invalid/u);
});

test("the CLI rejects a missing argument", async () => {
  await assert.rejects(run(process.execPath, [REAPPLY, "--before", "x.sql"]), /--restored is required/u);
});

test("the drill CLI prints phase SQL and exits non-zero when a check is NG", async (t) => {
  const { stdout } = await run(process.execPath, [DRILL, "seed", "--at", iso(SEEDED)]);
  assert.match(stdout, /INSERT INTO "organization"/u);
  const { restoredPath } = await drill(t);
  await assert.rejects(
    run(process.execPath, [DRILL, "check", "--snapshot", restoredPath]),
    (error) => error.code === 1 && /NG\t解除した共有が戻らない/u.test(error.stdout),
  );
  assert.throws(() => drillSql("unknown", SEEDED), /unknown drill phase/u);
});

test("the drill cleanup removes every drill row", async () => {
  const database = await migratedDatabase();
  database.exec(drillSql("seed", SEEDED));
  database.exec(drillSql("window", IN_WINDOW));
  database.exec((await run(process.execPath, [DRILL, "cleanup"])).stdout);
  const leftovers = ["user", "organization", "member", "membership_events", "audit_logs", "shared_artifacts", "consent_records", "private_files", "session"]
    .map((table) => [table, database.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get().count])
    .filter(([, count]) => count !== 0);
  assert.deepEqual(leftovers, []);
});
