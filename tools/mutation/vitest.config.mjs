import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { mutationTestFiles } from "./test-files.mjs";

const here = (file) => fileURLToPath(new URL(file, import.meta.url));

const BUILT_PRODUCT_FILE = /^(.*\/(?:packages|apps)\/[^/]+)\/dist\/(.*)\.js$/u;

function sourceOf(id) {
  const built = BUILT_PRODUCT_FILE.exec(id);
  if (!built) return null;
  const source = `${built[1]}/src/${built[2]}.ts`;
  if (!existsSync(source)) throw new Error(`${id} の元の .ts が見つからない: ${source}`);
  return source;
}

const root = here("../../");
const requestedFiles = process.env.MUTATION_TEST_FILES?.split(path.delimiter);

export default defineConfig({
  resolve: { alias: [{ find: /^node:test$/u, replacement: here("./node-test.mjs") }] },
  plugins: [
    {
      name: "minori:built-file-to-source",
      enforce: "pre",
      async resolveId(source, importer, options) {
        const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
        return (resolved && sourceOf(resolved.id)) ?? resolved;
      },
    },
  ],
  test: {
    include: requestedFiles ?? mutationTestFiles(root),
    setupFiles: [here("./without-vitest-env.mjs")],
    testTimeout: 60_000,
  },
});
