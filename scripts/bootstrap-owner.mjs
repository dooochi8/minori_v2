#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  OPERATOR_TARGET_OPTIONS,
  OperatorError,
  UsageError,
  assertRemoteConfirmed,
  assertLocalState,
  assertServiceBuilt,
  describeTarget,
  migrationHint,
  parseOperatorFlags,
  readWranglerConfig,
  resolveTarget,
  withOperatorDatabase,
} from "./d1-operator.mjs";
import { CliInputError } from "./cli-input.mjs";
import { repositoryRoot } from "./cloudflare-dev.mjs";

const apiDirectory = path.join(repositoryRoot, "apps/api");
const serviceModules = ["owner-bootstrap-service", "input-validation", "organization-service", "owned-organization"].map((name) => ({
  source: path.join(apiDirectory, `src/domain/tenancy/${name}.ts`),
  built: path.join(apiDirectory, `dist/domain/tenancy/${name}.js`),
}));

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
  --confirm-database DB名   remote のとき必須。表示された対象の DB 名と一致しなければ書き込まない。
${OPERATOR_TARGET_OPTIONS}

同じ操作IDで再実行すると、作成済みの園をそのまま返す（二重に作らない）。`;

const valueOptions = new Map([
  ["--name", "name"],
  ["--email", "email"],
  ["--operation-id", "operationId"],
]);

export function parseArgs(argv) {
  const options = parseOperatorFlags(argv, valueOptions);
  if (options.help) return options;
  for (const [flag, key] of [["--name", "name"], ["--email", "email"], ["--operation-id", "operationId"]]) {
    if (typeof options[key] !== "string" || options[key].length === 0) throw new UsageError(`${flag} は必須`);
  }
  return options;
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
    await assertLocalState(target, options);
    assertRemoteConfirmed(target, options);
    await assertServiceBuilt(serviceModules);
  } catch (error) {
    if (!(error instanceof OperatorError || error instanceof CliInputError)) throw error;
    io.stderr.write(`${error.message}\n`);
    return 1;
  }
  const service = await import(pathToFileURL(serviceModules[0].built).href);

  return withOperatorDatabase(target, io, async (database) => {
    let result;
    try {
      result = await service.bootstrapOrganizationOwner(database, {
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
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
