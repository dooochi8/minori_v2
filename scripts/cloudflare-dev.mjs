import { access, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { constants as fsConstants, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { parseIosReleasePolicy } from "../packages/contracts/src/ios-app-release.ts";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(moduleDirectory, "..");
const apiDirectory = path.join(repositoryRoot, "apps/api");
const workerFirstRoutes = Object.freeze([
  "/api/*",
  "/.well-known/apple-app-site-association",
]);

export const deploymentContracts = Object.freeze({
  development: Object.freeze({
    environment: "development",
    configPath: path.join(apiDirectory, "wrangler.dev.jsonc"),
    workerName: "minori-v2-dev",
    databaseBinding: "DB",
    databaseName: "minori-v2-dev",
    bucketBinding: "FILES",
    bucketName: "minori-v2-dev-files",
    requiredSecrets: Object.freeze(["AUTH_SECRET"]),
    emailDeliveryModes: Object.freeze(["unavailable", "resend"]),
    workerFirstRoutes,
  }),
  production: Object.freeze({
    environment: "production",
    configPath: path.join(apiDirectory, "wrangler.production.jsonc"),
    workerName: "minori-v2",
    databaseBinding: "DB",
    databaseName: "minori-v2-prod",
    bucketBinding: "FILES",
    bucketName: "minori-v2-prod-files",
    requiredSecrets: Object.freeze(["AUTH_SECRET", "RESEND_API_KEY"]),
    emailDeliveryModes: Object.freeze(["resend"]),
    workerFirstRoutes,
  }),
});

export const developmentContract = deploymentContracts.development;
export const configPath = developmentContract.configPath;

export function deploymentContract(environment) {
  assert(Object.hasOwn(deploymentContracts, environment), `知らない環境です: ${environment}`);
  return deploymentContracts[environment];
}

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
    "D1 database IDが未設定または不正です",
  );
}

function bindingByName(bindings, name) {
  return bindings.find((binding) => binding.binding === name);
}

export function workersDevOriginProblem(value, workerName) {
  if (typeof value !== "string" || !URL.canParse(value)) return "httpsの固定URLではありません";
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value) return "httpsの固定URL（パスなし）ではありません";
  const labels = url.hostname.split(".");
  if (labels.length !== 4 || labels[0] !== workerName || labels[2] !== "workers" || labels[3] !== "dev") {
    return `${workerName}.<account-subdomain>.workers.dev ではありません`;
  }
  return undefined;
}

