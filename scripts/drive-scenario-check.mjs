import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { repositoryRoot, scenariosDirectory } from "./verify-app.mjs";

async function scenarioFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return scenarioFiles(file);
    return entry.name.endsWith(".mjs") ? [file] : [];
  }));
  return nested.flat();
}

export async function checkScenarios({ find, describe }, root = repositoryRoot) {
  const files = await scenarioFiles(path.join(root, scenariosDirectory));
  const problems = [];
  for (const file of files.sort()) {
    const relative = path.relative(root, file);
    problems.push(...find(await readFile(file, "utf8"), relative).map((found) => describe(relative, found)));
  }
  return { files: files.length, problems };
}

export async function reportScenarioCheck(check, passed) {
  const { files, problems } = await checkScenarios(check);
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(passed(files));
}
