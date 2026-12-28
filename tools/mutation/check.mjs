import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mutationTestFiles } from "./test-files.mjs";

const here = fileURLToPath(new URL("./", import.meta.url));
const root = path.resolve(here, "../..");
const vitest = path.join(here, "node_modules/vitest/vitest.mjs");

function runNative(files) {
  const { status, stdout } = spawnSync(process.execPath, ["--test", "--test-reporter=tap", ...files], {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
  });
  return { passed: status === 0, tests: stdout.match(/^(?:not )?ok /gmu)?.length ?? 0 };
}

function runBridge(files) {
  const directory = mkdtempSync(path.join(tmpdir(), "mutation-check-"));
  const outputFile = path.join(directory, "report.json");
  try {
    const { status } = spawnSync(
      process.execPath,
      [vitest, "run", "--root", root, "--config", path.join(here, "vitest.config.mjs"), "--reporter=json", `--outputFile=${outputFile}`, ...files],
      { cwd: root, stdio: "ignore", env: { ...process.env, MUTATION_TEST_FILES: files.join(path.delimiter) } },
    );
    return { passed: status === 0, tests: JSON.parse(readFileSync(outputFile, "utf8")).numTotalTests };
  } finally {
    rmSync(directory, { recursive: true });
  }
}

const EXPECTED_BY_PREFIX = {
  pass: { native: true, bridge: true },
  fail: { native: false, bridge: false },
  unsupported: { native: true, bridge: false },
};

const problems = [];

for (const name of readdirSync(path.join(here, "fixtures"))) {
  const file = `tools/mutation/fixtures/${name}`;
  const expected = EXPECTED_BY_PREFIX[/^[a-z]+/u.exec(name)[0]];
  const actual = { native: runNative([file]).passed, bridge: runBridge([file]).passed };
  if (actual.native !== expected.native || actual.bridge !== expected.bridge) {
    problems.push(`${name}: 期待 ${JSON.stringify(expected)}、結果 ${JSON.stringify(actual)}`);
  }
}

const files = mutationTestFiles(root);
const native = runNative(files);
const bridge = runBridge(files);
if (!native.passed || !bridge.passed || native.tests !== bridge.tests) {
  problems.push(`製品の試験: node --test ${JSON.stringify(native)}、つなぎ ${JSON.stringify(bridge)}`);
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exitCode = 1;
} else {
  console.log(`つなぎの検査を通過。node --test と vitest で同じ ${native.tests} 件（${files.length} ファイル）が通った`);
}
