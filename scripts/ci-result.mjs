#!/usr/bin/env node
import { pathToFileURL } from "node:url";

export const REQUIRED_JOBS = ["check", "test-api", "test-db", "drive"];

export function judgeResult(needs) {
  return [...new Set([...REQUIRED_JOBS, ...Object.keys(needs)])]
    .map((job) => [job, needs[job]?.result ?? "missing"])
    .filter(([, result]) => result !== "success")
    .map(([job, result]) => `${job}: ${result}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = judgeResult(JSON.parse(process.env.CI_NEEDS));
  if (problems.length === 0) console.log("CI result: 成功");
  for (const problem of problems) console.error(problem);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
