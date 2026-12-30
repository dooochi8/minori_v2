import assert from "node:assert/strict";
import { access, chmod, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  assertDeployReady,
  deploymentContracts,
  developmentContract,
  loadDeploymentConfig,
  loadDevelopmentConfig,
  assertTargetDatabase,
  classifyMigrationHistory,
  migrationApplyCommand,
  migrationHistoryMessage,
  runWrangler,
  parseCommandLine,
  resolveWranglerEntry,
  validateDeploymentConfig,
  validateDevelopmentConfig,
  wranglerDeployArgs,
} from "../scripts/cloudflare-dev.mjs";
import { resolveTarget } from "../scripts/d1-operator.mjs";

const productionContract = deploymentContracts.production;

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

test("障害の知らせが数えるログを、止める・間引く・環境ごとに上書きする設定と、毎時でない定期処理を開発・本番とも拒む", async () => {
  const breakages = [
    [/ログは/u, (config) => { config.observability.enabled = false; }],
    [/ログは/u, (config) => { config.observability.head_sampling_rate = 0.5; }],
    [/ログは/u, (config) => { delete config.observability.head_sampling_rate; }],
    [/ログは/u, (config) => { config.observability.logs = { enabled: false }; }],
    [/ログは/u, (_, environment) => { environment.observability = { enabled: false }; }],
    [/定期処理は毎時/u, (_, environment) => { environment.triggers.crons = []; }],
    [/定期処理は毎時/u, (_, environment) => { environment.triggers.crons = ["0 0 * * *"]; }],
    [/定期処理は毎時/u, (_, environment) => { delete environment.triggers; }],
  ];
  for (const contract of [developmentContract, productionContract]) {
    const base = await loadDeploymentConfig(contract.configPath);
    assert.doesNotThrow(() => validateDeploymentConfig(base, contract));
    for (const [message, breakConfig] of breakages) {
      const config = structuredClone(base);
      breakConfig(config, config.env[contract.environment]);
      assert.throws(() => validateDeploymentConfig(config, contract), message, `${contract.environment}: ${breakConfig}`);
    }
  }
});

