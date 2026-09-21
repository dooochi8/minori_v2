import { access, readFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(moduleDirectory, "..");
export const configPath = path.join(
  repositoryRoot,
  "apps/api/wrangler.dev.jsonc",
);

export const developmentContract = Object.freeze({
  environment: "development",
  workerName: "minori-v2-dev",
  databaseBinding: "DB",
  databaseName: "minori-v2-dev",
  bucketBinding: "FILES",
  bucketName: "minori-v2-dev-files",
  plannedSecrets: ["AUTH_SECRET"],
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

function bindingByName(bindings, name) {
  return bindings.find((binding) => binding.binding === name);
}

export function validateDevelopmentConfig(
  config,
  { requireResolvedIds = false } = {},
) {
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
    assert(
      !placeholderPattern.test(config.account_id ?? "") &&
        accountIdPattern.test(config.account_id ?? ""),
      "Cloudflare account IDが未設定または不正です",
    );
    assert(
      !placeholderPattern.test(database.database_id ?? "") &&
        databaseIdPattern.test(database.database_id ?? ""),
      "development D1 database IDが未設定または不正です",
    );
  }

  return { database, bucket, environment };
}

export async function loadDevelopmentConfig(filePath = configPath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

export async function assertDeployReady(filePath = configPath) {
  const config = await loadDevelopmentConfig(filePath);
  validateDevelopmentConfig(config, { requireResolvedIds: true });

  const assetDirectory = path.resolve(
    path.dirname(filePath),
    config.assets.directory,
  );
  await access(path.join(assetDirectory, "index.html"), fsConstants.R_OK);
  return config;
}

async function runWrangler(mode) {
  await assertDeployReady();
  const args = [
    "--filter",
    "@minori/api",
    "exec",
    "wrangler",
    "deploy",
    "--config",
    path.relative(path.join(repositoryRoot, "apps/api"), configPath),
    "--env",
    developmentContract.environment,
  ];
  if (mode === "dry-run") args.push("--dry-run");

  const child = spawn("pnpm", args, {
    cwd: repositoryRoot,
    stdio: "inherit",
  });
  const exitCode = await new Promise((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code) => resolve(code ?? 1));
  });
  process.exitCode = exitCode;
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
    console.log("development deploy前提を確認しました（外部接続なし）。");
    return;
  }
  if (command === "dry-run" || command === "deploy") {
    await runWrangler(command);
    return;
  }
  throw new Error("使い方: cloudflare-dev.mjs [check|preflight|dry-run|deploy]");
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
