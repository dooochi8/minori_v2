import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { classifyTestFile, mutationTestFiles } from "../tools/mutation/test-files.mjs";

const PRODUCT_IMPORT = 'import { run } from "../apps/api/dist/domain/ai/run.js";\n';

test("mutation testing に載せない試験を、理由ごとに分ける", () => {
  for (const [name, source, expected] of [
    ["run.test.mjs", PRODUCT_IMPORT, "run"],
    ["docs.test.mjs", 'import { readFile } from "node:fs/promises";\n', "no-product-code"],
    ["screen.test.mjs", `${PRODUCT_IMPORT}import { render } from "../apps/client/dist/types/app/root.js";\n`, "client"],
    ["route.test.mjs", `${PRODUCT_IMPORT}import { renderRoute } from "./helpers/garden-route.mjs";\n`, "client"],
    ["cli.test.mjs", `${PRODUCT_IMPORT}import { spawn } from "node:child_process";\n`, "child-process"],
    ["t-safe-02.test.mjs", PRODUCT_IMPORT, "slow"],
  ]) {
    assert.equal(classifyTestFile({ name, source }), expected, name);
  }
});

test("園の権限の判定の試験は mutation testing に載っている", () => {
  const files = mutationTestFiles(fileURLToPath(new URL("..", import.meta.url)));
  assert.ok(files.includes("tests/tenancy-domain.test.mjs"));
});
