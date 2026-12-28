import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

const LOADS_BUILT_PRODUCT = /\/dist\//u;

const NOT_RUNNABLE = [
  { reason: "slow", matches: ({ name }) => name === "t-safe-02.test.mjs" },
  { reason: "client", matches: ({ source }) => /apps\/client|garden-route/u.test(source) },
  { reason: "child-process", matches: ({ source }) => /child_process|verify-app/u.test(source) },
];

export function classifyTestFile(file) {
  if (!LOADS_BUILT_PRODUCT.test(file.source)) return "no-product-code";
  return NOT_RUNNABLE.find(({ matches }) => matches(file))?.reason ?? "run";
}

export function mutationTestFiles(root) {
  return readdirSync(path.join(root, "tests"))
    .filter((name) => name.endsWith(".test.mjs"))
    .filter((name) => {
      const source = readFileSync(path.join(root, "tests", name), "utf8");
      return classifyTestFile({ name, source }) === "run";
    })
    .map((name) => `tests/${name}`)
    .sort();
}
