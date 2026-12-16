#!/usr/bin/env node
import { mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  assertResolvedCloudflareIds,
  configPath as defaultConfigPath,
  developmentContract,
  repositoryRoot,
} from "./cloudflare-dev.mjs";

const apiDirectory = path.join(repositoryRoot, "apps/api");
export const defaultPersistTo = path.join(apiDirectory, ".wrangler/state");
const serviceModules = ["owner-bootstrap-service", "input-validation", "organization-service", "owned-organization"].map((name) => ({
  source: path.join(apiDirectory, `src/domain/tenancy/${name}.ts`),
  built: path.join(apiDirectory, `dist/domain/tenancy/${name}.js`),
}));
const requireFromApi = createRequire(path.join(apiDirectory, "package.json"));

export const REASON_MESSAGES = Object.freeze({
  invalid_input: "園名・メール・操作IDの形式が正しくない。操作IDは英数字で始まる16〜128文字（英数字と . _ : -）。",
  user_not_found: "このメールの利用者がいない。先にアプリで登録してもらう。",
  email_not_verified: "このメールはまだ確認されていない。確認メールのリンクを開いてもらってから実行する。",
  user_inactive: "この利用者は停止中または削除済み。",
  already_owner: "この利用者はすでに同じ名前の有効な園の owner。",
  operation_conflict: "この操作IDは別の内容で使われている。新しい操作IDを使う。",
  organization_missing: "この操作IDで作った園はもう存在しない。作り直すなら新しい操作IDを使う。",
});

const usage = `使い方:
  node scripts/bootstrap-owner.mjs --name 園名 --email 利用者のメール --operation-id 操作ID [オプション]

オプション:
  --remote                  Cloudflare 上の D1 に書き込む。付けなければローカル D1。
  --confirm-database DB名   remote のとき必須。表示された対象の DB 名と一致しなければ書き込まない。
  --config パス             Wrangler の設定ファイル（既定: apps/api/wrangler.dev.jsonc）
  --env 名前                Wrangler の環境名（既定: ${developmentContract.environment}）
  --persist-to パス         ローカル D1 の保存先。wrangler の --persist-to と同じ（既定: apps/api/.wrangler/state）
  --help                    この説明を出す

同じ操作IDで再実行すると、作成済みの園をそのまま返す（二重に作らない）。`;

const valueOptions = new Map([
  ["--name", "name"],
  ["--email", "email"],
  ["--operation-id", "operationId"],
  ["--confirm-database", "confirmDatabase"],
  ["--config", "config"],
  ["--env", "environment"],
  ["--persist-to", "persistTo"],
]);

export class UsageError extends Error {}
export class OperatorError extends Error {}

export function parseArgs(argv) {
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
    const key = valueOptions.get(flag);
    if (key === undefined) throw new UsageError(`知らない引数: ${flag}`);
    if (seen.has(key)) throw new UsageError(`${flag} が2回ある`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new UsageError(`${flag} に値がない`);
    seen.add(key);
    options[key] = value;
    index += 1;
  }
  if (options.help) return options;
  for (const [flag, key] of [["--name", "name"], ["--email", "email"], ["--operation-id", "operationId"]]) {
    if (typeof options[key] !== "string" || options[key].length === 0) throw new UsageError(`${flag} は必須`);
  }
  if (options.remote && options.persistTo !== null) throw new UsageError("--persist-to はローカル D1 だけで使う");
  if (!options.remote && options.confirmDatabase !== null) throw new UsageError("--confirm-database は --remote と一緒に使う");
  return options;
}

export function readWranglerConfig(filePath) {
  const { experimental_readRawConfig: readRawConfig } = requireFromApi("wrangler");
  try {
    return readRawConfig({ config: path.resolve(filePath) }).rawConfig;
  } catch (error) {
    throw new OperatorError(`設定を読めない（${filePath}）: ${error.message}`);
  }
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

export function renderOutcome(result) {
  if (!result.ok) {
    return {
      exitCode: 1,
      stream: "stderr",
      text: `何も書き込まずに止めた（${result.reason}）: ${REASON_MESSAGES[result.reason]}`,
    };
  }
  const header = result.replayed
    ? "同じ操作IDで作成済みの園を返した（新しくは作っていない）"
    : "園と owner を作った";
  const body = JSON.stringify({
    organization_id: result.organizationId,
    organization_name: result.organizationName,
    organization_slug: result.organizationSlug,
    member_id: result.memberId,
    user_id: result.userId,
    replayed: result.replayed,
  }, null, 2);
  return { exitCode: 0, stream: "stdout", text: `${header}\n${body}` };
}

export function migrationHint(target, options) {
  if (target.mode !== "local") return "";
  return `\nローカル D1 に migration を当てていなければ、先に当てる: pnpm --filter @minori/api exec wrangler d1 migrations apply ${target.databaseName} --config ${path.resolve(options.config)} --env ${target.environment} --local --persist-to ${target.persistRoot}`;
}

export async function assertServiceBuilt(modules = serviceModules) {
  for (const { source, built } of modules) {
    const builtStat = await stat(built).catch(() => null);
    if (builtStat === null) throw new OperatorError("apps/api のビルド結果がない。先に `pnpm exec tsc -b` を実行する。");
    if ((await stat(source)).mtimeMs > builtStat.mtimeMs) {
      throw new OperatorError(`apps/api のビルド結果が古い（${path.relative(repositoryRoot, source)}）。先に \`pnpm exec tsc -b\` を実行する。`);
    }
  }
}

export async function openDatabase(target, configFile) {
  const { getPlatformProxy } = requireFromApi("wrangler");
  return getPlatformProxy({
    configPath: configFile,
    envFiles: [],
    remoteBindings: target.mode === "remote",
    persist: target.mode === "remote" ? false : { path: path.join(target.persistRoot, "v3") },
  });
}

export async function main(argv = process.argv.slice(2), io = { stdout: process.stdout, stderr: process.stderr }) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    io.stderr.write(`${error.message}\n\n${usage}\n`);
    return 1;
  }
  if (options.help) {
    io.stdout.write(`${usage}\n`);
    return 0;
  }

  let target;
  try {
    target = resolveTarget(readWranglerConfig(options.config), options);
    io.stdout.write(`${describeTarget(target)}\n`);
    assertRemoteConfirmed(target, options);
    await assertServiceBuilt();
  } catch (error) {
    if (!(error instanceof OperatorError)) throw error;
    io.stderr.write(`${error.message}\n`);
    return 1;
  }
  const service = await import(pathToFileURL(serviceModules[0].built).href);

  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-bootstrap-owner-"));
  let proxy;
  try {
    const configFile = path.join(directory, "wrangler.json");
    await writeFile(configFile, JSON.stringify(proxyConfig(target)));
    try {
      proxy = await openDatabase(target, configFile);
    } catch (error) {
      io.stderr.write(`D1 に接続できない。何も書いていない: ${error.message}\n`);
      return 1;
    }
    let result;
    try {
      result = await service.bootstrapOrganizationOwner(proxy.env[developmentContract.databaseBinding], {
        organizationName: options.name,
        ownerEmail: options.email,
        operationId: options.operationId,
      });
    } catch (error) {
      io.stderr.write(`D1 の処理が失敗し、結果が分からない。同じ操作IDで再実行して確かめる: ${error.message}${migrationHint(target, options)}\n`);
      return 1;
    }
    const outcome = renderOutcome(result);
    io[outcome.stream].write(`${outcome.text}\n`);
    return outcome.exitCode;
  } finally {
    await proxy?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
