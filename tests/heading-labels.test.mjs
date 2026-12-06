import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const clientRoot = fileURLToPath(new URL("../apps/client/app/", import.meta.url));
const labelPattern = /<p className="(?:eyebrow|step-label)">([^<{]*)<\/p>/gu;

async function tsxFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) return tsxFiles(path);
      return entry.name.endsWith(".tsx") ? [path] : [];
    }),
  );
  return nested.flat();
}

test("見出しの上の小見出しに英語を使わない", async () => {
  const offenders = [];
  for (const file of await tsxFiles(clientRoot)) {
    const source = await readFile(file, "utf8");
    for (const [, text] of source.matchAll(labelPattern)) {
      if (/[A-Za-z]/u.test(text)) offenders.push(`${relative(clientRoot, file)}: ${text}`);
    }
  }
  assert.deepEqual(offenders, []);
});
