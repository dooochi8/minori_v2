import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { describe } from "node:test";

import { readInputSync } from "../scripts/cli-input.mjs";
import { PLACEHOLDERS, manifestFile, repositoryRoot } from "../scripts/silent-none-fallback.mjs";

const manifest = readInputSync(path.join(repositoryRoot, manifestFile), { kind: "json" });
assert.equal(manifest.status, "found", `${manifestFile} を読めない`);
const CASE_TIMEOUT_MS = 120_000;

async function writeTree(root, files) {
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

async function materialize(input, tmp) {
  if (input.prepare) await writeTree(tmp, input.prepare);
  const unreadable = path.join(tmp, "fixture", input.fixture.name);
  if (Object.hasOwn(input.fixture, "file")) {
    await mkdir(path.dirname(unreadable), { recursive: true });
    await writeFile(unreadable, input.fixture.file);
  } else {
    await writeTree(unreadable, input.fixture.directory);
  }
  return { missing: path.join(tmp, "存在しない入力", input.fixture.name), unreadable, tmp };
}

const substitute = (argv, paths) => argv.map((argument) => argument
  .replaceAll(PLACEHOLDERS.missing, paths.missing)
  .replaceAll(PLACEHOLDERS.unreadable, paths.unreadable)
  .replaceAll(PLACEHOLDERS.tmp, paths.tmp));

function runCli(cli, argv) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [cli, ...argv], { cwd: repositoryRoot, env: { ...process.env, NO_COLOR: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    const timer = AbortSignal.timeout(CASE_TIMEOUT_MS);
    timer.addEventListener("abort", () => child.kill("SIGKILL"), { once: true });
    child.on("error", reject);
    child.on("close", (status, signal) => resolve({ status, signal, output }));
  });
}

const EXPECTED = Object.freeze({
  missing: { title: "存在しないパスなら「入力がない」で失敗する", marker: (paths) => `入力がない: ${paths.missing}` },
  unreadable: { title: "読めない形の入力なら「入力を読めない」で失敗する", marker: (paths) => `入力を読めない: ${paths.unreadable}` },
});

const cases = Object.entries(manifest.value).flatMap(([cli, entry]) => (entry.inputs ?? []).flatMap((input) =>
  Object.keys(EXPECTED).map((kind) => ({ cli, input, kind }))));

test(`${manifestFile} の入力の試験が少なくとも1件ある`, () => {
  assert.ok(cases.length > 0);
});

describe("パスや証跡を取る CLI は読めない入力で失敗する", { concurrency: os.availableParallelism() }, () => {
  for (const { cli, input, kind } of cases) {
    test(`${cli} ${input.argument}: ${EXPECTED[kind].title}`, { timeout: CASE_TIMEOUT_MS + 10_000 }, async (t) => {
      const tmp = await mkdtemp(path.join(os.tmpdir(), "cli-input-failure-"));
      t.after(() => rm(tmp, { recursive: true, force: true }));
      const paths = await materialize(input, tmp);
      const argv = substitute(input[kind], paths);
      const { status, signal, output } = await runCli(cli, argv);
      const command = `node ${cli} ${argv.join(" ")}`;
      assert.equal(signal, null, `${command} が ${CASE_TIMEOUT_MS / 1000} 秒で終わらなかった`);
      assert.notEqual(status, 0, `${command} が成功した:\n${output}`);
      assert.ok(output.includes(EXPECTED[kind].marker(paths)), `${command} は終了コード ${status} だが、共通の読み取り（scripts/cli-input.mjs）の「${EXPECTED[kind].marker(paths)}」を出していない。別の理由で落ちた可能性がある:\n${output}`);
    });
  }
});
