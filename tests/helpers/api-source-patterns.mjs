import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { repositoryFiles } from "../../scripts/repository-files.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export function patternUses(patterns, fileName, text) {
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)])
    .map((match) => `${fileName}:${text.slice(0, match.index + match[0].length).split("\n").length}`);
}

export function patternUsesInApi(patterns) {
  return repositoryFiles(ROOT, ["apps/api/src"])
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => patternUses(patterns, file, readFileSync(path.join(ROOT, file), "utf8")));
}
