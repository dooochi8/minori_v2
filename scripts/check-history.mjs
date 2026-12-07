#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

export const UNSHALLOW_GUIDANCE = "git fetch --unshallow を実行してから再実行する。";

function gitCommand(args) {
  const result = spawnSync("git", args, { encoding: "utf8" });
  return { spawned: !result.error, status: result.status ?? 1, stdout: (result.stdout ?? "").trim() };
}

export function checkHistory({ git = gitCommand, log = console.error } = {}) {
  const { spawned, status, stdout } = git(["rev-parse", "--is-shallow-repository"]);
  if (!spawned) {
    log("check:history: git を実行できない。git を導入して PATH に通す。");
    return 1;
  }
  if (status !== 0) {
    log("check:history: 履歴を調べられない。git のリポジトリの中で実行する。");
    return 1;
  }
  if (stdout === "true") {
    log(`check:history: 浅いクローン（shallow）のため Phase 0 証跡の試験が完全履歴を検証できない。${UNSHALLOW_GUIDANCE}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = checkHistory();
}
