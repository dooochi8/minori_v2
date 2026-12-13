import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(moduleDirectory, "..");
const apiDirectory = path.join(repositoryRoot, "apps/api");
export const configPath = path.join(apiDirectory, "wrangler.dev.jsonc");

export const developmentContract = Object.freeze({
  environment: "development",
  workerName: "minori-v2-dev",
  databaseBinding: "DB",
  databaseName: "minori-v2-dev",
  bucketBinding: "FILES",
  bucketName: "minori-v2-dev-files",
  requiredSecrets: ["AUTH_SECRET"],
  emailDeliveryModes: ["unavailable", "resend"],
  workerFirstRoutes: [
    "/api/*",
    "/.well-known/apple-app-site-association",
  ],
});

const placeholderPattern = /^REPLACE_WITH_/u;
const accountIdPattern = /^[a-f0-9]{32}$/u;
const databaseIdPattern =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u;

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

export function assertResolvedCloudflareIds(accountId, databaseId) {
  assert(
    !placeholderPattern.test(accountId ?? "") &&
      accountIdPattern.test(accountId ?? ""),
    "Cloudflare account IDが未設定または不正です",
  );
  assert(
    !placeholderPattern.test(databaseId ?? "") &&
      databaseIdPattern.test(databaseId ?? ""),
    "development D1 database IDが未設定または不正です",
  );
}

function bindingByName(bindings, name) {
  return bindings.find((binding) => binding.binding === name);
}

function isHttpsOrigin(value) {
  return typeof value === "string" && URL.canParse(value) && new URL(value).protocol === "https:";
}

export function validateDevelopmentConfig(
  config,
  { requireResolvedIds = false } = {},
) {
  assert(
    config.observability?.redact_query_string === true,
    "認証URLのquery stringをログから除外してください",
  );
  assert(config.workers_dev === false, "既定環境のworkers.devは無効にしてください");
  assert(config.preview_urls === false, "Preview URLは既定環境でも無効にしてください");
  assert(
    config.assets?.not_found_handling === "single-page-application",
    "Web AssetsはSPA fallbackを使用してください",
  );

  for (const route of developmentContract.workerFirstRoutes) {
    assert(
      config.assets?.run_worker_first?.includes(route),
      `${route} はSPA fallbackより先にWorkerへ送る必要があります`,
    );
  }

  const environment = config.env?.[developmentContract.environment];
  assert(environment, "development環境がありません");
  assert(
    environment.name === developmentContract.workerName,
    `development Worker名は${developmentContract.workerName}に固定します`,
  );
  assert(environment.workers_dev === true, "developmentではworkers.devを有効にします");
  assert(environment.preview_urls === false, "developmentのPreview URLは無効にします");
  assert(environment.vars?.APP_ENV === "development", "APP_ENVがdevelopmentではありません");
  assert(
    developmentContract.emailDeliveryModes.includes(environment.vars?.AUTH_EMAIL_DELIVERY),
    "AUTH_EMAIL_DELIVERYはunavailableかresendにしてください",
  );
  for (const scope of [config, environment]) {
    assert(
      JSON.stringify(scope.secrets?.required) ===
        JSON.stringify(developmentContract.requiredSecrets),
      "必須Secretの宣言がdevelopment契約と一致しません",
    );
    for (const name of developmentContract.requiredSecrets) {
      assert(scope.vars?.[name] === undefined, "必須Secretをvarsへ保存しないでください");
    }
  }

  const database = bindingByName(
    environment.d1_databases ?? [],
    developmentContract.databaseBinding,
  );
  assert(database, `${developmentContract.databaseBinding} D1 bindingがありません`);
  assert(
    database.database_name === developmentContract.databaseName,
    "development D1名が想定と一致しません",
  );
  assert(database.remote === false, "local devでremote D1へ接続しないでください");

  const bucket = bindingByName(
    environment.r2_buckets ?? [],
    developmentContract.bucketBinding,
  );
  assert(bucket, `${developmentContract.bucketBinding} R2 bindingがありません`);
  assert(
    bucket.bucket_name === developmentContract.bucketName,
    "development R2名が想定と一致しません",
  );
  assert(bucket.remote === false, "local devでremote R2へ接続しないでください");

  if (requireResolvedIds) {
    assertResolvedCloudflareIds(config.account_id, database.database_id);
    assert(
      environment.vars.AUTH_EMAIL_DELIVERY !== "resend" || isHttpsOrigin(environment.vars.AUTH_TRUSTED_ORIGIN),
      "AUTH_EMAIL_DELIVERYがresendのときは、AUTH_TRUSTED_ORIGINをhttpsの固定URLへ置換してください（招待メールのリンクに使う）",
    );
  }

  return { database, bucket, environment };
}

export async function loadDevelopmentConfig(filePath = configPath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

export function resolveWranglerEntry() {
  const manifestPath = createRequire(path.join(apiDirectory, "package.json")).resolve("wrangler/package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  assert(typeof manifest.bin?.wrangler === "string", "Wranglerの実行ファイルを特定できません");
  return path.resolve(path.dirname(manifestPath), manifest.bin.wrangler);
}

function runWranglerRead(wranglerEntry, args, accountId) {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [wranglerEntry, ...args], {
      cwd: apiDirectory,
      encoding: "utf8",
      timeout: 30_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_ACCOUNT_ID: accountId },
    }, (error, stdout) => {
      // Wrangler output can include account details: never forward it on failure.
      if (error) reject(new Error("Cloudflareの読取検査に失敗しました。ログインと対象権限を確認してください"));
      else resolve(stdout);
    });
    child.stdin.end();
  });
}

async function readJson(runReadCommand, args, accountId) {
  try {
    return JSON.parse(await runReadCommand(args, accountId));
  } catch {
    throw new Error("Cloudflareの読取結果を確認できません。ログイン・権限・Wranglerの応答形式を確認してください");
  }
}

