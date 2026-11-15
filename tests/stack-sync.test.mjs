import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { formatResult, parseArgs, run, stackSync } from "../scripts/stack-sync.mjs";

const isolatedConfig = join(mkdtempSync(join(tmpdir(), "stack-sync-config-")), "gitconfig");
writeFileSync(isolatedConfig, "");
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: isolatedConfig,
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "stack-sync test",
  GIT_AUTHOR_EMAIL: "stack-sync@example.invalid",
  GIT_COMMITTER_NAME: "stack-sync test",
  GIT_COMMITTER_EMAIL: "stack-sync@example.invalid",
});

function git(cwd, ...args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function commitFile(cwd, file, content, message) {
  writeFileSync(join(cwd, file), content);
  git(cwd, "add", file);
  git(cwd, "commit", "--quiet", "-m", message);
  return git(cwd, "rev-parse", "HEAD");
}

function tree(cwd, ref) {
  return git(cwd, "rev-parse", `${ref}^{tree}`);
}

function stackedRepository(t) {
  const root = mkdtempSync(join(tmpdir(), "stack-sync-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, "origin.git");
  const author = join(root, "author");
  const work = join(root, "work");
  git(root, "init", "--quiet", "--bare", "-b", "main", origin);
  git(root, "clone", "--quiet", origin, author);
  commitFile(author, "a.txt", "v0\n", "base");
  commitFile(author, "notes.txt", "notes\n", "notes");
  git(author, "push", "--quiet", "origin", "main");
  git(author, "switch", "--quiet", "-c", "first");
  commitFile(author, "a.txt", "v1\n", "first: a v1");
  const firstHead = commitFile(author, "first.txt", "first\n", "first: add file");
  git(author, "push", "--quiet", "origin", "first");
  git(author, "switch", "--quiet", "-c", "second");
  commitFile(author, "a.txt", "v2\n", "second: a v2");
  const secondHead = commitFile(author, "second.txt", "second\n", "second: add file");
  git(author, "push", "--quiet", "origin", "second");
  git(root, "clone", "--quiet", origin, work);
  return { root, origin, author, work, firstHead, secondHead };
}

function squashMergeFirst({ author }) {
  git(author, "switch", "--quiet", "main");
  git(author, "merge", "--quiet", "--squash", "first");
  git(author, "commit", "--quiet", "-m", "first (#1)");
  git(author, "push", "--quiet", "origin", "main");
}

function mergeCommitFirst({ author }) {
  git(author, "switch", "--quiet", "main");
  git(author, "merge", "--quiet", "--no-ff", "--no-edit", "first");
  git(author, "push", "--quiet", "origin", "main");
}

test("after a squash merge the next branch takes main with -s ours and keeps its tree", (t) => {
  const repo = stackedRepository(t);
  squashMergeFirst(repo);
  assert.equal(tree(repo.author, "main"), tree(repo.author, repo.firstHead));

  const lines = [];
  const code = run(["--branch", "second", "--merged", repo.firstHead, "--push"], { cwd: repo.work, log: (line) => lines.push(line) });

  assert.equal(code, 0);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /^stack-sync: 取り込んだ second ← origin\/main \(squash 済みのため -s ours、tree 不変/u);
  const pushed = git(repo.origin, "rev-parse", "refs/heads/second");
  assert.equal(tree(repo.origin, pushed), tree(repo.origin, repo.secondHead));
  assert.deepEqual(git(repo.origin, "rev-list", "--parents", "-n", "1", pushed).split(" ").slice(1), [repo.secondHead, git(repo.origin, "rev-parse", "main")]);
  assert.equal(git(repo.origin, "merge-base", "--is-ancestor", repo.secondHead, pushed), "");
  assert.equal(git(repo.work, "status", "--porcelain"), "");

  const again = stackSync({ cwd: repo.work, branch: "second", merged: repo.firstHead, push: true });
  assert.equal(again.outcome, "unchanged");
  assert.equal(git(repo.origin, "rev-parse", "refs/heads/second"), pushed);
});

test("after a merge-commit merge the next branch takes main with a normal merge", (t) => {
  const repo = stackedRepository(t);
  mergeCommitFirst(repo);

  const result = stackSync({ cwd: repo.work, branch: "second", merged: repo.firstHead, push: true });

  assert.equal(result.outcome, "merged");
  assert.equal(result.strategy, "merge");
  assert.equal(result.pushed, true);
  const pushed = git(repo.origin, "rev-parse", "refs/heads/second");
  assert.equal(pushed, result.after);
  assert.equal(tree(repo.origin, pushed), tree(repo.origin, repo.secondHead));
  assert.equal(git(repo.origin, "merge-base", "--is-ancestor", "main", pushed), "");
  assert.match(formatResult(result), /^stack-sync: 取り込んだ second ← origin\/main \(通常の merge, /u);
});

test("a real conflict stops without moving or pushing the branch and names the files", (t) => {
  const repo = stackedRepository(t);
  squashMergeFirst(repo);
  commitFile(repo.author, "a.txt", "hotfix\n", "hotfix on main");
  git(repo.author, "push", "--quiet", "origin", "main");

  const lines = [];
  const code = run(["--branch", "second", "--merged", repo.firstHead, "--push"], { cwd: repo.work, log: (line) => lines.push(line) });

  assert.equal(code, 1);
  assert.deepEqual(lines, ["stack-sync: 競合あり second と origin/main: a.txt"]);
  assert.equal(git(repo.work, "rev-parse", "HEAD"), repo.secondHead);
  assert.equal(git(repo.origin, "rev-parse", "refs/heads/second"), repo.secondHead);
  assert.equal(git(repo.work, "status", "--porcelain"), "");
});

test("a squash conflict without --merged is reported as a conflict, not absorbed", (t) => {
  const repo = stackedRepository(t);
  squashMergeFirst(repo);
  const result = stackSync({ cwd: repo.work, branch: "second" });
  assert.equal(result.outcome, "conflict");
  assert.deepEqual(result.files, ["a.txt"]);
});

test("a squash conflict whose --merged commit is not in the branch is a conflict", (t) => {
  const repo = stackedRepository(t);
  squashMergeFirst(repo);
  const result = stackSync({ cwd: repo.work, branch: "second", merged: "origin/main" });
  assert.equal(result.outcome, "conflict");
});

test("a branch that already contains main is unchanged and nothing is pushed", (t) => {
  const repo = stackedRepository(t);
  const lines = [];
  assert.equal(run(["--branch", "second", "--push"], { cwd: repo.work, log: (line) => lines.push(line) }), 0);
  assert.match(lines[0], /^stack-sync: 変更なし second は origin\/main を含む/u);
  assert.equal(git(repo.origin, "rev-parse", "refs/heads/second"), repo.secondHead);
});

test("without --push the merge stays local", (t) => {
  const repo = stackedRepository(t);
  mergeCommitFirst(repo);
  const result = stackSync({ cwd: repo.work, branch: "second" });
  assert.equal(result.outcome, "merged");
  assert.equal(result.pushed, false);
  assert.equal(git(repo.work, "rev-parse", "second"), result.after);
  assert.equal(git(repo.origin, "rev-parse", "refs/heads/second"), repo.secondHead);
  assert.match(formatResult(result), /未 push\)$/u);
});

test("an existing local branch is fast-forwarded to the remote before syncing", (t) => {
  const repo = stackedRepository(t);
  git(repo.work, "switch", "--quiet", "second");
  git(repo.work, "reset", "--quiet", "--hard", "HEAD~1");
  mergeCommitFirst(repo);
  const result = stackSync({ cwd: repo.work, branch: "second" });
  assert.equal(result.before, repo.secondHead);
  assert.equal(result.outcome, "merged");
});

test("uncommitted changes, unknown refs and bad arguments are refused", (t) => {
  const repo = stackedRepository(t);
  writeFileSync(join(repo.work, "a.txt"), "dirty\n");
  assert.throws(() => stackSync({ cwd: repo.work, branch: "second" }), /未コミットの変更/u);
  git(repo.work, "checkout", "--", "a.txt");
  assert.throws(() => stackSync({ cwd: repo.work, branch: "missing" }), /ブランチ missing が見つからない/u);
  assert.throws(() => stackSync({ cwd: repo.work, branch: "second", merged: "nope" }), /--merged nope/u);
  assert.throws(() => stackSync({ cwd: repo.work, branch: "second", base: "origin/nope" }), /base origin\/nope/u);
  assert.throws(() => stackSync({ cwd: repo.work }), /--branch/u);
  assert.throws(() => parseArgs(["--branch"]), /--branch に値がない/u);
  assert.throws(() => parseArgs(["--force"]), /Unknown argument/u);
  assert.deepEqual(parseArgs(["--branch", "b", "--merged", "m", "--base", "x/main", "--remote", "x", "--push", "--no-fetch"]), {
    branch: "b",
    merged: "m",
    base: "x/main",
    remote: "x",
    push: true,
    fetch: false,
  });
});
