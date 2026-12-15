#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { explain, isFailing, judgeShardTotal, readFloor } from "./test-floor.mjs";

export function judgeResult(needs) {
  const jobs = Object.keys(needs);
  if (jobs.length === 0) return ["needs が空で、判定するジョブがない"];
  return jobs
    .map((job) => [job, needs[job]?.result ?? "missing"])
    .filter(([, result]) => result !== "success")
    .map(([job, result]) => `${job}: ${result}`);
}

export function judgeCi(needs, floor) {
  const problems = judgeResult(needs);
  const api = needs["test-api"];
  if (api?.result !== "success") return { problems, notes: [] };
  const floorResult = judgeShardTotal("api", api.outputs ?? {}, floor);
  return isFailing(floorResult) ? { problems: [...problems, explain(floorResult)], notes: [] } : { problems, notes: [explain(floorResult)] };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { problems, notes } = judgeCi(JSON.parse(process.env.CI_NEEDS), readFloor());
  for (const note of notes) console.log(note);
  if (problems.length === 0) {
    console.log("CI result: 成功");
  } else {
    for (const problem of problems) console.error(problem);
    process.exitCode = 1;
  }
}
