import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const repositoryRoot = path.resolve(import.meta.dirname, "..");
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?|jsonc?|toml)$/u;
const DIFY = /(?<![a-z])dify(?![a-z])/iu;

function trackedSources() {
  return execFileSync("git", ["ls-files", "-z", "--", "apps", "packages"], { cwd: repositoryRoot, encoding: "utf8" })
    .split("\0")
    .filter((file) => SOURCE_FILE.test(file));
}

test("T-DIFY-01: apps と packages のソース・設定に Dify の呼び出し・Secret の名前が無い", () => {
  const files = trackedSources();
  const offenders = files.filter((file) => DIFY.test(readFileSync(path.join(repositoryRoot, file), "utf8")));

  assert.ok(files.length > 100);
  assert.deepEqual(offenders, []);
});

test("T-DIFY-01: 検出の正規表現は DIFY_API_KEY を拾い、identify の部分一致を拾わない", () => {
  assert.ok(DIFY.test("env.DIFY_API_KEY_MAIL"));
  assert.ok(DIFY.test("https://api.dify.ai/v1"));
  assert.ok(!DIFY.test("identify the user"));
});