export function validateDeploymentConfig(
  config,
  contract,
  { requireResolvedIds = false } = {},
) {
  const label = contract.environment;
  assert(config.main === "src/index.ts", "Workerの入口はsrc/index.tsにしてください（試験用の入口をdeployしない）");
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

  for (const route of contract.workerFirstRoutes) {
    assert(
      config.assets?.run_worker_first?.includes(route),
      `${route} はSPA fallbackより先にWorkerへ送る必要があります`,
    );
  }

  const environment = config.env?.[contract.environment];
  assert(environment, `${label}環境がありません`);
  assert(
    Object.keys(config.env).length === 1,
    `${label}の設定ファイルに別の環境を入れないでください`,
  );
  assert(
    environment.name === contract.workerName,
    `${label} Worker名は${contract.workerName}に固定します`,
  );
  assert(environment.workers_dev === true, `${label}ではworkers.devを有効にします`);
  assert(
    config.observability.enabled === true && config.observability.head_sampling_rate === 1 &&
      config.observability.logs === undefined && environment.observability === undefined,
    "ログは最上位のobservabilityだけで有効にし、全件（head_sampling_rate: 1）を残してください（障害の知らせがログを数えます。docs/monitoring.md）",
  );
  assert(
    JSON.stringify(environment.triggers?.crons) === JSON.stringify(["0 * * * *"]),
    "定期処理は毎時（0 * * * *）にしてください（止まったことの知らせが毎時を前提にします。docs/monitoring.md）",
  );
  assert(environment.preview_urls === false, `${label}のPreview URLは無効にします`);
  assert(environment.vars?.APP_ENV === contract.environment, `APP_ENVが${contract.environment}ではありません`);
  assert(
    contract.emailDeliveryModes.includes(environment.vars?.AUTH_EMAIL_DELIVERY),
    `AUTH_EMAIL_DELIVERYは${contract.emailDeliveryModes.join("か")}にしてください`,
  );
  const iosMinimum = environment.vars?.IOS_MIN_APP_RELEASE;
  assert(
    iosMinimum === undefined || (typeof iosMinimum === "string" && parseIosReleasePolicy(iosMinimum).kind === "minimum"),
    "IOS_MIN_APP_RELEASEは「1.2 (30)」の形（version と括弧の build 番号）で書くか、下限を設けないときは項目ごと消してください",
  );
  for (const scope of [config, environment]) {
    assert(
      JSON.stringify(scope.secrets?.required) ===
        JSON.stringify(contract.requiredSecrets),
      `必須Secretの宣言が${label}契約と一致しません`,
    );
    for (const name of contract.requiredSecrets) {
      assert(scope.vars?.[name] === undefined, "必須Secretをvarsへ保存しないでください");
    }
  }

  const database = bindingByName(
    environment.d1_databases ?? [],
    contract.databaseBinding,
  );
  assert(database, `${contract.databaseBinding} D1 bindingがありません`);
  assert(
    database.database_name === contract.databaseName,
    `${label} D1名が想定と一致しません`,
  );
  assert(database.remote === false, "remote: trueにしないでください（wrangler devがCloudflare上のD1を読み書きする）");

  const bucket = bindingByName(
    environment.r2_buckets ?? [],
    contract.bucketBinding,
  );
  assert(bucket, `${contract.bucketBinding} R2 bindingがありません`);
  assert(
    bucket.bucket_name === contract.bucketName,
    `${label} R2名が想定と一致しません`,
  );
  assert(bucket.remote === false, "remote: trueにしないでください（wrangler devがCloudflare上のR2を読み書きする）");

  if (requireResolvedIds) {
    assertResolvedCloudflareIds(config.account_id, database.database_id);
    if (environment.vars.AUTH_EMAIL_DELIVERY === "resend") {
      const problem = workersDevOriginProblem(environment.vars.AUTH_TRUSTED_ORIGIN, contract.workerName);
      assert(
        problem === undefined,
        `AUTH_EMAIL_DELIVERYがresendのときは、AUTH_TRUSTED_ORIGINを${label}の固定URLへ置換してください（確認・招待メールのリンクに使う）: ${problem}`,
      );
    }
  }

  return { database, bucket, environment };
}

