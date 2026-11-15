#!/usr/bin/env node
import { execFileSync, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const OUTCOME = Object.freeze({
  merged: "取り込んだ",
  conflict: "競合あり",
  unchanged: "変更なし",
});

function git(cwd, args) {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function gitStatus(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr.trim() };
}

function refExists(cwd, ref) {
  return gitStatus(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).status === 0;
}

function treeOf(cwd, ref) {
  return git(cwd, ["rev-parse", `${ref}^{tree}`]);
}

function isAncestor(cwd, ancestor, descendant) {
  return gitStatus(cwd, ["merge-base", "--is-ancestor", ancestor, descendant]).status === 0;
}

function trialMerge(cwd, head, base) {
  const result = spawnSync("git", ["merge-tree", "--write-tree", "-z", "--name-only", head, base], { cwd, encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status === 0) return { clean: true, files: [] };
  if (result.status === 1) return { clean: false, files: conflictedNames(result.stdout) };
  throw new Error(`git merge-tree が失敗した: ${result.stderr.trim()}`);
}

function conflictedNames(output) {
  const [, ...rest] = output.split("\0");
  const names = [];
  for (const entry of rest) {
    if (entry === "") break;
    names.push(entry);
  }
  return [...new Set(names)];
}

function checkoutBranch(cwd, branch, remote) {
  const remoteRef = `${remote}/${branch}`;
  const hasRemote = refExists(cwd, `refs/remotes/${remoteRef}`);
  if (refExists(cwd, `refs/heads/${branch}`)) {
    git(cwd, ["switch", "--quiet", branch]);
    if (hasRemote) git(cwd, ["merge", "--ff-only", "--quiet", remoteRef]);
    return;
  }
  if (!hasRemote) throw new Error(`ブランチ ${branch} が見つからない。`);
  git(cwd, ["switch", "--quiet", "--create", branch, "--track", remoteRef]);
}

export function stackSync({ cwd = process.cwd(), branch, merged, base, remote = "origin", fetch = true, push = false }) {
  if (!branch) throw new Error("--branch に追従させるブランチを指定する。");
  const baseRef = base ?? `${remote}/main`;
  if (git(cwd, ["status", "--porcelain"]) !== "") throw new Error("作業ツリーに未コミットの変更がある。片付けてから実行する。");
  if (fetch) git(cwd, ["fetch", "--quiet", remote]);
  if (!refExists(cwd, baseRef)) throw new Error(`base ${baseRef} が見つからない。`);
  if (merged && !refExists(cwd, merged)) throw new Error(`--merged ${merged} が見つからない。`);
  checkoutBranch(cwd, branch, remote);

  const before = git(cwd, ["rev-parse", "HEAD"]);
  const result = { branch, base: baseRef, before };
  if (isAncestor(cwd, baseRef, "HEAD")) return { ...result, outcome: "unchanged", after: before };

  const trial = trialMerge(cwd, "HEAD", baseRef);
  if (trial.clean) {
    git(cwd, ["merge", "--no-edit", "--quiet", baseRef]);
    return finish(cwd, { ...result, outcome: "merged", strategy: "merge" }, { push, remote });
  }

  const squashed = merged !== undefined && isAncestor(cwd, merged, "HEAD") && treeOf(cwd, baseRef) === treeOf(cwd, merged);
  if (!squashed) return { ...result, outcome: "conflict", files: trial.files, after: before };

  const treeBefore = treeOf(cwd, "HEAD");
  git(cwd, ["merge", "-s", "ours", "--no-edit", "--quiet", baseRef]);
  const treeAfter = treeOf(cwd, "HEAD");
  if (treeAfter !== treeBefore) {
    throw new Error(`-s ours の前後で tree が変わった（${treeBefore} → ${treeAfter}）。push しない。`);
  }
  return finish(cwd, { ...result, outcome: "merged", strategy: "ours", tree: treeAfter }, { push, remote });
}

function finish(cwd, result, { push, remote }) {
  const after = git(cwd, ["rev-parse", "HEAD"]);
  if (push) git(cwd, ["push", "--quiet", remote, `HEAD:refs/heads/${result.branch}`]);
  return { ...result, after, pushed: push };
}

export function formatResult(result) {
  const label = OUTCOME[result.outcome];
  const short = (sha) => sha.slice(0, 7);
  if (result.outcome === "unchanged") return `stack-sync: ${label} ${result.branch} は ${result.base} を含む (${short(result.after)})`;
  if (result.outcome === "conflict") return `stack-sync: ${label} ${result.branch} と ${result.base}: ${result.files.join(", ")}`;
  const how = result.strategy === "ours" ? "squash 済みのため -s ours、tree 不変" : "通常の merge";
  const pushed = result.pushed ? "push 済み" : "未 push";
  return `stack-sync: ${label} ${result.branch} ← ${result.base} (${how}, ${short(result.before)}→${short(result.after)}, ${pushed})`;
}

export function parseArgs(argv) {
  const options = {};
  const valueOf = (index) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) throw new Error(`${argv[index]} に値がない。`);
    return value;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const name = argv[index];
    if (name === "--branch") options.branch = valueOf(index++);
    else if (name === "--merged") options.merged = valueOf(index++);
    else if (name === "--base") options.base = valueOf(index++);
    else if (name === "--remote") options.remote = valueOf(index++);
    else if (name === "--push") options.push = true;
    else if (name === "--no-fetch") options.fetch = false;
    else throw new Error(`Unknown argument: ${name}`);
  }
  return options;
}

export function run(argv, { log = console.log, cwd = process.cwd() } = {}) {
  const result = stackSync({ ...parseArgs(argv), cwd });
  log(formatResult(result));
  return result.outcome === "conflict" ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = run(process.argv.slice(2));
  } catch (error) {
    console.error(`stack-sync: 失敗 ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 2;
  }
}
