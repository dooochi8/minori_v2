#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const HOOKS_PATH = ".githooks";

function gitCommand(args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return { status: result.status ?? 1, stdout: (result.stdout ?? "").trim() };
}

export function installHooks({ env = process.env, git = gitCommand, log = console.log } = {}) {
  if (env.CI) return "skipped-ci";
  if (git(["rev-parse", "--is-inside-work-tree"]).stdout !== "true") return "skipped-no-git";
  const current = git(["config", "--local", "--get", "core.hooksPath"]).stdout;
  if (current === HOOKS_PATH) return "unchanged";
  if (current !== "") {
    log(`git hooks: core.hooksPath は ${current} のまま。${HOOKS_PATH} の push 前検査を使うなら git config core.hooksPath ${HOOKS_PATH}`);
    return "kept-custom";
  }
  if (git(["config", "--local", "core.hooksPath", HOOKS_PATH]).status !== 0) throw new Error("core.hooksPath を設定できなかった。");
  log(`git hooks: core.hooksPath を ${HOOKS_PATH} にした。push 前に lint・境界・ハーネス・型を検査する。`);
  return "installed";
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  installHooks();
}