test("iOS の版の下限は未設定か「1.2 (30)」の形だけを開発・本番の設定に通す", async () => {
  for (const contract of [developmentContract, productionContract]) {
    const base = await loadDeploymentConfig(contract.configPath);
    assert.equal(base.env[contract.environment].vars.IOS_MIN_APP_RELEASE, undefined, `${contract.environment} の既定は下限なし`);
    for (const value of ["1.2 (30)", "1 (1)", "1.0.3 (999999)"]) {
      const config = await loadDeploymentConfig(contract.configPath);
      config.env[contract.environment].vars.IOS_MIN_APP_RELEASE = value;
      assert.doesNotThrow(() => validateDeploymentConfig(config, contract), `${contract.environment} ${value}`);
    }
    for (const value of ["", "1.2", "1.2(30)", "1.2 (0)", "latest", 30, null]) {
      const config = await loadDeploymentConfig(contract.configPath);
      config.env[contract.environment].vars.IOS_MIN_APP_RELEASE = value;
      assert.throws(() => validateDeploymentConfig(config, contract), /IOS_MIN_APP_RELEASE/u, `${contract.environment} ${JSON.stringify(value)}`);
    }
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
  await assert.rejects(assertDeployReady(developmentContract), /account IDが未設定または不正/u);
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

  for (const origin of [undefined, "", "not a url", "http://localhost:5173", "https://minori-v2.example.workers.dev"]) {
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
    /remote: trueにしないでください/u,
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

const developmentDatabaseId = "123e4567-e89b-42d3-a456-426614174000";
const productionDatabaseId = "223e4567-e89b-42d3-a456-426614174000";
const cloudflareDatabases = [
  { name: "minori-v2-dev", uuid: developmentDatabaseId },
  { name: "minori-v2-prod", uuid: productionDatabaseId },
];

async function deploymentFixture(t, contract = developmentContract) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-preflight-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const config = await loadDeploymentConfig(contract.configPath);
  config.account_id = "0123456789abcdef0123456789abcdef";
  const environment = config.env[contract.environment];
  environment.vars.AUTH_TRUSTED_ORIGIN = ["https://" + contract.workerName, "example", "workers", "dev"].join(".");
  const database = environment.d1_databases[0];
  database.database_id = contract === productionContract ? productionDatabaseId : developmentDatabaseId;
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

function cloudflareRead({ secrets = registeredSecrets, history = appliedMigrations, databases = cloudflareDatabases } = {}) {
  return async (args) => {
    if (args[0] === "secret") return JSON.stringify(secrets);
    if (args[1] === "list") return JSON.stringify(databases);
    return JSON.stringify(history);
  };
}

test("preflight refuses missing registered Secret even with resolved IDs and Assets", async (t) => {
  const { filePath } = await deploymentFixture(t);
  await assert.rejects(
    assertDeployReady(developmentContract, filePath, {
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
  const ready = await assertDeployReady(developmentContract, filePath, {
    runReadCommand: async (args, accountId) => {
      commands.push(args);
      assert.equal(accountId, config.account_id);
      return cloudflareRead()(args);
    },
  });
  assert.deepEqual(ready, config);
  assert.deepEqual(commands, [
    ["secret", "list", "--format", "json", "--config", filePath, "--env", "development"],
    ["d1", "list", "--json"],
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
    await assert.rejects(assertDeployReady(developmentContract, filePath, {
      runReadCommand: cloudflareRead({ history }),
    }), /migration/u);
  }
});

test("preflight rejects invalid Secret metadata and cannot leak raw CLI errors", async (t) => {
  const { filePath } = await deploymentFixture(t);
  for (const output of ["not-json", "{}", "null", '[{"name":"AUTH_SECRET","type":"plain_text"}]']) {
    await assert.rejects(assertDeployReady(developmentContract, filePath, { runReadCommand: async () => output }));
  }
  for (const failedCommand of ["secret", "d1"]) {
    await assert.rejects(assertDeployReady(developmentContract, filePath, {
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
    await assert.rejects(assertDeployReady(developmentContract, filePath, {
      runReadCommand: cloudflareRead({ history: [{ success: true, results: names.map((name) => ({ name })) }] }),
    }), /migration履歴/u);
  }
  await assertDeployReady(developmentContract, filePath, {
    runReadCommand: cloudflareRead({ history: [{ success: true, results: [{ name: "0000_fixture.sql" }, { name: "0001_next.sql" }] }] }),
  });
});

const apiDirectory = path.resolve(fileURLToPath(new URL("../apps/api", import.meta.url)));

async function fakeWranglerOutputs(t, directory, accountId) {
  const responseDirectory = path.join(directory, "responses");
  await mkdir(responseDirectory);
  await writeFile(path.join(responseDirectory, "secret.json"), JSON.stringify(registeredSecrets));
  await writeFile(path.join(responseDirectory, "d1.json"), JSON.stringify(appliedMigrations));
  await writeFile(path.join(responseDirectory, "d1-list.json"), JSON.stringify(cloudflareDatabases));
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
    `const name = process.argv[2] === "d1" && process.argv[3] === "list" ? "d1-list" : process.argv[2];`,
    `process.stdout.write(readFileSync(path.join(${JSON.stringify(responseDirectory)}, \`\${name}.json\`)));`,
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
  assert.deepEqual(await assertDeployReady(developmentContract, filePath, { wranglerEntry }), config);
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
  await assert.rejects(assertDeployReady(developmentContract, filePath, { runReadCommand: failOnRead }), /table名/u);
  delete config.env.development.d1_databases[0].migrations_table;
  config.env.development.d1_databases[0].migrations_pattern = "**/*.sql";
  await writeFile(filePath, JSON.stringify(config));
  await assert.rejects(assertDeployReady(developmentContract, filePath, { runReadCommand: failOnRead }), /pattern/u);
  delete config.env.development.d1_databases[0].migrations_pattern;
  await writeFile(filePath, JSON.stringify(config));
  await rm(path.join(directory, "migrations/0000_fixture.sql"));
  await assert.rejects(assertDeployReady(developmentContract, filePath, { runReadCommand: failOnRead }), /ローカルmigration/u);
  await rm(path.join(directory, "assets/index.html"));
  await assert.rejects(assertDeployReady(developmentContract, filePath, { runReadCommand: failOnRead }), /ENOENT/u);
});

test("deployment docs describe every required Secret as required, not planned", async () => {
  const doc = await readFile(new URL("../docs/cloudflare-development.md", import.meta.url), "utf8");
  for (const name of developmentContract.requiredSecrets) {
    assert.ok(doc.includes(`| 必須Worker Secret | \`${name}\` |`));
  }
  assert.doesNotMatch(doc, /現時点ではWorker Secretを必須化しない/u);
});

async function resolvedProductionConfig() {
  const config = await loadDeploymentConfig(productionContract.configPath);
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.production.d1_databases[0].database_id = "123e4567-e89b-42d3-a456-426614174000";
  config.env.production.vars.AUTH_TRUSTED_ORIGIN = "https://minori-v2.example.workers.dev";
  return config;
}

test("production config uses its own Worker, D1, R2 and config file, never the development ones", async () => {
  const config = await loadDeploymentConfig(productionContract.configPath);
  const { database, bucket, environment } = validateDeploymentConfig(config, productionContract);

  assert.notEqual(productionContract.configPath, developmentContract.configPath);
  for (const key of ["workerName", "databaseName", "bucketName"]) {
    assert.notEqual(productionContract[key], developmentContract[key], key);
  }
  assert.deepEqual(Object.keys(config.env), ["production"]);
  assert.equal(environment.name, "minori-v2");
  assert.equal(database.database_name, "minori-v2-prod");
  assert.equal(bucket.bucket_name, "minori-v2-prod-files");
  assert.equal(environment.vars.APP_ENV, "production");
  assert.equal(environment.vars.AUTH_EMAIL_DELIVERY, "resend");
  assert.deepEqual(environment.secrets, { required: ["AUTH_SECRET", "RESEND_API_KEY"] });
  assert.deepEqual(environment.triggers, { crons: ["0 * * * *"] });
  assert.equal(config.observability.redact_query_string, true);
  for (const name of Object.keys(environment.vars)) {
    assert.doesNotMatch(name, /^AI_|SECRET|API_KEY/u, `${name} は本番の設定ファイルに置かない`);
  }
});

test("development config cannot be validated as production and vice versa", async () => {
  const development = await loadDevelopmentConfig();
  const production = await loadDeploymentConfig(productionContract.configPath);
  assert.throws(() => validateDeploymentConfig(development, productionContract), /production環境がありません/u);
  assert.throws(() => validateDeploymentConfig(production, developmentContract), /development環境がありません/u);
  const both = structuredClone(production);
  both.env.development = development.env.development;
  assert.throws(() => validateDeploymentConfig(both, productionContract), /別の環境/u);
});

test("production rejects development-only settings: APP_ENV, unavailable mail, development resources", async () => {
  const cases = [
    [(environment) => { environment.vars.APP_ENV = "development"; }, /APP_ENV/u],
    [(environment) => { environment.vars.AUTH_EMAIL_DELIVERY = "unavailable"; }, /AUTH_EMAIL_DELIVERY/u],
    [(environment) => { environment.vars.AUTH_EMAIL_DELIVERY = "test-only"; }, /AUTH_EMAIL_DELIVERY/u],
    [(environment) => { environment.name = "minori-v2-dev"; }, /Worker名/u],
    [(environment) => { environment.d1_databases[0].database_name = "minori-v2-dev"; }, /D1名/u],
    [(environment) => { environment.r2_buckets[0].bucket_name = "minori-v2-dev-files"; }, /R2名/u],
    [(environment) => { environment.secrets.required = ["AUTH_SECRET"]; }, /必須Secret/u],
    [(environment) => { environment.vars.RESEND_API_KEY = "must-not-be-in-config"; }, /varsへ保存/u],
  ];
  for (const [mutate, expected] of cases) {
    const config = await loadDeploymentConfig(productionContract.configPath);
    mutate(config.env.production);
    assert.throws(() => validateDeploymentConfig(config, productionContract), expected, String(expected));
  }
});

test("every deployment refuses the test Worker entry that records verification mail in D1", async () => {
  for (const contract of Object.values(deploymentContracts)) {
    const config = await loadDeploymentConfig(contract.configPath);
    config.main = "src/test-entry.ts";
    assert.throws(() => validateDeploymentConfig(config, contract), /src\/index\.ts/u, contract.environment);
  }
});

test("production deploy requires its own https workers.dev origin for mail links", async () => {
  const config = await resolvedProductionConfig();
  assert.doesNotThrow(() => validateDeploymentConfig(config, productionContract, { requireResolvedIds: true }));
  for (const origin of [
    "REPLACE_WITH_PRODUCTION_ORIGIN",
    undefined,
    "http://minori-v2.example.workers.dev",
    "https://minori-v2-dev.example.workers.dev",
    "https://minori-v2.example.workers.dev/",
    "https://minori-v2.example.workers.dev/login",
    "https://minori-v2.example.com",
    ["https://evil", "minori-v2", "example", "workers", "dev"].join("."),
  ]) {
    config.env.production.vars.AUTH_TRUSTED_ORIGIN = origin;
    assert.throws(
      () => validateDeploymentConfig(config, productionContract, { requireResolvedIds: true }),
      /AUTH_TRUSTED_ORIGIN/u,
      String(origin),
    );
  }
});

test("production preflight reads the production target and requires the mail Secret", async (t) => {
  const { filePath } = await deploymentFixture(t, productionContract);
  await assert.rejects(assertDeployReady(productionContract, filePath, { runReadCommand: cloudflareRead() }),
    /必須Secretが未登録です: RESEND_API_KEY/u);

  const commands = [];
  const read = cloudflareRead({ secrets: secretsFor(productionContract) });
  await assertDeployReady(productionContract, filePath, {
    runReadCommand: async (args) => {
      commands.push(args);
      return read(args);
    },
  });
  assert.deepEqual(commands, [
    ["secret", "list", "--format", "json", "--config", filePath, "--env", "production"],
    ["d1", "list", "--json"],
    ["d1", "execute", "minori-v2-prod", "--remote", "--json", "--command", 'SELECT name FROM "d1_migrations" ORDER BY id', "--config", filePath, "--env", "production"],
  ]);
});

function secretsFor(contract) {
  return contract.requiredSecrets.map((name) => ({ name, type: "secret_text" }));
}

function historyOf(names) {
  return [{ success: true, results: names.map((name) => ({ name })) }];
}

async function launchesFor(mode, contract, filePath, history) {
  const launches = [];
  const outcome = await runWrangler(mode, contract, filePath, {
    runReadCommand: cloudflareRead({ secrets: secretsFor(contract), history }),
    launch: async (args, accountId) => {
      launches.push({ args, accountId });
      return 0;
    },
  }).then((exitCode) => ({ exitCode }), (error) => ({ error }));
  return { launches, ...outcome };
}

test("an unapplied migration stops deploy and dry-run before wrangler deploy runs, naming the file and the apply command", async (t) => {
  for (const contract of Object.values(deploymentContracts)) {
    const { filePath, directory } = await deploymentFixture(t, contract);
    await writeFile(path.join(directory, "migrations/0001_next.sql"), "SELECT 1;");
    for (const mode of ["deploy", "dry-run"]) {
      const { launches, error } = await launchesFor(mode, contract, filePath, historyOf(["0000_fixture.sql"]));
      assert.deepEqual(launches, [], `${contract.environment} ${mode} must not launch wrangler deploy`);
      assert.match(error.message, /未適用のmigrationが1件あります: 0001_next\.sql/u);
      assert.ok(error.message.includes(migrationApplyCommand(contract)));
    }
  }
});

test("deploy launches wrangler deploy for the named environment only after the history matches, and passes its exit code", async (t) => {
  for (const contract of Object.values(deploymentContracts)) {
    const { filePath, directory, config } = await deploymentFixture(t, contract);
    await writeFile(path.join(directory, "migrations/0001_next.sql"), "SELECT 1;");
    for (const history of [["0000_fixture.sql", "0001_next.sql", "0002_later.sql"], ["0001_next.sql", "0000_fixture.sql"]]) {
      const { launches, error } = await launchesFor("deploy", contract, filePath, historyOf(history));
      assert.deepEqual(launches, []);
      assert.ok(error instanceof Error);
    }
    const applied = await launchesFor("deploy", contract, filePath, historyOf(["0000_fixture.sql", "0001_next.sql"]));
    assert.equal(applied.exitCode, 0);
    assert.deepEqual(applied.launches, [{
      args: ["deploy", "--config", filePath, "--env", contract.environment],
      accountId: config.account_id,
    }]);
  }
  const { filePath } = await deploymentFixture(t, productionContract);
  assert.equal(await runWrangler("deploy", productionContract, filePath, {
    runReadCommand: cloudflareRead({ secrets: secretsFor(productionContract) }),
    launch: async () => 7,
  }), 7);
});

test("an unreadable migration history names a D1 that never had a migration applied", async (t) => {
  const { filePath } = await deploymentFixture(t, productionContract);
  const read = cloudflareRead({ secrets: secretsFor(productionContract) });
  await assert.rejects(assertDeployReady(productionContract, filePath, {
    runReadCommand: async (args) => {
      if (args[1] === "execute") throw new Error("no such table: d1_migrations");
      return read(args);
    },
  }), (error) => error.message.includes("読取結果") && error.message.includes("d1_migrations表が無い") && !error.message.includes("no such table"));
});

test("migration history is told apart: match, unapplied, ahead of the checkout, and diverged", () => {
  const local = ["0035_a.sql", "0036_b.sql"];
  assert.deepEqual(classifyMigrationHistory(local, local), { kind: "match" });
  assert.deepEqual(classifyMigrationHistory(local, []), { kind: "pending", names: local });
  assert.deepEqual(classifyMigrationHistory(local, ["0035_a.sql"]), { kind: "pending", names: ["0036_b.sql"] });
  assert.deepEqual(classifyMigrationHistory(local, [...local, "0037_c.sql", "0038_d.sql"]),
    { kind: "ahead", names: ["0037_c.sql", "0038_d.sql"] });
  for (const applied of [
    ["0036_b.sql", "0035_a.sql"], ["0035_a.sql", "0035_a.sql"], [...local, "0036_b.sql"],
    [...local, "0037_c.sql", "0037_c.sql"], [...local, "0036_x.sql"], [...local, "0001_old.sql"],
    [...local, "0038_d.sql", "0037_c.sql"], [...local, "notes.sql"], ["0035_a.sql", "0036_renamed.sql"],
  ]) {
    assert.deepEqual(classifyMigrationHistory(local, applied), { kind: "diverged" }, applied.join(","));
  }
});

test("each migration history problem names the D1 and the release docs section", () => {
  for (const history of [{ kind: "pending", names: ["0036_b.sql"] }, { kind: "ahead", names: ["0037_c.sql"] }, { kind: "diverged" }]) {
    const message = migrationHistoryMessage(history, productionContract);
    assert.ok(message.includes("minori-v2-prod"));
    assert.ok(message.includes("「deploy前のmigrationの確認」"));
    for (const name of history.names ?? []) assert.ok(message.includes(name));
  }
});

test("release docs give the migration check and the exact apply command for each environment", async () => {
  const releaseDocs = await readFile(new URL("../docs/release.md", import.meta.url), "utf8");
  assert.match(releaseDocs, /^### deploy前のmigrationの確認$/mu);
  for (const contract of Object.values(deploymentContracts)) {
    assert.ok(releaseDocs.includes(migrationApplyCommand(contract)), `${contract.environment} apply command`);
    const config = path.basename(contract.configPath);
    assert.ok(releaseDocs.includes(`wrangler d1 execute ${contract.databaseName} --config ${config} --env ${contract.environment} --remote --json --command 'SELECT name FROM d1_migrations ORDER BY id'`),
      `${contract.environment} history read-back command`);
  }
});

test("a D1 ID copied from another environment is refused before any migration history is read", async (t) => {
  const cases = [
    [productionContract, developmentDatabaseId],
    [developmentContract, productionDatabaseId],
  ];
  for (const [contract, wrongId] of cases) {
    const { filePath, config } = await deploymentFixture(t, contract);
    config.env[contract.environment].d1_databases[0].database_id = wrongId;
    await writeFile(filePath, JSON.stringify(config));
    const read = cloudflareRead({ secrets: secretsFor(productionContract) });
    await assert.rejects(assertDeployReady(contract, filePath, {
      runReadCommand: async (args) => {
        assert.notEqual(args[1], "execute", "migration history must not be read for a mismatched D1");
        return read(args);
      },
    }), /database_idがCloudflare上の/u, contract.environment);
    await assert.rejects(assertTargetDatabase(contract, filePath, { runReadCommand: read }), /database_idがCloudflare上の/u);
  }
});

test("the D1 identity check refuses a missing, duplicated or malformed Cloudflare list", async (t) => {
  const { filePath } = await deploymentFixture(t);
  for (const databases of [
    [],
    [{ name: "minori-v2-prod", uuid: productionDatabaseId }],
    [...cloudflareDatabases, { name: "minori-v2-dev", uuid: productionDatabaseId }],
    [{ name: "minori-v2-dev" }],
    {},
  ]) {
    await assert.rejects(assertTargetDatabase(developmentContract, filePath, { runReadCommand: cloudflareRead({ databases }) }));
  }
  await assertTargetDatabase(developmentContract, filePath, { runReadCommand: cloudflareRead() });
});

test("deploy runs Wrangler against the named environment, and only deploy omits --dry-run", () => {
  for (const contract of Object.values(deploymentContracts)) {
    assert.deepEqual(wranglerDeployArgs("deploy", contract, contract.configPath),
      ["deploy", "--config", contract.configPath, "--env", contract.environment]);
    for (const mode of ["dry-run", "bundle-check"]) {
      assert.deepEqual(wranglerDeployArgs(mode, contract, contract.configPath).at(-1), "--dry-run");
    }
  }
});

test("both environments run the same Worker build settings", async () => {
  const development = await loadDevelopmentConfig();
  const production = await loadDeploymentConfig(productionContract.configPath);
  for (const key of ["main", "compatibility_date", "compatibility_flags", "assets", "observability", "workers_dev", "preview_urls"]) {
    assert.deepEqual(production[key], development[key], key);
  }
});

test("the operator CLI refuses a config whose D1 name does not match the environment", async () => {
  const config = await loadDeploymentConfig(productionContract.configPath);
  config.env.production.d1_databases[0].database_name = "minori-v2-dev";
  assert.throws(() => resolveTarget(config, { environment: "production", remote: false, persistTo: null }), /minori-v2-prod/u);
  const original = await loadDeploymentConfig(productionContract.configPath);
  assert.equal(resolveTarget(original, { environment: "production", remote: false, persistTo: null }).databaseName, "minori-v2-prod");
});

test("the command line targets development unless production is named explicitly", () => {
  assert.equal(parseCommandLine([]).contract, developmentContract);
  assert.equal(parseCommandLine(["deploy"]).contract, developmentContract);
  assert.equal(parseCommandLine(["deploy", "--env", "production"]).contract, productionContract);
  assert.equal(parseCommandLine(["check", "--env", "development"]).contract, developmentContract);
  for (const argv of [
    ["deploy", "--env"],
    ["deploy", "--env", "prod"],
    ["deploy", "--env", "toString"],
    ["deploy", "production"],
    ["deploy", "--env", "production", "--env", "development"],
    ["bogus"],
    ["--env", "production"],
  ]) {
    assert.throws(() => parseCommandLine(argv), undefined, argv.join(" "));
  }
});

test("本番の設定に、開発環境だけの試しの部品（Durable Object）を入れない", async () => {
  const development = await loadDeploymentConfig(developmentContract.configPath);
  assert.deepEqual(development.env.development.durable_objects.bindings.map(({ class_name }) => class_name), Object.keys(development.env.development.exports));
  const production = await loadDeploymentConfig(productionContract.configPath);
  for (const scope of [production, production.env.production]) {
    for (const field of ["durable_objects", "exports", "migrations"]) assert.equal(scope[field], undefined, field);
  }
});

test("設定の仮の値のまま外部の環境へ wrangler を実行させる手順は、どの場所で打っても効く戻し方を同じ文書に書く", async () => {
  const docs = new URL("../docs/", import.meta.url);
  const names = (await readdir(docs, { recursive: true })).filter((name) => name.endsWith(".md"));
  const remoteCommand = /^(?!.*--local).*--config wrangler\.(?:dev|production)\.jsonc/mu;
  const missing = [];
  let checked = 0;
  for (const name of names) {
    const text = await readFile(new URL(name, docs), "utf8");
    if (!remoteCommand.test(text)) continue;
    checked += 1;
    if (!text.includes("git checkout -- :/apps/api/wrangler.") || text.includes("git checkout -- apps/")) missing.push(name);
  }
  assert.ok(checked > 0);
  assert.deepEqual(missing, [], "実値に置き換えた設定を戻す git checkout -- :/apps/api/wrangler.<環境>.jsonc を書いてください（:/ が無いと apps/api で打ったとき失敗し、実値が残ります）");
});

test("release docs name every production resource and required Secret", async () => {
  const doc = await readFile(new URL("../docs/release.md", import.meta.url), "utf8");
  for (const value of [
    productionContract.workerName,
    productionContract.databaseName,
    productionContract.bucketName,
    ...productionContract.requiredSecrets,
  ]) {
    assert.ok(doc.includes(`\`${value}\``), value);
  }
  assert.ok(doc.includes("`apps/api/wrangler.production.jsonc`"));
  assert.ok(doc.includes("`minori-v2-prod-files-backup`"));
});
