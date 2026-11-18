#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";

export const PRE_PUSH_CHECKS = Object.freeze([
  Object.freeze(["pnpm", "lint"]),
  Object.freeze(["pnpm", "check:boundaries"]),
  Object.freeze(["pnpm", "check:harness"]),
  Object.freeze(["pnpm", "typecheck"]),
]);

function executeInherited(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

export function runChecks({ checks = PRE_PUSH_CHECKS, execute = executeInherited, log = console.log, now = () => performance.now() } = {}) {
  const started = now();
  for (const [command, ...args] of checks) {
    const label = [command, ...args].join(" ");
    log(`pre-push: ${label}`);
    const status = execute(command, args);
    if (status !== 0) {
      log(`pre-push: 失敗 ${label}（終了コード ${status}）。直してから push する。全体の試験は CI が行う。`);
      return 1;
    }
  }
  const seconds = ((now() - started) / 1000).toFixed(1);
  log(`pre-push: ${checks.length}件の検査が通った（${seconds}秒）`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = runChecks();
}
