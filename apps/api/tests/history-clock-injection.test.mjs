import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const TESTS = new URL("./", import.meta.url);
const TESTS_DIR = fileURLToPath(TESTS);
const CLOCK_READERS = [
  "createDurableAiRunHistoryRepository",
  "createDurableAiRunReadRepository",
];
const WALL_CLOCK = /\b(?:Date\.now\s*\(|new\s+Date\s*\(\s*\)|systemClock\b)/u;
const NOW_PROPERTY = /\bnow\s*[:,}]/u;

function callArguments(source, openParen) {
  let depth = 0;
  for (let index = openParen; index < source.length; index += 1) {
    const char = source[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(openParen + 1, index);
    }
  }
  throw new Error("呼び出しの括弧が閉じていない");
}

function inspectClockInjections(source, fileName) {
  const found = Object.fromEntries(CLOCK_READERS.map((reader) => [reader, 0]));
  const missing = [];
  for (const reader of CLOCK_READERS) {
    const needle = `${reader}(`;
    let from = 0;
    while (from < source.length) {
      const start = source.indexOf(needle, from);
      if (start === -1) break;
      found[reader] += 1;
      const args = callArguments(source, start + needle.length - 1);
      if (!NOW_PROPERTY.test(args) || /\bnow\s*:\s*(?:undefined|null)\b/u.test(args) || WALL_CLOCK.test(args)) {
        missing.push(`${fileName}: ${reader} が固定時計を渡していない`);
      }
      from = start + needle.length;
    }
  }
  return { found, missing };
}

function missingClockInjections(source, fileName) {
  return inspectClockInjections(source, fileName).missing;
}

async function testSources() {
  const entries = await readdir(TESTS_DIR, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".mjs"))
    .map((entry) => pathToFileURL(join(entry.parentPath, entry.name)))
    .sort((left, right) => left.pathname.localeCompare(right.pathname));
}

test("履歴と結果の読み出し試験は、実時刻ではなく固定時計を渡す", async () => {
  const files = await testSources();
  const found = Object.fromEntries(CLOCK_READERS.map((reader) => [reader, 0]));
  const missing = [];
  let scannedHelpers = 0;
  for (const file of files) {
    if (file.pathname.endsWith("/history-clock-injection.test.mjs")) continue;
    const fileName = file.pathname.slice(TESTS_DIR.length);
    if (fileName.startsWith("helpers/")) scannedHelpers += 1;
    const source = await readFile(file, "utf8");
    const inspected = inspectClockInjections(source, fileName);
    missing.push(...inspected.missing);
    for (const reader of CLOCK_READERS) found[reader] += inspected.found[reader];
  }
  assert.ok(scannedHelpers >= 1, "tests/helpers/ の .mjs を1件以上走査する");
  for (const reader of CLOCK_READERS) {
    assert.ok(found[reader] >= 1, `${reader} の呼び出しが試験に1件もない`);
  }
  assert.deepEqual(missing, []);
});

test("時計の走査は、now の欠落と実時刻の渡しを見つける", () => {
  assert.deepEqual(
    missingClockInjections("createDurableAiRunHistoryRepository({ database })", "bare.mjs"),
    ["bare.mjs: createDurableAiRunHistoryRepository が固定時計を渡していない"],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunHistoryRepository({\n  database,\n})", "multiline.mjs"),
    ["multiline.mjs: createDurableAiRunHistoryRepository が固定時計を渡していない"],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunHistoryRepository({ database, now: undefined })", "undefined.mjs"),
    ["undefined.mjs: createDurableAiRunHistoryRepository が固定時計を渡していない"],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunHistoryRepository({ database, now: () => new Date().toISOString() })", "wall.mjs"),
    ["wall.mjs: createDurableAiRunHistoryRepository が固定時計を渡していない"],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunReadRepository({ database, now: () => NOW })", "fixed.mjs"),
    [],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunReadRepository({ database, now })", "shorthand.mjs"),
    [],
  );
  assert.deepEqual(
    missingClockInjections("createDurableAiRunReadRepository({ database, now: () => new Date(NOW_MS).toISOString() })", "fixed-ms.mjs"),
    [],
  );
});

test("時計の走査が見逃すと分かっている書き方：別名 import", () => {
  assert.deepEqual(
    missingClockInjections(
      "import { createDurableAiRunHistoryRepository as makeHistory } from \"../dist/transport/ai-runs/durable-repository.js\";\nmakeHistory({ database });",
      "alias.mjs",
    ),
    [],
  );
});
