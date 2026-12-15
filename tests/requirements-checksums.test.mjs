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
  writeRequirementsChecksums,
} from "../scripts/requirements-checksums.mjs";

const script = fileURLToPath(new URL("../scripts/requirements-checksums.mjs", import.meta.url));
const version = "docs/requirements/v9.9";
const listing = `${version}/${checksumFileName}`;
const byteOrderMark = "﻿";
const helloSha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
const worldSha = "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7";
const sums = [{ file: "01-a.md", sha256: helloSha }, { file: "02-dir/b.md", sha256: worldSha }];
const actual = { sums, irregular: [] };
const regenerated = `${listing} が生成結果と違う（並び、行の形、重複、改行コード CRLF、BOM のどれか）。`;

async function withRepository(files, run) {
  const root = await mkdtemp(path.join(tmpdir(), "requirements-checksums-"));
  try {
    assert.equal(spawnSync("git", ["init", "-q"], { cwd: root }).status, 0);
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(root, file)), { recursive: true });
      await writeFile(path.join(root, file), content);
    }
    return await run(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

function runCli(...args) {
  return spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
}

test("リポジトリの要件の各版の SHA256SUMS.txt は実ファイルの sha256 と一致する", async () => {
  const { versions, problems } = await checkRequirementsChecksums();
  assert.ok(versions.includes("docs/requirements/v0.7"), `現行の基準点 v0.7 が検査の対象に入っていない: ${versions.join("、")}`);
  assert.deepEqual(problems, []);
});

test("生成結果と同じ一覧なら問題はない", () => {
  assert.deepEqual(compareChecksums(version, renderChecksums(sums), actual), []);
});

test("sha256 のずれを、ファイル名と記録・実物の値つきで止める", () => {
  const stale = renderChecksums([sums[0], { file: "02-dir/b.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(version, stale, actual), [
    `${version}/02-dir/b.md の sha256 が ${listing} と合わない（記録 ${helloSha.slice(0, 12)}…、実物 ${worldSha.slice(0, 12)}…）。`,
  ]);
});

test("一覧にないファイルと、一覧にあって実在しないファイルを止める", () => {
  const listed = renderChecksums([sums[0], { file: "99-gone.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(version, listed, actual), [
    `${version}/02-dir/b.md が ${listing} にない。`,
    `${listing} にある 99-gone.md が実在しない。`,
  ]);
});

test("中身が合っていても、並び・行の形・重複・CRLF・BOM が生成結果と違えば1件で止める", () => {
  const rendered = renderChecksums(sums);
  for (const text of [
    renderChecksums([...sums].reverse()),
    `${helloSha} 01-a.md\n${rendered}`,
    `${rendered}${renderChecksums([sums[1]])}`,
    rendered.replaceAll("\n", "\r\n"),
    `${byteOrderMark}${rendered}`,
  ]) {
    assert.deepEqual(compareChecksums(version, text, actual), [regenerated], JSON.stringify(text));
  }
});

test("git が無視するファイルは数えず、まだ git add していないファイルは数える", async () => {
  await withRepository({
    ".gitignore": ".DS_Store\n*.swp\n",
    [`${version}/01-a.md`]: "hello",
    [`${version}/02-dir/b.md`]: "world",
    [`${version}/.DS_Store`]: "finder",
    [`${version}/02-dir/.b.md.swp`]: "swap",
  }, async (root) => {
    assert.deepEqual(await computeChecksums(root, version), actual);
  });
});

test("--write は入れ子のファイルを含めてコード順に作り直し、SHA256SUMS.txt 自身は数えない", async () => {
  await withRepository({ [`${version}/02-dir/b.md`]: "world", [`${version}/01-a.md`]: "hello", [listing]: "stale\n" }, async (root) => {
    assert.deepEqual((await checkRequirementsChecksums(root)).problems, [
      `${version}/01-a.md が ${listing} にない。`,
      `${version}/02-dir/b.md が ${listing} にない。`,
    ]);
    assert.deepEqual(await writeRequirementsChecksums(version, root), { written: true, files: 2 });
    assert.equal(await readFile(path.join(root, listing), "utf8"), renderChecksums(sums));
    assert.deepEqual(await checkRequirementsChecksums(root), { versions: [version], files: 2, problems: [] });
  });
});

test("シンボリックリンクなど通常のファイルでないものは、検査でも作り直しでも同じ文言で止める", async () => {
  await withRepository({ [`${version}/01-a.md`]: "hello", [listing]: renderChecksums([sums[0]]) }, async (root) => {
    await symlink("01-a.md", path.join(root, version, "03-link.md"));
    const expected = [`${version}/03-link.md は通常のファイルでない（シンボリックリンクなど）。要件文書は通常のファイルで置く。`];
    assert.deepEqual((await checkRequirementsChecksums(root)).problems, expected);
    assert.deepEqual(await writeRequirementsChecksums(version, root), { written: false, problems: expected });
    assert.equal(await readFile(path.join(root, listing), "utf8"), renderChecksums([sums[0]]));
  });
});

test("SHA256SUMS.txt を持つ版だけを検査し、持たないディレクトリは数えない", async () => {
  await withRepository({
    [`${version}/01-a.md`]: "hello",
    [listing]: renderChecksums([sums[0]]),
    "docs/requirements/v0.1/00.md": "no listing",
    "docs/requirements/README.md": "index",
  }, async (root) => {
    assert.deepEqual(await checkRequirementsChecksums(root), { versions: [version], files: 1, problems: [] });
  });
});

test("CLI は --check のずれで 1、一致で 0、通常でないファイルの作り直しで 1、知らない引数で 2 を返す", async () => {
  await withRepository({ [`${version}/01-a.md`]: "hello", [listing]: renderChecksums([{ file: "01-a.md", sha256: worldSha }]) }, async (root) => {
    const stale = runCli("--check", root);
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /✖ docs\/requirements\/v9\.9\/01-a\.md の sha256 が/u);
    assert.match(stale.stderr, /--write <版のディレクトリ>` で作り直す/u);
    assert.match(stale.stderr, /core\.autocrlf/u);

    assert.equal(runCli("--write", `${version}/`, root).status, 0);
    const fixed = runCli("--check", root);
    assert.equal(fixed.status, 0);
    assert.match(fixed.stdout, /docs\/requirements\/v9\.9 の 1 ファイルの sha256 が SHA256SUMS\.txt と一致した/u);

    await symlink("01-a.md", path.join(root, version, "02-link.md"));
    const refused = runCli("--write", version, root);
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /✖ docs\/requirements\/v9\.9\/02-link\.md は通常のファイルでない/u);
  });
  for (const args of [["--fix"], ["--write"]]) {
    const unknown = runCli(...args);
    assert.equal(unknown.status, 2);
    assert.match(unknown.stderr, new RegExp(`受け取った引数: ${args.join(" ")}`, "u"));
  }
});
