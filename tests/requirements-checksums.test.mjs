import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  checkRequirementsChecksums,
  checksumFileName,
  compareChecksums,
  computeChecksums,
  renderChecksums,
  requirementsDirectory,
  writeRequirementsChecksums,
} from "../scripts/requirements-checksums.mjs";

const helloSha = "2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824";
const worldSha = "486ea46224d1bb4fb680f34f7c9ad96a8f24ec88be73ea8e5a6c65260e9cb8a7";
const actual = [{ file: "01-a.md", sha256: helloSha }, { file: "02-dir/b.md", sha256: worldSha }];

async function withRequirements(files, run) {
  const root = await mkdtemp(path.join(tmpdir(), "requirements-checksums-"));
  try {
    const directory = path.join(root, requirementsDirectory);
    for (const [file, content] of Object.entries(files)) {
      await mkdir(path.dirname(path.join(directory, file)), { recursive: true });
      await writeFile(path.join(directory, file), content);
    }
    return await run(root, directory);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

test("要件 v0.7 の SHA256SUMS.txt は実ファイルの sha256 と一致する", async () => {
  const { files, problems } = await checkRequirementsChecksums();
  assert.ok(files >= 20, `要件文書が ${files} 件しか見つからない`);
  assert.deepEqual(problems, []);
});

test("生成結果と同じ一覧なら問題はない", () => {
  assert.deepEqual(compareChecksums(renderChecksums(actual), actual), []);
});

test("sha256 のずれを、ファイル名と記録・実物の値つきで止める", () => {
  const stale = renderChecksums([actual[0], { file: "02-dir/b.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(stale, actual), [
    `02-dir/b.md の sha256 が ${checksumFileName} と合わない（記録 ${helloSha.slice(0, 12)}…、実物 ${worldSha.slice(0, 12)}…）。`,
  ]);
});

test("一覧にないファイルを止める", () => {
  assert.deepEqual(compareChecksums(renderChecksums([actual[0]]), actual), [`02-dir/b.md が ${checksumFileName} にない。`]);
});

test("一覧にあって実在しないファイルを止める", () => {
  const extra = renderChecksums([...actual, { file: "99-gone.md", sha256: helloSha }]);
  assert.deepEqual(compareChecksums(extra, actual), [`${checksumFileName} にある 99-gone.md が実在しない。`]);
});

test("形の崩れた行と2回書かれたパスを行番号つきで止める", () => {
  const broken = `${helloSha} 01-a.md\n${renderChecksums(actual)}${worldSha}  02-dir/b.md\n`;
  assert.deepEqual(compareChecksums(broken, actual), [
    `${checksumFileName}:1 が「64桁の小文字 sha256、空白2つ、パス」の形ではない。`,
    `${checksumFileName}:4 の 02-dir/b.md が2回書かれている。`,
  ]);
});

test("中身が合っていても並びが生成結果と違えば止める", () => {
  const reversed = renderChecksums([...actual].reverse());
  assert.deepEqual(compareChecksums(reversed, actual), [`${checksumFileName} の並びか改行が生成結果と違う。`]);
});

test("--write は入れ子のファイルを含めてコード順に作り直し、SHA256SUMS.txt 自身は数えない", async () => {
  await withRequirements({ "02-dir/b.md": "world", "01-a.md": "hello", [checksumFileName]: "stale\n" }, async (root, directory) => {
    assert.deepEqual(await computeChecksums(directory), actual);
    assert.notDeepEqual((await checkRequirementsChecksums(root)).problems, []);
    assert.equal(await writeRequirementsChecksums(root), 2);
    assert.equal(await readFile(path.join(directory, checksumFileName), "utf8"), renderChecksums(actual));
    assert.deepEqual(await checkRequirementsChecksums(root), { files: 2, problems: [] });
  });
});
