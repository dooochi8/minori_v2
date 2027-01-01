import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";

import { CliInputError, INPUT_KINDS, MISSING_PREFIX, UNREADABLE_PREFIX, optionalInput, readInput, requireInput, unreadableInput } from "../scripts/cli-input.mjs";

const ANY_JSON = Object.freeze({ kind: "json", parse: (value) => value });
const optionsFor = (kind) => (kind === "json" ? ANY_JSON : { kind });

async function workspace(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), "cli-input-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test("読めたファイルは found で中身を返す", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "spec.json");
  await writeFile(file, '{"a":1}');
  assert.deepEqual(readInput(file, ANY_JSON), { status: "found", path: file, value: { a: 1 } });
  assert.deepEqual(readInput(file, { kind: "text" }), { status: "found", path: file, value: '{"a":1}' });
});

test("ないパスと、途中が通常のファイルのパスは missing", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "file.txt");
  await writeFile(file, "x");
  for (const kind of INPUT_KINDS) {
    assert.deepEqual(readInput(path.join(directory, "nope"), optionsFor(kind)), { status: "missing", path: path.join(directory, "nope") }, kind);
    assert.deepEqual(readInput(path.join(file, "child"), optionsFor(kind)), { status: "missing", path: path.join(file, "child") }, kind);
  }
});

test("壊れたリンクは missing、リンク先のファイルは found", async (t) => {
  const directory = await workspace(t);
  await writeFile(path.join(directory, "target.txt"), "body");
  await symlink(path.join(directory, "target.txt"), path.join(directory, "link.txt"));
  await symlink(path.join(directory, "gone.txt"), path.join(directory, "broken.txt"));
  assert.equal(readInput(path.join(directory, "link.txt"), { kind: "text" }).value, "body");
  assert.equal(readInput(path.join(directory, "broken.txt"), { kind: "text" }).status, "missing");
  assert.equal(readInput(path.join(directory, "broken.txt"), { kind: "path-stats" }).status, "missing");
  assert.equal(readInput(path.join(directory, "link.txt"), { kind: "path-stats" }).value.isFile(), true);
  assert.equal(readInput(path.join(directory, "broken.txt"), { kind: "link-stats" }).value.isSymbolicLink(), true);
});

test("形の合わない入力は unreadable で理由を返す", async (t) => {
  const directory = await workspace(t);
  const bad = path.join(directory, "bad.json");
  await writeFile(bad, "{not json");
  const json = readInput(bad, ANY_JSON);
  assert.equal(json.status, "unreadable");
  assert.equal(json.reason, "JSON として読めない（1 行 2 列）");
  for (const [content, reason] of [["秘密の本文", "JSON として読めない"], ['{"a": 秘密}', "JSON として読めない"], ['{"秘密": ', "JSON として読めない（途中で終わっている）"], ['{\n"a":1} 秘密', "JSON として読めない（2 行 8 列）"]]) {
    await writeFile(bad, content);
    assert.equal(readInput(bad, ANY_JSON).reason, reason, content);
  }

  const folder = path.join(directory, "folder");
  await mkdir(folder);
  for (const kind of ["bytes", "text", "json", "file-stats"]) {
    const outcome = readInput(folder, optionsFor(kind));
    assert.deepEqual(outcome, { status: "unreadable", path: folder, reason: "ファイルではなくディレクトリ" }, kind);
  }
  assert.deepEqual(readInput(bad, { kind: "directory" }), { status: "unreadable", path: bad, reason: "ディレクトリではない" });
});

test("UTF-8 でないバイト列は text でも json でも unreadable", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "latin1.txt");
  await writeFile(file, Buffer.from([0x66, 0xff, 0xfe]));
  for (const kind of ["text", "json"]) assert.deepEqual(readInput(file, optionsFor(kind)), { status: "unreadable", path: file, reason: "UTF-8 として読めない" }, kind);
});

test("parse が投げた理由は unreadable になり、parse の戻り値は found の値になる", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "ledger.md");
  await writeFile(file, "見出しのない本文\n");
  const rejected = readInput(file, { kind: "text", parse: () => { throw new Error("見出し「## 台帳」がない"); } });
  assert.deepEqual(rejected, { status: "unreadable", path: file, reason: "見出し「## 台帳」がない" });
  const parsed = readInput(file, { kind: "text", parse: (text) => text.length });
  assert.deepEqual(parsed, { status: "found", path: file, value: "見出しのない本文\n".length });
});