export async function assertDeployReady(
  filePath = configPath,
  { wranglerEntry, runReadCommand } = {},
) {
  const config = await loadDevelopmentConfig(filePath);
  const { database } = validateDevelopmentConfig(config, { requireResolvedIds: true });

  const assetDirectory = path.resolve(
    path.dirname(filePath),
    config.assets.directory,
  );
  await access(path.join(assetDirectory, "index.html"), fsConstants.R_OK);

  // Match Wrangler's top-level SQL layout. Unknown layouts fail closed.
  assert(database.migrations_pattern === undefined, "独自migration patternには未対応です");
  const migrationTable = database.migrations_table ?? "d1_migrations";
  assert(/^[a-zA-Z_][a-zA-Z0-9_]*$/u.test(migrationTable), "migration table名が不正です");
  const migrationDirectory = path.resolve(path.dirname(filePath), database.migrations_dir ?? "migrations");
  const migrations = (await readdir(migrationDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name);
  assert(migrations.length > 0, "ローカルmigrationがありません");
  assert(migrations.every((name) => /^\d+_.+\.sql$/u.test(name) && Number.isSafeInteger(Number.parseInt(name, 10))),
    "migrationの番号接頭辞が不正です");
  migrations.sort((left, right) => Number.parseInt(left, 10) - Number.parseInt(right, 10));
  assert(new Set(migrations.map((name) => Number.parseInt(name, 10))).size === migrations.length,
    "ローカルmigrationの番号が重複しています");

  const readCommand = runReadCommand ?? runWranglerRead.bind(null, wranglerEntry ?? resolveWranglerEntry());
  const targetArgs = ["--config", path.resolve(filePath), "--env", developmentContract.environment];
  const secrets = await readJson(readCommand, ["secret", "list", "--format", "json", ...targetArgs], config.account_id);
  assert(Array.isArray(secrets) && secrets.every((secret) => typeof secret?.name === "string"), "Secret一覧の応答形式が不正です");
  for (const name of developmentContract.requiredSecrets) {
    assert(secrets.some((secret) => secret.name === name && secret.type === "secret_text"), `必須Secretが未登録です: ${name}`);
  }

  // `d1 migrations list` initializes a table; use a read-only SELECT instead.
  const result = await readJson(readCommand, [
    "d1", "execute", database.database_name, "--remote", "--json", "--command",
    `SELECT name FROM "${migrationTable}" ORDER BY id`, ...targetArgs,
  ], config.account_id);
  assert(Array.isArray(result) && result.length === 1 && result[0]?.success === true &&
    Array.isArray(result[0].results) && result[0].results.every((row) => typeof row?.name === "string"),
  "D1 migration履歴の応答形式が不正です");
  const applied = result[0].results.map((row) => row.name);
  assert(applied.length === migrations.length && applied.every((name, index) => name === migrations[index]),
    "remote D1のmigration履歴がローカルと一致しません（未適用・順序・重複を確認）");
  return config;
}

async function runWrangler(mode, filePath = configPath) {
  const config = mode === "bundle-check"
    ? await loadDevelopmentConfig(filePath)
    : await assertDeployReady(filePath);
  const args = [
    resolveWranglerEntry(),
    "deploy",
    "--config",
    path.resolve(filePath),
    "--env",
    developmentContract.environment,
  ];
  if (mode === "dry-run" || mode === "bundle-check") args.push("--dry-run");

  const child = spawn(process.execPath, args, {
    cwd: apiDirectory,
    stdio: "inherit",
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: config.account_id, WRANGLER_SEND_METRICS: "false" },
  });
  const exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  process.exitCode = exitCode;
}

async function runLocalBundleCheck() {
  const config = await loadDevelopmentConfig();
  validateDevelopmentConfig(config);

  const assetDirectory = path.join(repositoryRoot, "apps/client/build/client");
  await access(path.join(assetDirectory, "index.html"), fsConstants.R_OK);

  const localConfig = structuredClone(config);
  localConfig.$schema = path.join(
    apiDirectory,
    "node_modules/wrangler/config-schema.json",
  );
  localConfig.account_id = "00000000000000000000000000000001";
  localConfig.main = path.join(apiDirectory, "src/index.ts");
  localConfig.assets.directory = assetDirectory;
  const database = localConfig.env.development.d1_databases[0];
  database.database_id = "00000000-0000-4000-8000-000000000001";
  database.migrations_dir = path.join(repositoryRoot, "packages/db/drizzle");

  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "minori-cloudflare-bundle-check-"),
  );
  const temporaryConfig = path.join(temporaryDirectory, "wrangler.dev.jsonc");
  try {
    await writeFile(temporaryConfig, `${JSON.stringify(localConfig, null, 2)}\n`);
    await runWrangler("bundle-check", temporaryConfig);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function main() {
  const command = process.argv[2] ?? "check";
  if (command === "check") {
    validateDevelopmentConfig(await loadDevelopmentConfig());
    console.log("Cloudflare development設定の構造を確認しました（外部接続なし）。");
    return;
  }
  if (command === "preflight") {
    await assertDeployReady();
    console.log("development deploy前提を確認しました（Secret名とremote D1履歴を読み取り確認）。");
    return;
  }
  if (command === "bundle-check") {
    await runLocalBundleCheck();
    return;
  }
  if (command === "dry-run" || command === "deploy") {
    await runWrangler(command);
    return;
  }
  throw new Error(
    "使い方: cloudflare-dev.mjs [check|preflight|bundle-check|dry-run|deploy]",
  );
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : "";
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error(`Cloudflare development設定エラー: ${error.message}`);
    process.exitCode = 1;
  });
}
