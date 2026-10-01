import assert from "node:assert/strict";
import test from "node:test";
import { loadDevelopmentConfig } from "../scripts/cloudflare-dev.mjs";
import { localEvidenceConfig } from "../scripts/browser-evidence-api.mjs";

test("browser evidence uses local D1/R2, synthetic IDs, isolated origin, and production entry", async () => {
  const original = await loadDevelopmentConfig();
  const local = localEvidenceConfig(original);
  assert.equal(local.env.development.d1_databases[0].remote, false);
  assert.equal(local.env.development.r2_buckets[0].remote, false);
  assert.equal(local.env.development.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:15173");
  assert.equal(local.env.development.vars.AUTH_EMAIL_DELIVERY, "unavailable");
  assert.equal(local.env.development.d1_databases[0].database_id, "00000000-0000-4000-8000-000000000001");
  assert.ok(local.main.endsWith("apps/api/src/index.ts"));
  assert.equal(original.env.development.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:5173");
  assert.equal(original.account_id, "REPLACE_WITH_CLOUDFLARE_ACCOUNT_ID");
});

test("browser evidence refuses a source config that enables remote data", async () => {
  const config = await loadDevelopmentConfig();
  config.env.development.d1_databases[0].remote = true;
  assert.throws(() => localEvidenceConfig(config), /remote/u);
});
