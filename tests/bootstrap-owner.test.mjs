import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { BOOTSTRAP_OWNER_REASONS } from "../apps/api/dist/domain/tenancy/owner-bootstrap-service.js";
import { REASON_MESSAGES, main, parseArgs, renderOutcome } from "../scripts/bootstrap-owner.mjs";
import {
  OperatorError,
  UsageError,
  assertRemoteConfirmed,
  assertServiceBuilt,
  describeTarget,
  migrationHint,
  proxyConfig,
  readWranglerConfig,
  resolveTarget,
} from "../scripts/d1-operator.mjs";
import { configPath as defaultConfigPath, repositoryRoot } from "../scripts/cloudflare-dev.mjs";
import { wranglerCommand } from "../scripts/verify-app.mjs";

const required = ["--name", "ひまわり園", "--email", "owner@example.test", "--operation-id", "bootstrap-operation-0001"];

function captureIo() {
  const output = { stdout: "", stderr: "" };
  return {
    output,
    io: {
      stdout: { write: (text) => { output.stdout += text; } },
      stderr: { write: (text) => { output.stderr += text; } },
    },
  };
}

async function developmentConfig() {
  return JSON.parse(await readFile(defaultConfigPath, "utf8"));
}

test("既定はローカル D1 で、remote は --remote を付けたときだけ", () => {
  assert.equal(parseArgs(required).remote, false);
  assert.equal(parseArgs([...required, "--remote"]).remote, true);
});

test("必須の引数がない・重複・未知の引数は UsageError", () => {
  assert.throws(() => parseArgs(["--name", "ひまわり園", "--email", "owner@example.test"]), UsageError);
  assert.throws(() => parseArgs([...required, "--name", "さくら園"]), UsageError);
  assert.throws(() => parseArgs([...required, "--force"]), UsageError);
  assert.throws(() => parseArgs(["--name", "--email", "owner@example.test"]), UsageError);
  assert.throws(() => parseArgs([...required, "--remote", "--persist-to", "x"]), UsageError);
  assert.throws(() => parseArgs([...required, "--confirm-database", "minori-v2-dev"]), UsageError);
});

test("ローカルの対象は設定の DB 名と保存先を表示する", async () => {
  const target = resolveTarget(await developmentConfig(), parseArgs(required));
  assert.equal(target.mode, "local");
  assert.equal(target.databaseName, "minori-v2-dev");
  assert.equal(target.persistRoot, path.join(repositoryRoot, "apps/api/.wrangler/state"));
  assert.equal(
    describeTarget(target),
    `対象: ローカル D1 / 環境 development / DB minori-v2-dev / 保存先 ${target.persistRoot}`,
  );
  assert.deepEqual(proxyConfig(target).d1_databases, [{
    binding: "DB",
    database_name: "minori-v2-dev",
    database_id: target.databaseId,
    remote: false,
  }]);
  assert.equal("account_id" in proxyConfig(target), false);
});

test("remote は ID が仮の値や不正な形の設定では実行しない", async () => {
  const placeholderConfig = await developmentConfig();
  assert.throws(
    () => resolveTarget(placeholderConfig, parseArgs([...required, "--remote"])),
    (error) => error instanceof OperatorError && /account ID/u.test(error.message),
  );
  const config = await developmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.development.d1_databases[0].database_id = "not-a-uuid";
  assert.throws(
    () => resolveTarget(config, parseArgs([...required, "--remote"])),
    (error) => error instanceof OperatorError && /database ID/u.test(error.message),
  );
});

test("remote の対象は環境名・DB名・DB ID を表示し、remote binding だけを持つ設定を作る", async () => {
  const config = await developmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.development.d1_databases[0].database_id = "11111111-2222-4333-8444-555555555555";
  const target = resolveTarget(config, parseArgs([...required, "--remote"]));
  assert.equal(
    describeTarget(target),
    "対象: remote D1（Cloudflare 上）/ 環境 development / DB minori-v2-dev (11111111-2222-4333-8444-555555555555)",
  );
  assert.deepEqual(proxyConfig(target), {
    name: "minori-v2-dev",
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    account_id: "0123456789abcdef0123456789abcdef",
    d1_databases: [{
      binding: "DB",
      database_name: "minori-v2-dev",
      database_id: "11111111-2222-4333-8444-555555555555",
      remote: true,
    }],
  });
});

test("remote は --confirm-database が対象の DB 名と一致するときだけ進む", async () => {
  const config = await developmentConfig();
  config.account_id = "0123456789abcdef0123456789abcdef";
  config.env.development.d1_databases[0].database_id = "11111111-2222-4333-8444-555555555555";
  const unconfirmed = parseArgs([...required, "--remote"]);
  const target = resolveTarget(config, unconfirmed);
  assert.throws(() => assertRemoteConfirmed(target, unconfirmed), /--confirm-database minori-v2-dev/u);
  assert.throws(() => assertRemoteConfirmed(target, parseArgs([...required, "--remote", "--confirm-database", "minori-v2-prod"])), OperatorError);
  assert.doesNotThrow(() => assertRemoteConfirmed(target, parseArgs([...required, "--remote", "--confirm-database", "minori-v2-dev"])));
  assert.equal(migrationHint(target, unconfirmed), "");
});

