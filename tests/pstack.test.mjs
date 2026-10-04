import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

test("pstack source pin and full manifest coverage remain explicit", async () => {
  const manifest = JSON.parse(await readFile(new URL("../docs/pstack-manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "0.9.63");
  assert.equal(manifest.commit, "b1f7a460cc52eecc2d913313a307d6e22bb440ff");
  assert.equal(manifest.importedFrom.commit, "ea9feaaf42350477a5cfded23dd1de64a29e9397");
  assert.equal(Object.keys(manifest.skills).length, 54);
  assert.equal(manifest.files.length, 154);
  assert.equal(manifest.licenseFiles.length, 112);
  const result = spawnSync("python3", ["scripts/check_pstack.py"], {
    cwd: root, encoding: "utf8", timeout: 30_000,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
});

test("pstack integrity gate detects isolated drift and unsafe projections", () => {
  const result = spawnSync("python3", ["-B", "-m", "unittest", "discover", "-s", "scripts", "-p", "test_pstack.py"], {
    cwd: root, encoding: "utf8", timeout: 30_000,
  });
  assert.equal(result.status, 0, result.error?.message ?? result.stdout + result.stderr);
  assert.match(result.stderr, /Ran 15 tests/u);
});
