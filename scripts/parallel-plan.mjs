#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { checkParallel, trackedFiles } from "./parallel-check.mjs";

const HEADING = /^#{1,6}\s*変更予定パス\s*$/u;
const NEXT_HEADING = /^#{1,6}\s/u;
const BULLET = /^\s*[*-]\s+`?([^`\s]+)`?\s*$/u;

export function extractPaths(description) {
  const paths = [];
  let inSection = false;
  for (const line of (description ?? "").split("\n")) {
    if (HEADING.test(line)) inSection = true;
    else if (NEXT_HEADING.test(line)) inSection = false;
    else if (inSection) {
      const match = BULLET.exec(line);
      if (match) paths.push(match[1]);
    }
  }
  return paths;
}

export function planParallel({ issues, files }) {
  const declared = [];
  const undeclared = [];
  for (const issue of issues) {
    const paths = extractPaths(issue.description);
    if (paths.length === 0) undeclared.push(issue.id);
    else declared.push({ id: issue.id, paths });
  }
  const compatible = [];
  const serial = [];
  for (let left = 0; left < declared.length; left += 1) {
    for (let right = left + 1; right < declared.length; right += 1) {
      const problems = checkParallel({ first: declared[left].paths, second: declared[right].paths, files });
      const pair = [declared[left].id, declared[right].id];
      if (problems.length === 0) compatible.push(pair);
      else serial.push({ pair, problems });
    }
  }
  return { undeclared, compatible, serial };
}

export function run(argv, log = console.log, files = trackedFiles()) {
  if (argv.length !== 1) throw new Error("usage: parallel-plan.mjs <issues.json>");
  const issues = JSON.parse(readFileSync(argv[0], "utf8"));
  if (!Array.isArray(issues) || issues.some((issue) => typeof issue?.id !== "string")) {
    throw new Error("issues.json は {id, description} の配列にする。");
  }
  const { undeclared, compatible, serial } = planParallel({ issues, files });
  for (const id of undeclared) log(`✖ ${id}: 「変更予定パス」の宣言がない。照合できない。`);
  for (const { pair, problems } of serial) log(`直列: ${pair.join(" と ")}（${problems[0]}）`);
  for (const pair of compatible) log(`並列可: ${pair.join(" と ")}`);
  if (compatible.length === 0) log("並列にできる組み合わせがない。単独で進める。");
  return undeclared.length === 0 ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.argv.slice(2));
}
