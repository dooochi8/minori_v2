import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = (relative) => readFile(path.join(root, relative), "utf8");
const major = Number(await read(".nvmrc"));

async function runScriptOnNode(t, version) {
  const directory = await mkdtemp(path.join(tmpdir(), "node-engine-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { packageManager, engines } = JSON.parse(await read("package.json"));
  await writeFile(path.join(directory, "package.json"), JSON.stringify({ name: "node-engine", private: true, packageManager, engines, scripts: { probe: "echo script-ran" } }));
  await writeFile(path.join(directory, "pnpm-workspace.yaml"), `${await read("pnpm-workspace.yaml")}\nnodeVersion: ${version}\n`);
  const { status, stdout, stderr } = spawnSync("pnpm", ["run", "probe"], { cwd: directory, encoding: "utf8", timeout: 60_000 });
  return { status, output: stdout + stderr };
}

test("package.json の engines に合わない Node では、pnpm がスクリプトを動かす前に失敗する", async (t) => {
  for (const version of [`${major - 1}.99.0`, `${major + 1}.0.0`]) {
    const { status, output } = await runScriptOnNode(t, version);
    assert.equal(status, 1, `${version}: ${output}`);
    assert.match(output, /ERR_PNPM_UNSUPPORTED_ENGINE/u, version);
    assert.doesNotMatch(output, /script-ran/u, version);
  }
});

test(".nvmrc の Node では、pnpm がスクリプトを動かす", async (t) => {
  const { status, output } = await runScriptOnNode(t, `${major}.0.0`);
  assert.equal(status, 0, output);
  assert.match(output, /script-ran/u);
});

test(".npmrc を Git に入れない", () => {
  const tracked = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "--", ".npmrc", "**/.npmrc"], { cwd: root, encoding: "utf8" });
  const present = tracked.split("\n").filter((file) => file !== "");
  assert.deepEqual(present, [], "pnpm 11 は .npmrc から認証とレジストリの設定だけを読み、engine-strict などは黙って無視する。設定は pnpm-workspace.yaml に書く。認証の値は Git に入れない。");
});
