import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const fixturePath = fileURLToPath(new URL("./helpers/png-fragmentation-child.mjs", import.meta.url));

for (const feature of ["nurie", "illust"]) {
  for (const fragmentation of ["empty", "one-byte"]) {
    test(`${feature}: 多数の${fragmentation} IDATを32MiBのV8 old-spaceでも受理する`, { timeout: 30000 }, () => {
      // RSSや外部bufferの閾値ではなく、chunk数に比例したJS object保持を制限する。
      const result = spawnSync(process.execPath, ["--max-old-space-size=32", fixturePath, feature, fragmentation], {
        encoding: "utf8",
        timeout: 20000,
        maxBuffer: 64 * 1024,
      });
      assert.ifError(result.error);
      const diagnostic = result.stderr.match(/FATAL ERROR:.*$/mu)?.[0] ?? result.stderr.slice(-2000);
      assert.equal(result.status, 0, `${feature}/${fragmentation}: signal=${result.signal}\n${diagnostic}`);
      assert.deepEqual(JSON.parse(result.stdout), { kind: "image" });
    });
  }
}