test("上限を超えたところで読むのをやめて unreadable", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "big.json");
  await writeFile(file, "[1,2,3]");
  assert.deepEqual(readInput(file, { ...ANY_JSON, maxBytes: 6 }), { status: "unreadable", path: file, reason: "6 バイトを超える" });
  assert.equal(readInput(file, { ...ANY_JSON, maxBytes: 7 }).status, "found");
  assert.equal(readInput(file, { kind: "text", maxBytes: Number.POSITIVE_INFINITY }).value, "[1,2,3]");
});

test("64 KiB を超える中身も途中で切らずに読み、bytes は Buffer のまま返す", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "large.txt");
  const body = "あ".repeat(100_000);
  await writeFile(file, body);
  assert.equal(readInput(file, { kind: "text" }).value, body);
  const bytes = readInput(file, { kind: "bytes" });
  assert.ok(Buffer.isBuffer(bytes.value));
  assert.equal(bytes.value.length, Buffer.byteLength(body));
});

test("名前付きパイプは通常のファイルでなくても text で読め、file-stats は通常のファイルではないとする", async (t) => {
  const directory = await workspace(t);
  const fifo = path.join(directory, "pipe");
  execFileSync("mkfifo", [fifo]);
  const writer = spawn("sh", ["-c", 'printf "from pipe" > "$1"', "sh", fifo], { stdio: "ignore" });
  const exited = new Promise((resolve) => writer.on("close", resolve));
  assert.deepEqual(readInput(fifo, { kind: "text" }), { status: "found", path: fifo, value: "from pipe" });
  assert.equal(await exited, 0);
  assert.deepEqual(readInput(fifo, { kind: "file-stats" }), { status: "unreadable", path: fifo, reason: "通常のファイルではない" });
});

test("権限のないファイルは missing でなく unreadable", async (t) => {
  const directory = await workspace(t);
  const locked = path.join(directory, "locked.json");
  await writeFile(locked, "[]");
  await chmod(locked, 0o000);
  if (process.getuid?.() !== 0) {
    const denied = readInput(locked, ANY_JSON);
    assert.equal(denied.status, "unreadable");
    assert.match(denied.reason, /EACCES/u);
    return;
  }
  const sandbox = await mkdtemp(path.join(os.tmpdir(), "cli-input-nobody-"));
  t.after(() => rm(sandbox, { recursive: true, force: true }));
  await chmod(sandbox, 0o755);
  await copyFile(new URL("../scripts/cli-input.mjs", import.meta.url), path.join(sandbox, "cli-input.mjs"));
  await chmod(path.join(sandbox, "cli-input.mjs"), 0o644);
  const script = `const { readInput } = await import(${JSON.stringify(pathToFileURL(path.join(sandbox, "cli-input.mjs")).href)}); console.log(JSON.stringify(readInput(${JSON.stringify(locked)}, { kind: "json", parse: (value) => value })));`;
  const denied = JSON.parse(execFileSync("runuser", ["-u", "nobody", "--", process.execPath, "--input-type=module", "-e", script], { encoding: "utf8" }));
  assert.equal(denied.status, "unreadable");
  assert.match(denied.reason, /EACCES/u);
});

test("輪になったリンクは missing でなく unreadable", async (t) => {
  const directory = await workspace(t);
  await symlink(path.join(directory, "b"), path.join(directory, "a"));
  await symlink(path.join(directory, "a"), path.join(directory, "b"));
  for (const kind of ["text", "path-stats", "directory"]) {
    const loop = readInput(path.join(directory, "a"), { kind });
    assert.equal(loop.status, "unreadable", kind);
    assert.match(loop.reason, /ELOOP/u, kind);
  }
  assert.equal(readInput(path.join(directory, "a"), { kind: "link-stats" }).value.isSymbolicLink(), true);
});

