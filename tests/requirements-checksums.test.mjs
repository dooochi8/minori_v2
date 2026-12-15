import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  checkRequirementsChecksums,
  checksumFileName,
  compareChecksums,
  computeChecksums,
  renderChecksums,
  requirementsDirectory,
  writeRequirementsChecksums,
} from "../scripts/requirements-checksums.mjs";

const script = fileURLToPath(new URL("../scripts/requirements-checksums.mjs", import.meta.url));
const helloSha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
const worldSha = "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7";
const sums = [{ file: "01-a.md", sha256: helloSha }, { file: "02-dir/b.md", sha256: worldSha }];
const actual = { sums, irregular: [] };

async function withRequirements(files, run) {
  const root = await mkdtemp(path.join(tmpdir(), "requirements-checksums-"));
  try {
    const directory = path.join(root, requirementsDirectory);
    await mkdir(directory, { recursive: true });
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
      await writeFile(path.join(directory, file), content);
    }
    return await run(root, directory);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function runCli(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

test("要件 v0.7 の SHA256SUMS.txt は実ファイルの sha256 と一致する", async () => {
  const { files, problems } = await checkRequirementsChecksums();
  assert.ok(files >= 20, `要件文書が ${files} 件しか見つからない`);
  assert.deepEqual(problems, []);
});

test("生成結果と同じ一覧なら問題はない", () => {
  assert.deepEqual(compareChecksums(renderChecksums(sums), actual), []);
});

test("sha256 のずれを、ファイル名と記録・実物の値つきで止める", () => {
  const stale = renderChecksums([sums[0], { file: "02-dir/b.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(stale, actual), [
    `02-dir/b.md の sha256 が ${checksumFileName} と合わない（記録 ${helloSha.slice(0, 12)}…、実物 ${worldSha.slice(0, 12)}…）。`,
  ]);
});

test("一覧にないファイルを止める", () => {
  assert.deepEqual(compareChecksums(renderChecksums([sums[0]]), actual), [`02-dir/b.md が ${checksumFileName} にない。`]);
});

test("一覧にあって実在しないファイルを止める", () => {
  const extra = renderChecksums([...sums, { file: "99-gone.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(extra, actual), [`${checksumFileName} にある 99-gone.md が実在しない。`]);
});

test("形の崩れた行と2回書かれたパスを行番号つきで止める", () => {
  const broken = `${helloSha} 01-a.md\n${renderChecksums(sums)}${worldSha}  02-dir/b.md\n`;
  assert.deepEqual(compareChecksums(broken, actual), [
    `${checksumFileName}:1 が「64桁の小文字 sha256、空白2つ、パス」の形ではない。`,
    `${checksumFileName}:4 の 02-dir/b.md が2回書かれている。`,
  ]);
});

test("中身が合っていても並びが生成結果と違えば止める", () => {
  const reversed = renderChecksums([...sums].reverse());
  assert.deepEqual(compareChecksums(reversed, actual), [`${checksumFileName} の並びか改行が生成結果と違う。`]);
});

test("CRLF と BOM は行ごとの指摘を並べず、原因と作り直し方の1件で止める", () => {
  const expected = [`${checksumFileName} が CRLF の改行か BOM を含む。git の core.autocrlf を確かめ、\`node scripts/requirements-checksums.mjs --write\` で作り直す。`];
  assert.deepEqual(compareChecksums(renderChecksums(sums).replaceAll("\n", "\r\n"), actual), expected);
  assert.deepEqual(compareChecksums(`﻿${renderChecksums(sums)}`, actual), expected);
});

test("シンボリックリンクなど通常のファイルでないものを黙って外さず止める", async () => {
  await withRequirements({ "01-a.md": "hello", "02-dir/b.md": "world" }, async (root, directory) => {
    await symlink("01-a.md", path.join(directory, "03-link.md"));
    await writeFile(path.join(directory, checksumFileName), renderChecksums(sums));
    assert.deepEqual(await checkRequirementsChecksums(root), {
      files: 2,
      problems: ["03-link.md は通常のファイルでない（シンボリックリンクなど）。要件文書は通常のファイルで置く。"],
    });
    await assert.rejects(writeRequirementsChecksums(root), /通常のファイルでないものがある: 03-link\.md/u);
  });
});

test("SHA256SUMS.txt がなければ、作り方つきの1件で止める", async () => {
  await withRequirements({ "01-a.md": "hello" }, async (root) => {
    assert.deepEqual(await checkRequirementsChecksums(root), {
      files: 1,
      problems: [`${path.join(requirementsDirectory, checksumFileName)} がない。\`node scripts/requirements-checksums.mjs --write\` で作る。`],
    });
  });
});

test("--write は入れ子のファイルを含めてコード順に作り直し、SHA256SUMS.txt 自身は数えない", async () => {
  await withRequirements({ "02-dir/b.md": "world", "01-a.md": "hello", [checksumFileName]: "stale\n" }, async (root, directory) => {
    assert.deepEqual(await computeChecksums(directory), actual);
    assert.deepEqual((await checkRequirementsChecksums(root)).problems, [
      `${checksumFileName}:1 が「64桁の小文字 sha256、空白2つ、パス」の形ではない。`,
      `01-a.md が ${checksumFileName} にない。`,
      `02-dir/b.md が ${checksumFileName} にない。`,
    ]);
    assert.equal(await writeRequirementsChecksums(root), 2);
    assert.equal(await readFile(path.join(directory, checksumFileName), "utf8"), renderChecksums(sums));
    assert.deepEqual(await checkRequirementsChecksums(root), { files: 2, problems: [] });
  });
});

test("CLI は --check のずれで 1、一致で 0、知らない引数で 2 を返す", async () => {
  await withRequirements({ "01-a.md": "hello", [checksumFileName]: renderChecksums([{ file: "01-a.md", sha256: worldSha }]) }, async (root) => {
    const stale = runCli("--check", root);
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /✖ 01-a\.md の sha256 が SHA256SUMS\.txt と合わない/u);
    assert.match(stale.stderr, /--write` で作り直す/u);

    assert.equal(runCli("--write", root).status, 0);
    const fixed = runCli("--check", root);
    assert.equal(fixed.status, 0);
    assert.match(fixed.stdout, /1 ファイルの sha256 が SHA256SUMS\.txt と一致した/u);
  });
  const unknown = runCli("--fix");
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /受け取った引数: --fix/u);
});
