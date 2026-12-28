import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig({
  resolve: {
    alias: [
      { find: /^node:test$/u, replacement: `${root}tools/mutation/node-test.mjs` },
      { find: /^\.\.\/((?:apps|packages)\/[^/]+)\/dist\/(.*)\.js$/u, replacement: `${root}$1/src/$2.ts` },
    ],
  },
  test: {
    include: ["tests/tenancy-domain.test.mjs", "tests/usage-domain.test.mjs"],
  },
});
