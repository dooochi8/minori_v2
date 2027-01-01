import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const TESTS = new URL("./", import.meta.url);
const CLOCK_READERS = [
  "createDurableAiRunHistoryRepository",
  "createDurableAiRunReadRepository",
];
const WALL_CLOCK = /\b(?:Date\.now\s*\(|new\s+Date\s*\(\s*\)|systemClock\b)/u;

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

function missingClockInjections(source, fileName) {
  const missing = [];
  for (const reader of CLOCK_READERS) {
    const needle = `${reader}(`;
    let from = 0;
    while (from < source.length) {
      const start = source.indexOf(needle, from);
      if (start === -1) break;
      const args = callArguments(source, start + needle.length - 1);
      if (!/\bnow\s*:/u.test(args) || /\bnow\s*:\s*(?:undefined|null)\b/u.test(args) || WALL_CLOCK.test(args)) {
        missing.push(`${fileName}: ${reader} が固定時計を渡していない`);
      }
      from = start + needle.length;
    }
  }
  return missing;
}

async function testSources(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const url = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) files.push(...await testSources(url));
    else if (entry.name.endsWith(".mjs")) files.push(url);
  }
  return files;
}

test("履歴と結果の読み出し試験は、実時刻ではなく固定時計を渡す", async () => {
  const files = (await testSources(TESTS)).sort((left, right) => left.pathname.localeCompare(right.pathname));
  const missing = [];
  for (const file of files) {
    if (file.pathname.endsWith("/history-clock-injection.test.mjs")) continue;
    const source = await readFile(file, "utf8");
    missing.push(...missingClockInjections(source, file.pathname.slice(TESTS.pathname.length)));
  }
  assert.deepEqual(missing, []);
});

test("時計の走査は、now の欠落と実時刻の渡しを見つける", () => {
  assert.deepEqual(
    missingClockInjections("createDurableAiRunHistoryRepository({ database })", "bare.mjs"),
    ["bare.mjs: createDurableAiRunHistoryRepository が固定時計を渡していない"],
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
    missingClockInjections("createDurableAiRunReadRepository({ database, now: () => new Date(NOW_MS).toISOString() })", "fixed-ms.mjs"),
    [],
  );
});
