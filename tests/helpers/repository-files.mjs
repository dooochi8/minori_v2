import { readdir } from "node:fs/promises";
import path from "node:path";

import { repositoryRoot } from "../../scripts/verify-app.mjs";

export async function repositoryFiles(directory, extension) {
  const entries = await readdir(path.join(repositoryRoot, directory), { recursive: true });
  return entries.filter((file) => file.endsWith(extension)).map((file) => `${directory}/${file.split(path.sep).join("/")}`).sort();
}
