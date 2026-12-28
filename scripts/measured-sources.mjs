import { fileURLToPath } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const MEASURED = [/^apps\/api\/src\/.+(?<!\.d)\.tsx?$/u, /^packages\/[^/]+\/src\/.+(?<!\.d)\.tsx?$/u, /^apps\/client\/app\/.+(?<!\.d)\.tsx?$/u, /^scripts\/.+\.mjs$/u];
const COMPILED = [
  { compiled: /^(apps\/api|packages\/[^/]+)\/dist\/(.+)\.js$/u, source: "$1/src/$2" },
  { compiled: /^apps\/client\/dist\/types\/app\/(.+)\.js$/u, source: "apps/client/app/$1" },
];

export const isMeasured = (file) => MEASURED.some((pattern) => pattern.test(file));

export function sourceOf(executed, exists) {
  if (isMeasured(executed)) return executed;
  const directory = COMPILED.find(({ compiled }) => compiled.test(executed));
  if (directory === undefined) return null;
  const stem = executed.replace(directory.compiled, directory.source);
  return [`${stem}.ts`, `${stem}.tsx`].find(exists) ?? null;
}
