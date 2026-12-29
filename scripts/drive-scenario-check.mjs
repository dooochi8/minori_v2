import { readFile } from "node:fs/promises";
import path from "node:path";
import { repositoryFiles } from "./repository-files.mjs";
import { repositoryRoot, scenariosDirectory } from "./verify-app.mjs";

export async function checkScenarios({ find, describe }, root = repositoryRoot) {
  const files = repositoryFiles(root, [`${scenariosDirectory}/*.mjs`]);
  const problems = [];
  for (const file of files) {
    problems.push(...find(await readFile(path.join(root, file), "utf8"), file).map((found) => describe(file, found)));
  }
  return { files: files.length, problems };
}

export async function reportScenarioCheck(check, passed) {
  const { files, problems } = await checkScenarios(check);
  for (const problem of problems) console.error(`✖ ${problem}`);
  if (problems.length > 0) process.exit(1);
  console.log(passed(files));
}
