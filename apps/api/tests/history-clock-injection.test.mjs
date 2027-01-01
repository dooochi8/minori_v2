import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import test from "node:test";

const TESTS = new URL("./", import.meta.url);
const CLOCK_READERS = [
  "createDurableAiRunHistoryRepository",
  "createDurableAiRunReadRepository",
];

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
      if (!/\bnow\s*:/u.test(args)) missing.push(`${fileName}: ${reader} に now がない`);
      from = start + needle.length;
    }
  }
  return missing;
}

test("履歴と結果の読み出し試験は、実時刻ではなく固定時計を渡す", async () => {
  const files = (await readdir(TESTS)).filter((name) => name.endsWith(".test.mjs")).sort();
  const missing = [];
  for (const fileName of files) {
    const source = await readFile(new URL(fileName, TESTS), "utf8");
    missing.push(...missingClockInjections(source, fileName));
  }
  assert.deepEqual(missing, []);
});
