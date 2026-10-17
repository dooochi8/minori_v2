import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";
import { TEXT_CONTENT_MAX_BYTES } from "@minori/contracts";

async function createDatabase(t) {
  const name = `wave8-schema-${crypto.randomUUID()}`;
  const runtime = new Miniflare({ workers: [{
    config: {
      name, type: "worker", compatibilityDate: "2026-09-22",
      manifest: { mainModule: "index.js", modulesRoot: process.cwd(), modules: {
        "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" },
      } },
      env: { DB: { type: "d1", name } },
    },
  }] });
  t.after(() => runtime.dispose());
  const database = await runtime.getD1Database("DB");
  const directory = new URL("../../../packages/db/drizzle/", import.meta.url);
  for (const file of (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()) {
    for (const statement of (await readFile(new URL(file, directory), "utf8")).split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  await database.batch([
    database.prepare("INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES ('schema-user','Schema','schema@example.test',1,1,1)"),
    database.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('schema-org','Schema','schema-org',1)"),
  ]);
  return database;
}

test("file retry schema reserves one identity and rejects incomplete lease/receipt state", async (t) => {
  const db = await createDatabase(t);
  const insert = (key, fileId, organization = "schema-org") => db.prepare(
    `INSERT INTO file_initialize_idempotency_records
      (organization_id,user_id,operation,idempotency_key,payload_fingerprint,file_id,status,claim_token,claim_expires_at_ms,revision,created_at_ms,updated_at_ms)
     VALUES (?,'schema-user','initialize',?,?,?,'claimed','claim',1000,1,1,1)`,
  ).bind(organization, key, "a".repeat(64), fileId).run();
  await insert("retry-key-00000001", "reserved-file");
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM private_files").first()).count, 0);
  await assert.rejects(insert("retry-key-00000001", "other-file"), /UNIQUE/u);
  await assert.rejects(insert("retry-key-00000002", "reserved-file"), /UNIQUE/u);
  await assert.rejects(insert("retry-key-00000003", "foreign-file", "missing-org"), /FOREIGN KEY/u);
  for (const assignment of [
    "status = 'committed'", "claim_token = NULL", "revision = 0",
    "updated_at_ms = 0", "payload_fingerprint = 'invalid'", "operation = 'other'",
  ]) {
    await assert.rejects(db.prepare(`UPDATE file_initialize_idempotency_records SET ${assignment}`).run(), /CHECK/u);
  }
  await db.prepare(`UPDATE file_initialize_idempotency_records SET status='committed',
    claim_token=NULL,claim_expires_at_ms=NULL,response_upload_url='https://upload.example.test/reserved-file',
    response_expires_at='2026-09-28T12:00:00.000Z',revision=2,updated_at_ms=2`).run();
  assert.equal((await db.prepare("SELECT status FROM file_initialize_idempotency_records").first()).status, "committed");
});

test("invitation schema allows one pending recipient and one receipt per operation/version", async (t) => {
  const db = await createDatabase(t);
  const invite = (id, hash) => db.prepare(`INSERT INTO tenant_invitations
    (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id)
    VALUES (?,'schema-org','recipient@example.test','member','pending',?,1,604800001,1,1,'schema-user')`).bind(id, hash).run();
  await invite("invite-1", "a".repeat(64));
  await assert.rejects(invite("invite-2", "b".repeat(64)), /UNIQUE/u);
  for (const assignment of ["role='owner'", "token_version=0", "status='accepted'", "expires_at_ms=1"]) {
    await assert.rejects(db.prepare(`UPDATE tenant_invitations SET ${assignment}`).run(), /CHECK/u);
  }
  const receipt = (id, key, version) => db.prepare(`INSERT INTO tenant_invitation_deliveries
    (id,invitation_id,organization_id,actor_user_id,operation_id,operation_kind,token_version,status,payload_hash,created_at_ms,updated_at_ms)
    VALUES (?,'invite-1','schema-org','schema-user',?,'create',?,'queued',?,1,1)`).bind(id, key, version, "c".repeat(64)).run();
  await receipt("delivery-1", "operation-00000001", 1);
  await assert.rejects(receipt("delivery-2", "operation-00000001", 2), /UNIQUE/u);
  await assert.rejects(receipt("delivery-3", "operation-00000002", 1), /UNIQUE/u);
  await assert.rejects(db.prepare("UPDATE tenant_invitation_deliveries SET status=NULL").run(), /CHECK/u);
  await db.prepare("UPDATE tenant_invitations SET status='accepted',accepted_at_ms=2,updated_at_ms=2").run();
  await invite("invite-2", "b".repeat(64));
});

test("AI results have one retained artifact per Run and enforce payload/expiry bounds", async (t) => {
  const db = await createDatabase(t);
  await db.prepare(`INSERT INTO ai_runs
    (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,created_at,updated_at)
    VALUES ('run-1','schema-org','schema-user','mail','generate','result-key','fingerprint','running','not_started','2026-09-28T08:00:00.000Z','2026-09-28T08:00:00.000Z')`).run();
  await db.prepare(`INSERT INTO ai_run_results
    (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at)
    VALUES ('run-1','schema-org','schema-user','artifact-1','合成結果','2026-10-28T08:00:00.000Z','2026-09-28T08:00:00.000Z')`).run();
  const update = (content) => db.prepare("UPDATE ai_run_results SET content=?").bind(content).run();
  await update("x".repeat(TEXT_CONTENT_MAX_BYTES));
  await assert.rejects(update("x".repeat(TEXT_CONTENT_MAX_BYTES + 1)), /CHECK/u);
  const unicodeBoundary = "あ".repeat(Math.floor(TEXT_CONTENT_MAX_BYTES / 3)) + "x".repeat(TEXT_CONTENT_MAX_BYTES % 3);
  await update(unicodeBoundary);
  assert.equal((await db.prepare("SELECT length(CAST(content AS BLOB)) AS bytes FROM ai_run_results").first()).bytes, TEXT_CONTENT_MAX_BYTES);
  await assert.rejects(update(unicodeBoundary + "x"), /CHECK/u);
  await assert.rejects(db.prepare("UPDATE ai_run_results SET retention_expires_at=created_at").run(), /CHECK/u);
  await assert.rejects(db.prepare("UPDATE ai_run_results SET run_id='missing-run'").run(), /FOREIGN KEY/u);
  await db.prepare("DELETE FROM ai_runs WHERE id='run-1'").run();
  assert.equal((await db.prepare("SELECT COUNT(*) AS count FROM ai_run_results").first()).count, 0);
});