test("設定ファイルはコメントや末尾カンマのある JSONC も読める", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "minori-bootstrap-config-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "wrangler.resolved.jsonc");
  await writeFile(file, `{
  // 本番の値はコミットしない
  "name": "minori-v2-do-not-deploy",
  "compatibility_date": "2026-09-21",
  "env": {
    "development": {
      "d1_databases": [{ "binding": "DB", "database_name": "minori-v2-dev", "database_id": "local-id", },],
    },
  },
}`);
  const target = resolveTarget(readWranglerConfig(file), parseArgs(required));
  assert.equal(target.databaseId, "local-id");
  const empty = path.join(directory, "null.jsonc");
  await writeFile(empty, "null");
  assert.throws(() => readWranglerConfig(empty), (error) => error instanceof OperatorError && error.message.endsWith("wrangler の設定の形ではない"));
  assert.throws(() => readWranglerConfig(path.join(directory, "missing.jsonc")), (error) => error instanceof OperatorError && error.message.startsWith("入力がない: "));
});

test("ビルド結果がない・ソースより古いときは止める", async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), "minori-bootstrap-build-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const source = path.join(directory, "service.ts");
  const built = path.join(directory, "service.js");
  await writeFile(source, "");
  assert.throws(() => assertServiceBuilt([{ source, built }]), /ビルド結果がない/u);
  await writeFile(built, "");
  await utimes(built, new Date(1_000), new Date(1_000));
  assert.throws(() => assertServiceBuilt([{ source, built }]), /ビルド結果が古い/u);
  await utimes(built, new Date(), new Date(Date.now() + 60_000));
  assertServiceBuilt([{ source, built }]);
});

test("CLI の拒否理由は service の理由と一致する", () => {
  assert.deepEqual(Object.keys(REASON_MESSAGES).sort(), [...BOOTSTRAP_OWNER_REASONS].sort());
});

test("拒否の理由はすべて日本語の説明と終了コード1になる", () => {
  for (const reason of BOOTSTRAP_OWNER_REASONS) {
    const outcome = renderOutcome({ ok: false, reason });
    assert.equal(outcome.exitCode, 1);
    assert.equal(outcome.stream, "stderr");
    assert.ok(outcome.text.includes(REASON_MESSAGES[reason]));
  }
});

test("引数の誤りは使い方を出して終了コード1", async () => {
  const { output, io } = captureIo();
  assert.equal(await main(["--name", "ひまわり園"], io), 1);
  assert.match(output.stderr, /--email は必須/u);
  assert.match(output.stderr, /使い方:/u);
});

test("ローカル D1 で作成・再実行・拒否を通す", async (t) => {
  const persistTo = await mkdtemp(path.join(tmpdir(), "minori-bootstrap-owner-test-"));
  t.after(() => rm(persistTo, { recursive: true, force: true }));
  const wrangler = (args) => {
    const command = wranglerCommand([...args, "--config", "wrangler.dev.jsonc", "--env", "development", "--local", "--persist-to", persistTo]);
    const result = spawnSync(command.command, command.args, {
      cwd: command.cwd,
      encoding: "utf8",
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false" },
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    return result.stdout;
  };
  wrangler(["d1", "migrations", "apply", "minori-v2-dev"]);
  wrangler(["d1", "execute", "minori-v2-dev", "--command",
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-verified', 'V', 'owner@example.test', 1, 1, 1), ('user-unverified', 'U', 'unverified@example.test', 0, 1, 1)"]);
  const run = async (args) => {
    const { output, io } = captureIo();
    const exitCode = await main([...args, "--persist-to", persistTo], io);
    return { exitCode, ...output };
  };

  const created = await run(required);
  assert.equal(created.exitCode, 0, created.stderr);
  assert.match(created.stdout, /対象: ローカル D1 \/ 環境 development \/ DB minori-v2-dev/u);
  assert.match(created.stdout, /園と owner を作った/u);
  assert.equal(created.stdout.includes("owner@example.test"), false);
  const createdJson = JSON.parse(created.stdout.slice(created.stdout.indexOf("{")));
  assert.equal(createdJson.replayed, false);

  const replayed = await run(required);
  assert.equal(replayed.exitCode, 0, replayed.stderr);
  assert.deepEqual(JSON.parse(replayed.stdout.slice(replayed.stdout.indexOf("{"))), { ...createdJson, replayed: true });

  const duplicate = await run(["--name", "ひまわり園", "--email", "owner@example.test", "--operation-id", "bootstrap-operation-0002"]);
  assert.equal(duplicate.exitCode, 1);
  assert.match(duplicate.stderr, /already_owner/u);

  const unverified = await run(["--name", "さくら園", "--email", "unverified@example.test", "--operation-id", "bootstrap-operation-0003"]);
  assert.equal(unverified.exitCode, 1);
  assert.match(unverified.stderr, /email_not_verified/u);

  const missing = await run(["--name", "さくら園", "--email", "missing@example.test", "--operation-id", "bootstrap-operation-0004"]);
  assert.equal(missing.exitCode, 1);
  assert.match(missing.stderr, /user_not_found/u);

  const rows = JSON.parse(wrangler(["d1", "execute", "minori-v2-dev", "--json", "--command",
    "SELECT (SELECT COUNT(*) FROM organization) AS organizations, (SELECT COUNT(*) FROM member) AS members, (SELECT COUNT(*) FROM membership_events) AS events, (SELECT COUNT(*) FROM audit_logs) AS audits"]));
  assert.deepEqual(rows[0].results[0], { organizations: 1, members: 1, events: 1, audits: 1 });
});