export async function loadDeploymentConfig(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

export function loadDevelopmentConfig() {
  return loadDeploymentConfig(developmentContract.configPath);
}

export function validateDevelopmentConfig(config, options) {
  return validateDeploymentConfig(config, developmentContract, options);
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

export async function assertDatabaseTarget(contract, config, database, readCommand) {
  const databases = await readJson(readCommand, ["d1", "list", "--json"], config.account_id);
  assert(Array.isArray(databases) && databases.every((row) => typeof row?.name === "string" && typeof row?.uuid === "string"),
    "D1一覧の応答形式が不正です");
  const named = databases.filter((row) => row.name === contract.databaseName);
  assert(named.length === 1, `Cloudflare上に${contract.databaseName}が1つだけある状態ではありません`);
  assert(named[0].uuid === database.database_id,
    `database_idがCloudflare上の${contract.databaseName}のIDと一致しません（別環境のIDを貼っていないか確認）`);
}

function defaultReadCommand(wranglerEntry) {
  return runWranglerRead.bind(null, wranglerEntry ?? resolveWranglerEntry());
}

export async function assertTargetDatabase(contract, filePath = contract.configPath, { runReadCommand } = {}) {
  const config = await loadDeploymentConfig(filePath);
  const { database } = validateDeploymentConfig(config, contract, { requireResolvedIds: true });
  await assertDatabaseTarget(contract, config, database, runReadCommand ?? defaultReadCommand());
}

export async function assertDeployReady(
  contract,
  filePath = contract.configPath,
  { wranglerEntry, runReadCommand } = {},
) {
  const config = await loadDeploymentConfig(filePath);
  const { database } = validateDeploymentConfig(config, contract, { requireResolvedIds: true });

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
  assert(migrations.every((name) => Number.isSafeInteger(migrationNumber(name))),
    "migrationの番号接頭辞が不正です");
  migrations.sort((left, right) => migrationNumber(left) - migrationNumber(right));
  assert(new Set(migrations.map(migrationNumber)).size === migrations.length,
    "ローカルmigrationの番号が重複しています");

  const readCommand = runReadCommand ?? defaultReadCommand(wranglerEntry);
  const targetArgs = ["--config", path.resolve(filePath), "--env", contract.environment];
  const secrets = await readJson(readCommand, ["secret", "list", "--format", "json", ...targetArgs], config.account_id);
  assert(Array.isArray(secrets) && secrets.every((secret) => typeof secret?.name === "string"), "Secret一覧の応答形式が不正です");
  for (const name of contract.requiredSecrets) {
    assert(secrets.some((secret) => secret.name === name && secret.type === "secret_text"), `必須Secretが未登録です: ${name}`);
  }
  await assertDatabaseTarget(contract, config, database, readCommand);

  // `d1 migrations list` initializes a table; use a read-only SELECT instead.
  const result = await readJson(readCommand, [
    "d1", "execute", database.database_name, "--remote", "--json", "--command",
    `SELECT name FROM "${migrationTable}" ORDER BY id`, ...targetArgs,
  ], config.account_id).catch((error) => {
    throw new Error(`${error.message}（一度もmigrationを当てていないD1で${migrationTable}表が無いときも出ます。docs/release.md「deploy前のmigrationの確認」）`);
  });
  assert(Array.isArray(result) && result.length === 1 && result[0]?.success === true &&
    Array.isArray(result[0].results) && result[0].results.every((row) => typeof row?.name === "string"),
  "D1 migration履歴の応答形式が不正です");
  const applied = result[0].results.map((row) => row.name);
  const history = classifyMigrationHistory(migrations, applied);
  if (history.kind !== "match") throw new Error(migrationHistoryMessage(history, contract));
  return config;
}

function migrationNumber(name) {
  return /^\d+_.+\.sql$/u.test(name) ? Number.parseInt(name, 10) : Number.NaN;
}

function isPrefix(prefix, names) {
  return prefix.length <= names.length && prefix.every((name, index) => name === names[index]);
}

function ascendsAfter(start, names) {
  const numbers = [start, ...names.map(migrationNumber)];
  return numbers.slice(1).every((number, index) => number > numbers[index]);
}

export function classifyMigrationHistory(local, applied) {
  if (isPrefix(applied, local)) {
    const pending = local.slice(applied.length);
    return pending.length === 0 ? { kind: "match" } : { kind: "pending", names: pending };
  }
  const unknown = applied.slice(local.length);
  if (isPrefix(local, applied) && ascendsAfter(migrationNumber(local.at(-1)), unknown)) {
    return { kind: "ahead", names: unknown };
  }
  return { kind: "diverged" };
}

export function migrationApplyCommand(contract) {
  return `pnpm --filter @minori/api exec wrangler d1 migrations apply ${contract.databaseName} --config ${path.basename(contract.configPath)} --env ${contract.environment} --remote`;
}

const migrationCheckSection = "docs/release.md「deploy前のmigrationの確認」";

const migrationHistoryMessages = Object.freeze({
  pending: (contract, names) =>
    `remote D1（${contract.databaseName}）に未適用のmigrationが${names.length}件あります: ${names.join(", ")}。` +
    `${migrationCheckSection}に従い、リポジトリルートで ${migrationApplyCommand(contract)} を実行して履歴を読み戻してから、もう一度実行してください`,
  ahead: (contract, names) =>
    `remote D1（${contract.databaseName}）に、このcheckoutに無いmigrationが当たっています: ${names.join(", ")}。` +
    `${migrationCheckSection}に従い、そのmigrationがorigin/mainにあるかを確かめてください`,
  diverged: (contract) =>
    `remote D1（${contract.databaseName}）のmigration履歴がローカルと一致しません（順序の入れ替え・重複・名前の変更）。` +
    `${migrationCheckSection}を見て、当てた履歴とローカルのSQLを照合してください`,
});

export function migrationHistoryMessage(history, contract) {
  return migrationHistoryMessages[history.kind](contract, history.names);
}

export function wranglerDeployArgs(mode, contract, filePath) {
  const args = ["deploy", "--config", path.resolve(filePath), "--env", contract.environment];
  return mode === "deploy" ? args : [...args, "--dry-run"];
}

function launchWrangler(args, accountId) {
  const child = spawn(process.execPath, [resolveWranglerEntry(), ...args], {
    cwd: apiDirectory,
    stdio: "inherit",
    env: { ...process.env, CLOUDFLARE_ACCOUNT_ID: accountId, WRANGLER_SEND_METRICS: "false" },
  });
  return new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
}

export async function runWrangler(
  mode,
  contract,
  filePath = contract.configPath,
  { runReadCommand, launch = launchWrangler } = {},
) {
  const config = await assertDeployReady(contract, filePath, { runReadCommand });
  return launch(wranglerDeployArgs(mode, contract, filePath), config.account_id);
}

async function runLocalBundleCheck(contract) {
  const config = await loadDeploymentConfig(contract.configPath);
  validateDeploymentConfig(config, contract);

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
  const database = localConfig.env[contract.environment].d1_databases[0];
  database.database_id = "00000000-0000-4000-8000-000000000001";
  database.migrations_dir = path.join(repositoryRoot, "packages/db/drizzle");

  const temporaryDirectory = await mkdtemp(
    path.join(os.tmpdir(), "minori-cloudflare-bundle-check-"),
  );
  const temporaryConfig = path.join(temporaryDirectory, path.basename(contract.configPath));
  try {
    await writeFile(temporaryConfig, `${JSON.stringify(localConfig, null, 2)}\n`);
    return await launchWrangler(wranglerDeployArgs("bundle-check", contract, temporaryConfig), localConfig.account_id);
  } finally {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

const commands = Object.freeze(["check", "preflight", "target", "bundle-check", "dry-run", "deploy"]);
const usage = `使い方: cloudflare-dev.mjs [${commands.join("|")}] [--env development|production]（--envを付けるときはコマンドも書く。--envを省くとdevelopment）`;

export function parseCommandLine(argv) {
  const [command = "check", ...rest] = argv;
  assert(commands.includes(command), usage);
  if (rest.length === 0) return { command, contract: developmentContract };
  assert(rest.length === 2 && rest[0] === "--env", usage);
  return { command, contract: deploymentContract(rest[1]) };
}

async function main() {
  const { command, contract } = parseCommandLine(process.argv.slice(2));
  if (command === "check") {
    validateDeploymentConfig(await loadDeploymentConfig(contract.configPath), contract);
    console.log(`Cloudflare ${contract.environment}設定の構造を確認しました（外部接続なし）。`);
    return;
  }
  if (command === "preflight") {
    await assertDeployReady(contract);
    console.log(`${contract.environment} deploy前提を確認しました（Secret名とremote D1履歴を読み取り確認）。`);
    return;
  }
  if (command === "target") {
    await assertTargetDatabase(contract);
    console.log(`${contract.environment}のD1 IDがCloudflare上の${contract.databaseName}と一致しました。`);
    return;
  }
  if (command === "bundle-check") {
    process.exitCode = await runLocalBundleCheck(contract);
    return;
  }
  process.exitCode = await runWrangler(command, contract);
}

const invokedPath = process.argv[1]
  ? pathToFileURL(path.resolve(process.argv[1])).href
  : "";
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error(`Cloudflare設定エラー: ${error.message}`);
    process.exitCode = 1;
  });
}
