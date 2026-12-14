import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertDeployReady,
  developmentContract,
  loadDevelopmentConfig,
  resolveWranglerEntry,
  validateDevelopmentConfig,
} from "../scripts/cloudflare-dev.mjs";

test("development config keeps Worker, D1 and R2 isolated", async () => {
  const config = await loadDevelopmentConfig();
  const { database, bucket, environment } = validateDevelopmentConfig(config);

  assert.equal(environment.name, developmentContract.workerName);
  assert.equal(database.database_name, developmentContract.databaseName);
  assert.equal(bucket.bucket_name, developmentContract.bucketName);
  assert.deepEqual(environment.secrets, { required: ["AUTH_SECRET"] });
  assert.deepEqual(environment.triggers, { crons: ["0 * * * *"] });
  assert.equal(environment.vars.AUTH_SECRET, undefined);
  assert.equal(environment.vars.AUTH_TRUSTED_ORIGIN, "http://localhost:5173");
  assert.equal(environment.vars.AUTH_EMAIL_DELIVERY, "unavailable");
  assert.equal(config.observability.redact_query_string, true);
});

test("development email delivery accepts only unavailable or resend", async () => {
  for (const mode of ["unavailable", "resend"]) {
    const config = await loadDevelopmentConfig();
    config.env.development.vars.AUTH_EMAIL_DELIVERY = mode;
    assert.doesNotThrow(() => validateDevelopmentConfig(config), mode);
  }
  for (const mode of [undefined, "Resend", "test-only", "smtp"]) {
    const config = await loadDevelopmentConfig();
    config.env.development.vars.AUTH_EMAIL_DELIVERY = mode;
    assert.throws(() => validateDevelopmentConfig(config), /AUTH_EMAIL_DELIVERY/u, String(mode));
  }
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

test("deploy preflight rejects resend delivery whose invitation links would not use an https origin", async () => {
  const config = await loadDevelopmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.development.d1_databases[0].database_id =
    "123e4567-e89b-42d3-a456-426614174000";
  config.env.development.vars.AUTH_EMAIL_DELIVERY = "resend";

  for (const origin of [undefined, "", "not a url", "http://localhost:5173"]) {
    config.env.development.vars.AUTH_TRUSTED_ORIGIN = origin;
    assert.throws(
      () => validateDevelopmentConfig(config, { requireResolvedIds: true }),
      /AUTH_TRUSTED_ORIGIN/u,
      String(origin),
    );
  }
  config.env.development.vars.AUTH_TRUSTED_ORIGIN = "https://minori-v2-dev.example.workers.dev";
  assert.doesNotThrow(() => validateDevelopmentConfig(config, { requireResolvedIds: true }));
  config.env.development.vars.AUTH_EMAIL_DELIVERY = "unavailable";
  config.env.development.vars.AUTH_TRUSTED_ORIGIN = "http://localhost:5173";
  assert.doesNotThrow(() => validateDevelopmentConfig(config, { requireResolvedIds: true }));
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

test("required Secret declarations cannot drift from the deployment contract", async () => {
  const config = await loadDevelopmentConfig();
  for (const scope of [config, config.env.development]) {
    const original = scope.secrets.required;
    for (const invalid of [undefined, [], ["OTHER_SECRET"], ["AUTH_SECRET", "AUTH_SECRET"]]) {
      scope.secrets.required = invalid;
      assert.throws(() => validateDevelopmentConfig(config), /必須Secret/u);
    }
    scope.secrets.required = original;
    scope.vars = { ...scope.vars, AUTH_SECRET: "must-not-be-in-config" };
    assert.throws(() => validateDevelopmentConfig(config), /varsへ保存/u);
    delete scope.vars.AUTH_SECRET;
  }
});

async function deploymentFixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-preflight-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = await loadDevelopmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  const database = config.env.development.d1_databases[0];
  database.database_id = "123e4567-e89b-42d3-a456-426614174000";
  database.migrations_dir = "./migrations";
  config.assets.directory = "./assets";
  await mkdir(path.join(directory, "assets"));
  await mkdir(path.join(directory, "migrations"));
  await writeFile(path.join(directory, "assets/index.html"), "fixture");
  await writeFile(path.join(directory, "migrations/0000_fixture.sql"), "SELECT 1;");
  const filePath = path.join(directory, "wrangler.jsonc");
  await writeFile(filePath, JSON.stringify(config));
  return { filePath, directory, config };
}

test("preflight refuses missing registered Secret even with resolved IDs and Assets", async (t) => {
  const { filePath } = await deploymentFixture(t);
  await assert.rejects(
    assertDeployReady(filePath, {
      runReadCommand: async () => "[]",
    }),
    /必須Secretが未登録/u,
  );
});

const registeredSecrets = [{ name: "AUTH_SECRET", type: "secret_text" }];
const appliedMigrations = [{ success: true, results: [{ name: "0000_fixture.sql" }] }];

test("preflight reads only names and migration history in the exact development target", async (t) => {
  const { filePath, config } = await deploymentFixture(t);
  const commands = [];
  const ready = await assertDeployReady(filePath, {
    runReadCommand: async (args, accountId) => {
      commands.push(args);
      assert.equal(accountId, config.account_id);
      return JSON.stringify(args[0] === "secret" ? registeredSecrets : appliedMigrations);
    },
  });
  assert.deepEqual(ready, config);
  assert.deepEqual(commands, [
    ["secret", "list", "--format", "json", "--config", filePath, "--env", "development"],
    ["d1", "execute", "minori-v2-dev", "--remote", "--json", "--command", 'SELECT name FROM "d1_migrations" ORDER BY id', "--config", filePath, "--env", "development"],
  ]);
});

test("preflight rejects missing, failed, malformed and ahead-of-checkout migration history", async (t) => {
  const { filePath } = await deploymentFixture(t);
  for (const history of [
    [{ success: true, results: [] }],
    [{ success: false, results: [{ name: "0000_fixture.sql" }] }],
    [], {}, null, [{ success: true, results: [{}] }],
    [{ success: true, results: [{ name: "0000_fixture.sql" }, { name: "9999_unknown.sql" }] }],
  ]) {
    await assert.rejects(assertDeployReady(filePath, {
      runReadCommand: async (args) => JSON.stringify(args[0] === "secret" ? registeredSecrets : history),
    }), /migration/u);
  }
});

test("preflight rejects invalid Secret metadata and cannot leak raw CLI errors", async (t) => {
  const { filePath } = await deploymentFixture(t);
  for (const output of ["not-json", "{}", "null", '[{"name":"AUTH_SECRET","type":"plain_text"}]']) {
    await assert.rejects(assertDeployReady(filePath, { runReadCommand: async () => output }));
  }
  for (const failedCommand of ["secret", "d1"]) {
    await assert.rejects(assertDeployReady(filePath, {
      runReadCommand: async (args) => {
        if (args[0] === failedCommand) throw new Error("fixture-sensitive-cli-output");
        return JSON.stringify(registeredSecrets);
      },
    }), (error) => error.message.includes("読取結果") && !error.message.includes("fixture-sensitive"));
  }
});

test("preflight rejects reordered and duplicated remote migration history", async (t) => {
  const { filePath, directory } = await deploymentFixture(t);
  await writeFile(path.join(directory, "migrations/0001_next.sql"), "SELECT 1;");
  for (const names of [
    ["0001_next.sql", "0000_fixture.sql"],
    ["0000_fixture.sql", "0001_next.sql", "0001_next.sql"],
  ]) {
    await assert.rejects(assertDeployReady(filePath, {
      runReadCommand: async (args) => JSON.stringify(args[0] === "secret" ? registeredSecrets :
        [{ success: true, results: names.map((name) => ({ name })) }]),
    }), /migration履歴/u);
  }
  await assertDeployReady(filePath, {
    runReadCommand: async (args) => JSON.stringify(args[0] === "secret" ? registeredSecrets :
      [{ success: true, results: [{ name: "0000_fixture.sql" }, { name: "0001_next.sql" }] }]),
  });
});

const apiDirectory = path.resolve(fileURLToPath(new URL("../apps/api", import.meta.url)));

async function fakeWranglerOutputs(t, directory, accountId) {
  const responseDirectory = path.join(directory, "responses");
  await mkdir(responseDirectory);
  await writeFile(path.join(responseDirectory, "secret.json"), JSON.stringify(registeredSecrets));
  await writeFile(path.join(responseDirectory, "d1.json"), JSON.stringify(appliedMigrations));
  const binDirectory = path.join(directory, "bin");
  await mkdir(binDirectory);
  const fakePnpm = path.join(binDirectory, "pnpm");
  await writeFile(fakePnpm, [
    "#!/bin/sh",
    'echo "Scope: all 7 workspace projects"',
    'echo "Lockfile is up to date, resolution step is skipped"',
    'for arg in "$@"; do',
    `  case "$arg" in secret|d1) exec cat "${responseDirectory}/$arg.json" ;; esac`,
    "done",
    "exit 1",
    "",
  ].join("\n"));
  await chmod(fakePnpm, 0o755);
  const wranglerEntry = path.join(directory, "fake-wrangler.mjs");
  await writeFile(wranglerEntry, [
    'import { readFileSync } from "node:fs";',
    'import path from "node:path";',
    `if (process.cwd() !== ${JSON.stringify(apiDirectory)}) process.exit(2);`,
    `if (process.env.CLOUDFLARE_ACCOUNT_ID !== ${JSON.stringify(accountId)} || process.env.CI !== "true") process.exit(3);`,
    `process.stdout.write(readFileSync(path.join(${JSON.stringify(responseDirectory)}, \`\${process.argv[2]}.json\`)));`,
    "",
  ].join("\n"));
  const originalPath = process.env.PATH;
  process.env.PATH = [binDirectory, originalPath].filter(Boolean).join(path.delimiter);
  t.after(() => {
    if (originalPath === undefined) delete process.env.PATH;
    else process.env.PATH = originalPath;
  });
  return { wranglerEntry };
}

test("preflight reads Wrangler output only, even when pnpm would print install logs first", async (t) => {
  const { filePath, directory, config } = await deploymentFixture(t);
  const { wranglerEntry } = await fakeWranglerOutputs(t, directory, config.account_id);
  assert.deepEqual(await assertDeployReady(filePath, { wranglerEntry }), config);
});

test("the installed Wrangler entry resolves from apps/api and runs without pnpm", async () => {
  const entry = resolveWranglerEntry();
  await access(entry);
  const version = await new Promise((resolve, reject) => {
    execFile(process.execPath, [entry, "--version"], { cwd: apiDirectory, encoding: "utf8", timeout: 30_000,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" } },
    (error, stdout) => (error ? reject(error) : resolve(stdout)));
  });
  assert.match(version, /\d+\.\d+\.\d+/u);
});

test("local config, Assets and migration layout errors prevent all remote reads", async (t) => {
  const { filePath, directory, config } = await deploymentFixture(t);
  const failOnRead = async () => assert.fail("remote read must not run");
  config.env.development.d1_databases[0].migrations_table = 'invalid"; DROP TABLE user;';
  await writeFile(filePath, JSON.stringify(config));
  await assert.rejects(assertDeployReady(filePath, { runReadCommand: failOnRead }), /table名/u);
  delete config.env.development.d1_databases[0].migrations_table;
  config.env.development.d1_databases[0].migrations_pattern = "**/*.sql";
  await writeFile(filePath, JSON.stringify(config));
  await assert.rejects(assertDeployReady(filePath, { runReadCommand: failOnRead }), /pattern/u);
  delete config.env.development.d1_databases[0].migrations_pattern;
  await writeFile(filePath, JSON.stringify(config));
  await rm(path.join(directory, "migrations/0000_fixture.sql"));
  await assert.rejects(assertDeployReady(filePath, { runReadCommand: failOnRead }), /ローカルmigration/u);
  await rm(path.join(directory, "assets/index.html"));
  await assert.rejects(assertDeployReady(filePath, { runReadCommand: failOnRead }), /ENOENT/u);
});

test("deployment docs describe every required Secret as required, not planned", async () => {
  const doc = await readFile(new URL("../docs/cloudflare-development.md", import.meta.url), "utf8");
  for (const name of developmentContract.requiredSecrets) {
    assert.ok(doc.includes(`| 必須Worker Secret | \`${name}\` |`));
  }
  assert.doesNotMatch(doc, /現時点ではWorker Secretを必須化しない/u);
});
