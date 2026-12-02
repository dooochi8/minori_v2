import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkHistory } from "../scripts/check-history.mjs";

function gitReturning(result) {
  const calls = [];
  const git = (args) => {
    calls.push(args.join(" "));
    return result;
  };
  return { calls, git };
}

test("完全履歴なら何も出さずに 0 を返す", () => {
  const { calls, git } = gitReturning({ spawned: true, status: 0, stdout: "false" });
  const lines = [];
  assert.equal(checkHistory({ git, log: (line) => lines.push(line) }), 0);
  assert.deepEqual(calls, ["rev-parse --is-shallow-repository"]);
  assert.deepEqual(lines, []);
});

test("浅いクローンなら git fetch --unshallow を案内して 1 を返す", () => {
  const { git } = gitReturning({ spawned: true, status: 0, stdout: "true" });
  const lines = [];
  assert.equal(checkHistory({ git, log: (line) => lines.push(line) }), 1);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /git fetch --unshallow/u);
  assert.match(lines[0], /再実行/u);
});

test("git で履歴を調べられなければ理由を出して 1 を返す", () => {
  const { git } = gitReturning({ spawned: true, status: 128, stdout: "" });
  const lines = [];
  assert.equal(checkHistory({ git, log: (line) => lines.push(line) }), 1);
  assert.match(lines[0], /git のリポジトリ/u);
});

test("git を起動できなければ git の導入を案内して 1 を返す", () => {
  const { git } = gitReturning({ spawned: false, status: 1, stdout: "" });
  const lines = [];
  assert.equal(checkHistory({ git, log: (line) => lines.push(line) }), 1);
  assert.match(lines[0], /git を実行できない/u);
});

test("pnpm verify と pnpm test:root は最初に履歴を確かめる", async () => {
  const { scripts } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts["check:history"], "node scripts/check-history.mjs");
  assert.match(scripts.verify, /^pnpm check:history && /u);
  assert.match(scripts["test:root"], /^pnpm check:history && /u);
});
