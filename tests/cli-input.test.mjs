import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { CliInputError, readInput, readInputSync, requireInput, requireInputSync } from "../scripts/cli-input.mjs";

async function workspace(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cli-input-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

const readers = [
  ["readInput", (file, options) => readInput(file, options)],
  ["readInputSync", async (file, options) => readInputSync(file, options)],
];

for (const [name, read] of readers) {
  test(`${name}: 読めたファイルは found で中身を返す`, async (t) => {
    const directory = await workspace(t);
    const file = path.join(directory, "spec.json");
    await writeFile(file, '{"a":1}');
    assert.deepEqual(await read(file, { kind: "json" }), { status: "found", path: file, value: { a: 1 } });
    assert.deepEqual(await read(file, { kind: "text" }), { status: "found", path: file, value: '{"a":1}' });
  });

  test(`${name}: ないパスと、途中が通常のファイルのパスは missing`, async (t) => {
    const directory = await workspace(t);
    const file = path.join(directory, "file.txt");
    await writeFile(file, "x");
    for (const kind of ["text", "json", "file", "directory", "path", "entry"]) {
      assert.deepEqual(await read(path.join(directory, "nope"), { kind }), { status: "missing", path: path.join(directory, "nope") }, kind);
      assert.deepEqual(await read(path.join(file, "child"), { kind }), { status: "missing", path: path.join(file, "child") }, kind);
    }
  });

  test(`${name}: 壊れたリンクは missing、リンク先のファイルは found`, async (t) => {
    const directory = await workspace(t);
    await writeFile(path.join(directory, "target.txt"), "body");
    await symlink(path.join(directory, "target.txt"), path.join(directory, "link.txt"));
    await symlink(path.join(directory, "gone.txt"), path.join(directory, "broken.txt"));
    assert.equal((await read(path.join(directory, "link.txt"), { kind: "text" })).value, "body");
    assert.equal((await read(path.join(directory, "broken.txt"), { kind: "text" })).status, "missing");
    assert.equal((await read(path.join(directory, "broken.txt"), { kind: "path" })).status, "missing");
    assert.equal((await read(path.join(directory, "link.txt"), { kind: "path" })).value.isFile(), true);
    assert.equal((await read(path.join(directory, "broken.txt"), { kind: "entry" })).value.isSymbolicLink(), true);
  });

  test(`${name}: 形の合わない入力は unreadable で理由を返す`, async (t) => {
    const directory = await workspace(t);
    const bad = path.join(directory, "bad.json");
    await writeFile(bad, "{not json");
    const json = await read(bad, { kind: "json" });
    assert.equal(json.status, "unreadable");
    assert.match(json.reason, /JSON/u);

    const folder = path.join(directory, "folder");
    await mkdir(folder);
    for (const kind of ["text", "json", "file"]) {
      const outcome = await read(folder, { kind });
      assert.deepEqual(outcome, { status: "unreadable", path: folder, reason: "ファイルではなくディレクトリ" }, kind);
    }
    assert.deepEqual(await read(bad, { kind: "directory" }), { status: "unreadable", path: bad, reason: "ディレクトリではない" });
  });

  test(`${name}: UTF-8 でないバイト列は text でも json でも unreadable`, async (t) => {
    const directory = await workspace(t);
    const file = path.join(directory, "latin1.txt");
    await writeFile(file, Buffer.from([0x66, 0xff, 0xfe]));
    for (const kind of ["text", "json"]) assert.deepEqual(await read(file, { kind }), { status: "unreadable", path: file, reason: "UTF-8 として読めない" }, kind);
  });

  test(`${name}: parse が投げた理由は unreadable になり、parse の戻り値は found の値になる`, async (t) => {
    const directory = await workspace(t);
    const file = path.join(directory, "ledger.md");
    await writeFile(file, "見出しのない本文\n");
    const rejected = await read(file, { kind: "text", parse: () => { throw new Error("見出し「## 台帳」がない"); } });
    assert.deepEqual(rejected, { status: "unreadable", path: file, reason: "見出し「## 台帳」がない" });
    const parsed = await read(file, { kind: "text", parse: (text) => text.length });
    assert.deepEqual(parsed, { status: "found", path: file, value: "見出しのない本文\n".length });
  });

  test(`${name}: 上限より大きいファイルは読まずに unreadable`, async (t) => {
    const directory = await workspace(t);
    const file = path.join(directory, "big.json");
    await writeFile(file, "[1,2,3]");
    assert.deepEqual(await read(file, { kind: "json", maxBytes: 6 }), { status: "unreadable", path: file, reason: "6 バイトを超える（7 バイト）" });
    assert.equal((await read(file, { kind: "json", maxBytes: 7 })).status, "found");
  });

  test(`${name}: directory は名前の順に並べた項目を返し、file と entry は stat を返す`, async (t) => {
    const directory = await workspace(t);
    await writeFile(path.join(directory, "b.txt"), "b");
    await mkdir(path.join(directory, "a"));
    const listed = await read(directory, { kind: "directory" });
    assert.equal(listed.status, "found");
    assert.deepEqual(listed.value.map((entry) => [entry.name, entry.isDirectory()]), [["a", true], ["b.txt", false]]);
    const file = await read(path.join(directory, "b.txt"), { kind: "file" });
    assert.equal(file.value.isFile(), true);
    const entry = await read(path.join(directory, "a"), { kind: "entry" });
    assert.equal(entry.value.isDirectory(), true);
  });

  test(`${name}: 知らない kind は呼び出しの誤りとして投げる`, async () => {
    await assert.rejects(async () => read("x", { kind: "yaml" }), /kind は text・json・file・directory・path・entry のどれか: yaml/u);
  });
}

test("requireInput と requireInputSync は found の値を返し、missing と unreadable を引数名つきの CliInputError にする", async (t) => {
  const directory = await workspace(t);
  const good = path.join(directory, "good.json");
  const bad = path.join(directory, "bad.json");
  const missing = path.join(directory, "missing.json");
  await writeFile(good, "[1]");
  await writeFile(bad, "[");
  assert.deepEqual(await requireInput("--spec", good, { kind: "json" }), [1]);
  assert.deepEqual(requireInputSync("--spec", good, { kind: "json" }), [1]);
  for (const call of [() => requireInput("--spec", missing, { kind: "json" }), async () => requireInputSync("--spec", missing, { kind: "json" })]) {
    await assert.rejects(call, (error) => error instanceof CliInputError && error.outcome.status === "missing" && error.message === `入力がない: ${missing}（--spec）`);
  }
  for (const call of [() => requireInput("--spec", bad, { kind: "json" }), async () => requireInputSync("--spec", bad, { kind: "json" })]) {
    await assert.rejects(call, (error) => error instanceof CliInputError && error.outcome.status === "unreadable" && error.message.startsWith(`入力を読めない: ${bad}（--spec）: `));
  }
});
