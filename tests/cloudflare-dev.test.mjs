import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  assertDeployReady,
  developmentContract,
  loadDevelopmentConfig,
  validateDevelopmentConfig,
} from "../scripts/cloudflare-dev.mjs";

test("development config keeps Worker, D1 and R2 isolated", async () => {
  const config = await loadDevelopmentConfig();
  const { database, bucket, environment } = validateDevelopmentConfig(config);

  assert.equal(environment.name, developmentContract.workerName);
  assert.equal(database.database_name, developmentContract.databaseName);
  assert.equal(bucket.bucket_name, developmentContract.bucketName);
  assert.deepEqual(environment.secrets, { required: ["AUTH_SECRET"] });
  assert.equal(environment.vars.AUTH_SECRET, undefined);
  assert.equal(environment.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:5173");
  assert.equal(config.observability.redact_query_string, true);
});

test("all standard Worker configs redact verification-link query strings", async () => {
  const config = JSON.parse(
    await readFile(new URL("../apps/api/wrangler.jsonc", import.meta.url), "utf8"),
  );
  assert.equal(config.observability.redact_query_string, true);
});

test("normal API dev and Worker build use the isolated development config", async () => {
  const packageJson = JSON.parse(
    await readFile(new URL("../apps/api/package.json", import.meta.url), "utf8"),
  );

  assert.match(packageJson.scripts.dev, /--config wrangler\.dev\.jsonc/u);
  assert.match(packageJson.scripts.dev, /--env development/u);
  assert.match(packageJson.scripts.dev, /--local/u);
  assert.match(packageJson.scripts["build:worker"], /--config wrangler\.dev\.jsonc/u);
  assert.match(packageJson.scripts["build:worker"], /--env development/u);
});

test("API and AASA never fall through to the SPA shell", async () => {
  const config = await loadDevelopmentConfig();

  assert.equal(config.assets.not_found_handling, "single-page-application");
  assert.deepEqual(
    config.assets.run_worker_first,
    developmentContract.workerFirstRoutes,
  );
});

test("unresolved Cloudflare IDs block deployment", async () => {
  await assert.rejects(assertDeployReady(), /account IDが未設定または不正/u);
});

test("missing, empty and malformed account IDs are rejected", async () => {
  const config = await loadDevelopmentConfig();
  const invalidValues = [undefined, "", "REPLACE_WITH_ACCOUNT_ID", "not-an-account"];

  for (const value of invalidValues) {
    config.account_id = value;
    assert.throws(
      () => validateDevelopmentConfig(config, { requireResolvedIds: true }),
      /account IDが未設定または不正/u,
    );
  }
});

test("missing, empty and malformed D1 IDs are rejected", async () => {
  const config = await loadDevelopmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  const database = config.env.development.d1_databases[0];
  const invalidValues = [undefined, "", "REPLACE_WITH_D1_ID", "not-a-uuid"];

  for (const value of invalidValues) {
    database.database_id = value;
    assert.throws(
      () => validateDevelopmentConfig(config, { requireResolvedIds: true }),
      /D1 database IDが未設定または不正/u,
    );
  }
});

test("resolved Cloudflare ID formats pass preflight validation", async () => {
  const config = await loadDevelopmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.development.d1_databases[0].database_id =
    "123e4567-e89b-42d3-a456-426614174000";

  assert.doesNotThrow(() =>
    validateDevelopmentConfig(config, { requireResolvedIds: true }),
  );
});

test("local development cannot silently use remote D1 or R2", async () => {
  const config = await loadDevelopmentConfig();
  config.env.development.d1_databases[0].remote = true;

  assert.throws(
    () => validateDevelopmentConfig(config),
    /local devでremote D1へ接続しない/u,
  );
});

test("preview URLs remain disabled until an isolation policy is approved", async () => {
  const config = await loadDevelopmentConfig();
  config.env.development.preview_urls = true;

  assert.throws(
    () => validateDevelopmentConfig(config),
    /developmentのPreview URLは無効/u,
  );
});
