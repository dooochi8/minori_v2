#!/usr/bin/env node
import { pathToFileURL } from "node:url";

export function judgeResult(needs) {
  const jobs = Object.keys(needs);
  if (jobs.length === 0) return ["needs が空で、判定するジョブがない"];
  return jobs
    .map((job) => [job, needs[job]?.result ?? "missing"])
    .filter(([, result]) => result !== "success")
    .map(([job, result]) => `${job}: ${result}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = judgeResult(JSON.parse(process.env.CI_NEEDS));
  if (problems.length === 0) {
    console.log("CI result: 成功");
  } else {
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
  }
}