test("directory は名前の順に並べた項目を返し、file-stats と link-stats は stat を返す", async (t) => {
  const directory = await workspace(t);
  await writeFile(path.join(directory, "b.txt"), "b");
  await mkdir(path.join(directory, "a"));
  const listed = readInput(directory, { kind: "directory" });
  assert.equal(listed.status, "found");
  assert.deepEqual(listed.value.map((entry) => [entry.name, entry.isDirectory()]), [["a", true], ["b.txt", false]]);
  const file = readInput(path.join(directory, "b.txt"), { kind: "file-stats" });
  assert.equal(file.value.isFile(), true);
  const entry = readInput(path.join(directory, "a"), { kind: "link-stats" });
  assert.equal(entry.value.isDirectory(), true);
});

test("知らない kind は呼び出しの誤りとして投げる", () => {
  assert.throws(() => readInput("x", { kind: "yaml" }), /kind は bytes・text・json・file-stats・directory・path-stats・link-stats のどれか: yaml/u);
});

test("kind が json で parse が関数でなければ、ファイルを読む前に呼び出しの誤りとして投げる", async (t) => {
  const directory = await workspace(t);
  const file = path.join(directory, "spec.json");
  await writeFile(file, '{"a":1}');
  const options = { kind: "json" };
  for (const missingParse of [options, { ...options, parse: undefined }, { ...options, parse: null }, { ...options, parse: {} }]) {
    for (const target of [file, path.join(directory, "missing.json")]) {
      assert.throws(() => readInput(target, missingParse), (error) => error instanceof TypeError && /形を確かめて違えば理由を投げる parse を渡す/u.test(error.message));
      assert.throws(() => requireInput("--spec", target, missingParse), TypeError);
      assert.throws(() => optionalInput("--spec", target, missingParse), TypeError);
    }
  }
});

test("requireInput は found の値を返し、missing と unreadable を引数名つきの CliInputError にする", async (t) => {
  const directory = await workspace(t);
  const good = path.join(directory, "good.json");
  const bad = path.join(directory, "bad.json");
  const missing = path.join(directory, "missing.json");
  await writeFile(good, "[1]");
  await writeFile(bad, "[");
  assert.deepEqual(requireInput("--spec", good, ANY_JSON), [1]);
  assert.throws(() => requireInput("--spec", missing, ANY_JSON), (error) => error instanceof CliInputError && error.outcome.status === "missing" && error.message === `入力がない: ${missing}（--spec）`);
  assert.throws(() => requireInput("--spec", bad, ANY_JSON), (error) => error instanceof CliInputError && error.outcome.status === "unreadable" && error.message.startsWith(`入力を読めない: ${bad}（--spec）: `));
});

test("optionalInput は missing を null に、unreadable を CliInputError にし、found の値を返す", async (t) => {
  const directory = await workspace(t);
  const good = path.join(directory, "good.json");
  const bad = path.join(directory, "bad.json");
  await writeFile(good, "[1]");
  await writeFile(bad, "[");
  assert.deepEqual(optionalInput("--spec", good, ANY_JSON), [1]);
  assert.equal(optionalInput("--spec", path.join(directory, "missing.json"), ANY_JSON), null);
  assert.throws(() => optionalInput("--spec", bad, ANY_JSON), (error) => error instanceof CliInputError && error.message.startsWith(`${UNREADABLE_PREFIX}${bad}（--spec）: JSON として読めない`));
  await writeFile(bad, "null");
  assert.throws(() => optionalInput("--spec", bad, ANY_JSON), (error) => error instanceof CliInputError && error.message === `${UNREADABLE_PREFIX}${bad}（--spec）: 中身が null`);
});

test("unreadableInput は理由つきの unreadable の CliInputError を作り、文言の先頭は試験と同じ定数", () => {
  const error = unreadableInput("--evidence", "/tmp/e", "シナリオの result.json が1件もない");
  assert.ok(error instanceof CliInputError);
  assert.deepEqual(error.outcome, { status: "unreadable", path: "/tmp/e", reason: "シナリオの result.json が1件もない" });
  assert.equal(error.message, `${UNREADABLE_PREFIX}/tmp/e（--evidence）: シナリオの result.json が1件もない`);
  assert.equal(new CliInputError("--spec", { status: "missing", path: "/tmp/x" }).message, `${MISSING_PREFIX}/tmp/x（--spec）`);
});
