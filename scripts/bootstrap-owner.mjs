#!/usr/bin/env node
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
export const repositoryRoot = path.resolve(moduleDirectory, "..");
const apiDirectory = path.join(repositoryRoot, "apps/api");
export const defaultConfigPath = path.join(apiDirectory, "wrangler.dev.jsonc");
export const defaultEnvironment = "development";
export const defaultPersistTo = path.join(apiDirectory, ".wrangler/state");
const serviceModulePath = path.join(apiDirectory, "dist/domain/tenancy/owner-bootstrap-service.js");
const databaseBinding = "DB";
const placeholderPattern = /^REPLACE_WITH_/u;

export const REASON_MESSAGES = Object.freeze({
  invalid_input: "園名・メール・操作IDの形式が正しくない。操作IDは16〜128文字。",
  user_not_found: "このメールの利用者がいない。先にアプリで登録してもらう。",
  email_not_verified: "このメールはまだ確認されていない。確認メールのリンクを開いてもらってから実行する。",
  user_inactive: "この利用者は停止中または削除済み。",
  already_owner: "この利用者はすでに同じ名前の園の owner。",
  operation_conflict: "この操作IDは別の内容で使われている。新しい操作IDを使う。",
});

const usage = `使い方:
  node scripts/bootstrap-owner.mjs --name 園名 --email 利用者のメール --operation-id 操作ID [オプション]

オプション:
  --remote              Cloudflare 上の D1 に書き込む。付けなければローカル D1。
  --config パス         Wrangler の設定ファイル（既定: apps/api/wrangler.dev.jsonc）
  --env 名前            Wrangler の環境名（既定: development）
  --persist-to パス     ローカル D1 の保存先。wrangler の --persist-to と同じ（既定: apps/api/.wrangler/state）
  --help                この説明を出す

同じ操作IDで再実行すると、作成済みの園をそのまま返す（二重に作らない）。`;

const valueOptions = new Map([
  ["--name", "name"],
  ["--email", "email"],
  ["--operation-id", "operationId"],
  ["--config", "config"],
  ["--env", "environment"],
  ["--persist-to", "persistTo"],
]);

export class UsageError extends Error {}

export function parseArgs(argv) {
  const options = {
    remote: false,
    help: false,
    config: defaultConfigPath,
    environment: defaultEnvironment,
    persistTo: null,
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
  return options;
}

export function resolveTarget(config, options) {
  const environmentConfig = config.env?.[options.environment];
  if (environmentConfig === undefined) throw new UsageError(`設定に環境 ${options.environment} がない`);
  const database = environmentConfig.d1_databases?.find((binding) => binding.binding === databaseBinding);
  if (database === undefined) throw new UsageError(`環境 ${options.environment} に D1 binding ${databaseBinding} がない`);
  if (typeof database.database_name !== "string" || typeof database.database_id !== "string") {
    throw new UsageError(`環境 ${options.environment} の D1 に database_name と database_id がない`);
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
    if (typeof target.accountId !== "string" || placeholderPattern.test(target.accountId)) {
      throw new UsageError("remote には account_id を実値にした設定ファイルを --config で渡す");
    }
    if (placeholderPattern.test(target.databaseId)) {
      throw new UsageError("remote には database_id を実値にした設定ファイルを --config で渡す");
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

export function proxyConfig(target) {
  return {
    name: target.workerName,
    compatibility_date: target.compatibilityDate,
    compatibility_flags: target.compatibilityFlags,
    ...(target.mode === "remote" ? { account_id: target.accountId } : {}),
    d1_databases: [{
      binding: databaseBinding,
      database_name: target.databaseName,
      database_id: target.databaseId,
      remote: target.mode === "remote",
    }],
  };
}

export function renderOutcome(result) {
  if (result.ok) {
    return {
      exitCode: 0,
      stream: "stdout",
      text: `${result.replayed ? "同じ操作IDで作成済みの園を返した（新しくは作っていない）" : "園と owner を作った"}\n${JSON.stringify({
        organization_id: result.organizationId,
        organization_name: result.organizationName,
        organization_slug: result.organizationSlug,
        member_id: result.memberId,
        user_id: result.userId,
        replayed: result.replayed,
      }, null, 2)}`,
    };
  }
  return {
    exitCode: 1,
    stream: "stderr",
    text: `何も書き込まずに止めた（${result.reason}）: ${REASON_MESSAGES[result.reason] ?? "理由が不明"}`,
  };
}

async function loadService() {
  try {
    await access(serviceModulePath);
  } catch {
    throw new UsageError("apps/api のビルド結果がない。先に `pnpm exec tsc -b` を実行する。");
  }
  return import(pathToFileURL(serviceModulePath).href);
}

async function openDatabase(target, configFile) {
  const requireFromApi = createRequire(path.join(apiDirectory, "package.json"));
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
  let service;
  try {
    const config = JSON.parse(await readFile(path.resolve(options.config), "utf8"));
    target = resolveTarget(config, options);
    service = await loadService();
  } catch (error) {
    io.stderr.write(`${error instanceof UsageError ? error.message : `設定を読めない: ${error.message}`}\n`);
    return 1;
  }
  io.stdout.write(`${describeTarget(target)}\n`);

  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-bootstrap-owner-"));
  const configFile = path.join(directory, "wrangler.json");
  let proxy;
  try {
    await writeFile(configFile, JSON.stringify(proxyConfig(target)));
    proxy = await openDatabase(target, configFile);
    const result = await service.bootstrapOrganizationOwner(proxy.env[databaseBinding], {
      organizationName: options.name,
      ownerEmail: options.email,
      operationId: options.operationId,
    });
    const outcome = renderOutcome(result);
    io[outcome.stream].write(`${outcome.text}\n`);
    return outcome.exitCode;
  } catch (error) {
    io.stderr.write(`D1 への書込みが失敗した（書込みは batch ごと取り消される）: ${error.message}\nローカルなら先に migration を当てる: pnpm --filter @minori/api exec wrangler d1 migrations apply ${target.databaseName} --config wrangler.dev.jsonc --env ${target.environment} --local\n`);
    return 1;
  } finally {
    await proxy?.dispose();
    await rm(directory, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
