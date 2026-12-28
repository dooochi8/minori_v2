import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

import { isRecord } from "../packages/contracts/src/record.ts";
import { describeInput, readInput } from "./cli-input.mjs";
import {
  assertResolvedCloudflareIds,
  configPath as defaultConfigPath,
  deploymentContracts,
  developmentContract,
  repositoryRoot,
} from "./cloudflare-dev.mjs";

const apiDirectory = path.join(repositoryRoot, "apps/api");
export const defaultPersistTo = path.join(apiDirectory, ".wrangler/state");
const requireFromApi = createRequire(path.join(apiDirectory, "package.json"));

export const OPERATOR_TARGET_OPTIONS = `  --remote                  Cloudflare 上の D1 を使う。付けなければローカル D1。
  --config パス             Wrangler の設定ファイル（既定: apps/api/wrangler.dev.jsonc）
  --env 名前                Wrangler の環境名（既定: ${developmentContract.environment}）
  --persist-to パス         ローカル D1 の保存先。wrangler の --persist-to と同じ（既定: apps/api/.wrangler/state）
  --help                    この説明を出す`;

const targetValueOptions = new Map([
  ["--confirm-database", "confirmDatabase"],
  ["--config", "config"],
  ["--env", "environment"],
  ["--persist-to", "persistTo"],
]);

export class UsageError extends Error {}
export class OperatorError extends Error {}

