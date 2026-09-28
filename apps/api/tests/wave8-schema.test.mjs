import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { Miniflare } from "miniflare";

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
