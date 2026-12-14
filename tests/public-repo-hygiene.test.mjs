import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const SELF = "tests/public-repo-hygiene.test.mjs";
const EVIDENCE_MANIFEST = "poc/ios-auth/short-lived-token/local-oauth/evidence/MANIFEST.json";
const UNHASHED_RESULT_RECORDS = ["docs/verification/hirano378-garden-retention-20261019/evidence-index.json"];

const HOME = "端末のホームディレクトリの絶対パス";
const WORKERS = "アカウントのサブドメインを含む workers.dev の URL";

const LEAK_PATTERNS = [
  {
    kind: HOME,
    pattern: /(?<![\w.])(?:\/Users|\/home)\/(?!(?:you|me|Shared)(?![\w.-]))[A-Za-z0-9._-]+|\b[A-Za-z]:\\Users\\(?!(?:Public|you)(?![\w.-]))[A-Za-z0-9._-]+/gu,
  },
  {
    kind: WORKERS,
    pattern: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.workers\.dev\b/giu,
    allowed: (host) => /^[a-z0-9-]+\.example\.workers\.dev$/iu.test(host),
  },
];

function leaksIn(text) {
  const leaks = [];
  for (const { kind, pattern, allowed } of LEAK_PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      if (allowed?.(match[0])) continue;
      leaks.push({ kind, line: text.slice(0, match.index).split("\n").length });
    }
  }
  return leaks;
}

function kindsIn(text) {
  return leaksIn(text).map(({ kind }) => kind);
}

function git(args) {
  return execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}

function frozenEvidence() {
  const manifest = JSON.parse(readFileSync(path.join(root, EVIDENCE_MANIFEST), "utf8"));
  return new Set([EVIDENCE_MANIFEST, ...manifest.files.map(({ path: file }) => file), ...UNHASHED_RESULT_RECORDS]);
}

const sample = (...parts) => parts.join("");

test("端末のホームの絶対パスを、末尾の区切りの有無や OS によらず見つける", () => {
  assert.deepEqual(kindsIn(sample("PATH=/Users/", "someone", "/.nvm/bin")), [HOME]);
  assert.deepEqual(kindsIn(sample("cd /Users/", "someone")), [HOME]);
  assert.deepEqual(kindsIn(sample("`/home/", "someone", "`")), [HOME]);
  assert.deepEqual(kindsIn(sample("C:\\Users\\", "someone", "\\dev")), [HOME]);
  assert.deepEqual(kindsIn(sample("cd C:\\Users\\", "someone")), [HOME]);
  assert.deepEqual(kindsIn(sample("file:///Users/", "someone", "/a.mjs")), [HOME]);
});

test("例示用のホームや、ホームでないパスは見逃す", () => {
  for (const text of ["PATH=$HOME/.nvm/bin", "cd ~/dev", "cd /Users/you/dev", "/home/me/.config/git/hooks", "/Users/Shared/x", "C:\\Users\\Public\\x", "C:\\Users\\you\\dev", "https://github.com/users/owner/projects/3", "/api/home/settings", "Core5/home/settings"]) {
    assert.deepEqual(kindsIn(text), [], text);
  }
});

test("具体的なサブドメインの workers.dev は、大文字やサブドメインだけの形でも見つける", () => {
  assert.deepEqual(kindsIn(sample("https://minori-v2-dev.", "someaccount", ".workers.dev")), [WORKERS]);
  assert.deepEqual(kindsIn(sample("https://", "someaccount", ".workers.dev")), [WORKERS]);
  assert.deepEqual(kindsIn(sample("HTTP://MINORI-V2-DEV.", "SOMEACCOUNT", ".WORKERS.DEV")), [WORKERS]);
  assert.deepEqual(kindsIn(sample("https://preview.minori-v2-dev.", "someaccount", ".workers.dev")), [WORKERS]);
});

test("プレースホルダと example の workers.dev、設定名は見逃す", () => {
  for (const text of ["https://minori-v2-dev.<account-subdomain>.workers.dev", "`<worker>.<account>.workers.dev`", "*.workers.dev", "https://minori-v2-dev.example.workers.dev", "config.workers_dev === true", "Cloudflare workers.dev"]) {
    assert.deepEqual(kindsIn(text), [], text);
  }
});

test("見つけた行番号を返す", () => {
  assert.deepEqual(leaksIn(sample("a\nb\ncd /Users/", "someone")), [{ kind: HOME, line: 3 }]);
});

test("固定した証跡は MANIFEST の対象と実行結果の原本だけで、置き場所ごとは除外しない", () => {
  const frozen = frozenEvidence();
  assert.ok(frozen.has("docs/poc/ios-auth-short-lived-token.md"));
  assert.ok(frozen.has(UNHASHED_RESULT_RECORDS[0]));
  assert.ok(!frozen.has("poc/ios-auth/short-lived-token/new-file.md"));
});

test("固定した証跡のほかは、追跡中のファイルに端末のパスやアカウントの URL がない", () => {
  const frozen = frozenEvidence();
  const leaks = git(["grep", "-I", "-l", "-e", ""])
    .split("\n")
    .filter((file) => file && file !== SELF && !frozen.has(file))
    .flatMap((file) => leaksIn(readFileSync(path.join(root, file), "utf8")).map(({ kind, line }) => `${file}:${line} ${kind}`));
  assert.deepEqual(leaks, []);
});