export function parseOperatorFlags(argv, valueOptions) {
  const options = {
    remote: false,
    help: false,
    config: defaultConfigPath,
    environment: developmentContract.environment,
    persistTo: null,
    confirmDatabase: null,
  };
  const seen = new Set();
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === "--remote") {
      options.remote = true;
      continue;
    }
    if (flag === "--help") {
      options.help = true;
      continue;
    }
    const key = valueOptions.get(flag) ?? targetValueOptions.get(flag);
    if (key === undefined) throw new UsageError(`知らない引数: ${flag}`);
    if (seen.has(key)) throw new UsageError(`${flag} が2回ある`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${flag} に値がない`);
    seen.add(key);
    options[key] = value;
    index += 1;
  }
  if (options.help) return options;
  if (options.remote && options.persistTo !== null) throw new UsageError("--persist-to はローカル D1 だけで使う");
  if (!options.remote && options.confirmDatabase !== null) throw new UsageError("--confirm-database は --remote と一緒に使う");
  return options;
}

function foundInput(label, outcome) {
  if (outcome.status !== "found") throw new OperatorError(describeInput(label, outcome));
  return outcome.value;
}

export function readWranglerConfig(filePath) {
  const { experimental_readRawConfig: readRawConfig } = requireFromApi("wrangler");
  const label = filePath === defaultConfigPath ? "wrangler の設定（--config の既定）" : "--config";
  const parse = (_stats, file) => {
    const { rawConfig } = readRawConfig({ config: file });
    if (!isRecord(rawConfig)) throw new Error("wrangler の設定の形ではない");
    return rawConfig;
  };
  return foundInput(label, readInput(path.resolve(filePath), { kind: "file-stats", parse }));
}

export function assertLocalState(target, options) {
  if (target.mode !== "local") return;
  const state = readInput(target.persistRoot, { kind: "directory" });
  if (state.status === "found") return;
  const label = options.persistTo === null ? "ローカル D1 の保存先（--persist-to の既定）" : "--persist-to";
  throw new OperatorError(`${describeInput(label, state)}${migrationHint(target, options)}`);
}

export function resolveTarget(config, options) {
  const environmentConfig = config.env?.[options.environment];
  if (environmentConfig === undefined) throw new OperatorError(`設定に環境 ${options.environment} がない`);
  const database = environmentConfig.d1_databases?.find((binding) => binding.binding === developmentContract.databaseBinding);
  if (database === undefined) {
    throw new OperatorError(`環境 ${options.environment} に D1 binding ${developmentContract.databaseBinding} がない`);
  }
  if (typeof database.database_name !== "string" || typeof database.database_id !== "string") {
    throw new OperatorError(`環境 ${options.environment} の D1 に database_name と database_id がない`);
  }
  const contract = Object.hasOwn(deploymentContracts, options.environment) ? deploymentContracts[options.environment] : undefined;
  if (contract !== undefined && database.database_name !== contract.databaseName) {
    throw new OperatorError(`環境 ${options.environment} の D1 は ${contract.databaseName} のはずが ${database.database_name} になっている`);
  }
  const target = {
    mode: options.remote ? "remote" : "local",
    environment: options.environment,
    workerName: environmentConfig.name ?? config.name,
    databaseName: database.database_name,
    databaseId: database.database_id,
    accountId: config.account_id ?? null,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags ?? [],
    persistRoot: options.remote ? null : path.resolve(options.persistTo ?? defaultPersistTo),
  };
  if (target.mode === "remote") {
    try {
      assertResolvedCloudflareIds(target.accountId, target.databaseId);
    } catch (error) {
      throw new OperatorError(`${error.message}。remote には account_id と database_id を実値にした設定ファイルを --config で渡す`);
    }
  }
  return target;
}

export function describeTarget(target) {
  if (target.mode === "remote") {
    return `対象: remote D1（Cloudflare 上）/ 環境 ${target.environment} / DB ${target.databaseName} (${target.databaseId})`;
  }
  return `対象: ローカル D1 / 環境 ${target.environment} / DB ${target.databaseName} / 保存先 ${target.persistRoot}`;
}

export function assertRemoteConfirmed(target, options) {
  if (target.mode !== "remote") return;
  if (options.confirmDatabase !== target.databaseName) {
    throw new OperatorError(`remote に書き込むには、上の対象を確かめてから --confirm-database ${target.databaseName} を付ける。何も書いていない。`);
  }
}

export function proxyConfig(target) {
  return {
    name: target.workerName,
    compatibility_date: target.compatibilityDate,
    compatibility_flags: target.compatibilityFlags,
    ...(target.mode === "remote" ? { account_id: target.accountId } : {}),
    d1_databases: [{
      binding: developmentContract.databaseBinding,
      database_name: target.databaseName,
      database_id: target.databaseId,
      remote: target.mode === "remote",
    }],
  };
}

export function assertServiceBuilt(modules) {
  for (const { source, built } of modules) {
    const builtFile = readInput(built, { kind: "file-stats" });
    if (builtFile.status === "missing") throw new OperatorError("apps/api のビルド結果がない。先に `pnpm exec tsc -b` を実行する。");
    const builtAt = foundInput("apps/api のビルド結果", builtFile).mtimeMs;
    if (foundInput("apps/api のソース", readInput(source, { kind: "file-stats" })).mtimeMs > builtAt) {
      throw new OperatorError(`apps/api のビルド結果が古い（${path.relative(repositoryRoot, source)}）。先に \`pnpm exec tsc -b\` を実行する。`);
    }
  }
}

export function migrationHint(target, options) {
  if (target.mode !== "local") return "";
  return `\nローカル D1 に migration を当てていなければ、先に当てる: pnpm --filter @minori/api exec wrangler d1 migrations apply ${target.databaseName} --config ${path.resolve(options.config)} --env ${target.environment} --local --persist-to ${target.persistRoot}`;
}

export async function withOperatorDatabase(target, io, work) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-d1-operator-"));
  let proxy;
  try {
    const configFile = path.join(directory, "wrangler.json");
    await writeFile(configFile, JSON.stringify(proxyConfig(target)));
    const { getPlatformProxy } = requireFromApi("wrangler");
    try {
      proxy = await getPlatformProxy({
        configPath: configFile,
        envFiles: [],
        remoteBindings: target.mode === "remote",
        persist: target.mode === "remote" ? false : { path: path.join(target.persistRoot, "v3") },
      });
    } catch (error) {
      io.stderr.write(`D1 に接続できない。何も書いていない: ${error.message}\n`);
      return 1;
    }
    return await work(proxy.env[developmentContract.databaseBinding]);
  } finally {
    await proxy?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}
